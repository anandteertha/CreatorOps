export const SCHEMA_VERSION = '1.0.0';
export const EXTRACTION_PROMPT_VERSION = 'extraction-v1';
export const DRAFT_PROMPT_VERSION = 'draft-v1';

export const EMAIL_STATUSES = [
  'NEW',
  'PROCESSING',
  'NEEDS_REVIEW',
  'REVIEWED',
  'DRAFT_READY',
  'APPROVED',
  'FAILED',
  'ARCHIVED',
] as const;

export type EmailStatus = (typeof EMAIL_STATUSES)[number];

export const INTENTS = [
  'PARTNERSHIP',
  'FOLLOW_UP',
  'GENERAL_INQUIRY',
  'SPAM_OR_IRRELEVANT',
  'UNKNOWN',
] as const;

export type Intent = (typeof INTENTS)[number];

export const PLATFORMS = [
  'INSTAGRAM',
  'TIKTOK',
  'YOUTUBE',
  'TWITCH',
  'PODCAST',
  'OTHER',
] as const;

export type Platform = (typeof PLATFORMS)[number];

export const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'INR'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const FLAG_CODES = [
  'MISSING_BUDGET',
  'AMBIGUOUS_CURRENCY',
  'MISSING_DELIVERABLES',
  'MISSING_TIMELINE',
  'CONFLICTING_TERMS',
  'UNVERIFIED_EVIDENCE',
  'SUSPICIOUS_INSTRUCTIONS',
  'PAST_DEADLINE',
] as const;

export type FlagCode = (typeof FLAG_CODES)[number];

export const EVIDENCE_SOURCES = ['subject', 'body', 'sender'] as const;
export type EvidenceSource = (typeof EVIDENCE_SOURCES)[number];

export const PROVENANCE_LABELS = {
  supported: 'Supported',
  unverified: 'Needs review',
  user: 'User corrected',
} as const;

export type Provenance = keyof typeof PROVENANCE_LABELS;

/** Maximum campaign amount stored: 10,000,000.00 in minor units. */
export const MAX_MINOR_UNITS = 1_000_000_000;
