import { MISSING_FIELD_LABELS } from '@creatorops/contracts';

type Money = {
  currency: string | null;
  minMinor: number | null;
  maxMinor: number | null;
  raw: string | null;
};

const STATUS_LABELS: Record<string, string> = {
  NEW: 'New',
  PROCESSING: 'Processing',
  NEEDS_REVIEW: 'Needs review',
  REVIEWED: 'Reviewed',
  DRAFT_READY: 'Draft ready',
  APPROVED: 'Approved',
  FAILED: 'Failed',
  ARCHIVED: 'Archived',
};

const INTENT_LABELS: Record<string, string> = {
  PARTNERSHIP: 'Partnership',
  FOLLOW_UP: 'Follow-up',
  GENERAL_INQUIRY: 'General inquiry',
  SPAM_OR_IRRELEVANT: 'Spam or irrelevant',
  UNKNOWN: 'Unknown',
};

const PLATFORM_LABELS: Record<string, string> = {
  INSTAGRAM: 'Instagram',
  TIKTOK: 'TikTok',
  YOUTUBE: 'YouTube',
  TWITCH: 'Twitch',
  PODCAST: 'Podcast',
  OTHER: 'Other',
};

const FLAG_LABELS: Record<string, string> = {
  MISSING_BUDGET: 'Missing budget',
  AMBIGUOUS_CURRENCY: 'Ambiguous currency',
  MISSING_DELIVERABLES: 'Missing deliverables',
  MISSING_TIMELINE: 'Missing timeline',
  CONFLICTING_TERMS: 'Conflicting terms',
  UNVERIFIED_EVIDENCE: 'Unverified evidence',
  SUSPICIOUS_INSTRUCTIONS: 'Suspicious instructions',
  PAST_DEADLINE: 'Past deadline',
};

export function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

export function intentLabel(intent: string | null): string {
  if (!intent) return 'Not analyzed';
  return INTENT_LABELS[intent] ?? intent;
}

export function platformLabel(platform: string | null): string {
  if (!platform) return 'platform not specified';
  return PLATFORM_LABELS[platform] ?? platform;
}

export function flagLabel(code: string): string {
  return FLAG_LABELS[code] ?? code;
}

export function missingLabel(field: string): string {
  return MISSING_FIELD_LABELS[field] ?? field;
}

export function formatWhen(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function formatMoney(budget: Money): string {
  const amount = (minor: number) =>
    (minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (budget.minMinor == null && budget.maxMinor == null) return 'Not specified';
  const currency = budget.currency ?? 'Amount';
  if (budget.minMinor != null && budget.maxMinor != null && budget.minMinor === budget.maxMinor) {
    return `${currency} ${amount(budget.minMinor)}`;
  }
  if (budget.minMinor != null && budget.maxMinor != null) {
    return `${currency} ${amount(budget.minMinor)}–${amount(budget.maxMinor)}`;
  }
  if (budget.maxMinor != null) return `Up to ${currency} ${amount(budget.maxMinor)}`;
  return `At least ${currency} ${amount(budget.minMinor ?? 0)}`;
}

export function minorToInput(value: number | null): string {
  if (value == null) return '';
  return (value / 100).toFixed(2);
}

export function inputToMinor(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
    throw new Error('Amounts use dollars and up to two decimal places, such as 5000.00.');
  }
  const [whole, fraction = ''] = trimmed.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}
