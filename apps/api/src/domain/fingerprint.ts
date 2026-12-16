import { createHash } from 'node:crypto';
import { normalizeBody } from '@creatorops/contracts';

/** Exact-content fingerprint. Received time is intentionally excluded. */
export function emailFingerprint(senderEmail: string, subject: string, body: string): string {
  const canonical = JSON.stringify([
    senderEmail.trim().toLowerCase(),
    subject.trim(),
    normalizeBody(body),
  ]);
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function senderSource(senderName: string | null, senderEmail: string): string {
  return [senderName?.trim(), senderEmail.trim()].filter(Boolean).join(' ');
}
