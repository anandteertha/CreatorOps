import type { EmailStatus } from '@creatorops/contracts';

const TRANSITIONS: Record<EmailStatus, readonly EmailStatus[]> = {
  NEW: ['PROCESSING', 'ARCHIVED'],
  PROCESSING: ['NEEDS_REVIEW', 'FAILED'],
  FAILED: ['PROCESSING'],
  NEEDS_REVIEW: ['REVIEWED', 'ARCHIVED'],
  REVIEWED: ['DRAFT_READY', 'ARCHIVED', 'NEEDS_REVIEW'],
  DRAFT_READY: ['APPROVED', 'REVIEWED', 'NEEDS_REVIEW'],
  APPROVED: ['NEEDS_REVIEW'],
  ARCHIVED: [],
};

export function canTransition(from: EmailStatus, to: EmailStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: EmailStatus, to: EmailStatus): void {
  if (!canTransition(from, to)) {
    throw new Error(`Illegal status transition from ${from} to ${to}`);
  }
}

export function allowedTargets(from: EmailStatus): readonly EmailStatus[] {
  return TRANSITIONS[from];
}
