import {
  EXTRACTION_PROMPT_VERSION,
  SCHEMA_VERSION,
  draftSchema,
  extractionSchema,
  normalizeBody,
  type EmailStatus,
  type Extraction,
  type OpportunityPatch,
} from '@creatorops/contracts';
import type { ZodType } from 'zod';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { emails, extractions, opportunities, processingAttempts, auditEvents, drafts } from '../db/schema.js';
import { checkDraftContent } from '../domain/draftPolicy.js';
import { csvCell } from '../domain/csv.js';
import { emailFingerprint } from '../domain/fingerprint.js';
import { applyOverrides, DomainError, postProcess, reviewBlockers, type UserOverrides } from '../domain/postProcess.js';
import { ProviderError } from '../providers/errors.js';
import { withProviderRetry } from '../providers/retry.js';
import type { AiProvider } from '../providers/types.js';
import { assertTransition } from '../domain/state.js';
import { sanitizePublicMessage } from '../domain/sanitize.js';
import { ApiError, isUniqueConstraint } from './errors.js';
import {
  canonicalFromEmail,
  derivedFromOpportunity,
  emailDetail,
  loadDraft,
  activityMessage,
  loadOpportunity,
  newId,
  nowIso,
  opportunityInsert,
  requireEmail,
  writeAudit,
  writeAuditTx,
  type AppContext,
  type EmailDetail,
} from './store.js';

export type OpsContext = AppContext & { provider: AiProvider };

export type ImportBody = {
  senderName?: string | null;
  senderEmail: string;
  subject: string;
  body: string;
  externalMessageId?: string | null;
  receivedAt?: string;
  id?: string;
  /** Seed reruns should not look like a person imported a duplicate. */
  seed?: boolean;
};

const DEAL_INTENT_SQL = sql`('PARTNERSHIP','FOLLOW_UP','GENERAL_INQUIRY')`;

export function importEmail(ctx: OpsContext, input: ImportBody): { statusCode: 200 | 201; duplicate: boolean; detail: EmailDetail } {
  const senderEmail = input.senderEmail.trim().toLowerCase();
  const subject = input.subject.trim();
  const body = normalizeBody(input.body);
  const senderName = input.senderName?.trim() || null;
  const externalMessageId = input.externalMessageId?.trim() || null;
  if (!body) throw new ApiError(400, 'VALIDATION', 'Email body is empty after normalization.');
  const fingerprint = emailFingerprint(senderEmail, subject, body);
  const receivedAt = input.receivedAt ?? nowIso();
  const database = ctx.database;

  const existingExternal = externalMessageId
    ? database.db.select().from(emails).where(eq(emails.externalMessageId, externalMessageId)).get()
    : undefined;
  if (existingExternal) {
    if (existingExternal.fingerprint === fingerprint) {
      if (!input.seed) writeAudit(database, existingExternal.id, 'DUPLICATE_IMPORT', 'reviewer', { externalMessageId });
      return { statusCode: 200, duplicate: true, detail: emailDetail(database, ctx.config, existingExternal.id) };
    }
    writeAudit(database, existingExternal.id, 'EXTERNAL_ID_CONFLICT', 'reviewer', { externalMessageId });
    throw new ApiError(409, 'EXTERNAL_ID_CONFLICT', 'That message ID is already used by different content.', {
      existingId: existingExternal.id,
    });
  }

  const existingFingerprint = database.db.select().from(emails).where(eq(emails.fingerprint, fingerprint)).get();
  if (existingFingerprint) {
    if (!input.seed) writeAudit(database, existingFingerprint.id, 'DUPLICATE_IMPORT', 'reviewer', { externalMessageId });
    return { statusCode: 200, duplicate: true, detail: emailDetail(database, ctx.config, existingFingerprint.id) };
  }

  const id = input.id ?? newId();
  const timestamp = nowIso();
  try {
    database.db.transaction((tx) => {
      tx.insert(emails).values({
        id,
        externalMessageId,
        fingerprint,
        senderName,
        senderEmail,
        subject,
        body,
        receivedAt,
        status: 'NEW',
        version: 1,
        processingToken: null,
        processingExpiresAt: null,
        lastErrorCode: null,
        lastErrorMessage: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      }).run();
      writeAuditTx(tx, id, 'IMPORT', 'reviewer', { externalMessageId });
    });
  } catch (error) {
    if (isUniqueConstraint(error, 'fingerprint')) {
      const winner = database.db.select().from(emails).where(eq(emails.fingerprint, fingerprint)).get();
      if (!winner) throw error;
      writeAudit(database, winner.id, 'DUPLICATE_IMPORT', 'reviewer', { externalMessageId, raced: true });
      return { statusCode: 200, duplicate: true, detail: emailDetail(database, ctx.config, winner.id) };
    }
    if (isUniqueConstraint(error, 'external_message_id')) {
      const winner = externalMessageId
        ? database.db.select().from(emails).where(eq(emails.externalMessageId, externalMessageId)).get()
        : undefined;
      if (winner && winner.fingerprint === fingerprint) {
        writeAudit(database, winner.id, 'DUPLICATE_IMPORT', 'reviewer', { externalMessageId, raced: true });
        return { statusCode: 200, duplicate: true, detail: emailDetail(database, ctx.config, winner.id) };
      }
      throw new ApiError(409, 'EXTERNAL_ID_CONFLICT', 'That message ID is already used by different content.', {
        existingId: winner?.id,
      });
    }
    throw error;
  }

  return { statusCode: 201, duplicate: false, detail: emailDetail(database, ctx.config, id) };
}

export function listEmails(
  ctx: OpsContext,
  query: {
    q?: string;
    status?: EmailStatus;
    intent?: string;
    priority?: string;
    sort?: 'newest' | 'priority';
    limit?: number;
    cursor?: string;
    deals?: 'true' | 'false';
  },
) {
  const limit = query.limit ?? 50;
  const sort = query.sort ?? 'newest';
  if (sort === 'priority' && query.cursor) {
    throw new ApiError(400, 'VALIDATION', 'Cursor pagination is available for newest-first sorting.');
  }
  const filters: SQL[] = [];
  if (query.status) filters.push(eq(emails.status, query.status));
  else filters.push(sql`${emails.status} != 'ARCHIVED'`);
  if (query.q) {
    const pattern = `%${query.q.toLowerCase().replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    filters.push(sql`(
      lower(${emails.senderEmail}) LIKE ${pattern} ESCAPE '\\'
      OR lower(${emails.subject}) LIKE ${pattern} ESCAPE '\\'
      OR lower(${emails.body}) LIKE ${pattern} ESCAPE '\\'
      OR lower(coalesce(${emails.senderName}, '')) LIKE ${pattern} ESCAPE '\\'
    )`);
  }
  if (query.intent) filters.push(eq(opportunities.intent, query.intent));
  if (query.priority) filters.push(eq(opportunities.priority, query.priority));
  if (query.deals === 'true') filters.push(sql`${opportunities.intent} in ${DEAL_INTENT_SQL}`);
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    filters.push(
      sql`(${emails.receivedAt} < ${cursor.receivedAt} OR (${emails.receivedAt} = ${cursor.receivedAt} AND ${emails.id} < ${cursor.id}))`,
    );
  }
  const where = filters.length ? and(...filters) : undefined;
  const order =
    sort === 'priority'
      ? [
          sql`CASE ${opportunities.priority} WHEN 'HIGH' THEN 0 WHEN 'MEDIUM' THEN 1 WHEN 'LOW' THEN 2 ELSE 3 END`,
          desc(emails.receivedAt),
          desc(emails.id),
        ]
      : [desc(emails.receivedAt), desc(emails.id)];
  const rows = ctx.database.db
    .select({
      email: emails,
      intent: opportunities.intent,
      priority: opportunities.priority,
      flagsJson: opportunities.flagsJson,
    })
    .from(emails)
    .leftJoin(opportunities, eq(opportunities.emailId, emails.id))
    .where(where)
    .orderBy(...order)
    .limit(limit + 1)
    .all();
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > limit && last && sort === 'newest' ? encodeCursor(last.email.receivedAt, last.email.id) : null;
  return {
    items: page.map((row) => {
      const flags = row.flagsJson ? (JSON.parse(row.flagsJson) as string[]) : [];
      return {
        id: row.email.id,
        senderName: row.email.senderName,
        senderEmail: row.email.senderEmail,
        subject: row.email.subject,
        receivedAt: row.email.receivedAt,
        status: row.email.status,
        intent: row.intent,
        priority: row.priority,
        flags,
        needsReview:
          row.email.status === 'NEEDS_REVIEW' ||
          flags.includes('UNVERIFIED_EVIDENCE') ||
          flags.includes('CONFLICTING_TERMS'),
      };
    }),
    nextCursor,
    counts: inboxCounts(ctx),
  };
}

export function recoverExpiredLeases(ctx: OpsContext, now = new Date()): number {
  const nowStamp = now.toISOString();
  const rows = ctx.database.db.select().from(emails).where(eq(emails.status, 'PROCESSING')).all();
  let recovered = 0;
  for (const row of rows) {
    if (row.processingExpiresAt && row.processingExpiresAt > nowStamp) continue;
    const changed = ctx.database.db.transaction((tx) => {
      const current = tx.select().from(emails).where(eq(emails.id, row.id)).get();
      if (!current || current.status !== 'PROCESSING') return false;
      if (current.processingExpiresAt && current.processingExpiresAt > nowStamp) return false;
      const updated = tx
        .update(emails)
        .set({
          status: 'FAILED',
          version: current.version + 1,
          processingToken: null,
          processingExpiresAt: null,
          lastErrorCode: 'LEASE_EXPIRED',
          lastErrorMessage: 'Analysis was interrupted before it finished. You can retry.',
          updatedAt: nowStamp,
        })
        .where(and(eq(emails.id, current.id), eq(emails.version, current.version)))
        .run();
      if (updated.changes !== 1) return false;
      tx.update(processingAttempts)
        .set({ state: 'FAILURE', finishedAt: nowStamp, errorCode: 'LEASE_EXPIRED' })
        .where(and(eq(processingAttempts.emailId, current.id), eq(processingAttempts.state, 'RUNNING')))
        .run();
      writeAuditTx(tx, current.id, 'LEASE_EXPIRED', 'system', { fromStatus: 'PROCESSING', toStatus: 'FAILED' });
      return true;
    });
    if (changed) recovered += 1;
  }
  return recovered;
}

export async function analyzeEmail(ctx: OpsContext, emailId: string, requestId: string): Promise<EmailDetail> {
  recoverExpiredLeases(ctx);
  const token = newId();
  const attemptId = newId();
  const started = nowIso();
  const expires = new Date(Date.now() + ctx.config.totalTimeoutMs + 5_000).toISOString();
  const acquired = ctx.database.db.transaction((tx) => {
    const current = tx.select().from(emails).where(eq(emails.id, emailId)).get();
    if (!current) return { ok: false as const, reason: 'missing' as const };
    if (current.status === 'PROCESSING') return { ok: false as const, reason: 'processing' as const };
    if (current.status !== 'NEW' && current.status !== 'FAILED') {
      return { ok: false as const, reason: 'illegal' as const, status: current.status };
    }
    assertTransition(current.status as EmailStatus, 'PROCESSING');
    const updated = tx
      .update(emails)
      .set({
        status: 'PROCESSING',
        version: current.version + 1,
        processingToken: token,
        processingExpiresAt: expires,
        lastErrorCode: null,
        lastErrorMessage: null,
        updatedAt: started,
      })
      .where(and(eq(emails.id, emailId), eq(emails.version, current.version)))
      .run();
    if (updated.changes !== 1) return { ok: false as const, reason: 'processing' as const };
    tx.insert(processingAttempts)
      .values({
        id: attemptId,
        emailId,
        operation: 'EXTRACT',
        state: 'RUNNING',
        startedAt: started,
        finishedAt: null,
        errorCode: null,
        retryCount: 0,
        provider: ctx.provider.name,
        requestId,
      })
      .run();
    writeAuditTx(tx, emailId, 'EXTRACTION_STARTED', 'system', { attemptId, requestId });
    return { ok: true as const };
  });
  if (!acquired.ok) {
    if (acquired.reason === 'missing') throw new ApiError(404, 'NOT_FOUND', 'Email not found.');
    if (acquired.reason === 'processing') {
      throw new ApiError(409, 'ALREADY_PROCESSING', 'Analysis is already running for this email.');
    }
    throw new ApiError(409, 'ILLEGAL_TRANSITION', `Analysis cannot start from ${acquired.status}.`);
  }

  const startedMs = Date.now();
  let calls = 0;
  try {
    const email = requireEmail(ctx.database, emailId);
    const result = await withProviderRetry({
      attemptTimeoutMs: ctx.config.attemptTimeoutMs,
      totalTimeoutMs: ctx.config.totalTimeoutMs,
      maxCalls: ctx.config.maxProviderCalls,
      baseDelayMs: ctx.config.retryBaseMs,
      run: (attempt) => {
        calls = attempt.call;
        return ctx.provider.extract(
          {
            externalMessageId: email.externalMessageId,
            fingerprint: email.fingerprint,
            senderName: email.senderName,
            senderEmail: email.senderEmail,
            subject: email.subject,
            body: email.body,
            receivedAt: email.receivedAt,
            repairErrors: attempt.repairErrors,
          },
          attempt.signal,
        );
      },
      parse: (value) => parseWithSchema(value, extractionSchema),
    });
    calls = result.calls;
    const derived = postProcess(result.data, canonicalFromEmail(email));
    const processingMs = Math.max(0, Date.now() - startedMs);
    const extractionId = newId();
    const committed = ctx.database.db.transaction((tx) => {
      const current = tx.select().from(emails).where(eq(emails.id, emailId)).get();
      if (!current || current.processingToken !== token || current.status !== 'PROCESSING') return false;
      const existing = tx.select().from(opportunities).where(eq(opportunities.emailId, emailId)).get();
      if (existing) return false;
      const revisionRow = tx
        .select({ revision: sql<number>`coalesce(max(${extractions.revision}), 0)` })
        .from(extractions)
        .where(eq(extractions.emailId, emailId))
        .get();
      const revision = Number(revisionRow?.revision ?? 0) + 1;
      const timestamp = nowIso();
      tx.insert(extractions)
        .values({
          id: extractionId,
          emailId,
          revision,
          provider: ctx.provider.name,
          model: ctx.provider.model,
          schemaVersion: SCHEMA_VERSION,
          promptVersion: EXTRACTION_PROMPT_VERSION,
          extractionJson: JSON.stringify(derived.extraction),
          processingMs,
          createdAt: timestamp,
        })
        .run();
      tx.insert(opportunities).values(opportunityInsert(emailId, extractionId, derived, timestamp)).run();
      const updated = tx
        .update(emails)
        .set({
          status: 'NEEDS_REVIEW',
          version: current.version + 1,
          processingToken: null,
          processingExpiresAt: null,
          lastErrorCode: null,
          lastErrorMessage: null,
          updatedAt: timestamp,
        })
        .where(and(eq(emails.id, emailId), eq(emails.processingToken, token)))
        .run();
      if (updated.changes !== 1) return false;
      tx.update(processingAttempts)
        .set({
          state: 'SUCCESS',
          finishedAt: timestamp,
          retryCount: Math.max(0, result.calls - 1),
          errorCode: null,
        })
        .where(eq(processingAttempts.id, attemptId))
        .run();
      writeAuditTx(tx, emailId, 'EXTRACTION_SUCCEEDED', 'system', {
        extractionId,
        attemptId,
        requestId,
        priority: derived.priority,
        flags: derived.flags,
        adjustmentCount: derived.adjustments.length,
      });
      return true;
    });
    if (!committed) throw new ApiError(409, 'STALE_RESULT', 'The analysis result was discarded because the email changed.');
    ctx.log.info(
      { requestId, emailId, provider: ctx.provider.name, model: ctx.provider.model, calls: result.calls, processingMs },
      'extraction succeeded',
    );
    return emailDetail(ctx.database, ctx.config, emailId);
  } catch (error) {
    if (error instanceof ApiError && error.code === 'STALE_RESULT') throw error;
    const info = publicProviderError(error, ctx.config.apiKey);
    const owned = ctx.database.db.transaction((tx) => {
      const current = tx.select().from(emails).where(eq(emails.id, emailId)).get();
      if (!current || current.processingToken !== token) return false;
      const timestamp = nowIso();
      const updated = tx
        .update(emails)
        .set({
          status: 'FAILED',
          version: current.version + 1,
          processingToken: null,
          processingExpiresAt: null,
          lastErrorCode: info.code,
          lastErrorMessage: info.message,
          updatedAt: timestamp,
        })
        .where(and(eq(emails.id, emailId), eq(emails.processingToken, token)))
        .run();
      if (updated.changes !== 1) return false;
      tx.update(processingAttempts)
        .set({
          state: 'FAILURE',
          finishedAt: timestamp,
          errorCode: info.code,
          retryCount: Math.max(0, calls - 1),
        })
        .where(eq(processingAttempts.id, attemptId))
        .run();
      writeAuditTx(tx, emailId, 'EXTRACTION_FAILED', 'system', { attemptId, requestId, errorCode: info.code });
      return true;
    });
    ctx.log.warn(
      { requestId, emailId, provider: ctx.provider.name, model: ctx.provider.model, errorCode: info.code, calls },
      'extraction failed',
    );
    if (!owned) throw new ApiError(409, 'STALE_RESULT', 'The analysis result was discarded because the email changed.');
    throw new ApiError(422, info.code, info.message, { emailId });
  }
}

export function correctOpportunity(ctx: OpsContext, emailId: string, patch: OpportunityPatch): EmailDetail {
  const changed = changedFields(patch);
  ctx.database.db.transaction((tx) => {
    const email = tx.select().from(emails).where(eq(emails.id, emailId)).get();
    const opportunity = tx.select().from(opportunities).where(eq(opportunities.emailId, emailId)).get();
    if (!email) throw new ApiError(404, 'NOT_FOUND', 'Email not found.');
    if (!opportunity) throw new ApiError(409, 'ILLEGAL_TRANSITION', 'Analyze the email before correcting it.');
    if (!['NEEDS_REVIEW', 'REVIEWED', 'DRAFT_READY'].includes(email.status)) {
      throw new ApiError(409, 'ILLEGAL_TRANSITION', `Corrections are not accepted while the email is ${email.status}.`);
    }
    if (opportunity.version !== patch.expectedVersion) {
      throw new ApiError(409, 'STALE_VERSION', 'Someone already saved a newer revision of this opportunity.', {
        expectedVersion: patch.expectedVersion,
        actualVersion: opportunity.version,
      });
    }
    const derived = applyOverrides(derivedFromOpportunity(opportunity), canonicalFromEmail(email), toOverrides(patch));
    const acknowledged = JSON.parse(opportunity.acknowledgedMissingJson) as string[];
    const blockers = reviewBlockers(derived);
    const covered = derived.missingFields.every((field) => acknowledged.includes(field));
    let nextStatus = email.status as EmailStatus;
    if (email.status === 'DRAFT_READY' || email.status === 'REVIEWED') {
      nextStatus = blockers.length > 0 || !covered ? 'NEEDS_REVIEW' : email.status === 'DRAFT_READY' ? 'REVIEWED' : 'REVIEWED';
      assertTransition(email.status as EmailStatus, nextStatus);
    }
    const timestamp = nowIso();
    const reviewedAt = nextStatus === 'REVIEWED' ? opportunity.reviewedAt ?? timestamp : null;
    tx.update(opportunities)
      .set({
        ...persistDerived(derived),
        version: opportunity.version + 1,
        reviewedAt,
        updatedAt: timestamp,
        acknowledgedMissingJson: JSON.stringify(acknowledged),
        conflictsAcknowledged: derived.flags.includes('CONFLICTING_TERMS') ? 0 : 1,
      })
      .where(and(eq(opportunities.id, opportunity.id), eq(opportunities.version, opportunity.version)))
      .run();
    tx.update(drafts)
      .set({ stale: 1, updatedAt: timestamp })
      .where(and(eq(drafts.emailId, emailId), sql`${drafts.approvedAt} is null`))
      .run();
    tx.update(emails)
      .set({ status: nextStatus, version: email.version + 1, updatedAt: timestamp })
      .where(and(eq(emails.id, emailId), eq(emails.version, email.version)))
      .run();
    writeAuditTx(tx, emailId, 'OPPORTUNITY_CORRECTED', 'reviewer', {
      changedFields: changed,
      fromStatus: email.status,
      toStatus: nextStatus,
    });
  });
  return emailDetail(ctx.database, ctx.config, emailId);
}

export function confirmReview(
  ctx: OpsContext,
  emailId: string,
  input: { expectedVersion: number; acknowledgedMissingFields: string[] },
): EmailDetail {
  ctx.database.db.transaction((tx) => {
    const email = tx.select().from(emails).where(eq(emails.id, emailId)).get();
    const opportunity = tx.select().from(opportunities).where(eq(opportunities.emailId, emailId)).get();
    if (!email) throw new ApiError(404, 'NOT_FOUND', 'Email not found.');
    if (!opportunity) throw new ApiError(409, 'ILLEGAL_TRANSITION', 'Analyze the email before review.');
    if (email.status !== 'NEEDS_REVIEW') {
      throw new ApiError(409, 'ILLEGAL_TRANSITION', `Review confirmation is not available from ${email.status}.`);
    }
    if (opportunity.version !== input.expectedVersion) {
      throw new ApiError(409, 'STALE_VERSION', 'Save the latest revision before confirming review.', {
        actualVersion: opportunity.version,
      });
    }
    const derived = derivedFromOpportunity(opportunity);
    const blockers = reviewBlockers(derived);
    if (blockers.length > 0) throw new ApiError(409, 'REVIEW_BLOCKED', blockers.join(' '), { blockers });
    const missing = derived.missingFields.filter((field) => !input.acknowledgedMissingFields.includes(field));
    if (missing.length > 0) {
      throw new ApiError(409, 'MISSING_ACKNOWLEDGEMENT', 'Acknowledge every missing field before completing review.', {
        missingFields: missing,
      });
    }
    assertTransition('NEEDS_REVIEW', 'REVIEWED');
    const timestamp = nowIso();
    tx.update(opportunities)
      .set({
        version: opportunity.version + 1,
        reviewedAt: timestamp,
        updatedAt: timestamp,
        acknowledgedMissingJson: JSON.stringify(input.acknowledgedMissingFields),
      })
      .where(eq(opportunities.id, opportunity.id))
      .run();
    tx.update(emails)
      .set({ status: 'REVIEWED', version: email.version + 1, updatedAt: timestamp })
      .where(eq(emails.id, emailId))
      .run();
    writeAuditTx(tx, emailId, 'REVIEW_COMPLETED', 'reviewer', {
      acknowledgedMissingFields: input.acknowledgedMissingFields,
    });
  });
  return emailDetail(ctx.database, ctx.config, emailId);
}

export async function generateDraft(ctx: OpsContext, emailId: string, requestId: string): Promise<EmailDetail> {
  const email = requireEmail(ctx.database, emailId);
  const opportunity = loadOpportunity(ctx.database, emailId);
  if (!opportunity) throw new ApiError(409, 'ILLEGAL_TRANSITION', 'Analyze the email before drafting.');
  if (email.status !== 'REVIEWED' && email.status !== 'DRAFT_READY') {
    throw new ApiError(409, 'ILLEGAL_TRANSITION', 'Confirm review before generating a reply.');
  }
  const derived = derivedFromOpportunity(opportunity);
  const blockers = reviewBlockers(derived);
  if (blockers.length > 0) throw new ApiError(409, 'REVIEW_BLOCKED', blockers.join(' '));
  const acknowledged = JSON.parse(opportunity.acknowledgedMissingJson) as string[];
  const missing = derived.missingFields.filter((field) => !acknowledged.includes(field));
  if (missing.length > 0) {
    throw new ApiError(409, 'MISSING_ACKNOWLEDGEMENT', 'Acknowledge missing fields before drafting.', { missingFields: missing });
  }
  const attemptId = newId();
  const started = nowIso();
  ctx.database.db.insert(processingAttempts).values({
    id: attemptId,
    emailId,
    operation: 'DRAFT',
    state: 'RUNNING',
    startedAt: started,
    finishedAt: null,
    errorCode: null,
    retryCount: 0,
    provider: ctx.provider.name,
    requestId,
  }).run();
  let calls = 0;
  try {
    const result = await withProviderRetry({
      attemptTimeoutMs: ctx.config.attemptTimeoutMs,
      totalTimeoutMs: ctx.config.totalTimeoutMs,
      maxCalls: ctx.config.maxProviderCalls,
      baseDelayMs: ctx.config.retryBaseMs,
      run: (attempt) => {
        calls = attempt.call;
        return ctx.provider.draft(
          {
            externalMessageId: email.externalMessageId,
            email: {
              senderName: email.senderName,
              senderEmail: email.senderEmail,
              subject: email.subject,
              body: email.body,
            },
            reviewed: {
              intent: derived.extraction.intent,
              brandName: derived.extraction.brandName,
              campaignName: derived.extraction.campaignName,
              budgetRaw: derived.extraction.budget.raw,
              budgetCurrency: derived.extraction.budget.currency,
              budgetMinMinor: derived.extraction.budget.minMinor,
              budgetMaxMinor: derived.extraction.budget.maxMinor,
              deliverableLines: deliverableLines(derived.extraction),
              deadline: derived.extraction.timeline.deadline,
              timelineRaw: derived.extraction.timeline.raw,
              contactName: derived.extraction.contact.name,
              missingFields: derived.missingFields,
              flags: derived.flags,
              summary: derived.extraction.summary,
            },
            repairErrors: attempt.repairErrors,
          },
          attempt.signal,
        );
      },
      parse: (value) => parseWithSchema(value, draftSchema),
    });
    const timestamp = nowIso();
    const draftId = newId();
    ctx.database.db.transaction((tx) => {
      const currentEmail = tx.select().from(emails).where(eq(emails.id, emailId)).get();
      const currentOpp = tx.select().from(opportunities).where(eq(opportunities.emailId, emailId)).get();
      if (!currentEmail || !currentOpp) throw new ApiError(404, 'NOT_FOUND', 'Email not found.');
      if (currentEmail.status !== 'REVIEWED' && currentEmail.status !== 'DRAFT_READY') {
        throw new ApiError(409, 'ILLEGAL_TRANSITION', 'The email changed before the draft could be saved.');
      }
      if (currentOpp.version !== opportunity.version) {
        throw new ApiError(409, 'STALE_VERSION', 'The opportunity changed. Generate the draft again.');
      }
      const revisionRow = tx
        .select({ revision: sql<number>`coalesce(max(${drafts.revision}), 0)` })
        .from(drafts)
        .where(eq(drafts.emailId, emailId))
        .get();
      tx.update(drafts)
        .set({ stale: 1, updatedAt: timestamp })
        .where(and(eq(drafts.emailId, emailId), sql`${drafts.approvedAt} is null`))
        .run();
      tx.insert(drafts)
        .values({
          id: draftId,
          emailId,
          opportunityVersion: currentOpp.version,
          revision: Number(revisionRow?.revision ?? 0) + 1,
          subject: result.data.subject,
          body: result.data.body,
          provider: ctx.provider.name,
          model: ctx.provider.model,
          stale: 0,
          createdAt: timestamp,
          updatedAt: timestamp,
          approvedAt: null,
          approvedBy: null,
          version: 1,
        })
        .run();
      if (currentEmail.status !== 'DRAFT_READY') assertTransition(currentEmail.status as EmailStatus, 'DRAFT_READY');
      tx.update(emails)
        .set({ status: 'DRAFT_READY', version: currentEmail.version + 1, updatedAt: timestamp })
        .where(eq(emails.id, emailId))
        .run();
      tx.update(processingAttempts)
        .set({ state: 'SUCCESS', finishedAt: timestamp, retryCount: Math.max(0, result.calls - 1) })
        .where(eq(processingAttempts.id, attemptId))
        .run();
      writeAuditTx(tx, emailId, 'DRAFT_CREATED', 'system', { draftId, requestId, opportunityVersion: currentOpp.version });
    });
    return emailDetail(ctx.database, ctx.config, emailId);
  } catch (error) {
    if (error instanceof ApiError) {
      failDraftAttempt(ctx, attemptId, emailId, requestId, error.code);
      throw error;
    }
    const info = publicProviderError(error, ctx.config.apiKey);
    failDraftAttempt(ctx, attemptId, emailId, requestId, info.code);
    ctx.log.warn({ requestId, emailId, errorCode: info.code, calls }, 'draft failed');
    throw new ApiError(422, info.code, info.message, { emailId });
  }
}

export function editDraft(
  ctx: OpsContext,
  draftId: string,
  input: { expectedVersion: number; subject: string; body: string },
): EmailDetail {
  const draft = loadDraft(ctx.database, draftId);
  if (!draft) throw new ApiError(404, 'NOT_FOUND', 'Draft not found.');
  if (draft.approvedAt) throw new ApiError(409, 'IMMUTABLE_DRAFT', 'Approved text cannot be edited. Reopen the email to start a new revision.');
  if (draft.stale === 1) throw new ApiError(409, 'STALE_DRAFT', 'This draft is stale. Generate a new reply.');
  if (draft.version !== input.expectedVersion) {
    throw new ApiError(409, 'STALE_VERSION', 'This draft was saved again before the edit.', { actualVersion: draft.version });
  }
  const timestamp = nowIso();
  const updated = ctx.database.db
    .update(drafts)
    .set({ subject: input.subject.trim(), body: input.body.trim(), version: draft.version + 1, updatedAt: timestamp })
    .where(and(eq(drafts.id, draftId), eq(drafts.version, draft.version), sql`${drafts.approvedAt} is null`))
    .run();
  if (updated.changes !== 1) throw new ApiError(409, 'STALE_VERSION', 'This draft changed before the edit was saved.');
  writeAudit(ctx.database, draft.emailId, 'DRAFT_EDITED', 'reviewer', { draftId, changedFields: ['subject', 'body'] });
  return emailDetail(ctx.database, ctx.config, draft.emailId);
}

export function approveDraft(
  ctx: OpsContext,
  draftId: string,
  input: { expectedDraftVersion: number; expectedOpportunityVersion: number; reviewerId?: string },
): EmailDetail {
  const reviewerId = input.reviewerId?.trim() || ctx.config.reviewerId;
  ctx.database.db.transaction((tx) => {
    const draft = tx.select().from(drafts).where(eq(drafts.id, draftId)).get();
    if (!draft) throw new ApiError(404, 'NOT_FOUND', 'Draft not found.');
    const email = tx.select().from(emails).where(eq(emails.id, draft.emailId)).get();
    const opportunity = tx.select().from(opportunities).where(eq(opportunities.emailId, draft.emailId)).get();
    if (!email || !opportunity) throw new ApiError(404, 'NOT_FOUND', 'Email not found.');
    if (draft.approvedAt) {
      if (draft.version === input.expectedDraftVersion && draft.opportunityVersion === input.expectedOpportunityVersion) {
        return;
      }
      throw new ApiError(409, 'ALREADY_APPROVED', 'This draft was already approved with a different revision.', {
        draftVersion: draft.version,
        opportunityVersion: draft.opportunityVersion,
      });
    }
    if (draft.version !== input.expectedDraftVersion || opportunity.version !== input.expectedOpportunityVersion) {
      throw new ApiError(409, 'STALE_VERSION', 'Approval must name the latest saved draft and opportunity versions.', {
        draftVersion: draft.version,
        opportunityVersion: opportunity.version,
      });
    }
    if (draft.stale === 1 || draft.opportunityVersion !== opportunity.version) {
      throw new ApiError(409, 'STALE_DRAFT', 'The opportunity changed after this draft. Generate a new reply.');
    }
    if (email.status !== 'DRAFT_READY') {
      throw new ApiError(409, 'ILLEGAL_TRANSITION', `A draft cannot be approved while the email is ${email.status}.`);
    }
    const derived = derivedFromOpportunity(opportunity);
    const checks = checkDraftContent(
      { subject: draft.subject, body: draft.body },
      {
        budget: derived.extraction.budget,
        dates: [derived.extraction.timeline.deadline, derived.extraction.timeline.startDate].filter(
          (value): value is string => Boolean(value),
        ),
        rawText: `${email.subject}\n${email.body}\n${derived.extraction.budget.raw ?? ''}`,
      },
    );
    if (checks.length > 0) {
      throw new ApiError(422, 'DRAFT_BLOCKED', checks[0]?.message ?? 'The draft needs another edit.', { checks });
    }
    assertTransition('DRAFT_READY', 'APPROVED');
    const timestamp = nowIso();
    const marked = tx
      .update(drafts)
      .set({ approvedAt: timestamp, approvedBy: reviewerId, updatedAt: timestamp })
      .where(and(eq(drafts.id, draftId), eq(drafts.version, draft.version), sql`${drafts.approvedAt} is null`))
      .run();
    if (marked.changes !== 1) throw new ApiError(409, 'ALREADY_APPROVED', 'This draft was already approved.');
    tx.update(emails)
      .set({ status: 'APPROVED', version: email.version + 1, updatedAt: timestamp })
      .where(and(eq(emails.id, email.id), eq(emails.version, email.version)))
      .run();
    writeAuditTx(tx, email.id, 'DRAFT_APPROVED', 'reviewer', {
      draftId,
      reviewerId,
      draftVersion: draft.version,
      opportunityVersion: opportunity.version,
      sendsEmail: false,
    });
  });
  const draft = loadDraft(ctx.database, draftId);
  if (!draft) throw new ApiError(404, 'NOT_FOUND', 'Draft not found.');
  return emailDetail(ctx.database, ctx.config, draft.emailId);
}

export function archiveEmail(ctx: OpsContext, emailId: string): EmailDetail {
  transitionEmail(ctx, emailId, 'ARCHIVED', 'ARCHIVED', ['NEW', 'NEEDS_REVIEW', 'REVIEWED']);
  return emailDetail(ctx.database, ctx.config, emailId);
}

export function reopenEmail(ctx: OpsContext, emailId: string): EmailDetail {
  ctx.database.db.transaction((tx) => {
    const email = tx.select().from(emails).where(eq(emails.id, emailId)).get();
    const opportunity = tx.select().from(opportunities).where(eq(opportunities.emailId, emailId)).get();
    if (!email) throw new ApiError(404, 'NOT_FOUND', 'Email not found.');
    if (email.status !== 'APPROVED' || !opportunity) {
      throw new ApiError(409, 'ILLEGAL_TRANSITION', 'Only an approved email can be reopened.');
    }
    assertTransition('APPROVED', 'NEEDS_REVIEW');
    const timestamp = nowIso();
    tx.update(emails)
      .set({ status: 'NEEDS_REVIEW', version: email.version + 1, updatedAt: timestamp })
      .where(eq(emails.id, emailId))
      .run();
    tx.update(opportunities)
      .set({ version: opportunity.version + 1, reviewedAt: null, updatedAt: timestamp, acknowledgedMissingJson: '[]' })
      .where(eq(opportunities.id, opportunity.id))
      .run();
    writeAuditTx(tx, emailId, 'REOPENED', 'reviewer', { preservedApprovedDraft: true });
  });
  return emailDetail(ctx.database, ctx.config, emailId);
}

export function listActivity(ctx: OpsContext, limit = 50) {
  const rows = ctx.database.db
    .select({
      id: auditEvents.id,
      emailId: auditEvents.emailId,
      eventType: auditEvents.eventType,
      actor: auditEvents.actor,
      timestamp: auditEvents.timestamp,
      subject: emails.subject,
    })
    .from(auditEvents)
    .innerJoin(emails, eq(emails.id, auditEvents.emailId))
    .orderBy(desc(auditEvents.timestamp))
    .limit(limit)
    .all();
  return {
    items: rows.map((row) => ({
      id: row.id,
      emailId: row.emailId,
      subject: row.subject,
      eventType: row.eventType,
      message: activityMessage(row.eventType),
      actor: row.actor,
      timestamp: row.timestamp,
    })),
  };
}

export function metrics(ctx: OpsContext) {
  const countEmails = (condition?: SQL) =>
    Number(ctx.database.db.select({ n: sql<number>`count(*)` }).from(emails).where(condition).get()?.n ?? 0);
  const processed = Number(
    ctx.database.db.select({ n: sql<number>`count(distinct ${extractions.emailId})` }).from(extractions).get()?.n ?? 0,
  );
  const average = ctx.database.db.select({ n: sql<number | null>`avg(${extractions.processingMs})` }).from(extractions).get()?.n;
  const duplicates = Number(
    ctx.database.db
      .select({ n: sql<number>`count(*)` })
      .from(auditEvents)
      .where(eq(auditEvents.eventType, 'DUPLICATE_IMPORT'))
      .get()?.n ?? 0,
  );
  const deals = Number(
    ctx.database.db
      .select({ n: sql<number>`count(*)` })
      .from(opportunities)
      .where(sql`${opportunities.intent} in ${DEAL_INTENT_SQL}`)
      .get()?.n ?? 0,
  );
  return {
    processed,
    needsReview: countEmails(eq(emails.status, 'NEEDS_REVIEW')),
    approved: countEmails(eq(emails.status, 'APPROVED')),
    failed: countEmails(eq(emails.status, 'FAILED')),
    duplicateImports: duplicates,
    deals,
    averageSuccessfulProcessingMs: average == null ? null : Math.round(Number(average)),
    sendsEmail: false,
  };
}

export function opportunitiesCsv(ctx: OpsContext): string {
  const rows = ctx.database.db
    .select({ email: emails, opportunity: opportunities })
    .from(opportunities)
    .innerJoin(emails, eq(emails.id, opportunities.emailId))
    .orderBy(desc(emails.receivedAt))
    .all();
  const header = ['id', 'senderEmail', 'subject', 'status', 'intent', 'brand', 'budgetRaw', 'priority', 'reviewedAt'];
  const lines = [header.join(',')];
  for (const row of rows) {
    lines.push(
      [
        row.email.id,
        row.email.senderEmail,
        row.email.subject,
        row.email.status,
        row.opportunity.intent,
        row.opportunity.brandName ?? '',
        row.opportunity.budgetRaw ?? '',
        row.opportunity.priority,
        row.opportunity.reviewedAt ?? '',
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}

export function inboxCounts(ctx: OpsContext) {
  const count = (condition?: SQL) =>
    Number(ctx.database.db.select({ n: sql<number>`count(*)` }).from(emails).where(condition).get()?.n ?? 0);
  const deals = Number(
    ctx.database.db
      .select({ n: sql<number>`count(*)` })
      .from(opportunities)
      .innerJoin(emails, eq(emails.id, opportunities.emailId))
      .where(and(sql`${emails.status} != 'ARCHIVED'`, sql`${opportunities.intent} in ${DEAL_INTENT_SQL}`))
      .get()?.n ?? 0,
  );
  return {
    inbox: count(sql`${emails.status} != 'ARCHIVED'`),
    needsReview: count(eq(emails.status, 'NEEDS_REVIEW')),
    approved: count(eq(emails.status, 'APPROVED')),
    failed: count(eq(emails.status, 'FAILED')),
    deals,
  };
}

function transitionEmail(
  ctx: OpsContext,
  emailId: string,
  to: EmailStatus,
  eventType: string,
  allowed: EmailStatus[],
): void {
  ctx.database.db.transaction((tx) => {
    const email = tx.select().from(emails).where(eq(emails.id, emailId)).get();
    if (!email) throw new ApiError(404, 'NOT_FOUND', 'Email not found.');
    if (!allowed.includes(email.status as EmailStatus)) {
      throw new ApiError(409, 'ILLEGAL_TRANSITION', `This email cannot move from ${email.status} to ${to}.`);
    }
    assertTransition(email.status as EmailStatus, to);
    const timestamp = nowIso();
    tx.update(emails)
      .set({ status: to, version: email.version + 1, updatedAt: timestamp })
      .where(eq(emails.id, emailId))
      .run();
    writeAuditTx(tx, emailId, eventType, 'reviewer', { fromStatus: email.status, toStatus: to });
  });
}

function failDraftAttempt(ctx: OpsContext, attemptId: string, emailId: string, requestId: string, errorCode: string): void {
  const timestamp = nowIso();
  ctx.database.db
    .update(processingAttempts)
    .set({ state: 'FAILURE', finishedAt: timestamp, errorCode })
    .where(eq(processingAttempts.id, attemptId))
    .run();
  writeAudit(ctx.database, emailId, 'DRAFT_FAILED', 'system', { attemptId, requestId, errorCode });
}

function persistDerived(derived: ReturnType<typeof postProcess>) {
  const extraction = derived.extraction;
  return {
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
  };
}

function toOverrides(patch: OpportunityPatch): UserOverrides {
  return {
    acknowledgeConflicts: patch.acknowledgeConflicts,
    intent: patch.intent,
    brandName: patch.brandName,
    campaignName: patch.campaignName,
    budget: patch.budget,
    deliverables: patch.deliverables,
    platforms: patch.platforms,
    timeline: patch.timeline,
    contact: patch.contact,
    summary: patch.summary,
  };
}

function changedFields(patch: OpportunityPatch): string[] {
  return Object.keys(patch).filter((key) => key !== 'expectedVersion');
}

function deliverableLines(extraction: Extraction): string[] {
  return extraction.deliverables.map((item) => {
    const quantity = item.quantity == null ? 'unspecified quantity' : String(item.quantity);
    return `${quantity} ${item.format ?? 'item'} on ${item.platform ?? 'unspecified platform'}`;
  });
}

function parseWithSchema<T>(value: unknown, schema: ZodType<T>) {
  let candidate = value;
  if (typeof value === 'string') {
    try {
      candidate = JSON.parse(value);
    } catch {
      return { ok: false as const, errors: ['Provider returned invalid JSON.'] };
    }
  }
  const parsed = schema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false as const,
      errors: parsed.error.issues.slice(0, 12).map((issue) => `${issue.path.join('.') || 'value'}: ${issue.message}`),
    };
  }
  return { ok: true as const, data: parsed.data };
}

function publicProviderError(error: unknown, secret: string): { code: string; message: string } {
  if (error instanceof DomainError || (error instanceof ProviderError && error.category === 'invalid_output')) {
    return {
      code: 'INVALID_OUTPUT',
      message: sanitizePublicMessage(
        'The provider returned data that did not match the required format. Nothing invalid was saved. You can retry.',
        [secret],
      ),
    };
  }
  if (error instanceof ProviderError && error.category === 'timeout') {
    return { code: 'PROVIDER_TIMEOUT', message: 'Analysis timed out before a valid result was saved. You can retry.' };
  }
  if (error instanceof ProviderError && error.category === 'rate_limit') {
    return { code: 'PROVIDER_RATE_LIMIT', message: 'The provider was busy. You can retry.' };
  }
  if (error instanceof ProviderError && error.category === 'permanent') {
    return {
      code: 'PROVIDER_CONFIG',
      message: 'The provider rejected the configuration. Check the server environment.',
    };
  }
  return { code: 'PROVIDER_UNAVAILABLE', message: 'The provider had a temporary problem. You can retry.' };
}

function encodeCursor(receivedAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ receivedAt, id }), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): { receivedAt: string; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      receivedAt?: unknown;
      id?: unknown;
    };
    if (typeof parsed.receivedAt !== 'string' || typeof parsed.id !== 'string') throw new Error('bad cursor');
    return { receivedAt: parsed.receivedAt, id: parsed.id };
  } catch {
    throw new ApiError(400, 'VALIDATION', 'The page cursor is not valid.');
  }
}
