import type { EmailStatus, Intent, Priority } from '@creatorops/contracts';

export type Health = {
  ok: boolean;
  db: string;
  provider: { mode: string; name: string; model: string; simulated: boolean };
  schemaVersion: string;
  sendsEmail: false;
};

export type InboxCounts = {
  inbox: number;
  needsReview: number;
  approved: number;
  failed: number;
  deals: number;
};

export type InboxItem = {
  id: string;
  senderName: string | null;
  senderEmail: string;
  subject: string;
  receivedAt: string;
  status: EmailStatus;
  intent: Intent | null;
  priority: Priority | null;
  flags: string[];
  needsReview: boolean;
};

export type InboxResponse = {
  items: InboxItem[];
  nextCursor: string | null;
  counts: InboxCounts;
};

export type Evidence = {
  field: string;
  quote: string;
  source: 'subject' | 'body' | 'sender';
};

export type Budget = {
  currency: string | null;
  minMinor: number | null;
  maxMinor: number | null;
  raw: string | null;
};

export type Deliverable = {
  platform: string | null;
  format: string | null;
  quantity: number | null;
};

export type Opportunity = {
  id: string;
  version: number;
  intent: Intent;
  brandName: string | null;
  campaignName: string | null;
  budget: Budget;
  deliverables: Deliverable[];
  platforms: string[];
  timeline: { startDate: string | null; deadline: string | null; raw: string | null };
  contact: { name: string | null; email: string | null };
  summary: string;
  evidence: Evidence[];
  provenance: Record<string, string>;
  missingFields: string[];
  acknowledgedMissingFields: string[];
  flags: string[];
  flagDetails: Array<{ code: string; message: string }>;
  adjustments: string[];
  priority: Priority;
  priorityScore: number;
  priorityReasons: Array<{ rule: string; points: number; detail: string }>;
  reviewedAt: string | null;
  updatedAt: string;
};

export type Draft = {
  id: string;
  revision: number;
  subject: string;
  body: string;
  provider: string;
  model: string;
  stale: boolean;
  version: number;
  opportunityVersion: number;
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
};

export type EmailDetail = {
  email: {
    id: string;
    externalMessageId: string | null;
    senderName: string | null;
    senderEmail: string;
    subject: string;
    body: string;
    receivedAt: string;
    status: EmailStatus;
    version: number;
    lastErrorCode: string | null;
    lastErrorMessage: string | null;
    createdAt: string;
    updatedAt: string;
  };
  extraction: {
    id: string;
    revision: number;
    provider: string;
    model: string;
    schemaVersion: string;
    promptVersion: string;
    processingMs: number;
    createdAt: string;
  } | null;
  opportunity: Opportunity | null;
  draft: Draft | null;
  approvedSnapshot: Draft | null;
  activity: Array<{ id: string; eventType: string; message: string; actor: string; timestamp: string }>;
  mode: { provider: string; model: string; simulated: boolean; sendsEmail: false };
  duplicate?: boolean;
};

export type ActivityItem = {
  id: string;
  emailId: string;
  subject: string;
  eventType: string;
  message: string;
  actor: string;
  timestamp: string;
};

export type Metrics = {
  processed: number;
  needsReview: number;
  approved: number;
  failed: number;
  duplicateImports: number;
  deals: number;
  averageSuccessfulProcessingMs: number | null;
  sendsEmail: false;
};

export type ListQuery = {
  q?: string;
  status?: string;
  intent?: string;
  priority?: string;
  sort?: 'newest' | 'priority';
  limit?: number;
  cursor?: string;
  deals?: 'true' | 'false';
};
