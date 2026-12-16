import { z } from 'zod';

const schema = z.object({
  AI_PROVIDER: z.enum(['fixture', 'openai']).default('fixture'),
  AI_MODEL: z.string().default(''),
  AI_API_KEY: z.string().default(''),
  AI_BASE_URL: z.string().default(''),
  AI_JSON_MODE: z.enum(['json_schema', 'json_object']).default('json_schema'),
  DATABASE_URL: z.string().default('file:./data/creatorops.db'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),
  AI_ATTEMPT_TIMEOUT_MS: z.coerce.number().int().positive().default(8_000),
  AI_TOTAL_TIMEOUT_MS: z.coerce.number().int().positive().default(25_000),
  AI_RETRY_BASE_MS: z.coerce.number().int().nonnegative().default(200),
  AI_MAX_PROVIDER_CALLS: z.coerce.number().int().min(1).max(3).default(3),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  LOG_LEVEL: z.string().default('info'),
  REVIEWER_ID: z.string().trim().min(1).max(80).default('local-reviewer'),
  STORE_RAW_PROVIDER_OUTPUT: z.enum(['true', 'false']).default('false'),
  SERVE_STATIC: z.enum(['true', 'false']).default('false'),
});

export type AppConfig = {
  provider: 'fixture' | 'openai';
  model: string;
  apiKey: string;
  baseUrl: string;
  jsonMode: 'json_schema' | 'json_object';
  databaseUrl: string;
  host: string;
  port: number;
  webOrigin: string;
  attemptTimeoutMs: number;
  totalTimeoutMs: number;
  retryBaseMs: number;
  maxProviderCalls: number;
  rateLimitMax: number;
  rateLimitWindowMs: number;
  logLevel: string;
  reviewerId: string;
  storeRawProviderOutput: boolean;
  serveStatic: boolean;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issue = parsed.error.issues.map((item) => `${item.path.join('.')}: ${item.message}`).join('; ');
    throw new Error(`Invalid server configuration. ${issue}`);
  }
  const value = parsed.data;
  if (value.AI_TOTAL_TIMEOUT_MS < value.AI_ATTEMPT_TIMEOUT_MS) {
    throw new Error('AI_TOTAL_TIMEOUT_MS must be greater than or equal to AI_ATTEMPT_TIMEOUT_MS.');
  }
  let model = value.AI_MODEL.trim();
  let baseUrl = value.AI_BASE_URL.trim();
  const apiKey = value.AI_API_KEY.trim();
  if (value.AI_PROVIDER === 'openai') {
    if (!apiKey) throw new Error('AI_PROVIDER=openai requires AI_API_KEY. The key is read only on the server.');
    if (!model) throw new Error('AI_PROVIDER=openai requires AI_MODEL. Set the model name in the environment.');
    if (!baseUrl) baseUrl = 'https://api.openai.com/v1';
    let url: URL;
    try {
      url = new URL(baseUrl);
    } catch {
      throw new Error('AI_BASE_URL must be an absolute http(s) URL.');
    }
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
      throw new Error('AI_BASE_URL must use https, or http only for localhost.');
    }
  } else {
    model = 'fixture-deterministic-v1';
    baseUrl = '';
  }
  return {
    provider: value.AI_PROVIDER,
    model,
    apiKey,
    baseUrl: baseUrl.replace(/\/$/, ''),
    jsonMode: value.AI_JSON_MODE,
    databaseUrl: value.DATABASE_URL,
    host: value.HOST,
    port: value.PORT,
    webOrigin: value.WEB_ORIGIN,
    attemptTimeoutMs: value.AI_ATTEMPT_TIMEOUT_MS,
    totalTimeoutMs: value.AI_TOTAL_TIMEOUT_MS,
    retryBaseMs: value.AI_RETRY_BASE_MS,
    maxProviderCalls: value.AI_MAX_PROVIDER_CALLS,
    rateLimitMax: value.RATE_LIMIT_MAX,
    rateLimitWindowMs: value.RATE_LIMIT_WINDOW_MS,
    logLevel: value.LOG_LEVEL,
    reviewerId: value.REVIEWER_ID,
    storeRawProviderOutput: value.STORE_RAW_PROVIDER_OUTPUT === 'true',
    serveStatic: value.SERVE_STATIC === 'true' || env.NODE_ENV === 'production',
  };
}
