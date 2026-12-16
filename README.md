# CreatorOps

CreatorOps is a local inbox for brand partnership email. It extracts an opportunity, shows the evidence for each fact, scores priority with explicit rules, and lets a person approve a reply. Approval stores an immutable snapshot. The application does not send email.

![Inbox](docs/screenshots/inbox.png)

![Analyzed F01 opportunity](docs/screenshots/f01-analyzed.png)

![Approved reply snapshot](docs/screenshots/f01-approved.png)

## What it does

- Import an email. The same sender, subject, and body is stored once. Received time is not part of the fingerprint.
- Analyze with the built-in extractor, or with an OpenAI-compatible chat model when you configure one.
- Keep a fact only when its quote is an exact substring of the subject, body, or sender. Missing budget, currency, dates, and deliverables stay missing.
- Score priority from rules (partnership, follow-up, supported budget, supported deliverable, deadline within 14 days). Model confidence is not a score.
- Require a person to acknowledge gaps, edit the reply, and confirm the exact saved revision.
- Record an audit trail. Reopening an approved email keeps the approved snapshot.

## Built-in and live extraction

| | Built-in (`AI_PROVIDER=fixture`) | Live (`AI_PROVIDER=openai`) |
|---|---|---|
| Network model | Not called | Chat completions at `AI_BASE_URL` |
| Header | `Built-in` | `Live model` and the configured model name |
| API key | Not required | Required on the server only |
| Same validation path | Yes | Yes. Invalid output is rejected and is not replaced with a built-in result |
| Sends email | No | No |

Live mode sends the email text to the configured provider.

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

`npm run db:reset` deletes the local database and loads the included messages again.

Browser tests need Chromium:

```powershell
npx playwright install chromium
```

## Checks

```powershell
npm run lint
npm run typecheck
npm test
npm run build
npm run test:e2e
npm run evaluate
```

`npm test` does not need an API key. `npm run evaluate` reports the built-in extractor. It does not measure a live model.

## No-send policy

There is no send endpoint and no `SENT` status. Approval means a person accepted the saved reply text and the opportunity version. The UI says that no email will be sent.

## Limits

- Single local user. The rate limit and processing lease live in this process.
- Live extraction uses the same schema checks and runs only when `AI_PROVIDER=openai` and a server key are set.
- Creator matching and a hosted deployment are not included.
- Exact quote matching does not remove every bad inference. A person still has to review.
- Priority for unknown and general inquiries cannot exceed Medium, and spam is forced Low.

## Where to read next

- [docs/architecture.md](docs/architecture.md) — components, data, threat model
- [docs/decisions.md](docs/decisions.md) — why the stack looks like this
- [docs/walkthrough.md](docs/walkthrough.md) — review a message from import through approval
- [docs/evaluation.md](docs/evaluation.md) — built-in extractor results
- [docs/development.md](docs/development.md) — tests, layout of the code, and current limits
