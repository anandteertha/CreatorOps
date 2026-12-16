import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const schemaMigrations = sqliteTable('schema_migrations', {
  id: text('id').primaryKey(),
  appliedAt: text('applied_at').notNull(),
});

export const emails = sqliteTable(
  'emails',
  {
    id: text('id').primaryKey(),
    externalMessageId: text('external_message_id'),
    fingerprint: text('fingerprint').notNull(),
    senderName: text('sender_name'),
    senderEmail: text('sender_email').notNull(),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    receivedAt: text('received_at').notNull(),
    status: text('status').notNull(),
    version: integer('version').notNull(),
    processingToken: text('processing_token'),
    processingExpiresAt: text('processing_expires_at'),
    lastErrorCode: text('last_error_code'),
    lastErrorMessage: text('last_error_message'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    fingerprintUnique: uniqueIndex('emails_fingerprint_unique').on(table.fingerprint),
    externalUnique: uniqueIndex('emails_external_unique').on(table.externalMessageId),
    receivedIdx: index('emails_received_idx').on(table.receivedAt, table.id),
  }),
);

export const extractions = sqliteTable('extractions', {
  id: text('id').primaryKey(),
  emailId: text('email_id').notNull(),
  revision: integer('revision').notNull(),
  provider: text('provider').notNull(),
  model: text('model').notNull(),
  schemaVersion: text('schema_version').notNull(),
  promptVersion: text('prompt_version').notNull(),
  extractionJson: text('extraction_json').notNull(),
  processingMs: integer('processing_ms').notNull(),
  createdAt: text('created_at').notNull(),
});

export const opportunities = sqliteTable('opportunities', {
  id: text('id').primaryKey(),
  emailId: text('email_id').notNull().unique(),
  activeExtractionId: text('active_extraction_id').notNull(),
  intent: text('intent').notNull(),
  brandName: text('brand_name'),
  campaignName: text('campaign_name'),
  currency: text('currency'),
  budgetMinMinor: integer('budget_min_minor'),
  budgetMaxMinor: integer('budget_max_minor'),
  budgetRaw: text('budget_raw'),
  deliverablesJson: text('deliverables_json').notNull(),
  platformsJson: text('platforms_json').notNull(),
  timelineJson: text('timeline_json').notNull(),
  contactJson: text('contact_json').notNull(),
  summary: text('summary').notNull(),
  fieldEvidenceJson: text('field_evidence_json').notNull(),
  provenanceJson: text('provenance_json').notNull(),
  missingFieldsJson: text('missing_fields_json').notNull(),
  flagsJson: text('flags_json').notNull(),
  flagDetailsJson: text('flag_details_json').notNull(),
  adjustmentsJson: text('adjustments_json').notNull(),
  priority: text('priority').notNull(),
  priorityScore: integer('priority_score').notNull(),
  priorityReasonsJson: text('priority_reasons_json').notNull(),
  acknowledgedMissingJson: text('acknowledged_missing_json').notNull(),
  conflictsAcknowledged: integer('conflicts_acknowledged').notNull(),
  version: integer('version').notNull(),
  reviewedAt: text('reviewed_at'),
  updatedAt: text('updated_at').notNull(),
});

export const drafts = sqliteTable('drafts', {
  id: text('id').primaryKey(),
  emailId: text('email_id').notNull(),
  opportunityVersion: integer('opportunity_version').notNull(),
  revision: integer('revision').notNull(),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  provider: text('provider').notNull(),
  model: text('model').notNull(),
  stale: integer('stale').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  approvedAt: text('approved_at'),
  approvedBy: text('approved_by'),
  version: integer('version').notNull(),
});

export const processingAttempts = sqliteTable('processing_attempts', {
  id: text('id').primaryKey(),
  emailId: text('email_id').notNull(),
  operation: text('operation').notNull(),
  state: text('state').notNull(),
  startedAt: text('started_at').notNull(),
  finishedAt: text('finished_at'),
  errorCode: text('error_code'),
  retryCount: integer('retry_count').notNull(),
  provider: text('provider').notNull(),
  requestId: text('request_id').notNull(),
});

export const auditEvents = sqliteTable('audit_events', {
  id: text('id').primaryKey(),
  emailId: text('email_id').notNull(),
  eventType: text('event_type').notNull(),
  actor: text('actor').notNull(),
  timestamp: text('timestamp').notNull(),
  metadataJson: text('metadata_json').notNull(),
});
