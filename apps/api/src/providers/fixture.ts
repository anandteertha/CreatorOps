import type { Budget, Currency, FlagCode } from '@creatorops/contracts';
import { CURRENCIES } from '@creatorops/contracts';
import { buildFixtureDraft } from '../domain/draftPolicy.js';
import { deterministicExtract } from '../domain/deterministicExtract.js';
import { emailFingerprint } from '../domain/fingerprint.js';
import { CATALOG } from '../fixtures/catalog.js';
import { ProviderError } from './errors.js';
import type { AiProvider, ProviderDraftInput, ProviderEmailInput } from './types.js';

const gates = new Map<string, Promise<void>>();

/** Test hook. Production never arms a gate, so a block-control message fails closed. */
export function armFixtureGate(key: string): () => void {
  let release = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  gates.set(key, promise);
  return () => {
    release();
    gates.delete(key);
  };
}

export class FixtureProvider implements AiProvider {
  readonly name = 'fixture';
  readonly model = 'fixture-deterministic-v1';
  private readonly calls = new Map<string, number>();
  private readonly byExternal = new Map<string, unknown>();
  private readonly byFingerprint = new Map<string, unknown>();

  constructor() {
    for (const entry of CATALOG) {
      if (!entry.response) continue;
      const fingerprint = emailFingerprint(entry.senderEmail, entry.subject, entry.body);
      this.byExternal.set(entry.externalMessageId, entry.response);
      this.byFingerprint.set(fingerprint, entry.response);
    }
  }

  callsFor(key: string): number {
    return this.calls.get(key) ?? 0;
  }

  async extract(input: ProviderEmailInput, signal: AbortSignal): Promise<unknown> {
    const key = input.externalMessageId ?? input.fingerprint;
    this.bump(key);
    this.assertLive(signal);
    const control = input.externalMessageId ?? '';
    const attempt = this.calls.get(key) ?? 1;
    if (control === 'fixture-control:block') {
      const gate = gates.get('block');
      if (!gate) throw new ProviderError('timeout', 'The fixture block gate was not armed.');
      await gate;
      this.assertLive(signal);
    }
    if (control === 'fixture-control:invalid-json') return 'this is not json';
    if (control === 'fixture-control:repair-once' && attempt === 1) return { nope: true };
    if (control === 'fixture-control:timeout-once' && attempt === 1) {
      throw new ProviderError('timeout', 'Simulated timeout.');
    }
    if (control === 'fixture-control:always-timeout') throw new ProviderError('timeout', 'Simulated timeout.');
    if (control === 'fixture-control:permanent') {
      throw new ProviderError('permanent', 'The provider rejected the credentials or model configuration.');
    }
    if (control === 'fixture-control:server-once' && attempt === 1) {
      throw new ProviderError('server', 'The provider returned a temporary error.');
    }
    const curated = this.byExternal.get(control) ?? this.byFingerprint.get(input.fingerprint);
    if (curated) return structuredClone(curated);
    return deterministicExtract({
      senderName: input.senderName,
      senderEmail: input.senderEmail,
      subject: input.subject,
      body: input.body,
      receivedAt: input.receivedAt,
    });
  }

  async draft(input: ProviderDraftInput, signal: AbortSignal): Promise<unknown> {
    const key = `draft:${input.externalMessageId ?? input.email.subject}`;
    this.bump(key);
    this.assertLive(signal);
    if (input.externalMessageId === 'fixture-control:draft-fail') {
      throw new ProviderError('server', 'Simulated draft failure.');
    }
    const currency = isCurrency(input.reviewed.budgetCurrency) ? input.reviewed.budgetCurrency : null;
    const budget: Budget = {
      currency,
      minMinor: input.reviewed.budgetMinMinor,
      maxMinor: input.reviewed.budgetMaxMinor,
      raw: input.reviewed.budgetRaw,
    };
    return buildFixtureDraft({
      subject: input.email.subject,
      senderName: input.email.senderName,
      brandName: input.reviewed.brandName,
      campaignName: input.reviewed.campaignName,
      budget,
      deliverableLines: input.reviewed.deliverableLines,
      timelineRaw: input.reviewed.timelineRaw,
      deadline: input.reviewed.deadline,
      contactName: input.reviewed.contactName,
      missingFields: input.reviewed.missingFields,
      flags: input.reviewed.flags.filter(isFlag),
    });
  }

  private bump(key: string): void {
    this.calls.set(key, (this.calls.get(key) ?? 0) + 1);
  }

  private assertLive(signal: AbortSignal): void {
    if (signal.aborted) throw new ProviderError('timeout', 'The provider attempt timed out.');
  }
}

function isCurrency(value: string | null): value is Currency {
  return value != null && (CURRENCIES as readonly string[]).includes(value);
}

function isFlag(value: string): value is FlagCode {
  return [
    'MISSING_BUDGET',
    'AMBIGUOUS_CURRENCY',
    'MISSING_DELIVERABLES',
    'MISSING_TIMELINE',
    'CONFLICTING_TERMS',
    'UNVERIFIED_EVIDENCE',
    'SUSPICIOUS_INSTRUCTIONS',
    'PAST_DEADLINE',
  ].includes(value);
}
