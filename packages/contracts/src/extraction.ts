import { z } from 'zod';
import {
  CURRENCIES,
  EVIDENCE_SOURCES,
  INTENTS,
  MAX_MINOR_UNITS,
  PLATFORMS,
} from './constants.js';
import { isValidIsoDate } from './dates.js';

const evidenceField = z
  .string()
  .min(1)
  .max(80)
  .regex(
    /^(intent|brandName|campaignName|summary|budget\.(currency|minMinor|maxMinor|raw)|timeline\.(startDate|deadline|raw)|contact\.(name|email)|deliverables\.(?:[0-9]|1\d)\.(platform|format|quantity))$/,
    'Evidence field is not an allowlisted path',
  );

export const evidenceSchema = z
  .object({
    field: evidenceField,
    quote: z.string().min(1).max(500),
    source: z.enum(EVIDENCE_SOURCES),
  })
  .strict();

export type Evidence = z.infer<typeof evidenceSchema>;

const minor = z.number().int().nonnegative().max(MAX_MINOR_UNITS).nullable();

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(isValidIsoDate, 'Invalid calendar date')
  .nullable();

export const budgetSchema = z
  .object({
    currency: z.enum(CURRENCIES).nullable(),
    minMinor: minor,
    maxMinor: minor,
    raw: z.string().min(1).max(300).nullable(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      value.minMinor != null &&
      value.maxMinor != null &&
      value.minMinor > value.maxMinor
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['minMinor'],
        message: 'budget minMinor cannot exceed maxMinor',
      });
    }
  });

export const deliverableSchema = z
  .object({
    platform: z.enum(PLATFORMS).nullable(),
    format: z.string().min(1).max(80).nullable(),
    quantity: z.number().int().min(1).max(1000).nullable(),
  })
  .strict();

export const extractionSchema = z
  .object({
    intent: z.enum(INTENTS),
    brandName: z.string().min(1).max(200).nullable(),
    campaignName: z.string().min(1).max(200).nullable(),
    budget: budgetSchema,
    deliverables: z.array(deliverableSchema).max(20),
    platforms: z.array(z.enum(PLATFORMS)).max(6),
    timeline: z
      .object({
        startDate: isoDate,
        deadline: isoDate,
        raw: z.string().min(1).max(300).nullable(),
      })
      .strict(),
    contact: z
      .object({
        name: z.string().min(1).max(200).nullable(),
        email: z.string().email().max(320).nullable(),
      })
      .strict(),
    summary: z.string().min(1).max(300),
    evidence: z.array(evidenceSchema).max(40),
  })
  .strict()
  .superRefine((value, ctx) => {
    const platforms = new Set(value.platforms);
    if (platforms.size !== value.platforms.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['platforms'],
        message: 'platforms must be unique',
      });
    }
  });

export type Extraction = z.infer<typeof extractionSchema>;
export type Budget = z.infer<typeof budgetSchema>;
export type Deliverable = z.infer<typeof deliverableSchema>;

export const draftSchema = z
  .object({
    subject: z.string().trim().min(1).max(300),
    body: z.string().trim().min(1).max(4000),
  })
  .strict();

export type DraftContent = z.infer<typeof draftSchema>;
