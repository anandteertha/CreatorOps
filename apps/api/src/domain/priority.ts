import type { Intent, Priority } from '@creatorops/contracts';

export type PriorityRule = {
  rule: string;
  points: number;
  detail: string;
};

export type PriorityResult = {
  score: number;
  band: Priority;
  reasons: PriorityRule[];
};

export function clampScore(score: number): number {
  return Math.max(0, Math.min(100, score));
}

export function bandForScore(score: number): Priority {
  const clamped = clampScore(score);
  if (clamped >= 70) return 'HIGH';
  if (clamped >= 40) return 'MEDIUM';
  return 'LOW';
}

/**
 * Maps fired rules to a band. Spam is forced LOW. Unknown and general inquiries
 * cannot exceed MEDIUM, and they default LOW when nothing else qualified.
 * Callers can pass extra rules in tests to hit scores the product rules never sum to.
 */
export function classifyPriority(input: {
  intent: Intent;
  rules: PriorityRule[];
  qualifyingDetail: boolean;
}): PriorityResult {
  const reasons = input.rules.map((rule) => ({ ...rule }));
  let score = clampScore(reasons.reduce((sum, rule) => sum + rule.points, 0));

  if (input.intent === 'SPAM_OR_IRRELEVANT') {
    reasons.push({
      rule: 'SPAM_FORCE_LOW',
      points: 0,
      detail: 'Irrelevant or spam messages are forced to LOW regardless of other points.',
    });
    return { score, band: 'LOW', reasons };
  }

  if (input.intent === 'UNKNOWN' || input.intent === 'GENERAL_INQUIRY') {
    if (!input.qualifyingDetail) {
      reasons.push({
        rule: 'UNKNOWN_DEFAULT_LOW',
        points: 0,
        detail: 'Unknown or general inquiries with no supported budget, deliverable, or near deadline default to LOW.',
      });
      return { score, band: 'LOW', reasons };
    }
    if (score > 69) {
      reasons.push({
        rule: 'UNKNOWN_CAP_MEDIUM',
        points: 69 - score,
        detail: 'Unknown or general intent is capped at MEDIUM (69).',
      });
      score = 69;
    }
  }

  return { score, band: bandForScore(score), reasons };
}
