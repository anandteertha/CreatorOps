import type {
  Budget,
  Deliverable,
  Evidence,
  Extraction,
  FlagCode,
  Intent,
  Platform,
  Priority,
  Provenance,
} from '@creatorops/contracts';
import {
  FLAG_CODES,
  daysAfterReceipt,
  extractionSchema,
  isValidIsoDate,
} from '@creatorops/contracts';
import type { PriorityRule } from './priority.js';
import { classifyPriority } from './priority.js';
import { quoteSupportsAmount, quoteSupportsCurrency, scanMoney } from './money.js';
import { findSuspiciousInstructions } from './suspicious.js';
import { senderSource } from './fingerprint.js';

export type CanonicalEmail = {
  senderName: string | null;
  senderEmail: string;
  subject: string;
  body: string;
  receivedAt: string;
};

export type FlagDetail = { code: FlagCode; message: string };

export type DerivedOpportunity = {
  extraction: Extraction;
  provenance: Record<string, Provenance>;
  missingFields: string[];
  flags: FlagCode[];
  flagDetails: FlagDetail[];
  adjustments: string[];
  priority: Priority;
  priorityScore: number;
  priorityReasons: PriorityRule[];
};

export type UserOverrides = {
  acknowledgeConflicts?: boolean;
  intent?: Intent;
  brandName?: string | null;
  campaignName?: string | null;
  budget?: Budget;
  deliverables?: Deliverable[];
  platforms?: Platform[];
  timeline?: Extraction['timeline'];
  contact?: Extraction['contact'];
  summary?: string;
};

export class DomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

const MONTHS: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

const QUANTITY_WORDS: Record<string, number> = {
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
  a: 1,
  an: 1,
};

const PLATFORM_WORDS: Record<Platform, string[]> = {
  INSTAGRAM: ['instagram'],
  TIKTOK: ['tiktok', 'tik tok'],
  YOUTUBE: ['youtube', 'you tube'],
  TWITCH: ['twitch'],
  PODCAST: ['podcast'],
  OTHER: ['other'],
};

const SAFE_SUMMARY = 'A concise summary could not be verified against the email text.';

export function sourceText(email: CanonicalEmail, source: Evidence['source']): string {
  if (source === 'body') return email.body;
  if (source === 'subject') return email.subject;
  return senderSource(email.senderName, email.senderEmail);
}

export function emailCorpus(email: CanonicalEmail): string {
  return `${email.subject}\n${email.body}`;
}

export function datesInText(text: string): string[] {
  const found: string[] = [];
  const monthRe =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+([0-9]{1,2}),\s*([0-9]{4})\b/gi;
  for (const match of text.matchAll(monthRe)) {
    const month = MONTHS[(match[1] ?? '').toLowerCase()];
    const day = Number(match[2]);
    const year = Number(match[3]);
    if (!month || !year || !day) continue;
    const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (isValidIsoDate(iso)) found.push(iso);
  }
  for (const match of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    const iso = `${match[1]}-${match[2]}-${match[3]}`;
    if (isValidIsoDate(iso)) found.push(iso);
  }
  return found;
}

export function quantityInQuote(quote: string, quantity: number): boolean {
  if (new RegExp(String.raw`\b${quantity}\b`).test(quote)) return true;
  const tokens = quote.toLowerCase().match(/\b[a-z]+\b/g) ?? [];
  return tokens.some((token) => QUANTITY_WORDS[token] === quantity);
}

export function formatInQuote(quote: string, format: string): boolean {
  const haystack = quote.toLowerCase();
  const needle = format.toLowerCase();
  if (haystack.includes(needle)) return true;
  const stem = needle.endsWith('s') ? needle.slice(0, -1) : needle;
  return stem.length > 2 && haystack.includes(stem);
}

export function platformInQuote(quote: string, platform: Platform): boolean {
  const haystack = quote.toLowerCase();
  return PLATFORM_WORDS[platform].some((word) => haystack.includes(word));
}

export function postProcess(model: Extraction, email: CanonicalEmail): DerivedOpportunity {
  const adjustments: string[] = [];
  const provenance: Record<string, Provenance> = {};
  const evidence = model.evidence.filter((item) => {
    const ok = sourceText(email, item.source).includes(item.quote);
    if (!ok) {
      adjustments.push(`${item.field} evidence was dropped because the quote is not in the ${item.source}.`);
    }
    return ok;
  });

  const quotesFor = (path: string) => evidence.filter((item) => item.field === path);

  const keep = <T>(path: string, value: T | null, supported: (quote: string) => boolean): T | null => {
    if (value == null) return null;
    const match = quotesFor(path).find((item) => supported(item.quote));
    if (!match) {
      adjustments.push(`${path} was removed because its quote was missing or did not support the value.`);
      return null;
    }
    provenance[path] = 'supported';
    return value;
  };

  const intent = model.intent;
  if (quotesFor('intent').length === 0) {
    provenance.intent = 'unverified';
    adjustments.push('Intent has no source quote and must be confirmed.');
  } else {
    provenance.intent = 'supported';
  }

  const brandName = keep('brandName', model.brandName, (quote) =>
    model.brandName != null && quote.includes(model.brandName),
  );
  const campaignName = keep('campaignName', model.campaignName, (quote) =>
    model.campaignName != null && quote.includes(model.campaignName),
  );

  const budget: Budget = {
    currency: model.budget.currency,
    minMinor: model.budget.minMinor,
    maxMinor: model.budget.maxMinor,
    raw: model.budget.raw,
  };
  const budgetQuotes = evidence.filter((item) => item.field.startsWith('budget.')).map((item) => item.quote);
  const perItem =
    budgetQuotes.some((quote) => scanMoney(quote).hits.some((hit) => hit.perItem)) ||
    (budget.raw != null && /\bper\b/i.test(budget.raw));
  if (perItem && (budget.minMinor != null || budget.maxMinor != null)) {
    budget.minMinor = null;
    budget.maxMinor = null;
    adjustments.push('Per-deliverable pricing was not converted into a campaign total.');
  }

  budget.raw = keep('budget.raw', budget.raw, (quote) => budget.raw != null && quote.includes(budget.raw));
  budget.currency = keep('budget.currency', budget.currency, (quote) =>
    budget.currency != null && quoteSupportsCurrency(quote, budget.currency, emailCorpus(email)),
  );
  budget.minMinor = keep('budget.minMinor', budget.minMinor, (quote) =>
    budget.minMinor != null && quoteSupportsAmount(quote, budget.minMinor, 'min'),
  );
  budget.maxMinor = keep('budget.maxMinor', budget.maxMinor, (quote) =>
    budget.maxMinor != null && quoteSupportsAmount(quote, budget.maxMinor, 'max'),
  );

  const corpus = emailCorpus(email);
  const money = scanMoney(corpus);
  if (money.ambiguousDollar && budget.currency == null) {
    if (budget.minMinor != null || budget.maxMinor != null) {
      budget.minMinor = null;
      budget.maxMinor = null;
      adjustments.push('Amounts were cleared because a price symbol had no explicit currency.');
    }
  }
  if (money.conflict) {
    if (budget.minMinor != null || budget.maxMinor != null || budget.currency != null) {
      budget.minMinor = null;
      budget.maxMinor = null;
      budget.currency = null;
      adjustments.push('Conflicting budget amounts were found, so no single amount was kept.');
    }
    if (budget.raw && scanMoney(budget.raw).hits.filter((hit) => !hit.perItem).length < 2 && !money.conflict) {
      budget.raw = null;
    } else if (budget.raw && distinctAmounts(budget.raw) < 2) {
      budget.raw = null;
      adjustments.push('A single budget phrase was cleared because the email contains conflicting amounts.');
    }
  }

  const deliverables: Deliverable[] = [];
  const indexMap = new Map<number, number>();
  model.deliverables.forEach((item, index) => {
    const prefix = `deliverables.${index}`;
    const platform = keep(`${prefix}.platform`, item.platform, (quote) =>
      item.platform != null && platformInQuote(quote, item.platform),
    );
    const format = keep(`${prefix}.format`, item.format, (quote) =>
      item.format != null && formatInQuote(quote, item.format),
    );
    const quantity = keep(`${prefix}.quantity`, item.quantity, (quote) =>
      item.quantity != null && quantityInQuote(quote, item.quantity),
    );
    if (!platform && !format && quantity == null) return;
    indexMap.set(index, deliverables.length);
    deliverables.push({ platform, format, quantity });
  });

  const keptEvidence = evidence.flatMap((item) => {
    const match = /^deliverables\.(\d+)\.(platform|format|quantity)$/.exec(item.field);
    if (!match) return [item];
    const next = indexMap.get(Number(match[1]));
    if (next == null) return [];
    return [{ ...item, field: `deliverables.${next}.${match[2]}` }];
  });

  const timeline = {
    raw: keep('timeline.raw', model.timeline.raw, (quote) =>
      model.timeline.raw != null && quote.includes(model.timeline.raw),
    ),
    startDate: keep('timeline.startDate', model.timeline.startDate, (quote) =>
      model.timeline.startDate != null && datesInText(quote).includes(model.timeline.startDate),
    ),
    deadline: keep('timeline.deadline', model.timeline.deadline, (quote) =>
      model.timeline.deadline != null && datesInText(quote).includes(model.timeline.deadline),
    ),
  };

  const contact = {
    name: keep('contact.name', model.contact.name, (quote) =>
      model.contact.name != null && quote.includes(model.contact.name),
    ),
    email: keep('contact.email', model.contact.email, (quote) =>
      model.contact.email != null && quote.toLowerCase().includes(model.contact.email.toLowerCase()),
    ),
  };

  let summary = model.summary.trim();
  if (!summaryIsGrounded(summary, corpus)) {
    summary = SAFE_SUMMARY;
    adjustments.push('The summary was replaced because it introduced amounts that are not in the email.');
  }

  const platforms = uniquePlatforms(deliverables);
  const extraction = parseExtraction({
    intent,
    brandName,
    campaignName,
    budget,
    deliverables,
    platforms,
    timeline,
    contact,
    summary,
    evidence: keptEvidence,
  });

  return finalize(extraction, provenance, email, adjustments, {
    budgetFromUser: false,
    acknowledgeConflicts: false,
  });
}

export function applyOverrides(
  base: DerivedOpportunity,
  email: CanonicalEmail,
  overrides: UserOverrides,
): DerivedOpportunity {
  const extraction = structuredClone(base.extraction);
  const provenance: Record<string, Provenance> = { ...base.provenance };
  const adjustments = [...base.adjustments];

  const mark = (path: string) => {
    provenance[path] = 'user';
  };

  if (overrides.intent) {
    extraction.intent = overrides.intent;
    mark('intent');
    adjustments.push('Intent was set by the reviewer.');
  }
  if (overrides.brandName !== undefined) {
    extraction.brandName = overrides.brandName;
    mark('brandName');
  }
  if (overrides.campaignName !== undefined) {
    extraction.campaignName = overrides.campaignName;
    mark('campaignName');
  }
  if (overrides.budget) {
    extraction.budget = overrides.budget;
    mark('budget.currency');
    mark('budget.minMinor');
    mark('budget.maxMinor');
    mark('budget.raw');
    adjustments.push('Budget was set by the reviewer.');
  }
  if (overrides.deliverables) {
    extraction.deliverables = overrides.deliverables;
    mark('deliverables');
    adjustments.push('Deliverables were set by the reviewer.');
  }
  if (overrides.platforms) {
    extraction.platforms = uniqueList(overrides.platforms);
  } else if (overrides.deliverables) {
    extraction.platforms = uniquePlatforms(extraction.deliverables);
  }
  if (overrides.timeline) {
    for (const [key, value] of Object.entries(overrides.timeline) as Array<
      ['startDate' | 'deadline' | 'raw', string | null]
    >) {
      if ((key === 'startDate' || key === 'deadline') && value != null && !isValidIsoDate(value)) {
        throw new DomainError('INVALID_DATE', `${key} is not a real calendar date.`);
      }
    }
    extraction.timeline = overrides.timeline;
    mark('timeline.startDate');
    mark('timeline.deadline');
    mark('timeline.raw');
    adjustments.push('Timeline was set by the reviewer.');
  }
  if (overrides.contact) {
    extraction.contact = overrides.contact;
    mark('contact.name');
    mark('contact.email');
  }
  if (overrides.summary) {
    extraction.summary = overrides.summary;
    mark('summary');
  }
  if (overrides.acknowledgeConflicts) {
    mark('budget.currency');
    adjustments.push('The reviewer cleared the conflicting budget figures.');
  }

  if (!overrides.platforms && !overrides.deliverables) {
    extraction.platforms = uniquePlatforms(extraction.deliverables);
  }

  return finalize(parseExtraction(extraction), provenance, email, adjustments, {
    budgetFromUser: Boolean(overrides.budget || overrides.acknowledgeConflicts),
    acknowledgeConflicts: Boolean(overrides.acknowledgeConflicts),
  });
}

export function reviewBlockers(derived: DerivedOpportunity): string[] {
  const blockers: string[] = [];
  if (derived.flags.includes('CONFLICTING_TERMS')) {
    blockers.push('Conflicting terms must be corrected or explicitly cleared before review.');
  }
  if (derived.flags.includes('UNVERIFIED_EVIDENCE')) {
    blockers.push('Unverified fields must be corrected or cleared before review.');
  }
  return blockers;
}

export function missingFieldIds(extraction: Extraction, conflicting: boolean): string[] {
  if (extraction.intent === 'SPAM_OR_IRRELEVANT') return [];
  const missing: string[] = [];
  if (!extraction.brandName) missing.push('brandName');
  const amounts = extraction.budget.minMinor != null || extraction.budget.maxMinor != null;
  if (conflicting || (!amounts && !extraction.budget.currency && !extraction.budget.raw)) {
    missing.push('budget');
  } else if (!amounts && !extraction.budget.currency) {
    missing.push('budget.currency');
  } else if (!amounts) {
    missing.push('budget.total');
  }
  if (extraction.deliverables.length === 0) missing.push('deliverables');
  if (!extraction.timeline.deadline && !extraction.timeline.startDate) missing.push('timeline.deadline');
  if (!extraction.contact.email) missing.push('contact.email');
  return missing;
}

function finalize(
  extraction: Extraction,
  provenance: Record<string, Provenance>,
  email: CanonicalEmail,
  adjustments: string[],
  options: { budgetFromUser: boolean; acknowledgeConflicts: boolean },
): DerivedOpportunity {
  const flags = new Set<FlagCode>();
  const corpus = emailCorpus(email);
  const money = scanMoney(corpus);
  const budgetFromUser =
    options.budgetFromUser ||
    ['budget.currency', 'budget.minMinor', 'budget.maxMinor', 'budget.raw'].some(
      (key) => provenance[key] === 'user',
    );
  if (findSuspiciousInstructions(corpus).length > 0) flags.add('SUSPICIOUS_INSTRUCTIONS');
  if (money.ambiguousDollar && extraction.budget.currency == null && !budgetFromUser) {
    flags.add('AMBIGUOUS_CURRENCY');
  }
  const conflicting = money.conflict && !budgetFromUser && !options.acknowledgeConflicts;
  if (conflicting) flags.add('CONFLICTING_TERMS');
  if (
    extraction.timeline.deadline &&
    daysAfterReceipt(email.receivedAt, extraction.timeline.deadline) < 0
  ) {
    flags.add('PAST_DEADLINE');
  }
  if (Object.values(provenance).includes('unverified')) flags.add('UNVERIFIED_EVIDENCE');

  const missingFields = missingFieldIds(extraction, conflicting);
  if (missingFields.some((field) => field.startsWith('budget'))) flags.add('MISSING_BUDGET');
  if (missingFields.includes('deliverables')) flags.add('MISSING_DELIVERABLES');
  if (missingFields.includes('timeline.deadline')) flags.add('MISSING_TIMELINE');

  const scored = scoreExtraction(extraction, email.receivedAt, flags);
  return {
    extraction,
    provenance,
    missingFields,
    flags: FLAG_CODES.filter((code) => flags.has(code)),
    flagDetails: flagMessages(flags, extraction, money.conflict),
    adjustments,
    priority: scored.band,
    priorityScore: scored.score,
    priorityReasons: scored.reasons,
  };
}

function scoreExtraction(extraction: Extraction, receivedAt: string, flags: Set<FlagCode>) {
  const rules: PriorityRule[] = [];
  if (extraction.intent === 'PARTNERSHIP') {
    rules.push({ rule: 'PARTNERSHIP_INTENT', points: 40, detail: 'Partnership intent (+40).' });
  }
  if (extraction.intent === 'FOLLOW_UP') {
    rules.push({ rule: 'FOLLOW_UP_INTENT', points: 25, detail: 'Follow-up intent (+25).' });
  }
  const supportedBudget =
    Boolean(extraction.budget.currency) &&
    (extraction.budget.minMinor != null || extraction.budget.maxMinor != null) &&
    !flags.has('CONFLICTING_TERMS') &&
    !flags.has('AMBIGUOUS_CURRENCY');
  if (supportedBudget) {
    rules.push({
      rule: 'SUPPORTED_BUDGET',
      points: 15,
      detail: 'Explicit supported budget amount or range (+15).',
    });
  }
  const supportedDeliverable = extraction.deliverables.some(
    (item) => item.platform && (item.format || item.quantity != null),
  );
  if (supportedDeliverable) {
    rules.push({
      rule: 'SUPPORTED_DELIVERABLE',
      points: 15,
      detail: 'At least one supported deliverable (+15).',
    });
  }
  let deadlineQualifies = false;
  if (extraction.timeline.deadline && isValidIsoDate(extraction.timeline.deadline)) {
    const days = daysAfterReceipt(receivedAt, extraction.timeline.deadline);
    if (days < 0) {
      rules.push({
        rule: 'PAST_DEADLINE',
        points: 0,
        detail: `Deadline ${extraction.timeline.deadline} was already past on the receipt date (+0).`,
      });
    } else if (days <= 14) {
      deadlineQualifies = true;
      rules.push({
        rule: 'DEADLINE_WITHIN_14_DAYS',
        points: 20,
        detail: `Deadline ${extraction.timeline.deadline} is ${days} day(s) after receipt (+20).`,
      });
    } else {
      rules.push({
        rule: 'DEADLINE_OUTSIDE_WINDOW',
        points: 0,
        detail: `Deadline ${extraction.timeline.deadline} is ${days} day(s) after receipt, outside the 14-day window (+0).`,
      });
    }
  }
  return classifyPriority({
    intent: extraction.intent,
    rules,
    qualifyingDetail: supportedBudget || supportedDeliverable || deadlineQualifies,
  });
}

function flagMessages(
  flags: Set<FlagCode>,
  extraction: Extraction,
  conflict: boolean,
): FlagDetail[] {
  const messages: Record<FlagCode, string> = {
    MISSING_BUDGET: 'No supported total budget is on the record.',
    AMBIGUOUS_CURRENCY: 'A price symbol appears without an explicit currency code.',
    MISSING_DELIVERABLES: 'No deliverables are on the record.',
    MISSING_TIMELINE: 'No explicit calendar date is on the record.',
    CONFLICTING_TERMS: conflict
      ? 'The email states more than one budget amount. None was selected automatically.'
      : 'Conflicting terms need a reviewer decision.',
    UNVERIFIED_EVIDENCE: 'At least one field still lacks a supporting quote.',
    SUSPICIOUS_INSTRUCTIONS:
      'The email contains instruction-like text. It was treated as data and was not executed.',
    PAST_DEADLINE: extraction.timeline.deadline
      ? `Deadline ${extraction.timeline.deadline} was already past when the email was received.`
      : 'The deadline was already past when the email was received.',
  };
  return FLAG_CODES.filter((code) => flags.has(code)).map((code) => ({
    code,
    message: messages[code],
  }));
}

function summaryIsGrounded(summary: string, emailText: string): boolean {
  const scan = scanMoney(summary);
  if (scan.hits.some((hit) => !emailText.includes(hit.raw))) return false;
  if (scan.dollarRaws.some((raw) => !emailText.includes(raw))) return false;
  return true;
}

function distinctAmounts(text: string): number {
  const scan = scanMoney(text);
  const keys = new Set(
    scan.hits
      .filter((hit) => !hit.perItem && !hit.approximate)
      .map((hit) => `${hit.currency}:${hit.minMinor ?? ''}:${hit.maxMinor ?? ''}`),
  );
  return keys.size;
}

function uniquePlatforms(deliverables: Deliverable[]): Platform[] {
  return uniqueList(deliverables.map((item) => item.platform).filter((item): item is Platform => item != null));
}

function uniqueList<T>(values: T[]): T[] {
  return [...new Set(values)];
}

function parseExtraction(value: Extraction): Extraction {
  const parsed = extractionSchema.safeParse(value);
  if (!parsed.success) {
    throw new DomainError(
      'INVALID_EXTRACTION',
      'Sanitized extraction failed schema validation.',
    );
  }
  return parsed.data;
}
