# Architecture

CreatorOps is a single-user local app. The React inbox talks to a Fastify API. The API owns validation, the database, and every state change. Providers only propose JSON.

```mermaid
flowchart LR
  UI[React inbox] --> API[Fastify API]
  API --> S[Workflow service]
  S --> DB[(SQLite)]
  S --> P[Provider interface]
  P --> F[Built-in extractor]
  P --> L[OpenAI-compatible adapter]
  S --> V[Schema and evidence checks]
  V --> R[Priority rules]
  R --> DB
  S --> A[Audit events]
  A --> DB
```

## Components

| Piece | Path | Responsibility |
|---|---|---|
| Shared contracts | `packages/contracts` | Zod schemas for email import, extraction, corrections, review, and drafts |
| HTTP API | `apps/api/src/app.ts` | Routes, error envelope, CORS, optional static hosting |
| Workflow | `apps/api/src/services/operations.ts` | Import, analyze, correct, review, draft, approve, archive, reopen |
| Persistence | `apps/api/src/db` | better-sqlite3, Drizzle, one SQL migration |
| Evidence and priority | `apps/api/src/domain` | Quote checks, money parsing, flags, scores, draft policy, state machine |
| Providers | `apps/api/src/providers` | Built-in extractor and OpenAI-compatible chat completions |
| Inbox | `apps/web/src` | List, detail, corrections, review, draft editor |
| Included messages | `apps/api/src/fixtures/catalog.ts` | The only copy of the seeded messages and curated model responses |

The web app calls `/api/v1`. In development, Vite proxies that prefix to port 3001. `npm start` serves `apps/web/dist` from the API so the browser is same-origin.

## Request path for analysis

1. The client calls `POST /api/v1/emails/:id/analyze`.
2. The server accepts the call only from `NEW` or `FAILED`, takes a processing token, and sets a lease.
3. The provider runs outside the database transaction. Retries cover timeout, 429, and 5xx, with one repair attempt for invalid JSON. The total budget defaults to 25 seconds and three calls.
4. Zod parses the payload. `postProcess` drops amounts whose quotes are missing or do not support the number, currency, or quantity.
5. The server writes the original extraction, the working opportunity, and an audit event in one transaction. A result is discarded when the processing token no longer matches.
6. Startup and the next analyze call mark an expired `PROCESSING` row as `FAILED` with `LEASE_EXPIRED`.

Draft generation uses the same provider boundary and the same retry helper. It runs only after review, and approval checks the saved draft version and the opportunity version.

## Data model

SQLite file, WAL, foreign keys on, busy timeout 5 seconds. Migration `apps/api/migrations/0001_init.sql` runs once and is recorded in `schema_migrations`. Startup never deletes rows.

- `emails` — original message, status, optimistic `version`, processing lease. Unique fingerprint and unique external message id.
- `extractions` — immutable provider output for each successful analysis revision.
- `opportunities` — the current working record, including user corrections, flags, priority, and acknowledged gaps. One row per email.
- `drafts` — reply revisions. `approved_at` marks the immutable snapshot. A newer edit or opportunity change marks an unapproved draft stale.
- `processing_attempts` and `audit_events` — what the system tried and what a person or the system recorded.

Fingerprint is SHA-256 of a JSON array: lowercased trimmed address, trimmed subject, and body with CRLF normalized to LF and then trimmed. Received time is excluded.

Statuses: `NEW`, `PROCESSING`, `NEEDS_REVIEW`, `REVIEWED`, `DRAFT_READY`, `APPROVED`, `FAILED`, `ARCHIVED`. There is no `SENT` status.

`REVIEWED` and `DRAFT_READY` can return to `NEEDS_REVIEW` when a correction reopens a gap or a conflict. That edge is deliberate so a saved correction cannot leave an approved-looking record with new missing fields. The approved snapshot is not edited by that move. Reopen from `APPROVED` also returns to `NEEDS_REVIEW` and keeps the snapshot.

## Priority

Rules, not the model, assign points:

- Partnership +40, follow-up +25
- Supported currency and amount +15
- A supported deliverable +15
- Deadline within 14 UTC days after receipt +20
- A past deadline adds 0 and a `PAST_DEADLINE` flag

High is 70 or more. Medium is 40–69. Low is below 40. Spam is forced Low. Unknown and general inquiries cannot exceed Medium. A dollar sign does not become USD. A per-item price is not multiplied into a total. A range is one commitment. `up to` and `at least` stay one-sided. A date needs a real year.

## Reliability choices

- Provider calls are not inside a write transaction.
- Duplicate imports are settled by the unique fingerprint index. A second connection that loses the race gets the existing row.
- Corrections and approval use the opportunity or draft version. A stale write returns 409.
- Analyze and draft routes are rate-limited in memory. Reads are not.
- Errors use `{ error: { code, message, requestId } }`. Responses omit stacks. The public sanitizer strips a configured API key if it appears in a message.
- Raw provider payloads are not stored. `STORE_RAW_PROVIDER_OUTPUT` remains false and there is no column for them.

## Threat model

| Threat | Mitigation | Residual risk |
|---|---|---|
| Adversarial email text, including "ignore instructions" | The message is user data in the prompt. The provider has no tools and cannot send mail or change state. Suspicious wording is flagged. | A live model can still propose a bad field. The server drops unsupported amounts, and a person must review. |
| Malformed model output | Zod rejects unknown keys and illegal values. One repair call, then `FAILED`. No opportunity is written for an invalid payload. | A schema-valid but wrong extraction can still be stored when the quote literally contains the claimed text. |
| Duplicate import or double-click | Unique indexes and the processing token. A second analyze while `PROCESSING` returns 409. | Two OS processes can still queue on SQLite. This build is one local process. |
| Stale edit | `expectedVersion` on corrections, review, draft edits, and approval. | A client that ignores 409 can show an old form until it reloads. The server does not apply the stale write. |
| Secret exposure | Keys are read from the server environment. `.env` is gitignored. The web bundle does not receive the key. Errors are scrubbed. | A live call transmits the email text to that provider. Logs include route and error code, not the email body. |
| XSS from email HTML | Bodies and drafts are rendered as text. The app does not fetch URLs from the message. | A very long message can still be awkward to read. It cannot execute markup. |
| Transient provider failure | Timeouts, bounded retries, lease recovery, and a persisted error the UI can retry. | A live outage still ends in `FAILED` after the budget. Nothing is sent. |

## What is out of scope

Creator matching, multi-user auth, a public deployment, and sending email. A public host would need authentication and a review of the mutation routes before it was exposed.
