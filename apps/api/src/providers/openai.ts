import { DRAFT_SYSTEM_PROMPT, EXTRACTION_SYSTEM_PROMPT } from './prompts.js';
import { ProviderError } from './errors.js';
import type { AiProvider, ProviderDraftInput, ProviderEmailInput } from './types.js';

type FetchLike = typeof fetch;

const extractionJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'intent',
    'brandName',
    'campaignName',
    'budget',
    'deliverables',
    'platforms',
    'timeline',
    'contact',
    'summary',
    'evidence',
  ],
  properties: {
    intent: { type: 'string', enum: ['PARTNERSHIP', 'FOLLOW_UP', 'GENERAL_INQUIRY', 'SPAM_OR_IRRELEVANT', 'UNKNOWN'] },
    brandName: { type: ['string', 'null'] },
    campaignName: { type: ['string', 'null'] },
    budget: {
      type: 'object',
      additionalProperties: false,
      required: ['currency', 'minMinor', 'maxMinor', 'raw'],
      properties: {
        currency: { type: ['string', 'null'], enum: ['USD', 'EUR', 'GBP', 'CAD', 'INR', null] },
        minMinor: { type: ['integer', 'null'] },
        maxMinor: { type: ['integer', 'null'] },
        raw: { type: ['string', 'null'] },
      },
    },
    deliverables: { type: 'array', items: { type: 'object' } },
    platforms: { type: 'array', items: { type: 'string' } },
    timeline: { type: 'object' },
    contact: { type: 'object' },
    summary: { type: 'string' },
    evidence: { type: 'array', items: { type: 'object' } },
  },
} as const;

const draftJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['subject', 'body'],
  properties: {
    subject: { type: 'string' },
    body: { type: 'string' },
  },
} as const;

export class OpenAiCompatibleProvider implements AiProvider {
  readonly name = 'openai';

  constructor(
    readonly model: string,
    private readonly apiKey: string,
    private readonly baseUrl: string,
    private readonly jsonMode: 'json_schema' | 'json_object',
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  extract(input: ProviderEmailInput, signal: AbortSignal): Promise<unknown> {
    return this.complete(
      EXTRACTION_SYSTEM_PROMPT,
      {
        task: 'extract',
        untrustedEmail: {
          senderName: input.senderName,
          senderEmail: input.senderEmail,
          subject: input.subject,
          body: input.body,
          receivedAt: input.receivedAt,
        },
        repairErrors: input.repairErrors ?? null,
      },
      'extraction',
      extractionJsonSchema,
      signal,
    );
  }

  draft(input: ProviderDraftInput, signal: AbortSignal): Promise<unknown> {
    return this.complete(
      DRAFT_SYSTEM_PROMPT,
      {
        task: 'draft',
        untrustedEmail: input.email,
        reviewedOpportunity: input.reviewed,
        repairErrors: input.repairErrors ?? null,
      },
      'draft',
      draftJsonSchema,
      signal,
    );
  }

  private async complete(
    system: string,
    userData: unknown,
    schemaName: string,
    schema: object,
    signal: AbortSignal,
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        signal,
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          temperature: 0,
          max_tokens: 1600,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: JSON.stringify(userData) },
          ],
          response_format:
            this.jsonMode === 'json_schema'
              ? { type: 'json_schema', json_schema: { name: schemaName, strict: true, schema } }
              : { type: 'json_object' },
        }),
      });
    } catch (error) {
      if (signal.aborted || (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))) {
        throw new ProviderError('timeout', 'The provider attempt timed out.');
      }
      throw new ProviderError('server', 'The provider could not be reached.');
    }

    if (!response.ok) {
      if (response.status === 429) {
        const header = Number(response.headers.get('retry-after'));
        throw new ProviderError(
          'rate_limit',
          'The provider rate limit was reached.',
          Number.isFinite(header) ? header * 1000 : undefined,
        );
      }
      if (response.status === 408 || response.status >= 500) {
        throw new ProviderError('server', `The provider returned status ${response.status}.`);
      }
      throw new ProviderError('permanent', `The provider rejected the request with status ${response.status}.`);
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || content.trim().length === 0) {
      throw new ProviderError('invalid_output', 'The provider returned an empty response.');
    }
    return content;
  }
}
