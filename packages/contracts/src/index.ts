export * from './constants.js';
export * from './dates.js';
export * from './extraction.js';
export * from './email.js';
export * from './workflow.js';

export const MISSING_FIELD_LABELS: Record<string, string> = {
  brandName: 'Brand',
  budget: 'Budget',
  'budget.currency': 'Budget currency',
  'budget.total': 'Total budget',
  deliverables: 'Deliverables',
  'timeline.deadline': 'Exact deadline',
  'contact.email': 'Contact email',
};

export function missingFieldQuestion(field: string): string {
  switch (field) {
    case 'brandName':
      return 'Which brand is this inquiry for?';
    case 'budget':
      return 'What is the total budget, and which currency applies?';
    case 'budget.currency':
      return 'Which currency should we use for the amount mentioned in the email?';
    case 'budget.total':
      return 'Is the amount a campaign total or a rate per deliverable, and what quantity should we use?';
    case 'deliverables':
      return 'Which deliverables, platforms, and quantities do you need?';
    case 'timeline.deadline':
      return 'What exact deadline should we use (YYYY-MM-DD)?';
    case 'contact.email':
      return 'What email address should we use for follow-up?';
    default:
      return `Could you clarify ${field}?`;
  }
}
