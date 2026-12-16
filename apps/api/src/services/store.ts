import { randomUUID } from 'node:crypto';
import type {
  EmailStatus,
  Evidence,
  Extraction,
  FlagCode,
  Intent,
  Platform,
  Priority,
  Provenance,
} from '@creatorops/contracts';
import { extractionSchema } from '@creatorops/contracts';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import type { AppDatabase } from '../db/client.js';
import {
  auditEvents,
  drafts,
  emails,
  extractions,
  opportunities,
  processingAttempts,
} from '../db/schema.js';
import type { DerivedOpportunity, FlagDetail } from '../domain/postProcess.js';
import type { PriorityRule } from '../domain/priority.js';
import { ApiError } from './errors.js';

export type Log = {
  info: (obj: Record<string, unknown>, msg: string) => void;
  warn: (obj: Record<string, unknown>, msg: string) => void;
  error: (obj: Record<string, unknown>, msg: string) => void;
};

export const noopLog: Log = {
  info() {},
  warn() {},
  error() {},
};

export type AppContext = {
  database: AppDatabase;
  config: AppConfig;
  log: Log;
};

export function nowIso(): string {
  return new Date().toISOString();
}

export function newId(): string {
  return randomUUID();
}

export type EmailRecord = typeof emails.$inferSelect;
export type OpportunityRecord = typeof opportunities.$inferSelect;
export type DraftRecord = typeof drafts.$inferSelect;
export type ExtractionRecord = typeof extractions.$inferSelect;

type Tx = Parameters<Parameters<AppDatabase['db']['transaction']>[0]>[0];

export function loadEmail(database: AppDatabase, id: string): EmailRecord | undefined {
  return database.db.select().from(emails).where(eq(emails.id, id)).get();
}

export function requireEmail(database: AppDatabase, id: string): EmailRecord {
  const email = loadEmail(database, id);
  if (!email) throw new ApiError(404, 'NOT_FOUND', 'Email not found.');
  return email;
}

export function loadOpportunity(database: AppDatabase, emailId: string): OpportunityRecord | undefined {
  return database.db.select().from(opportunities).where(eq(opportunities.emailId, emailId)).get();
}

export function loadLatestExtraction(database: AppDatabase, emailId: string): ExtractionRecord | undefined {
  return database.db
    .select()
    .from(extractions)
    .where(eq(extractions.emailId, emailId))
    .orderBy(desc(extractions.revision))
    .get();
}

export function nextExtractionRevision(database: AppDatabase, emailId: string): number {
  const row = database.db
    .select({ revision: sql<number>`coalesce(max(${extractions.revision}), 0)` })
    .from(extractions)
    .where(eq(extractions.emailId, emailId))
    .get();
  return Number(row?.revision ?? 0) + 1;
}

export function nextDraftRevision(database: AppDatabase, emailId: string): number {
  const row = database.db
    .select({ revision: sql<number>`coalesce(max(${drafts.revision}), 0)` })
    .from(drafts)
    .where(eq(drafts.emailId, emailId))
    .get();
  return Number(row?.revision ?? 0) + 1;
}

export function loadLatestDraft(database: AppDatabase, emailId: string): DraftRecord | undefined {
  return database.db.select().from(drafts).where(eq(drafts.emailId, emailId)).orderBy(desc(drafts.revision)).get();
}

export function loadDraft(database: AppDatabase, id: string): DraftRecord | undefined {
  return database.db.select().from(drafts).where(eq(drafts.id, id)).get();
}

export function loadApprovedSnapshot(database: AppDatabase, emailId: string): DraftRecord | undefined {
  return database.db
    .select()
    .from(drafts)
    .where(and(eq(drafts.emailId, emailId), sql`${drafts.approvedAt} is not null`))
    .orderBy(desc(drafts.approvedAt))
    .get();
}

export function writeAudit(
  database: AppDatabase,
  emailId: string,
  eventType: string,
  actor: string,
  metadata: Record<string, unknown>,
  timestamp = nowIso(),
): void {
  database.db.insert(auditEvents).values({
    id: newId(),
    emailId,
    eventType,
    actor,
    timestamp,
    metadataJson: JSON.stringify(metadata),
  }).run();
}

export function writeAuditTx(
  tx: Tx,
  emailId: string,
  eventType: string,
  actor: string,
  metadata: Record<string, unknown>,
  timestamp = nowIso(),
): void {
  tx.insert(auditEvents).values({
    id: newId(),
    emailId,
    eventType,
    actor,
    timestamp,
    metadataJson: JSON.stringify(metadata),
  }).run();
}

export function opportunityInsert(emailId: string, extractionId: string, derived: DerivedOpportunity, timestamp: string) {
  const extraction = derived.extraction;
  return {
    id: newId(),
    emailId,
    activeExtractionId: extractionId,
    intent: extraction.intent,
    brandName: extraction.brandName,
    campaignName: extraction.campaignName,
    currency: extraction.budget.currency,
    budgetMinMinor: extraction.budget.minMinor,
    budgetMaxMinor: extraction.budget.maxMinor,
    budgetRaw: extraction.budget.raw,
    deliverablesJson: JSON.stringify(extraction.deliverables),
    platformsJson: JSON.stringify(extraction.platforms),
    timelineJson: JSON.stringify(extraction.timeline),
    contactJson: JSON.stringify(extraction.contact),
    summary: extraction.summary,
    fieldEvidenceJson: JSON.stringify(extraction.evidence),
    provenanceJson: JSON.stringify(derived.provenance),
    missingFieldsJson: JSON.stringify(derived.missingFields),
    flagsJson: JSON.stringify(derived.flags),
    flagDetailsJson: JSON.stringify(derived.flagDetails),
    adjustmentsJson: JSON.stringify(derived.adjustments),
    priority: derived.priority,
    priorityScore: derived.priorityScore,
    priorityReasonsJson: JSON.stringify(derived.priorityReasons),
    acknowledgedMissingJson: '[]',
    conflictsAcknowledged: derived.flags.includes('CONFLICTING_TERMS') ? 0 : 0,
    version: 1,
    reviewedAt: null,
    updatedAt: timestamp,
  };
}

export function derivedFromOpportunity(row: OpportunityRecord): DerivedOpportunity {
  const extraction: Extraction = extractionSchema.parse({
    intent: row.intent,
    brandName: row.brandName,
    campaignName: row.campaignName,
    budget: {
      currency: row.currency,
      minMinor: row.budgetMinMinor,
      maxMinor: row.budgetMaxMinor,
      raw: row.budgetRaw,
    },
    deliverables: JSON.parse(row.deliverablesJson),
    platforms: JSON.parse(row.platformsJson),
    timeline: JSON.parse(row.timelineJson),
    contact: JSON.parse(row.contactJson),
    summary: row.summary,
    evidence: JSON.parse(row.fieldEvidenceJson),
  });
  return {
    extraction,
    provenance: JSON.parse(row.provenanceJson) as Record<string, Provenance>,
    missingFields: JSON.parse(row.missingFieldsJson) as string[],
    flags: JSON.parse(row.flagsJson) as FlagCode[],
    flagDetails: JSON.parse(row.flagDetailsJson) as FlagDetail[],
    adjustments: JSON.parse(row.adjustmentsJson) as string[],
    priority: row.priority as Priority,
    priorityScore: row.priorityScore,
    priorityReasons: JSON.parse(row.priorityReasonsJson) as PriorityRule[],
  };
}

export type PublicEmail = {
  id: string;
  externalMessageId: string | null;
  senderName: string | null;
  senderEmail: string;
  subject: string;
  body: string;
  receivedAt: string;
  status: EmailStatus;
  version: number;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PublicDraft = {
  id: string;
  revision: number;
  subject: string;
  body: string;
  provider: string;
  model: string;
  stale: boolean;
  version: number;
  opportunityVersion: number;
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
};

export type EmailDetail = {
  email: PublicEmail;
  extraction: {
    id: string;
    revision: number;
    provider: string;
    model: string;
    schemaVersion: string;
    promptVersion: string;
    processingMs: number;
    createdAt: string;
    result: Extraction;
  } | null;
  opportunity: {
    id: string;
    version: number;
    intent: Intent;
    brandName: string | null;
    campaignName: string | null;
    budget: Extraction['budget'];
    deliverables: Extraction['deliverables'];
    platforms: Platform[];
    timeline: Extraction['timeline'];
    contact: Extraction['contact'];
    summary: string;
    evidence: Evidence[];
    provenance: Record<string, Provenance>;
    missingFields: string[];
    acknowledgedMissingFields: string[];
    flags: FlagCode[];
    flagDetails: FlagDetail[];
    adjustments: string[];
    priority: Priority;
    priorityScore: number;
    priorityReasons: PriorityRule[];
    reviewedAt: string | null;
    updatedAt: string;
  } | null;
  draft: PublicDraft | null;
  approvedSnapshot: PublicDraft | null;
  activity: Array<{ id: string; eventType: string; message: string; actor: string; timestamp: string }>;
  mode: { provider: string; model: string; simulated: boolean; sendsEmail: false };
};

const ACTIVITY_TEXT: Record<string, string> = {
  IMPORT: 'Email imported.',
  DUPLICATE_IMPORT: 'A duplicate import was recognized and the existing email was kept.',
  EXTERNAL_ID_CONFLICT: 'An import used an existing message ID with different content and was rejected.',
  EXTRACTION_STARTED: 'Analysis started.',
  EXTRACTION_SUCCEEDED: 'Analysis finished. The opportunity is ready for review.',
  EXTRACTION_FAILED: 'Analysis failed. You can retry.',
  OPPORTUNITY_CORRECTED: 'Corrections were saved and priority was recalculated.',
  REVIEW_COMPLETED: 'The reviewer confirmed the opportunity.',
  DRAFT_CREATED: 'A reply draft was created. No email was sent.',
  DRAFT_EDITED: 'The reply draft was edited.',
  DRAFT_APPROVED: 'The draft was approved. No email was sent.',
  DRAFT_FAILED: 'Draft generation failed. Reviewed details were kept.',
  ARCHIVED: 'The email was archived.',
  REOPENED: 'The approved email was reopened. The approved snapshot was kept.',
  LEASE_EXPIRED: 'An unfinished analysis expired and was marked failed. You can retry.',
};

export function activityMessage(eventType: string): string {
  return ACTIVITY_TEXT[eventType] ?? 'The record was updated.';
}

export function toPublicEmail(row: EmailRecord): PublicEmail {
  return {
    id: row.id,
    externalMessageId: row.externalMessageId,
    senderName: row.senderName,
    senderEmail: row.senderEmail,
    subject: row.subject,
    body: row.body,
    receivedAt: row.receivedAt,
    status: row.status as EmailStatus,
    version: row.version,
    lastErrorCode: row.lastErrorCode,
    lastErrorMessage: row.lastErrorMessage,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toPublicDraft(row: DraftRecord): PublicDraft {
  return {
    id: row.id,
    revision: row.revision,
    subject: row.subject,
    body: row.body,
    provider: row.provider,
    model: row.model,
    stale: row.stale === 1,
    version: row.version,
    opportunityVersion: row.opportunityVersion,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    approvedAt: row.approvedAt,
    approvedBy: row.approvedBy,
  };
}

export function emailDetail(database: AppDatabase, config: AppConfig, emailId: string): EmailDetail {
  const email = requireEmail(database, emailId);
  const extraction = loadLatestExtraction(database, emailId);
  const opportunity = loadOpportunity(database, emailId);
  const draft = loadLatestDraft(database, emailId);
  const approved = loadApprovedSnapshot(database, emailId);
  const events = database.db
    .select()
    .from(auditEvents)
    .where(eq(auditEvents.emailId, emailId))
    .orderBy(desc(auditEvents.timestamp))
    .limit(20)
    .all();
  const derived = opportunity ? derivedFromOpportunity(opportunity) : null;
  return {
    email: toPublicEmail(email),
    extraction: extraction
      ? {
          id: extraction.id,
          revision: extraction.revision,
          provider: extraction.provider,
          model: extraction.model,
          schemaVersion: extraction.schemaVersion,
          promptVersion: extraction.promptVersion,
          processingMs: extraction.processingMs,
          createdAt: extraction.createdAt,
          result: extractionSchema.parse(JSON.parse(extraction.extractionJson)),
        }
      : null,
    opportunity: derived
      ? {
          id: opportunity!.id,
          version: opportunity!.version,
          ...derived.extraction,
          evidence: derived.extraction.evidence,
          provenance: derived.provenance,
          missingFields: derived.missingFields,
          acknowledgedMissingFields: JSON.parse(opportunity!.acknowledgedMissingJson) as string[],
          flags: derived.flags,
          flagDetails: derived.flagDetails,
          adjustments: derived.adjustments,
          priority: derived.priority,
          priorityScore: derived.priorityScore,
          priorityReasons: derived.priorityReasons,
          reviewedAt: opportunity!.reviewedAt,
          updatedAt: opportunity!.updatedAt,
        }
      : null,
    draft: draft ? toPublicDraft(draft) : null,
    approvedSnapshot: approved ? toPublicDraft(approved) : null,
    activity: events.map((event) => ({
      id: event.id,
      eventType: event.eventType,
      message: activityMessage(event.eventType),
      actor: event.actor,
      timestamp: event.timestamp,
    })),
    mode: {
      provider: config.provider,
      model: config.model,
      simulated: config.provider === 'fixture',
      sendsEmail: false,
    },
  };
}

export function canonicalFromEmail(row: EmailRecord) {
  return {
    senderName: row.senderName,
    senderEmail: row.senderEmail,
    subject: row.subject,
    body: row.body,
    receivedAt: row.receivedAt,
  };
}

export function assertEmailVersion(row: EmailRecord, expected: number | undefined, actual: number): void {
  if (expected != null && expected !== actual) {
    throw new ApiError(409, 'STALE_VERSION', 'The email changed before this update was saved.', {
      expectedVersion: expected,
      actualVersion: actual,
    });
  }
  void row;
}

export { processingAttempts };
