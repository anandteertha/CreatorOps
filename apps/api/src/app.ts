import { randomUUID } from 'node:crypto';
import path from 'node:path';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SCHEMA_VERSION } from '@creatorops/contracts';
import {
  approveDraftSchema,
  editDraftSchema,
  importEmailSchema,
  listEmailsQuerySchema,
  opportunityPatchSchema,
  reviewSchema,
} from '@creatorops/contracts';
import type { AppConfig } from './config.js';
import type { AppDatabase } from './db/client.js';
import { repoRoot } from './paths.js';
import { sanitizePublicMessage } from './domain/sanitize.js';
import type { AiProvider } from './providers/types.js';
import { ApiError } from './services/errors.js';
import {
  analyzeEmail,
  approveDraft,
  archiveEmail,
  confirmReview,
  correctOpportunity,
  editDraft,
  emailDetail,
  generateDraft,
  importEmail,
  listActivity,
  listEmails,
  metrics,
  opportunitiesCsv,
  reopenEmail,
  requireEmail,
  type OpsContext,
} from './services/runtime.js';
import { consumeRateLimit } from './services/rateLimit.js';
import { type Log } from './services/store.js';

export type BuildAppOptions = {
  config: AppConfig;
  database: AppDatabase;
  provider: AiProvider;
  log?: Log;
};

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.log ? false : options.config.logLevel === 'silent' ? false : { level: options.config.logLevel },
    bodyLimit: 64 * 1024,
    genReqId: () => randomUUID(),
    requestIdHeader: 'x-request-id',
  });
  const log = options.log ?? loggerAdapter(app);
  const ctx: OpsContext = {
    database: options.database,
    config: options.config,
    provider: options.provider,
    log,
  };

  await app.register(cors, { origin: options.config.webOrigin, methods: ['GET', 'POST', 'PATCH', 'OPTIONS'] });
  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('x-frame-options', 'DENY');
    reply.header('x-request-id', request.id);
  });

  app.setErrorHandler((error, request, reply) => {
    const requestId = request.id;
    const secrets = [options.config.apiKey];
    if (error instanceof ApiError) {
      return reply.status(error.statusCode).send({
        error: {
          code: error.code,
          message: sanitizePublicMessage(error.message, secrets),
          requestId,
          ...(error.details ? { details: error.details } : {}),
        },
      });
    }
    const statusCode = statusOf(error);
    if (statusCode === 413) {
      return reply.status(413).send({
        error: { code: 'PAYLOAD_TOO_LARGE', message: 'The request is too large.', requestId },
      });
    }
    if (statusCode === 415 || statusCode === 400) {
      return reply.status(statusCode).send({
        error: { code: 'VALIDATION', message: 'The request is not valid JSON.', requestId },
      });
    }
    request.log.error({ requestId, name: error instanceof Error ? error.name : 'Error' }, 'unhandled error');
    return reply.status(500).send({
      error: { code: 'INTERNAL', message: 'Something went wrong.', requestId },
    });
  });

  app.get('/api/v1/health', async () => ({
    ok: true,
    db: 'up',
    provider: {
      mode: options.config.provider,
      name: options.provider.name,
      model: options.provider.model,
      simulated: options.config.provider === 'fixture',
    },
    schemaVersion: SCHEMA_VERSION,
    sendsEmail: false,
  }));

  app.get('/api/v1/emails', async (request) => {
    const query = parse(listEmailsQuerySchema, request.query, 'query');
    return listEmails(ctx, query);
  });

  app.post('/api/v1/emails', async (request, reply) => {
    const body = parse(importEmailSchema, request.body, 'body');
    const result = importEmail(ctx, body);
    return reply.status(result.statusCode).send({ ...result.detail, duplicate: result.duplicate });
  });

  app.get('/api/v1/emails/:id', async (request) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), request.params, 'params');
    requireEmail(ctx.database, id);
    return emailDetail(ctx.database, ctx.config, id);
  });

  app.post('/api/v1/emails/:id/analyze', async (request) => {
    limit(request.ip, 'analyze', options.config);
    const { id } = parse(z.object({ id: z.string().uuid() }), request.params, 'params');
    return analyzeEmail(ctx, id, request.id);
  });

  app.patch('/api/v1/emails/:id/opportunity', async (request) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), request.params, 'params');
    const body = parse(opportunityPatchSchema, request.body, 'body');
    return correctOpportunity(ctx, id, body);
  });

  app.post('/api/v1/emails/:id/review', async (request) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), request.params, 'params');
    const body = parse(reviewSchema, request.body, 'body');
    return confirmReview(ctx, id, body);
  });

  app.post('/api/v1/emails/:id/drafts', async (request) => {
    limit(request.ip, 'draft', options.config);
    const { id } = parse(z.object({ id: z.string().uuid() }), request.params, 'params');
    return generateDraft(ctx, id, request.id);
  });

  app.patch('/api/v1/drafts/:id', async (request) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), request.params, 'params');
    const body = parse(editDraftSchema, request.body, 'body');
    return editDraft(ctx, id, body);
  });

  app.post('/api/v1/drafts/:id/approve', async (request) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), request.params, 'params');
    const body = parse(approveDraftSchema, request.body, 'body');
    return approveDraft(ctx, id, body);
  });

  app.post('/api/v1/emails/:id/archive', async (request) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), request.params, 'params');
    return archiveEmail(ctx, id);
  });

  app.post('/api/v1/emails/:id/reopen', async (request) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), request.params, 'params');
    return reopenEmail(ctx, id);
  });

  app.get('/api/v1/emails/:id/activity', async (request) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), request.params, 'params');
    requireEmail(ctx.database, id);
    return { items: emailDetail(ctx.database, ctx.config, id).activity };
  });

  app.get('/api/v1/activity', async (request) => {
    const query = parse(z.object({ limit: z.coerce.number().int().min(1).max(100).optional() }), request.query, 'query');
    return listActivity(ctx, query.limit ?? 50);
  });

  app.get('/api/v1/metrics', async () => metrics(ctx));

  app.get('/api/v1/opportunities.csv', async (_request, reply) => {
    const csv = opportunitiesCsv(ctx);
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', 'attachment; filename="creatorops-opportunities.csv"')
      .send(csv);
  });

  if (options.config.serveStatic) {
    const webDist = path.join(repoRoot, 'apps', 'web', 'dist');
    await app.register(fastifyStatic, { root: webDist });
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api')) {
        return reply.status(404).send({
          error: { code: 'NOT_FOUND', message: 'Not found.', requestId: request.id },
        });
      }
      return reply.status(200).type('text/html').sendFile('index.html');
    });
  } else {
    app.setNotFoundHandler((request, reply) => {
      reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Not found.', requestId: request.id } });
    });
  }

  return app;
}

function parse<T>(schema: z.ZodType<T>, value: unknown, source: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new ApiError(400, 'VALIDATION', `The ${source} is not valid.`, {
      issues: parsed.error.issues.slice(0, 8).map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }
  return parsed.data;
}

function limit(ip: string, bucket: string, config: AppConfig): void {
  const allowed = consumeRateLimit(`${ip}:${bucket}`, config.rateLimitMax, config.rateLimitWindowMs);
  if (!allowed) throw new ApiError(429, 'RATE_LIMITED', 'Too many analysis requests. Wait a moment and try again.');
}

function statusOf(error: unknown): number {
  if (typeof error === 'object' && error && 'statusCode' in error && typeof error.statusCode === 'number') {
    return error.statusCode;
  }
  return 500;
}

function loggerAdapter(app: FastifyInstance): Log {
  return {
    info(obj, msg) {
      app.log.info(obj, msg);
    },
    warn(obj, msg) {
      app.log.warn(obj, msg);
    },
    error(obj, msg) {
      app.log.error(obj, msg);
    },
  };
}
