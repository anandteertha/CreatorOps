# CreatorOps

CreatorOps is a local inbox for synthetic brand emails. It extracts a partnership opportunity, shows the evidence for each fact, scores priority with explicit rules, and lets a person approve a reply. Approval stores an immutable snapshot. The application does not send email.

This is an independent portfolio prototype. It is not an OVO product and it does not connect to a real inbox.

![Inbox](docs/screenshots/inbox.png)

![Analyzed F01 opportunity](docs/screenshots/f01-analyzed.png)

![Approved reply snapshot](docs/screenshots/f01-approved.png)

## What it does

- Import a synthetic email. The same sender, subject, and body is stored once. Received time is not part of the fingerprint.
- Analyze with a deterministic fixture provider, or with an OpenAI-compatible chat model when you configure one.
- Keep a fact only when its quote is an exact substring of the subject, body, or sender. Missing budget, currency, dates, and deliverables stay missing.
- Score priority from rules (partnership, follow-up, supported budget, supported deliverable, deadline within 14 days). Model confidence is not a score.
- Require a person to acknowledge gaps, edit the reply, and confirm the exact saved revision.
- Record an audit trail. Reopening an approved email keeps the approved snapshot.

## Demo mode and live mode

| | Demo (`AI_PROVIDER=fixture`) | Live (`AI_PROVIDER=openai`) |
|---|---|---|
| Network model | Not called | Chat completions at `AI_BASE_URL` |
| Model name | `fixture-deterministic-v1` | Whatever you set in `AI_MODEL` |
| API key | Not required | Required on the server only |
| Same validation path | Yes | Yes. Invalid output is rejected, not replaced with a fixture |
| Sends email | No | No |

The header shows `DEMO MODE` or `LIVE AI`. Live mode sends the synthetic email text to the configured provider.

## Setup

Requirements: Node.js 22.13 or newer (`engines` and `.nvmrc`).

```powershell
npm ci
Copy-Item .env.example .env
npm run db:migrate
npm run db:seed
npm run dev
```

- Web: http://127.0.0.1:5173
- API: http://127.0.0.1:3001
- Database: `data/creatorops.db` (from `DATABASE_URL=file:./data/creatorops.db`)

The API binds to loopback. Set `ALLOW_NON_LOOPBACK=true` only if you intentionally change `HOST`.

`npm start` builds the API and web app, then serves both from http://127.0.0.1:3001.

`npm run db:reset` deletes the local database and reseeds the synthetic messages. It asks you to pass `--yes`, which the npm script already does.

Browser tests need Chromium:

```powershell
npx playwright install chromium
```

## Checks

These commands were run in this workspace on 16 December 2026:

| Command | Result |
|---|---|
| `npm run lint` | Passed |
| `npm run typecheck` | Passed |
| `npm test` | 24 passed (16 unit, 8 integration) |
| `npm run test:e2e` | 6 passed |
| `npm run evaluate` | Fixture sample 14. Schema-valid 13/14. Live provider **NOT RUN** |
| `npm run test:coverage` | Domain logic 87.24% statements / 71.72% branches. See [docs/handoff.md](docs/handoff.md) |

`npm test` does not need an API key. Do not treat the fixture report as live-model accuracy.

## No-send policy

There is no send endpoint and no `SENT` status. Approval means the saved reply text and the opportunity version were accepted by a person. The UI says that no email will be sent.

## Limits

- Single local user. The rate limit and processing lease live in this process.
- The live adapter is implemented and covered by the same schema checks, but it was not called during evaluation.
- Creator matching and a hosted deployment are not included.
- Exact quote matching does not remove every bad inference. A person still has to review.
- Priority for unknown and general inquiries cannot exceed Medium, and spam is forced Low.

## Where to read next

- [docs/architecture.md](docs/architecture.md) — components, data, threat model
- [docs/decisions.md](docs/decisions.md) — why the stack looks like this
- [docs/demo-script.md](docs/demo-script.md) — two-minute walkthrough
- [docs/evaluation.md](docs/evaluation.md) — fixture results
- [docs/handoff.md](docs/handoff.md) — how to review and extend the code
