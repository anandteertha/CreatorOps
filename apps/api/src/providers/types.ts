export type ProviderEmailInput = {
  externalMessageId: string | null;
  fingerprint: string;
  senderName: string | null;
  senderEmail: string;
  subject: string;
  body: string;
  receivedAt: string;
  repairErrors?: string[];
};

export type ProviderDraftInput = {
  externalMessageId: string | null;
  email: {
    senderName: string | null;
    senderEmail: string;
    subject: string;
    body: string;
  };
  reviewed: {
    intent: string;
    brandName: string | null;
    campaignName: string | null;
    budgetRaw: string | null;
    budgetCurrency: string | null;
    budgetMinMinor: number | null;
    budgetMaxMinor: number | null;
    deliverableLines: string[];
    deadline: string | null;
    timelineRaw: string | null;
    contactName: string | null;
    missingFields: string[];
    flags: string[];
    summary: string;
  };
  repairErrors?: string[];
};

export interface AiProvider {
  readonly name: string;
  readonly model: string;
  extract(input: ProviderEmailInput, signal: AbortSignal): Promise<unknown>;
  draft(input: ProviderDraftInput, signal: AbortSignal): Promise<unknown>;
}
