import { z } from 'zod';
import { INTENTS, PLATFORMS } from './constants.js';
import { budgetSchema, deliverableSchema } from './extraction.js';

export const opportunityPatchSchema = z
  .object({
    expectedVersion: z.number().int().nonnegative(),
    acknowledgeConflicts: z.boolean().optional(),
    intent: z.enum(INTENTS).optional(),
    brandName: z.string().trim().min(1).max(200).nullable().optional(),
    campaignName: z.string().trim().min(1).max(200).nullable().optional(),
    budget: budgetSchema.optional(),
    deliverables: z.array(deliverableSchema).max(20).optional(),
    timeline: z
      .object({
        startDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable(),
        deadline: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable(),
        raw: z.string().trim().min(1).max(300).nullable(),
      })
      .strict()
      .optional(),
    contact: z
      .object({
        name: z.string().trim().min(1).max(200).nullable(),
        email: z.string().trim().email().max(320).nullable(),
      })
      .strict()
      .optional(),
    summary: z.string().trim().min(1).max(300).optional(),
    platforms: z.array(z.enum(PLATFORMS)).max(6).optional(),
  })
  .strict();

export type OpportunityPatch = z.infer<typeof opportunityPatchSchema>;

export const reviewSchema = z
  .object({
    expectedVersion: z.number().int().nonnegative(),
    acknowledgedMissingFields: z.array(z.string().min(1).max(80)).max(30),
  })
  .strict();

export const approveDraftSchema = z
  .object({
    expectedDraftVersion: z.number().int().nonnegative(),
    expectedOpportunityVersion: z.number().int().nonnegative(),
    reviewerId: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

export const editDraftSchema = z
  .object({
    expectedVersion: z.number().int().nonnegative(),
    subject: z.string().trim().min(1).max(300),
    body: z.string().trim().min(1).max(4000),
  })
  .strict();
