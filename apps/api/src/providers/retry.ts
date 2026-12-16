import { ProviderError } from './errors.js';

export type ParseResult<T> = { ok: true; data: T } | { ok: false; errors: string[] };

export type RetryRunContext = {
  signal: AbortSignal;
  call: number;
  repairErrors?: string[];
};

export type RetryOptions<T> = {
  run: (context: RetryRunContext) => Promise<unknown>;
  parse: (value: unknown) => ParseResult<T>;
  attemptTimeoutMs: number;
  totalTimeoutMs: number;
  maxCalls: number;
  baseDelayMs: number;
  maxDelayMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
};

export type RetrySuccess<T> = {
  data: T;
  calls: number;
  repairs: number;
};

const DEFAULT_MAX_DELAY = 2_000;
const RETRY_AFTER_CAP_MS = 5_000;

export async function withProviderRetry<T>(options: RetryOptions<T>): Promise<RetrySuccess<T>> {
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;
  const maxDelay = options.maxDelayMs ?? DEFAULT_MAX_DELAY;
  const deadline = now() + options.totalTimeoutMs;
  let calls = 0;
  let repairs = 0;
  let repairErrors: string[] | undefined;
  let lastError = new ProviderError('timeout', 'The provider attempt budget was exhausted.');

  while (calls < options.maxCalls) {
    if (now() >= deadline) break;
    const remaining = deadline - now();
    const attemptTimeout = Math.max(1, Math.min(options.attemptTimeoutMs, remaining));
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(timeoutReason());
    }, attemptTimeout);
    if (typeof timer.unref === 'function') timer.unref();
    calls += 1;
    try {
      const value = await options.run({ signal: controller.signal, call: calls, repairErrors });
      clearTimeout(timer);
      const parsed = options.parse(value);
      if (parsed.ok) return { data: parsed.data, calls, repairs };
      if (repairs >= 1 || calls >= options.maxCalls) {
        throw new ProviderError(
          'invalid_output',
          'The provider returned data that did not match the required format.',
        );
      }
      repairs += 1;
      repairErrors = parsed.errors.slice(0, 12);
      continue;
    } catch (error) {
      clearTimeout(timer);
      const classified = asProviderError(error, controller.signal.aborted);
      lastError = classified;
      if (classified.category === 'invalid_output' || classified.category === 'permanent') throw classified;
      if (calls >= options.maxCalls || now() >= deadline) throw classified;
      const delay = computeDelay({
        call: calls,
        retryAfterMs: classified.retryAfterMs,
        baseDelayMs: options.baseDelayMs,
        maxDelayMs: maxDelay,
        remainingMs: deadline - now(),
        random,
      });
      if (delay == null) throw classified;
      await sleep(delay);
      repairErrors = undefined;
    }
  }

  throw lastError;
}

export function computeDelay(input: {
  call: number;
  retryAfterMs?: number;
  baseDelayMs: number;
  maxDelayMs: number;
  remainingMs: number;
  random: () => number;
}): number | null {
  const exponential = Math.min(input.maxDelayMs, input.baseDelayMs * 2 ** Math.max(0, input.call - 1));
  const jitter = Math.floor(input.random() * Math.min(100, Math.max(input.baseDelayMs, 1)));
  let delay = exponential + jitter;
  if (input.retryAfterMs != null && Number.isFinite(input.retryAfterMs)) {
    delay = Math.max(delay, input.retryAfterMs);
  }
  delay = Math.min(delay, input.maxDelayMs, RETRY_AFTER_CAP_MS);
  if (delay >= input.remainingMs) return null;
  return Math.max(0, delay);
}

function asProviderError(error: unknown, aborted: boolean): ProviderError {
  if (error instanceof ProviderError) return error;
  if (aborted || (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))) {
    return new ProviderError('timeout', 'The provider attempt timed out.');
  }
  return new ProviderError('permanent', 'The provider request failed.');
}

function timeoutReason(): Error {
  const error = new Error('Timeout');
  error.name = 'TimeoutError';
  return error;
}
