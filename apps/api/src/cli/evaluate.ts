import fs from 'node:fs';
import path from 'node:path';
import { extractionSchema } from '@creatorops/contracts';
import { postProcess } from '../domain/postProcess.js';
import { CATALOG } from '../fixtures/catalog.js';
import { repoRoot } from '../paths.js';
import { FixtureProvider } from '../providers/fixture.js';
import { ProviderError } from '../providers/errors.js';

type FieldSnapshot = {
  intent: string;
  brandName: string | null;
  currency: string | null;
  minMinor: number | null;
  maxMinor: number | null;
  raw: string | null;
  deliverables: string;
  deadline: string | null;
  timelineRaw: string | null;
  priority: string;
  score: number;
  flags: string;
  missing: string;
};

const EXPECTED: Record<string, Partial<FieldSnapshot> & { schemaValid: boolean }> = {
  f01: {
    schemaValid: true,
    intent: 'PARTNERSHIP',
    currency: 'USD',
    minMinor: 500000,
    maxMinor: 500000,
    deadline: '2026-12-28',
    priority: 'HIGH',
    score: 90,
    flags: '',
  },
  f02: {
    schemaValid: true,
    intent: 'PARTNERSHIP',
    currency: null,
    minMinor: null,
    maxMinor: null,
    raw: null,
    priority: 'MEDIUM',
    score: 55,
    flags: 'MISSING_BUDGET, MISSING_TIMELINE',
  },
  f08: { schemaValid: true, intent: 'SPAM_OR_IRRELEVANT', priority: 'LOW', score: 0, flags: '' },
  f09: {
    schemaValid: true,
    currency: null,
    minMinor: null,
    maxMinor: null,
    priority: 'LOW',
  },
  f12: { schemaValid: true, currency: 'CAD', minMinor: 250000, maxMinor: 250000, priority: 'HIGH', score: 70 },
  f14: { schemaValid: false },
};

function percentile(values: number[], ratio: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(ratio * sorted.length) - 1));
  return sorted[index] ?? null;
}

function quoteInSource(quote: string, source: string, email: { subject: string; body: string; senderName: string | null; senderEmail: string }): boolean {
  const haystack =
    source === 'subject' ? email.subject : source === 'sender' ? `${email.senderName ?? ''} ${email.senderEmail}` : email.body;
  return haystack.includes(quote);
}

const provider = new FixtureProvider();
const rows: string[] = [];
const mismatches: string[] = [];
let schemaFirst = 0;
let persisted = 0;
let evidenceQuotes = 0;
let evidenceValid = 0;
let removedClaims = 0;
const latencies: number[] = [];

for (const entry of CATALOG) {
  const started = performance.now();
  let raw: unknown;
  let failed = false;
  try {
    raw = await provider.extract(
      {
        externalMessageId: entry.externalMessageId,
        fingerprint: entry.key,
        senderName: entry.senderName,
        senderEmail: entry.senderEmail,
        subject: entry.subject,
        body: entry.body,
        receivedAt: entry.receivedAt,
      },
      new AbortController().signal,
    );
  } catch (error) {
    failed = true;
    raw = error instanceof ProviderError ? error.category : 'error';
  }
  const elapsed = performance.now() - started;
  latencies.push(elapsed);
  const parsed = extractionSchema.safeParse(raw);
  if (parsed.success) schemaFirst += 1;
  const expected = EXPECTED[entry.key];
  if (expected && expected.schemaValid !== parsed.success && expected.schemaValid !== undefined) {
    mismatches.push(`${entry.key} schema validity expected ${expected.schemaValid}`);
  }
  if (!parsed.success) {
    rows.push(`| ${entry.key} | ${entry.label} | no | — | ${failed ? String(raw) : 'invalid output'} | ${elapsed.toFixed(1)} |`);
    continue;
  }
  const email = {
    senderName: entry.senderName,
    senderEmail: entry.senderEmail,
    subject: entry.subject,
    body: entry.body,
    receivedAt: entry.receivedAt,
  };
  for (const item of parsed.data.evidence) {
    evidenceQuotes += 1;
    if (quoteInSource(item.quote, item.source, email)) evidenceValid += 1;
  }
  const derived = postProcess(parsed.data, email);
  persisted += 1;
  removedClaims += derived.adjustments.length;
  const snapshot: FieldSnapshot = {
    intent: derived.extraction.intent,
    brandName: derived.extraction.brandName,
    currency: derived.extraction.budget.currency,
    minMinor: derived.extraction.budget.minMinor,
    maxMinor: derived.extraction.budget.maxMinor,
    raw: derived.extraction.budget.raw,
    deliverables: derived.extraction.deliverables
      .map((item) => `${item.quantity ?? '?' } ${item.format ?? '?'} ${item.platform ?? '?'}`)
      .join('; '),
    deadline: derived.extraction.timeline.deadline,
    timelineRaw: derived.extraction.timeline.raw,
    priority: derived.priority,
    score: derived.priorityScore,
    flags: derived.flags.join(', '),
    missing: derived.missingFields.join(', '),
  };
  if (expected) {
    for (const [key, value] of Object.entries(expected)) {
      if (key === 'schemaValid') continue;
      const actual = snapshot[key as keyof FieldSnapshot];
      if (actual !== value) {
        mismatches.push(
          `${entry.key} ${key}: expected ${JSON.stringify(value)} got ${JSON.stringify(actual)}`,
        );
      }
    }
  }
  const budget =
    snapshot.minMinor == null && snapshot.maxMinor == null
      ? `raw ${snapshot.raw ?? 'null'}`
      : `${snapshot.currency ?? 'null'} ${snapshot.minMinor ?? 'null'}-${snapshot.maxMinor ?? 'null'}`;
  rows.push(
    `| ${entry.key} | ${entry.label} | yes | ${snapshot.intent} / ${snapshot.priority} ${snapshot.score} | ${budget}; flags ${snapshot.flags || 'none'}; missing ${snapshot.missing || 'none'} | ${elapsed.toFixed(1)} |`,
  );
}

const live = process.env.EVALUATE_LIVE === 'true' ? 'REQUESTED but this command does not call a live model unless a future opt-in runner is configured. Treated as NOT RUN.' : 'NOT RUN';
const report = `# CreatorOps evaluation

Generated by \`npm run evaluate\`. Fixture results describe the deterministic provider only. They are not evidence of live model accuracy.

- Sample count: ${CATALOG.length} seeded messages
- Provider: fixture
- Model: fixture-deterministic-v1
- Schema version: 1.0.0
- Extraction prompt version: extraction-v1
- Schema-valid on the first provider response: ${schemaFirst}/${CATALOG.length}
- Schema-valid after the provider repair budget: ${schemaFirst}/${CATALOG.length} for this fixture run. F14 is permanently invalid and is not repaired into a record. The application retry policy allows one repair call; that path is covered by unit tests, not by this curated set.
- Records persisted after evidence and safety checks: ${persisted}/${CATALOG.length}
- Evidence quotes that are exact substrings of the declared source, before safety clearing: ${evidenceValid}/${evidenceQuotes || 0}
- Adjustment notes recorded while clearing unsupported claims: ${removedClaims}
- Processing latency, fixture calls only, milliseconds: p50 ${percentile(latencies, 0.5)?.toFixed(1) ?? 'n/a'}, p95 ${percentile(latencies, 0.95)?.toFixed(1) ?? 'n/a'} (n=${latencies.length}). This is descriptive for a local function call.
- Live provider: ${live}
- Emails sent: 0

Normalization used for the locked rows: currency codes and minor units after evidence checks, null when an amount was not supported, priority score from the deterministic rules, and flag codes in storage order.

| Fixture | Label | Schema valid | Intent / priority | Budget and flags | ms |
|---|---|---|---|---|---|
${rows.join('\n')}

${mismatches.length ? `Locked comparisons failed:\n\n${mismatches.map((item) => `- ${item}`).join('\n')}` : 'Locked comparisons for F01, F02, F08, F09, F12, and F14 matched this run.'}
`;

const destination = path.join(repoRoot, 'docs', 'evaluation.md');
fs.mkdirSync(path.dirname(destination), { recursive: true });
fs.writeFileSync(destination, report);
console.log(report);
if (mismatches.length) {
  console.error(`Evaluation mismatches: ${mismatches.length}`);
  process.exit(1);
}
