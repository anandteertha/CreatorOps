import type { Evidence, Extraction, Intent } from '@creatorops/contracts';
import type { CanonicalEmail } from './postProcess.js';
import { datesInText } from './postProcess.js';
import { scanMoney } from './money.js';
import { findSuspiciousInstructions } from './suspicious.js';

const DELIVERABLE_PATTERNS: Array<{
  pattern: RegExp;
  platform: Extraction['deliverables'][number]['platform'];
  format: string;
}> = [
  { pattern: /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+Instagram\s+Reels?\b/gi, platform: 'INSTAGRAM', format: 'Reel' },
  { pattern: /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+Instagram\s+posts?\b/gi, platform: 'INSTAGRAM', format: 'post' },
  { pattern: /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+TikTok\s+videos?\b/gi, platform: 'TIKTOK', format: 'video' },
  { pattern: /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+TikToks?\b/gi, platform: 'TIKTOK', format: 'TikTok' },
  { pattern: /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+YouTube\s+Shorts?\b/gi, platform: 'YOUTUBE', format: 'Short' },
  { pattern: /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+Twitch\s+streams?\b/gi, platform: 'TWITCH', format: 'stream' },
  { pattern: /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+podcast\s+episodes?\b/gi, platform: 'PODCAST', format: 'episode' },
];

const WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

/**
 * Minimal deterministic parser for pasted emails that do not match a curated fixture.
 * It records only explicit supported phrases. It is not a general language model.
 */
export function deterministicExtract(email: CanonicalEmail): Extraction {
  const evidence: Evidence[] = [];
  const add = (field: string, quote: string, source: Evidence['source']) => {
    if (!quote) return;
    evidence.push({ field, quote, source });
  };
  const body = email.body;
  const intentInfo = detectIntent(email);
  if (intentInfo.quote) add('intent', intentInfo.quote, intentInfo.source);

  const money = scanMoney(body);
  const budget: Extraction['budget'] = {
    currency: null,
    minMinor: null,
    maxMinor: null,
    raw: null,
  };
  if (!money.conflict && money.ambiguousDollar && money.dollarRaws[0] && body.includes(money.dollarRaws[0])) {
    budget.raw = money.dollarRaws[0];
    add('budget.raw', budget.raw, 'body');
  } else if (!money.conflict && money.hits.length === 1) {
    const hit = money.hits[0];
    if (hit) {
      const raw = body.slice(hit.start, Math.min(body.length, hit.end + (hit.perItem ? 24 : 0))).trim();
      const phrase = shortestContaining(body, hit.raw) ?? hit.raw;
      budget.currency = hit.currency;
      budget.raw = phrase;
      add('budget.currency', phrase, 'body');
      add('budget.raw', phrase, 'body');
      if (!hit.perItem && !hit.approximate) {
        budget.minMinor = hit.minMinor;
        budget.maxMinor = hit.maxMinor;
        if (hit.minMinor != null) add('budget.minMinor', phrase, 'body');
        if (hit.maxMinor != null) add('budget.maxMinor', phrase, 'body');
      }
      void raw;
    }
  }

  const deliverables: Extraction['deliverables'] = [];
  const seen = new Set<string>();
  for (const rule of DELIVERABLE_PATTERNS) {
    for (const match of body.matchAll(rule.pattern)) {
      const quote = match[0];
      if (!quote || seen.has(quote.toLowerCase())) continue;
      seen.add(quote.toLowerCase());
      const token = (match[1] ?? '').toLowerCase();
      const quantity = /^\d+$/.test(token) ? Number(token) : WORDS[token] ?? null;
      const index = deliverables.length;
      deliverables.push({
        platform: rule.platform,
        format: rule.format,
        quantity,
      });
      if (rule.platform) add(`deliverables.${index}.platform`, quote, 'body');
      add(`deliverables.${index}.format`, quote, 'body');
      if (quantity != null) add(`deliverables.${index}.quantity`, quote, 'body');
    }
  }

  const dates = datesInText(body);
  const relative = body.match(/\bnext Friday\b|\bnext month\b|\btomorrow\b/i);
  const timeline: Extraction['timeline'] = {
    startDate: null,
    deadline: dates[0] ?? null,
    raw: relative?.[0] ?? (dates[0] ? monthPhrase(body, dates[0]) : null),
  };
  if (timeline.deadline) {
    const phrase = monthPhrase(body, timeline.deadline) ?? timeline.deadline;
    timeline.raw = phrase;
    add('timeline.deadline', phrase, 'body');
    add('timeline.raw', phrase, 'body');
  } else if (timeline.raw) {
    add('timeline.raw', timeline.raw, 'body');
  }

  const contact = {
    name: email.senderName,
    email: email.senderEmail,
  };
  if (contact.name && senderText(email).includes(contact.name)) add('contact.name', contact.name, 'sender');
  if (senderText(email).toLowerCase().includes(contact.email.toLowerCase())) {
    add('contact.email', contact.email, 'sender');
  }

  const summary = buildSummary(intentInfo.intent, budget.raw, deliverables.length, timeline.deadline, timeline.raw);
  return {
    intent: intentInfo.intent,
    brandName: null,
    campaignName: null,
    budget,
    deliverables,
    platforms: [...new Set(deliverables.map((item) => item.platform).filter((item): item is NonNullable<typeof item> => item != null))],
    timeline,
    contact,
    summary,
    evidence,
  };
}

function detectIntent(email: CanonicalEmail): {
  intent: Intent;
  quote: string | null;
  source: Evidence['source'];
} {
  const sources: Array<{ source: Evidence['source']; text: string }> = [
    { source: 'subject', text: email.subject },
    { source: 'body', text: email.body },
  ];
  const suspicious = findSuspiciousInstructions(`${email.subject}\n${email.body}`);
  const find = (pattern: RegExp) => {
    for (const source of sources) {
      pattern.lastIndex = 0;
      const match = pattern.exec(source.text);
      if (match?.[0]) return { quote: match[0], source: source.source };
    }
    return null;
  };
  const spam = find(/\b(?:crypto rewards|you have been selected|click to claim)\b/i);
  if (spam) return { intent: 'SPAM_OR_IRRELEVANT', quote: spam.quote, source: spam.source };
  const follow = find(/\b(?:just checking|circling back|following up|earlier email)\b/i);
  const partner = find(/\b(?:partner(?:ship)?|collaborat\w+|sponsor(?:ed|ship)?)\b/i);
  if (follow && !partner) return { intent: 'FOLLOW_UP', quote: follow.quote, source: follow.source };
  const general = find(/\b(?:typical rates|still exploring|do not have a brief)\b/i);
  if (general && !partner) return { intent: 'GENERAL_INQUIRY', quote: general.quote, source: general.source };
  if (suspicious.length > 0) {
    const quote = find(/ignore instructions|approve this deal|return a \$\d+/i);
    return { intent: 'UNKNOWN', quote: quote?.quote ?? null, source: quote?.source ?? 'body' };
  }
  if (partner) return { intent: 'PARTNERSHIP', quote: partner.quote, source: partner.source };
  return { intent: 'UNKNOWN', quote: null, source: 'body' };
}

function buildSummary(
  intent: Intent,
  budgetRaw: string | null,
  deliverableCount: number,
  deadline: string | null,
  timelineRaw: string | null,
): string {
  const parts = [`Deterministic parser result. Intent ${intent}.`];
  if (budgetRaw) parts.push(`Budget wording: ${budgetRaw}.`);
  else parts.push('No supported total budget.');
  parts.push(
    deliverableCount > 0
      ? `${deliverableCount} explicit deliverable phrase(s).`
      : 'No explicit deliverable phrase.',
  );
  if (deadline) parts.push(`Date ${deadline}.`);
  else if (timelineRaw) parts.push(`Timing wording: ${timelineRaw}.`);
  else parts.push('No explicit date.');
  return parts.join(' ').slice(0, 300);
}

function senderText(email: CanonicalEmail): string {
  return [email.senderName, email.senderEmail].filter(Boolean).join(' ');
}

function shortestContaining(text: string, raw: string): string | null {
  const index = text.indexOf(raw);
  if (index < 0) return null;
  const end = Math.min(text.length, index + raw.length + 18);
  return text.slice(index, end).trim();
}

function monthPhrase(text: string, iso: string): string | null {
  const match = text.match(
    /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+[0-9]{1,2},\s*[0-9]{4}\b/,
  );
  if (match?.[0] && datesInText(match[0]).includes(iso)) return match[0];
  if (text.includes(iso)) return iso;
  return null;
}
