# Development

```powershell
npm ci
Copy-Item .env.example .env
npm run db:migrate
npm run db:seed
npm run dev
```

Web http://127.0.0.1:5173 · API http://127.0.0.1:3001 · database `data/creatorops.db`.

`npm start` builds and serves the UI and API together on port 3001.

`npx playwright install chromium` once before `npm run test:e2e`.

## Checks

| Command | What it covers |
|---|---|
| `npm run lint` | ESLint for the repository |
| `npm run typecheck` | Builds `@creatorops/contracts`, then typechecks every workspace |
| `npm test` | Unit tests in `tests/unit/domain.test.ts` and integration tests in `tests/integration/workflow.test.ts` |
| `npm run test:coverage` | Domain logic is the main covered area. The OpenAI adapter, CLI scripts, and React UI are mostly uncounted |
| `npm run test:e2e` | Playwright against a built app on port 3099 with a fresh `data/e2e.db` |
| `npm run evaluate` | Built-in extractor report in `docs/evaluation.md`. It does not call a live model |

`npm audit` may report vulnerabilities at install time. They are not force-fixed by the project scripts.

## Product behavior

Import and exact-content dedupe, evidence-checked extraction, opportunity review, deterministic priority, reply drafting, explicit approval with an immutable snapshot and audit events, no send, timeouts and bounded retries, included messages, unit tests, integration tests, and browser tests.

Activity, metrics, and a formula-safe CSV download are included. Creator matching and deployment are not.

- Included messages live in `apps/api/src/fixtures/catalog.ts`, so the seed and the built-in extractor cannot drift.
- `REVIEWED` and `DRAFT_READY` may return to `NEEDS_REVIEW` when a correction reopens a gap. See `apps/api/src/domain/state.ts`.
- The sidebar link **Deals** filters to partnership, follow-up, and general inquiry.
- F11 is not a seeded row. Reimporting F01 is the duplicate case.
- F09 keeps the raw wording `$1M` and clears the normalized amount. The UI shows **Not specified** for the amount.
- Unknown pasted mail uses `deterministicExtract`. That is a parser, and the UI says when the built-in extractor ran.

## Limits

- One Node process. The rate limit is in memory. SQLite is the concurrency control.
- Branch coverage of `operations.ts` is below the coverage of the domain rules. The tested paths are the main review path, conflicts, leases, retries, and approval.
- Live mode is in `apps/api/src/providers/openai.ts`. It does not fall back to the built-in extractor.
- Quote matching cannot prove that a quote means the field it is attached to. Review is still required.
- `node scripts/capture-ui.mjs` approves F01 in the database the dev server is using. Run `npm run db:reset` afterward if you want the included messages back.

## Where to change behavior

| Question | Start here |
|---|---|
| What may the model return? | `packages/contracts/src/extraction.ts` |
| How is a bad amount removed? | `apps/api/src/domain/postProcess.ts` and `money.ts` |
| How does import race handling work? | `importEmail` in `apps/api/src/services/operations.ts` and `tests/integration/import-race-worker.mjs` |
| What can the reply say? | `apps/api/src/domain/draftPolicy.ts` |
| What does F01 contain? | `apps/api/src/fixtures/catalog.ts` |
| How does the screen call the API? | `apps/web/src/api.ts` and `components/DetailWorkspace.tsx` |
