# Handoff

Repository: `c:\Users\anand\Development\CreatorOps`

This is a local git working tree. It is not pushed to a remote from this implementation pass, and it is not deployed. No screen recording was made.

## Run it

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

## What was run on 16 December 2026

| Command | Result |
|---|---|
| `npm run lint` | Passed |
| `npm run typecheck` | Passed for `packages/contracts`, `apps/api`, and `apps/web` |
| `npx vitest run` | 24 passed. 16 unit tests in `tests/unit/domain.test.ts`, 8 integration tests in `tests/integration/workflow.test.ts` |
| `npx vitest run --coverage` | Domain `apps/api/src/domain`: 87.24% statements, 71.72% branches. `operations.ts`: 80.49% statements, 55.49% branches. `priority.ts`: 100%. The OpenAI adapter, CLI scripts, and React UI are mostly uncounted by these tests |
| `npx playwright test` | 6 passed against a built app on port 3099 with a fresh `data/e2e.db` |
| `npm run evaluate` | 14 fixtures. Schema-valid 13/14. Evidence quotes 110/110 before safety clearing. 6 adjustment notes. Live provider **NOT RUN**. Details in `docs/evaluation.md` |
| Browser | Dev servers were used. Playwright drove F01 through approval and reload, F02's null budget and clarification draft, F01 reimport, F09, F14 retry, keyboard focus, and a 390px layout. Screenshots in `docs/screenshots` were taken from http://127.0.0.1:5173 with `node scripts/capture-ui.mjs` |

`npm audit` reported vulnerabilities at install time. They were not force-fixed.

Not run: a live model call, a hosted deploy, multi-process load, and a video recording.

## Implemented

P0: import and exact-content dedupe, fixture extraction with evidence, opportunity review, deterministic priority, reply drafting, explicit approval with an immutable snapshot and audit events, no send, timeouts and bounded retries, fixture failure controls, seed data, unit tests, integration tests, Playwright tests, and the docs in this folder.

Also present because the API was small to add: activity, metrics, and a formula-safe CSV download. The sidebar exposes them. Creator matching and deployment were left out.

## Deviations

- Fixtures live in `apps/api/src/fixtures/catalog.ts` instead of a second JSON tree, so the seed and the provider cannot drift.
- `REVIEWED` and `DRAFT_READY` may return to `NEEDS_REVIEW` when a correction reopens a gap. See `apps/api/src/domain/state.ts`.
- The sidebar link is **Deals**, filtered to partnership, follow-up, and general inquiry. It is not a second copy of the inbox.
- F11 is not a seeded row. Reimporting F01 is the duplicate case.
- F09 keeps the raw wording `$1M` and clears the normalized amount. The UI shows **Not specified** for the amount.
- Unknown pasted mail uses `deterministicExtract`. That is a parser, and the UI says when the fixture provider ran.

## Known limits

- One Node process. The rate limit is in memory. SQLite is the concurrency control.
- Branch coverage of `operations.ts` is below the 80% aim. The tested paths are the golden path, conflicts, leases, retries, and approval. Less common draft-policy branches are thinner.
- Live mode is coded in `apps/api/src/providers/openai.ts` and was not executed. It will not fall back to fixtures.
- Quote matching cannot prove that a quote means the field it is attached to. Review is still required.
- `node scripts/capture-ui.mjs` approves F01 in whatever database the dev server is using. After the screenshots for this handoff, `npm run db:reset` was run again, so `data/creatorops.db` is a fresh 14-message seed. Run the reset again if you capture screenshots later.

## Files to study

| Question | Start here |
|---|---|
| What may the model return? | `packages/contracts/src/extraction.ts` |
| How is a bad amount removed? | `apps/api/src/domain/postProcess.ts` and `money.ts` |
| How does import race handling work? | `importEmail` in `apps/api/src/services/operations.ts` and `tests/integration/import-race-worker.mjs` |
| What can the reply say? | `apps/api/src/domain/draftPolicy.ts` |
| What does F01 contain? | `apps/api/src/fixtures/catalog.ts` |
| How does the screen call the API? | `apps/web/src/api.ts` and `components/DetailWorkspace.tsx` |

## How this was built

The implementation was written with an AI coding agent in Cursor from `CreatorOps_Implementation_Spec.md`. The agent chose library versions, the extra review transitions, and the fixture-control ids. Tests were executed in this workspace; the results above are from those commands, not from an assumed green run. Review the domain tests before trusting a change to money parsing or priority.
