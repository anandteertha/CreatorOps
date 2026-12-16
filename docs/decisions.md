# Decisions

## SQLite instead of a hosted database

The prototype is one local user and a few dozen synthetic rows. SQLite in WAL mode gives a file you can delete and reseed, foreign keys, and unique constraints that settle duplicate imports. A network database would add setup without changing the review rules. Multiple server processes are not supported; they would serialize on the file lock and the in-memory rate limit would not be shared.

## Drizzle with a handwritten migration

Drizzle maps the tables for queries. The SQL file in `apps/api/migrations` is what actually creates the schema, so the constraints are visible without a migration generator. `node:sqlite` was avoided because Node 22 still warns that the API is experimental. `better-sqlite3` is synchronous, which keeps each workflow step easy to transaction, and it is already used by the tests.

## Zod after structured output

The live adapter can request `json_schema` or `json_object`. Either way the server parses with Zod and then runs the evidence checks. JSON mode is not treated as validation. Unknown keys are rejected. The fixture provider returns the same kind of object, or a deliberate failure, so both modes share `postProcess`.

## Priority is a function, not a model score

The product claim is that a missing budget stays missing and that priority can be explained. A confidence number from the model would blur those rules. `classifyPriority` applies the points in `postProcess`. Tests cover the 39/40 and 69/70 boundaries with injected rules because the product rules do not land on every integer.

## Synchronous analysis

A local demo does not need a queue. Analyze and draft block the HTTP call until the provider budget ends or the result is saved. The UI disables the button while the request is in flight. The lease still exists so a crashed call can be retried instead of staying in `PROCESSING`. A queue would matter if many users analyzed mail at once. That is not this prototype.

## A person approves a revision

Generating a draft does not approve it. Approval names the draft version and the opportunity version, rejects commitment language and amounts that are not on the reviewed record, and rejects a leftover `[Your name]`. The approved row is not edited. A second identical approval returns the same snapshot and does not add another audit event. Reopen keeps that row and bumps the opportunity version so the next draft is a new revision.

## One provider interface

`AiProvider.extract` and `AiProvider.draft` return unknown JSON. They do not receive a database handle. Fixture controls are selected by `externalMessageId` (`fixture-control:invalid-json`, and the other controls used in tests). There is no HTTP route that toggles a failure. Pasted mail that is not in the catalog goes through `deterministicExtract`, which is a conservative parser and is labeled as not a live model.

## Corrections can reopen review

The state diagram most people draw is linear. If a reviewer changes a budget or clears a field after review, the record may have new gaps. Those transitions back to `NEEDS_REVIEW` are in `state.ts` so the UI cannot draft over an unacknowledged hole. User-supplied values are marked `user` and are not wiped by a later conflict scan.

## Seed duplicates are not audit events

`db:seed` and `db:reset` import with `seed: true`. Repeating the seed does not write `DUPLICATE_IMPORT` rows, so the metrics count stays about real duplicate imports.
