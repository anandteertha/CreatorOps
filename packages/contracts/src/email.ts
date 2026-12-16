import { z } from 'zod';
import { EMAIL_STATUSES, INTENTS, PRIORITIES } from './constants.js';

export const importEmailSchema = z
  .object({
    senderName: z.string().trim().min(1).max(200).nullable().optional(),
    senderEmail: z.string().trim().email().max(320),
    subject: z.string().trim().min(1).max(300),
    body: z.string().min(1).max(20_000),
    externalMessageId: z.string().trim().min(1).max(200).nullable().optional(),
    receivedAt: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

export type ImportEmailInput = z.infer<typeof importEmailSchema>;

export const listEmailsQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.enum(EMAIL_STATUSES).optional(),
  intent: z.enum(INTENTS).optional(),
  priority: z.enum(PRIORITIES).optional(),
  sort: z.enum(['newest', 'priority']).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().min(1).max(500).optional(),
  deals: z.enum(['true', 'false']).optional(),
});

export function normalizeBody(body: string): string {
  return body.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
}
