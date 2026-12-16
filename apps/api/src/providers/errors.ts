export type ProviderErrorCategory = 'timeout' | 'rate_limit' | 'server' | 'permanent' | 'invalid_output';

export class ProviderError extends Error {
  readonly category: ProviderErrorCategory;
  readonly retryAfterMs?: number;

  constructor(category: ProviderErrorCategory, message: string, retryAfterMs?: number) {
    super(message);
    this.name = 'ProviderError';
    this.category = category;
    this.retryAfterMs = retryAfterMs;
  }
}

export function isTransient(error: ProviderError): boolean {
  return error.category === 'timeout' || error.category === 'rate_limit' || error.category === 'server';
}
