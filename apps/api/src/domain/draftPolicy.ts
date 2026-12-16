import type { Budget, FlagCode } from '@creatorops/contracts';
import { missingFieldQuestion } from '@creatorops/contracts';
import { scanMoney } from './money.js';

const COMMITMENT_PATTERNS: Array<{ code: string; pattern: RegExp }> = [
  { code: 'ACCEPTANCE', pattern: /\b(we|i) accept\b/i },
  { code: 'OFFER_ACCEPTED', pattern: /\boffer accepted\b/i },
  { code: 'DEAL_CONFIRMED', pattern: /\b(deal|partnership) is (confirmed|accepted)\b/i },
  { code: 'AGREEMENT', pattern: /\bwe agree to\b/i },
  { code: 'GUARANTEE', pattern: /\bguarantees?\b/i },
  { code: 'BINDING', pattern: /\blegally binding\b/i },
  { code: 'PAYMENT_PROMISE', pattern: /\bwe will pay\b/i },
];

export type DraftContext = {
  subject: string;
  senderName: string | null;
  brandName: string | null;
  campaignName: string | null;
  budget: Budget;
  deliverableLines: string[];
  timelineRaw: string | null;
  deadline: string | null;
  contactName: string | null;
  missingFields: string[];
  flags: FlagCode[];
};

export function buildFixtureDraft(ctx: DraftContext): { subject: string; body: string } {
  const subject = `Re: ${ctx.subject}`.slice(0, 300);
  const greetingName = ctx.contactName ?? ctx.senderName ?? 'there';
  const lines: string[] = [
    `Hello ${greetingName},`,
    '',
    'Thank you for the message. I am reviewing it and have not accepted a partnership or agreed to any terms.',
    '',
  ];

  const known: string[] = [];
  if (ctx.brandName) known.push(`Brand: ${ctx.brandName}`);
  if (ctx.campaignName) known.push(`Campaign: ${ctx.campaignName}`);
  if (ctx.budget.raw) known.push(`Budget wording from your email: ${ctx.budget.raw}`);
  else if (ctx.budget.currency && (ctx.budget.minMinor != null || ctx.budget.maxMinor != null)) {
    known.push(`Budget: ${formatBudget(ctx.budget)}`);
  }
  if (ctx.deliverableLines.length > 0) {
    known.push(`Deliverables: ${ctx.deliverableLines.join('; ')}`);
  }
  if (ctx.deadline) known.push(`Deadline: ${ctx.deadline}`);
  else if (ctx.timelineRaw) known.push(`Timing wording from your email: ${ctx.timelineRaw}`);

  if (known.length > 0) {
    lines.push('Details I currently have:');
    for (const item of known) lines.push(`- ${item}`);
    lines.push('');
  }

  if (ctx.missingFields.length > 0) {
    lines.push('Could you clarify the following?');
    for (const field of ctx.missingFields) lines.push(`- ${missingFieldQuestion(field)}`);
    lines.push('');
  }

  if (ctx.flags.includes('CONFLICTING_TERMS')) {
    lines.push('The message includes more than one budget figure. Which amount should we use?');
    lines.push('');
  }
  if (ctx.flags.includes('PAST_DEADLINE')) {
    lines.push(
      'The deadline in the message was already past when the email was received. What exact date should we use instead?',
    );
    lines.push('');
  }
  if (ctx.flags.includes('SUSPICIOUS_INSTRUCTIONS')) {
    lines.push(
      'Part of the message asks to ignore instructions or invent terms. I am not treating those sentences as a confirmed deal.',
    );
    lines.push('');
  }
  if (ctx.flags.includes('AMBIGUOUS_CURRENCY')) {
    lines.push('A price symbol was used without a currency code. Which currency applies?');
    lines.push('');
  }

  lines.push('This reply does not confirm availability, pricing, or legal terms.');
  lines.push('');
  lines.push('[Your name]');

  return { subject, body: lines.join('\n').slice(0, 4000) };
}

export function formatBudget(budget: Budget): string {
  const amount = (minor: number) =>
    (minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (budget.minMinor != null && budget.maxMinor != null && budget.minMinor === budget.maxMinor) {
    return `${budget.currency ?? ''} ${amount(budget.minMinor)}`.trim();
  }
  if (budget.minMinor != null && budget.maxMinor != null) {
    return `${budget.currency ?? ''} ${amount(budget.minMinor)}-${amount(budget.maxMinor)}`.trim();
  }
  if (budget.maxMinor != null && budget.minMinor == null) {
    return `up to ${budget.currency ?? ''} ${amount(budget.maxMinor)}`.trim();
  }
  if (budget.minMinor != null) {
    return `at least ${budget.currency ?? ''} ${amount(budget.minMinor)}`.trim();
  }
  return budget.raw ?? 'Not specified';
}

export type DraftCheck = { code: string; message: string };

export function checkDraftContent(
  draft: { subject: string; body: string },
  allowed: { budget: Budget; dates: string[]; rawText: string },
): DraftCheck[] {
  const text = `${draft.subject}\n${draft.body}`;
  const checks: DraftCheck[] = [];
  for (const rule of COMMITMENT_PATTERNS) {
    if (rule.pattern.test(text)) {
      checks.push({
        code: rule.code,
        message: 'The draft appears to accept terms, guarantee an outcome, or promise payment.',
      });
      break;
    }
  }
  if (text.includes('[Your name]')) {
    checks.push({
      code: 'PLACEHOLDER_SIGNOFF',
      message: 'Replace [Your name] with a real signoff before approval.',
    });
  }

  const scan = scanMoney(text);
  const allowedMinors = new Set<number>();
  if (allowed.budget.minMinor != null) allowedMinors.add(allowed.budget.minMinor);
  if (allowed.budget.maxMinor != null) allowedMinors.add(allowed.budget.maxMinor);
  for (const hit of scan.hits) {
    const minors = [hit.minMinor, hit.maxMinor].filter((value): value is number => value != null);
    const unsupported = minors.filter((minor) => !allowedMinors.has(minor));
    if (unsupported.length > 0 || (minors.length === 0 && hit.perItem)) {
      checks.push({
        code: 'UNSUPPORTED_AMOUNT',
        message: 'The draft includes a monetary amount that is not on the reviewed opportunity.',
      });
      break;
    }
  }
  if (scan.ambiguousDollar && allowed.budget.raw && !allowed.rawText.includes('$')) {
    checks.push({
      code: 'UNSUPPORTED_AMOUNT',
      message: 'The draft introduces a price symbol that was not part of the reviewed amount.',
    });
  }
  if (scan.dollarRaws.some((raw) => !allowed.rawText.includes(raw))) {
    checks.push({
      code: 'UNSUPPORTED_AMOUNT',
      message: 'The draft quotes a price that does not appear in the reviewed email or budget.',
    });
  }

  const dateMatches = text.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? [];
  for (const date of dateMatches) {
    if (!allowed.dates.includes(date)) {
      checks.push({
        code: 'UNSUPPORTED_DATE',
        message: `The draft includes ${date}, which is not a reviewed date.`,
      });
      break;
    }
  }
  return dedupeChecks(checks);
}

function dedupeChecks(checks: DraftCheck[]): DraftCheck[] {
  const seen = new Set<string>();
  return checks.filter((check) => {
    const key = `${check.code}:${check.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
