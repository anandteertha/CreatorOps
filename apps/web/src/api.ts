import type { ActivityItem, EmailDetail, Health, InboxResponse, ListQuery, Metrics } from './types';

export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

async function request<T>(path: string, init?: RequestInit & { timeoutMs?: number }): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  const response = await fetch(`/api/v1${path}`, {
    ...init,
    headers,
    signal: AbortSignal.timeout(init?.timeoutMs ?? 30_000),
  });
  const text = await response.text();
  const payload = text ? (JSON.parse(text) as { error?: { code?: string; message?: string; requestId?: string } }) : {};
  if (!response.ok) {
    throw new ApiClientError(
      response.status,
      payload.error?.code ?? 'REQUEST_FAILED',
      payload.error?.message ?? 'The request failed.',
      payload.error?.requestId,
    );
  }
  return payload as T;
}

function queryString(query: ListQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value != null && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

export const api = {
  health: () => request<Health>('/health'),
  list: (query: ListQuery) => request<InboxResponse>(`/emails${queryString(query)}`),
  email: (id: string) => request<EmailDetail>(`/emails/${id}`),
  importEmail: (body: Record<string, unknown>) =>
    request<EmailDetail>('/emails', { method: 'POST', body: JSON.stringify(body) }),
  analyze: (id: string) => request<EmailDetail>(`/emails/${id}/analyze`, { method: 'POST', timeoutMs: 35_000 }),
  correct: (id: string, body: Record<string, unknown>) =>
    request<EmailDetail>(`/emails/${id}/opportunity`, { method: 'PATCH', body: JSON.stringify(body) }),
  review: (id: string, body: { expectedVersion: number; acknowledgedMissingFields: string[] }) =>
    request<EmailDetail>(`/emails/${id}/review`, { method: 'POST', body: JSON.stringify(body) }),
  draft: (id: string) => request<EmailDetail>(`/emails/${id}/drafts`, { method: 'POST', timeoutMs: 35_000 }),
  editDraft: (id: string, body: { expectedVersion: number; subject: string; body: string }) =>
    request<EmailDetail>(`/drafts/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  approve: (id: string, body: { expectedDraftVersion: number; expectedOpportunityVersion: number }) =>
    request<EmailDetail>(`/drafts/${id}/approve`, { method: 'POST', body: JSON.stringify(body) }),
  archive: (id: string) => request<EmailDetail>(`/emails/${id}/archive`, { method: 'POST' }),
  reopen: (id: string) => request<EmailDetail>(`/emails/${id}/reopen`, { method: 'POST' }),
  activity: () => request<{ items: ActivityItem[] }>('/activity'),
  metrics: () => request<Metrics>('/metrics'),
};
