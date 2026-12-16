import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizeBody } from '@creatorops/contracts';
import { buildApp } from '../../apps/api/src/app.js';
import { loadConfig, type AppConfig } from '../../apps/api/src/config.js';
import { emailFingerprint } from '../../apps/api/src/domain/fingerprint.js';
import { openDatabase, pragmaValue, resolveDatabaseFile, type AppDatabase } from '../../apps/api/src/db/client.js';
import { migrate } from '../../apps/api/src/db/migrate.js';
import { catalogEntry } from '../../apps/api/src/fixtures/catalog.js';
import { armFixtureGate, FixtureProvider } from '../../apps/api/src/providers/fixture.js';
import { resetRateLimits } from '../../apps/api/src/services/rateLimit.js';
import { noopLog } from '../../apps/api/src/services/store.js';
import { recoverExpiredLeases } from '../../apps/api/src/services/operations.js';

type TestApp = {
  app: Awaited<ReturnType<typeof buildApp>>;
  database: AppDatabase;
  provider: FixtureProvider;
  config: AppConfig;
  dir: string | null;
};

const openApps: TestApp[] = [];

async function createTestApp(overrides: Record<string, string> = {}): Promise<TestApp> {
  const dir = overrides.DATABASE_URL ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'creatorops-'));
  const config = loadConfig({
    AI_PROVIDER: 'fixture',
    DATABASE_URL: dir ? `file:${path.join(dir, 'test.db')}` : overrides.DATABASE_URL,
    HOST: '127.0.0.1',
    PORT: '3001',
    WEB_ORIGIN: 'http://localhost:5173',
    LOG_LEVEL: 'silent',
    RATE_LIMIT_MAX: '50',
    AI_API_KEY: 'sk-test-secret-value',
    AI_RETRY_BASE_MS: '10',
    ...overrides,
  });
  const database = openDatabase(resolveDatabaseFile(config.databaseUrl));
  migrate(database);
  const provider = new FixtureProvider();
  const app = await buildApp({ config, database, provider, log: noopLog });
  const created = { app, database, provider, config, dir };
  openApps.push(created);
  return created;
}

afterEach(async () => {
  resetRateLimits();
  while (openApps.length) {
    const current = openApps.pop();
    if (!current) break;
    await current.app.close();
    current.database.sqlite.close();
    if (current.dir) fs.rmSync(current.dir, { recursive: true, force: true });
  }
});

async function post(app: TestApp['app'], url: string, body?: unknown) {
  return app.inject({
    method: 'POST',
    url,
    headers: { 'content-type': 'application/json' },
    payload: body ?? {},
  });
}

function entryBody(key: string, externalMessageId?: string) {
  const entry = catalogEntry(key);
  return {
    senderName: entry.senderName,
    senderEmail: entry.senderEmail,
    subject: entry.subject,
    body: entry.body,
    externalMessageId: externalMessageId ?? entry.externalMessageId,
    receivedAt: entry.receivedAt,
  };
}

describe('inbox import', () => {
  it('imports, deduplicates, and keeps one row when two connections race', async () => {
    const ctx = await createTestApp();
    const created = await post(ctx.app, '/api/v1/emails', entryBody('f01'));
    expect(created.statusCode).toBe(201);
    const createdBody = created.json();
    const duplicate = await post(ctx.app, '/api/v1/emails', entryBody('f01'));
    expect(duplicate.statusCode).toBe(200);
    expect(duplicate.json().duplicate).toBe(true);
    expect(duplicate.json().email.id).toBe(createdBody.email.id);

    const other = await createTestApp({ DATABASE_URL: `file:${ctx.database.file}` });
    const payload = {
      senderName: 'Race',
      senderEmail: 'race@example.com',
      subject: 'Same message',
      body: 'Please partner with us on one podcast episode for USD 100 total.',
      receivedAt: '2026-12-16T00:00:00.000Z',
    };
    const [left, right] = await Promise.all([
      post(ctx.app, '/api/v1/emails', payload),
      post(other.app, '/api/v1/emails', payload),
    ]);
    expect([left.statusCode, right.statusCode].sort()).toEqual([200, 201]);

    const racedBody = 'Please partner with us on one podcast episode for USD 100 total.';
    const raced = {
      senderName: 'Race Lock',
      senderEmail: 'race-lock@example.com',
      subject: 'Locked message',
      body: racedBody,
      receivedAt: '2026-12-16T00:00:00.000Z',
    };
    const normalized = normalizeBody(raced.body);
    const state = new Int32Array(new SharedArrayBuffer(4));
    let workerExited = false;
    const worker = new Worker(new URL('./import-race-worker.mjs', import.meta.url), {
      workerData: {
        file: ctx.database.file,
        holdMs: 400,
        state,
        id: '22222222-2222-4222-8222-222222222222',
        fingerprint: emailFingerprint(raced.senderEmail, raced.subject, normalized),
        senderName: raced.senderName,
        senderEmail: raced.senderEmail,
        subject: raced.subject,
        body: normalized,
        receivedAt: raced.receivedAt,
      },
    });
    worker.once('exit', () => {
      workerExited = true;
    });
    try {
      const lockedIn = Atomics.wait(state, 0, 0, 3_000);
      if (lockedIn === 'timed-out') throw new Error('The race worker did not take the write lock.');
      const locked = await post(ctx.app, '/api/v1/emails', raced);
      expect(locked.statusCode).toBe(200);
      expect(locked.json().duplicate).toBe(true);
      expect(locked.json().email.id).toBe('22222222-2222-4222-8222-222222222222');
    } finally {
      if (!workerExited) {
        await new Promise<void>((resolve) => {
          worker.once('exit', () => resolve());
        });
      }
    }

    const count = ctx.database.sqlite.prepare('select count(*) as n from emails where sender_email = ?').get('race@example.com') as {
      n: number;
    };
    expect(count.n).toBe(1);
    const lockedCount = ctx.database.sqlite
      .prepare('select count(*) as n from emails where sender_email = ?')
      .get('race-lock@example.com') as { n: number };
    expect(lockedCount.n).toBe(1);
    expect(pragmaValue(ctx.database.sqlite, 'journal_mode')).toBe('wal');
    expect(Number(pragmaValue(ctx.database.sqlite, 'foreign_keys'))).toBe(1);
  });

  it('returns 409 when an external id is reused with different content', async () => {
    const ctx = await createTestApp();
    await post(ctx.app, '/api/v1/emails', entryBody('f01'));
    const conflict = await post(ctx.app, '/api/v1/emails', {
      ...entryBody('f02'),
      externalMessageId: 'synth-f01',
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe('EXTERNAL_ID_CONFLICT');
    expect(JSON.stringify(conflict.json())).not.toContain('sk-test-secret-value');
  });
});

describe('analysis workflow', () => {
  it('persists a valid F01 opportunity and refuses invalid provider output', async () => {
    const ctx = await createTestApp();
    const created = await post(ctx.app, '/api/v1/emails', entryBody('f01'));
    const id = created.json().email.id as string;
    const analyzed = await post(ctx.app, `/api/v1/emails/${id}/analyze`);
    expect(analyzed.statusCode).toBe(200);
    const detail = analyzed.json();
    expect(detail.email.status).toBe('NEEDS_REVIEW');
    expect(detail.opportunity.budget).toMatchObject({ currency: 'USD', minMinor: 500000, maxMinor: 500000 });
    expect(detail.opportunity.priority).toBe('HIGH');
    expect(detail.opportunity.evidence.some((item: { quote: string }) => item.quote === 'USD 5,000 total')).toBe(true);
    expect(detail.mode.sendsEmail).toBe(false);
    expect(detail.extraction.result.brandName).toBe('Northwind Outfitters');

    const failed = await post(ctx.app, '/api/v1/emails', entryBody('f14'));
    const failedId = failed.json().email.id as string;
    const error = await post(ctx.app, `/api/v1/emails/${failedId}/analyze`);
    expect(error.statusCode).toBe(422);
    expect(error.json().error.code).toBe('INVALID_OUTPUT');
    const stored = await ctx.app.inject({ method: 'GET', url: `/api/v1/emails/${failedId}` });
    expect(stored.json().email.status).toBe('FAILED');
    expect(stored.json().opportunity).toBeNull();
    expect(ctx.provider.callsFor('fixture-control:invalid-json')).toBe(2);
  });

  it('allows only one active analysis and recovers an expired lease', async () => {
    const ctx = await createTestApp();
    const created = await post(ctx.app, '/api/v1/emails', {
      ...entryBody('f02'),
      externalMessageId: 'fixture-control:block',
    });
    const id = created.json().email.id as string;
    const release = armFixtureGate('block');
    const first = post(ctx.app, `/api/v1/emails/${id}/analyze`);
    await waitFor(async () => {
      const current = await ctx.app.inject({ method: 'GET', url: `/api/v1/emails/${id}` });
      return current.json().email.status === 'PROCESSING';
    });
    const second = await post(ctx.app, `/api/v1/emails/${id}/analyze`);
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe('ALREADY_PROCESSING');
    release();
    const finished = await first;
    expect(finished.statusCode).toBe(200);

    const stuck = await post(ctx.app, '/api/v1/emails', {
      senderName: 'Stuck',
      senderEmail: 'stuck@example.com',
      subject: 'Stuck analysis',
      body: 'This message is only here so the lease can expire.',
      receivedAt: '2026-12-01T00:00:00.000Z',
    });
    const stuckId = stuck.json().email.id as string;
    ctx.database.sqlite
      .prepare(
        `update emails
         set status = 'PROCESSING', processing_token = 'expired-token', processing_expires_at = '2020-01-01T00:00:00.000Z'
         where id = ?`,
      )
      .run(stuckId);
    expect(recoverExpiredLeases({ ...ctx, log: noopLog })).toBe(1);
    const after = await ctx.app.inject({ method: 'GET', url: `/api/v1/emails/${stuckId}` });
    expect(after.json().email.status).toBe('FAILED');
    expect(after.json().email.lastErrorCode).toBe('LEASE_EXPIRED');
    const retried = await post(ctx.app, `/api/v1/emails/${stuckId}/analyze`);
    expect(retried.statusCode).toBe(200);
  });

  it('retries a transient fixture failure and does not retry a permanent one', async () => {
    const ctx = await createTestApp();
    const timeout = await post(ctx.app, '/api/v1/emails', {
      senderName: 'Timeout',
      senderEmail: 'timeout@example.com',
      subject: 'Timeout once',
      body: 'We would like to partner on 2 Instagram Reels for USD 800 total. Deadline December 20, 2026.',
      externalMessageId: 'fixture-control:timeout-once',
      receivedAt: '2026-12-16T00:00:00.000Z',
    });
    const timeoutResult = await post(ctx.app, `/api/v1/emails/${timeout.json().email.id}/analyze`);
    expect(timeoutResult.statusCode).toBe(200);
    expect(ctx.provider.callsFor('fixture-control:timeout-once')).toBe(2);

    const permanent = await post(ctx.app, '/api/v1/emails', {
      senderName: 'Permanent',
      senderEmail: 'permanent@example.com',
      subject: 'Permanent',
      body: 'Configuration should fail closed.',
      externalMessageId: 'fixture-control:permanent',
      receivedAt: '2026-12-16T00:00:00.000Z',
    });
    const permanentResult = await post(ctx.app, `/api/v1/emails/${permanent.json().email.id}/analyze`);
    expect(permanentResult.statusCode).toBe(422);
    expect(permanentResult.json().error.code).toBe('PROVIDER_CONFIG');
    expect(JSON.stringify(permanentResult.json())).not.toContain('sk-test-secret-value');
    expect(ctx.provider.callsFor('fixture-control:permanent')).toBe(1);
  });
});

describe('review, draft, and approval', () => {
  it('keeps the original extraction, requires acknowledgement, and approves one immutable snapshot', async () => {
    const ctx = await createTestApp();
    const created = await post(ctx.app, '/api/v1/emails', entryBody('f02'));
    const id = created.json().email.id as string;
    const analyzed = await post(ctx.app, `/api/v1/emails/${id}/analyze`);
    expect(analyzed.json().opportunity.budget.minMinor).toBeNull();
    const earlyDraft = await post(ctx.app, `/api/v1/emails/${id}/drafts`);
    expect(earlyDraft.statusCode).toBe(409);

    const version = analyzed.json().opportunity.version as number;
    const corrected = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/emails/${id}/opportunity`,
      headers: { 'content-type': 'application/json' },
      payload: {
        expectedVersion: version,
        budget: { currency: 'USD', minMinor: 100000, maxMinor: 100000, raw: 'Reviewer entered USD 1,000 total' },
      },
    });
    expect(corrected.statusCode).toBe(200);
    expect(corrected.json().opportunity.priority).toBe('HIGH');
    expect(corrected.json().extraction.result.budget.minMinor).toBeNull();

    const missingAck = await post(ctx.app, `/api/v1/emails/${id}/review`, {
      expectedVersion: corrected.json().opportunity.version,
      acknowledgedMissingFields: [],
    });
    expect(missingAck.statusCode).toBe(409);

    const reviewed = await post(ctx.app, `/api/v1/emails/${id}/review`, {
      expectedVersion: corrected.json().opportunity.version,
      acknowledgedMissingFields: corrected.json().opportunity.missingFields,
    });
    expect(reviewed.statusCode).toBe(200);
    expect(reviewed.json().email.status).toBe('REVIEWED');

    const drafted = await post(ctx.app, `/api/v1/emails/${id}/drafts`);
    expect(drafted.statusCode).toBe(200);
    expect(drafted.json().draft.body).not.toMatch(/\bUSD 9,999\b/);
    const draftId = drafted.json().draft.id as string;
    const editedBody = drafted.json().draft.body.replace('[Your name]', 'Avery Reviewer');
    const edited = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/drafts/${draftId}`,
      headers: { 'content-type': 'application/json' },
      payload: {
        expectedVersion: drafted.json().draft.version,
        subject: drafted.json().draft.subject,
        body: editedBody,
      },
    });
    expect(edited.statusCode).toBe(200);
    const approved = await post(ctx.app, `/api/v1/drafts/${draftId}/approve`, {
      expectedDraftVersion: edited.json().draft.version,
      expectedOpportunityVersion: edited.json().opportunity.version,
      reviewerId: 'local-reviewer',
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.json().email.status).toBe('APPROVED');
    expect(approved.json().approvedSnapshot.body).toContain('Avery Reviewer');
    expect(approved.json().approvedSnapshot.body).not.toContain('[Your name]');
    const again = await post(ctx.app, `/api/v1/drafts/${draftId}/approve`, {
      expectedDraftVersion: edited.json().draft.version,
      expectedOpportunityVersion: edited.json().opportunity.version,
      reviewerId: 'local-reviewer',
    });
    expect(again.statusCode).toBe(200);
    const audits = ctx.database.sqlite
      .prepare(`select count(*) as n from audit_events where email_id = ? and event_type = 'DRAFT_APPROVED'`)
      .get(id) as { n: number };
    expect(audits.n).toBe(1);

    const reopened = await post(ctx.app, `/api/v1/emails/${id}/reopen`);
    expect(reopened.json().email.status).toBe('NEEDS_REVIEW');
    expect(reopened.json().approvedSnapshot.body).toBe(approved.json().approvedSnapshot.body);
    const snapshot = ctx.database.sqlite.prepare('select body, approved_at from drafts where id = ?').get(draftId) as {
      body: string;
      approved_at: string;
    };
    expect(snapshot.body).toContain('Avery Reviewer');
    expect(snapshot.approved_at).toBeTruthy();
  });

  it('keeps reviewed data when draft generation fails and blocks a stale approval', async () => {
    const ctx = await createTestApp();
    const created = await post(ctx.app, '/api/v1/emails', {
      ...entryBody('f08'),
      externalMessageId: 'fixture-control:draft-fail',
    });
    const id = created.json().email.id as string;
    const analyzed = await post(ctx.app, `/api/v1/emails/${id}/analyze`);
    expect(analyzed.statusCode).toBe(200);
    const reviewed = await post(ctx.app, `/api/v1/emails/${id}/review`, {
      expectedVersion: analyzed.json().opportunity.version,
      acknowledgedMissingFields: analyzed.json().opportunity.missingFields,
    });
    expect(reviewed.statusCode).toBe(200);
    const failed = await post(ctx.app, `/api/v1/emails/${id}/drafts`);
    expect(failed.statusCode).toBe(422);
    const after = await ctx.app.inject({ method: 'GET', url: `/api/v1/emails/${id}` });
    expect(after.json().email.status).toBe('REVIEWED');
    expect(after.json().opportunity.intent).toBe(reviewed.json().opportunity.intent);

    const clear = await post(ctx.app, '/api/v1/emails', entryBody('f01'));
    const clearId = clear.json().email.id as string;
    const clearAnalyzed = await post(ctx.app, `/api/v1/emails/${clearId}/analyze`);
    const clearReviewed = await post(ctx.app, `/api/v1/emails/${clearId}/review`, {
      expectedVersion: clearAnalyzed.json().opportunity.version,
      acknowledgedMissingFields: [],
    });
    const clearDraft = await post(ctx.app, `/api/v1/emails/${clearId}/drafts`);
    const draft = clearDraft.json().draft;
    const saved = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/drafts/${draft.id}`,
      headers: { 'content-type': 'application/json' },
      payload: {
        expectedVersion: draft.version,
        subject: draft.subject,
        body: String(draft.body).replace('[Your name]', 'Reviewer'),
      },
    });
    const changed = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/emails/${clearId}/opportunity`,
      headers: { 'content-type': 'application/json' },
      payload: {
        expectedVersion: clearReviewed.json().opportunity.version,
        campaignName: 'Updated campaign',
      },
    });
    expect(changed.statusCode).toBe(200);
    const stale = await post(ctx.app, `/api/v1/drafts/${draft.id}/approve`, {
      expectedDraftVersion: saved.json().draft.version,
      expectedOpportunityVersion: clearReviewed.json().opportunity.version,
    });
    expect(stale.statusCode).toBe(409);
  });
});

describe('validation, pagination, and rate limits', () => {
  it('rejects bad input, pages the inbox, and rate limits analysis', async () => {
    const ctx = await createTestApp();
    const bad = await post(ctx.app, '/api/v1/emails', { senderEmail: 'nope', subject: '', body: '' });
    expect(bad.statusCode).toBe(400);
    expect(JSON.stringify(bad.json())).not.toContain('sk-test-secret-value');
    for (let index = 0; index < 6; index += 1) {
      await post(ctx.app, '/api/v1/emails', {
        senderName: `Sender ${index}`,
        senderEmail: `sender${index}@example.com`,
        subject: `Message ${index}`,
        body: `Synthetic body number ${index} about a partnership.`,
        receivedAt: `2026-12-${String(10 + index).padStart(2, '0')}T00:00:00.000Z`,
      });
    }
    const first = await ctx.app.inject({ method: 'GET', url: '/api/v1/emails?limit=2' });
    expect(first.statusCode).toBe(200);
    const page = first.json();
    expect(page.items).toHaveLength(2);
    const second = await ctx.app.inject({ method: 'GET', url: `/api/v1/emails?limit=2&cursor=${page.nextCursor}` });
    const seen = new Set([...page.items, ...second.json().items].map((item: { id: string }) => item.id));
    expect(seen.size).toBe(4);

    resetRateLimits();
    const limited = await createTestApp({ RATE_LIMIT_MAX: '2' });
    await post(limited.app, '/api/v1/emails/11111111-1111-4111-8111-111111111199/analyze');
    await post(limited.app, '/api/v1/emails/11111111-1111-4111-8111-111111111199/analyze');
    const blocked = await post(limited.app, '/api/v1/emails/11111111-1111-4111-8111-111111111199/analyze');
    expect(blocked.statusCode).toBe(429);
    expect(JSON.stringify(blocked.json())).not.toContain('sk-test-secret-value');
  });
});

async function waitFor(check: () => Promise<boolean>): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < 5_000) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error('Timed out waiting for a condition.');
}
