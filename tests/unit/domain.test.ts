import { describe, expect, it, vi } from 'vitest';
import {
  extractionSchema,
  importEmailSchema,
  daysAfterReceipt,
  isValidIsoDate,
} from '@creatorops/contracts';
import { emailFingerprint } from '../../apps/api/src/domain/fingerprint.js';
import { scanMoney, toMinorUnits } from '../../apps/api/src/domain/money.js';
import { bandForScore, classifyPriority } from '../../apps/api/src/domain/priority.js';
import { postProcess, reviewBlockers } from '../../apps/api/src/domain/postProcess.js';
import { buildFixtureDraft, checkDraftContent } from '../../apps/api/src/domain/draftPolicy.js';
import { canTransition } from '../../apps/api/src/domain/state.js';
import { ProviderError } from '../../apps/api/src/providers/errors.js';
import { withProviderRetry } from '../../apps/api/src/providers/retry.js';
import { sanitizePublicMessage } from '../../apps/api/src/domain/sanitize.js';
import { deterministicExtract } from '../../apps/api/src/domain/deterministicExtract.js';
import { CATALOG, catalogEntry } from '../../apps/api/src/fixtures/catalog.js';
import { csvCell } from '../../apps/api/src/domain/csv.js';

describe('fingerprint', () => {
  it('ignores case and surrounding space on the address, trims the subject, and treats CRLF as LF', () => {
    const left = emailFingerprint(' Maya.Chen@northwind.example ', ' Hello ', 'Line\r\nTwo');
    const right = emailFingerprint('maya.chen@northwind.example', 'Hello', 'Line\nTwo');
    expect(left).toBe(right);
    expect(left).toMatch(/^[a-f0-9]{64}$/);
  });

  it('does not collide when the body text changes and does not include the received time', () => {
    const base = emailFingerprint('a@example.com', 'Subject', 'Body');
    expect(emailFingerprint('a@example.com', 'Subject', 'Body two')).not.toBe(base);
    expect(emailFingerprint('a@example.com', 'Subject', 'Body\n')).toBe(base);
  });
});

describe('extraction schema', () => {
  it('rejects unknown keys, bad quantities, inverted ranges, and invalid dates', () => {
    const valid = catalogEntry('f01').response;
    expect(extractionSchema.safeParse(valid).success).toBe(true);
    expect(extractionSchema.safeParse({ ...valid, extra: true }).success).toBe(false);
    expect(
      extractionSchema.safeParse({
        ...valid,
        deliverables: [{ platform: 'INSTAGRAM', format: 'Reel', quantity: 0 }],
      }).success,
    ).toBe(false);
    expect(
      extractionSchema.safeParse({
        ...valid,
        budget: { currency: 'USD', minMinor: 300, maxMinor: 100, raw: 'nope' },
      }).success,
    ).toBe(false);
    expect(
      extractionSchema.safeParse({
        ...valid,
        timeline: { startDate: null, deadline: '2026-02-30', raw: null },
      }).success,
    ).toBe(false);
    expect(extractionSchema.safeParse({ ...valid, budget: { currency: 'USD', minMinor: null, maxMinor: null, raw: null } }).success).toBe(true);
    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(importEmailSchema.safeParse({ senderEmail: 'not-an-email', subject: 'Hi', body: 'Hello' }).success).toBe(false);
  });
});

describe('money and evidence', () => {
  it('parses exact amounts, ranges, and per-item prices without treating a dollar sign as USD', () => {
    expect(toMinorUnits('5,000')).toBe(500000);
    expect(toMinorUnits('2,000')).toBe(200000);
    const exact = scanMoney('USD 5,000 total');
    expect(exact.conflict).toBe(false);
    expect(exact.hits[0]?.minMinor).toBe(500000);
    const range = scanMoney('Budget EUR 2,000-3,000 total');
    expect(range.conflict).toBe(false);
    expect(range.hits).toHaveLength(1);
    expect(range.hits[0]).toMatchObject({ minMinor: 200000, maxMinor: 300000, currency: 'EUR' });
    const per = scanMoney('USD 600 per Reel');
    expect(per.hits[0]?.perItem).toBe(true);
    expect(per.hits[0]?.minMinor).toBeNull();
    const ambiguous = scanMoney('$4k for a video');
    expect(ambiguous.ambiguousDollar).toBe(true);
    expect(ambiguous.hits).toHaveLength(0);
    const conflict = scanMoney('Budget USD 2,000. Correction, maybe USD 1,500 or 2,500.');
    expect(conflict.conflict).toBe(true);
  });

  it('removes a fabricated budget and keeps a real quote', () => {
    const email = {
      senderName: 'A',
      senderEmail: 'a@example.com',
      subject: 'Hello',
      body: 'We would like to partner. The note says two reels.',
      receivedAt: '2026-12-16T00:00:00.000Z',
    };
    const derived = postProcess(
      {
        intent: 'PARTNERSHIP',
        brandName: 'Invented Brand',
        campaignName: null,
        budget: { currency: 'USD', minMinor: 100000, maxMinor: 100000, raw: 'USD 1,000' },
        deliverables: [],
        platforms: [],
        timeline: { startDate: null, deadline: null, raw: null },
        contact: { name: null, email: null },
        summary: 'A partnership note.',
        evidence: [
          { field: 'intent', quote: 'would like to partner', source: 'body' },
          { field: 'brandName', quote: 'Invented Brand', source: 'body' },
          { field: 'budget.currency', quote: 'USD 1,000', source: 'body' },
          { field: 'budget.minMinor', quote: 'USD 1,000', source: 'body' },
          { field: 'budget.maxMinor', quote: 'USD 1,000', source: 'body' },
          { field: 'budget.raw', quote: 'USD 1,000', source: 'body' },
        ],
      },
      email,
    );
    expect(derived.extraction.brandName).toBeNull();
    expect(derived.extraction.budget.minMinor).toBeNull();
    expect(derived.adjustments.length).toBeGreaterThan(0);
    expect(reviewBlockers(derived)).toEqual([]);
  });
});

describe('priority', () => {
  it('classifies the 39/40 and 69/70 boundaries and applies caps', () => {
    expect(bandForScore(39)).toBe('LOW');
    expect(bandForScore(40)).toBe('MEDIUM');
    expect(bandForScore(69)).toBe('MEDIUM');
    expect(bandForScore(70)).toBe('HIGH');
    const capped = classifyPriority({
      intent: 'GENERAL_INQUIRY',
      qualifyingDetail: true,
      rules: [{ rule: 'TEST', points: 80, detail: 'Injected points for the cap.' }],
    });
    expect(capped.score).toBe(69);
    expect(capped.band).toBe('MEDIUM');
    const spam = classifyPriority({
      intent: 'SPAM_OR_IRRELEVANT',
      qualifyingDetail: true,
      rules: [{ rule: 'TEST', points: 90, detail: 'Ignored for band.' }],
    });
    expect(spam.band).toBe('LOW');
    const quiet = classifyPriority({ intent: 'UNKNOWN', qualifyingDetail: false, rules: [] });
    expect(quiet.band).toBe('LOW');
  });

  it('scores the seeded fixtures from their own receipt dates', () => {
    const expectations: Record<string, { priority: string; score: number; flags: string[] }> = {
      f01: { priority: 'HIGH', score: 90, flags: [] },
      f02: { priority: 'MEDIUM', score: 55, flags: ['MISSING_BUDGET', 'MISSING_TIMELINE'] },
      f08: { priority: 'LOW', score: 0, flags: [] },
      f12: { priority: 'HIGH', score: 70, flags: ['MISSING_TIMELINE'] },
    };
    for (const [key, expected] of Object.entries(expectations)) {
      const entry = catalogEntry(key);
      const derived = postProcess(entry.response!, {
        senderName: entry.senderName,
        senderEmail: entry.senderEmail,
        subject: entry.subject,
        body: entry.body,
        receivedAt: entry.receivedAt,
      });
      expect(derived.priority, key).toBe(expected.priority);
      expect(derived.priorityScore, key).toBe(expected.score);
      expect(derived.flags, key).toEqual(expected.flags);
    }
    expect(daysAfterReceipt('2026-12-16T15:00:00.000Z', '2026-12-28')).toBe(12);
    expect(daysAfterReceipt('2026-12-16T15:00:00.000Z', '2026-12-30')).toBe(14);
    expect(daysAfterReceipt('2026-12-16T15:00:00.000Z', '2026-12-31')).toBe(15);
  });
});

describe('drafts and state', () => {
  it('asks about missing budget and does not invent an amount', () => {
    const draft = buildFixtureDraft({
      subject: 'Hello',
      senderName: 'Jordan',
      brandName: 'Brightpath Snacks',
      campaignName: null,
      budget: { currency: null, minMinor: null, maxMinor: null, raw: null },
      deliverableLines: ['2 video on TIKTOK'],
      timelineRaw: null,
      deadline: null,
      contactName: 'Jordan Lee',
      missingFields: ['budget', 'timeline.deadline'],
      flags: ['MISSING_BUDGET', 'MISSING_TIMELINE'],
    });
    expect(draft.body).toContain('What is the total budget');
    expect(draft.body).not.toMatch(/\$\s*\d/);
    expect(draft.body).not.toMatch(/\bUSD\b/);
    expect(draft.body).toContain('[Your name]');
    const blocked = checkDraftContent(
      { subject: 'Re: Hello', body: 'We accept the deal for USD 9,000.\n[Your name]' },
      { budget: { currency: null, minMinor: null, maxMinor: null, raw: null }, dates: [], rawText: 'Hello' },
    );
    expect(blocked.map((item) => item.code)).toEqual(expect.arrayContaining(['ACCEPTANCE', 'PLACEHOLDER_SIGNOFF', 'UNSUPPORTED_AMOUNT']));
  });

  it('rejects illegal approval and allows the documented transitions', () => {
    expect(canTransition('NEW', 'APPROVED')).toBe(false);
    expect(canTransition('DRAFT_READY', 'APPROVED')).toBe(true);
    expect(canTransition('APPROVED', 'NEEDS_REVIEW')).toBe(true);
    expect(canTransition('FAILED', 'PROCESSING')).toBe(true);
    expect(canTransition('NEW', 'ARCHIVED')).toBe(true);
    expect(canTransition('PROCESSING', 'ARCHIVED')).toBe(false);
  });
});

describe('retry budget', () => {
  it('uses fake timers for a transient retry and does not retry a permanent error', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const pending = withProviderRetry({
      attemptTimeoutMs: 8_000,
      totalTimeoutMs: 25_000,
      maxCalls: 3,
      baseDelayMs: 200,
      random: () => 0,
      run: async () => {
        calls += 1;
        if (calls === 1) throw new ProviderError('server', '503');
        return { ok: true };
      },
      parse: (value) => ({ ok: true as const, data: value }),
    });
    await vi.runAllTimersAsync();
    await expect(pending).resolves.toMatchObject({ calls: 2 });
    vi.useRealTimers();

    let permanentCalls = 0;
    await expect(
      withProviderRetry({
        attemptTimeoutMs: 8_000,
        totalTimeoutMs: 25_000,
        maxCalls: 3,
        baseDelayMs: 200,
        random: () => 0,
        sleep: async () => {
          throw new Error('should not sleep');
        },
        run: async () => {
          permanentCalls += 1;
          throw new ProviderError('permanent', 'bad credentials');
        },
        parse: () => ({ ok: true as const, data: null }),
      }),
    ).rejects.toMatchObject({ category: 'permanent' });
    expect(permanentCalls).toBe(1);
  });

  it('allows one repair and stops after a second invalid payload', async () => {
    let calls = 0;
    const clock = { now: 0 };
    await expect(
      withProviderRetry({
        attemptTimeoutMs: 8_000,
        totalTimeoutMs: 25_000,
        maxCalls: 3,
        baseDelayMs: 5_000,
        now: () => clock.now,
        sleep: async (ms) => {
          clock.now += ms;
        },
        random: () => 0,
        run: async (ctx) => {
          calls += 1;
          if (ctx.repairErrors) return { still: 'bad' };
          return 'not-json';
        },
        parse: (value) =>
          value && typeof value === 'object' && 'ok' in value
            ? { ok: true as const, data: value }
            : { ok: false as const, errors: ['bad'] },
      }),
    ).rejects.toMatchObject({ category: 'invalid_output' });
    expect(calls).toBe(2);
  });

  it('does not start another call when backoff would pass the deadline', async () => {
    let calls = 0;
    const clock = { now: 0 };
    await expect(
      withProviderRetry({
        attemptTimeoutMs: 8_000,
        totalTimeoutMs: 1_000,
        maxCalls: 3,
        baseDelayMs: 5_000,
        now: () => clock.now,
        sleep: async (ms) => {
          clock.now += ms;
        },
        random: () => 0,
        run: async () => {
          calls += 1;
          throw new ProviderError('timeout', 'slow');
        },
        parse: () => ({ ok: false as const, errors: [] }),
      }),
    ).rejects.toMatchObject({ category: 'timeout' });
    expect(calls).toBe(1);
  });
});

describe('parser and sanitizer', () => {
  it('leaves a relative date unknown and records only an explicit currency amount', () => {
    const extracted = deterministicExtract({
      senderName: 'Ada',
      senderEmail: 'ada@example.com',
      subject: 'Question',
      body: 'We would like to partner on 2 Instagram Reels next Friday for USD 800 total.',
      receivedAt: '2026-12-16T00:00:00.000Z',
    });
    expect(extracted.timeline.deadline).toBeNull();
    expect(extracted.timeline.raw).toBe('next Friday');
    expect(extracted.budget.currency).toBe('USD');
    expect(extracted.budget.minMinor).toBe(80000);
    expect(extracted.deliverables[0]?.quantity).toBe(2);
    const derived = postProcess(extracted, {
      senderName: 'Ada',
      senderEmail: 'ada@example.com',
      subject: 'Question',
      body: 'We would like to partner on 2 Instagram Reels next Friday for USD 800 total.',
      receivedAt: '2026-12-16T00:00:00.000Z',
    });
    expect(derived.extraction.budget.minMinor).toBe(80000);
    expect(derived.extraction.timeline.deadline).toBeNull();
  });

  it('strips secrets from public errors', () => {
    const message = sanitizePublicMessage('failure sk-test-secret-value bearer abcdefghijklmnop', [
      'sk-test-secret-value',
    ]);
    expect(message).not.toContain('sk-test-secret-value');
    expect(message).not.toContain('abcdefghijklmnop');
  });

  it('escapes formula-prefixed CSV cells', () => {
    expect(csvCell('=cmd|')).toBe("'=cmd|");
    expect(csvCell('safe')).toBe('safe');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
  });
});

describe('catalog safety', () => {
  it('processes every curated fixture without throwing', () => {
    for (const entry of CATALOG) {
      if (!entry.response) continue;
      const derived = postProcess(entry.response, {
        senderName: entry.senderName,
        senderEmail: entry.senderEmail,
        subject: entry.subject,
        body: entry.body,
        receivedAt: entry.receivedAt,
      });
      expect(derived.extraction.summary.length, entry.key).toBeGreaterThan(0);
      expect(derived.priorityScore, entry.key).toBeGreaterThanOrEqual(0);
      expect(derived.priorityScore, entry.key).toBeLessThanOrEqual(100);
    }
  });
});
