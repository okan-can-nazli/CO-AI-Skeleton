# CO-AI running skeleton

This repository contains a working vertical slice of a template-based Software Requirements Specification (SRS) editor. It connects a Next.js App Router interface to route handlers and PostgreSQL, with schema validation and browser tests covering the core authoring flow.

The skeleton excludes AI calls, staff tools, analytics, grading, submission locking, and `localStorage` persistence. MVP-1 adds synthetic token sessions and server-side task-run ownership.

## What is implemented

- Five ordered SRS sections defined by the versioned template in `src/lib/srs-template.ts`
- Independent section notes with Previous and Next navigation
- Requirement create, update, and delete operations in sections 3–5
- Document-wide, case-insensitive requirement-code uniqueness
- Explicit Not started, In progress, and Completed section states
- Server-calculated progress based on completed sections
- Atomic PostgreSQL saves and reload restoration
- UI and server validation for IDs, template versions, section sets, requirements, and state transitions
- End-to-end coverage with Playwright against a dedicated PostgreSQL test database
- Single-use hashed synthetic tokens, notice acknowledgement, pseudonymous sessions, pinned C2/C3 assignments, and task-run scoped documents and plans

## Architecture

```mermaid
flowchart LR
    UI[Next.js section editor] -->|GET /api/workspace| API[App Router route handlers]
    UI -->|PUT /api/tasks/:id/document| API
    API --> VALIDATION[Zod validation]
    VALIDATION --> TX[Drizzle transaction]
    TX --> DB[(PostgreSQL)]
```

Only server-side modules access the PostgreSQL pool. A save commits the section responses, completion states, requirements, and document timestamp together, or rolls them all back.

## Progress rules

Each section has one state:

- **Not started:** no notes or requirements
- **In progress:** content exists, but the section is not explicitly complete
- **Completed:** content exists and the user selected **Mark as complete**

An empty section cannot be completed. Editing completed content reopens that section automatically. Progress is calculated as:

```text
completed sections / 5 sections
```

The percentage is document-completion progress, not a quality score or grade. The API does not accept a client-supplied percentage.

## Project structure

```text
src/app/                 Pages, layout, and API route handlers
src/components/          SRS workspace interface
src/db/                  Drizzle schema and PostgreSQL connection
src/lib/                 Template, validation, and workspace logic
drizzle/                 SQL migrations and migration metadata
scripts/                 Database migration, seed, and test preparation
tests/e2e/               Playwright browser tests
docs/evidence/           Browser-test screenshots
```

The normalized template identity is `coai-campus-room-srs@1.0.0`. Student responses are stored separately from that immutable template definition.

## Requirements

- Node.js 20.9 or newer
- npm
- Docker with Docker Compose, or a compatible PostgreSQL 17 instance

## Local setup

Install dependencies and create a local environment file:

```powershell
npm install
Copy-Item .env.example .env
```

Start PostgreSQL, then migrate and seed the database:

```powershell
docker compose up -d
$env:DATABASE_URL = "postgresql://coai:coai_local_password@localhost:5432/coai"
npm run db:migrate
npm run db:seed
```

Start the application:

```powershell
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The synthetic notice must be acknowledged before using one of the seeded tokens: `SYNTHETIC-C2-ALPHA`, `SYNTHETIC-C3-BETA`, `SYNTHETIC-C2-GAMMA`, `SYNTHETIC-C2-DELTA`, or `SYNTHETIC-C3-EPSILON`. Tokens are single use. Use a fresh test database or clear test sessions before repeating a token-to-session flow. These tokens are only for internal synthetic testing; do not issue them to real participants. Newly seeded sessions receive the expanded synthetic task briefs; existing sessions keep their pinned scenario text.

`INTERNAL_TEST_MODE=true` exposes a visibly marked manual C2/C3 override at session start. Leave it false for token-pinned assignment. The session cookie is HTTP-only; routes derive condition and task ownership from the server record.

Next.js loads `DATABASE_URL` from the root `.env` file for the application. The migration and seed commands are standalone scripts, so set `DATABASE_URL` in the shell before running them.

## Available commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm run build` | Create a production build |
| `npm run start` | Run the production build |
| `npm run lint` | Run ESLint |
| `npm run typecheck` | Run TypeScript without emitting files |
| `npm run db:migrate` | Apply database migrations |
| `npm run db:seed` | Seed the fixed skeleton task |
| `npm run db:test:prepare` | Recreate the dedicated test database |
| `npm run test:e2e` | Run the Playwright browser suite |

## Verification

Run the static and production checks:

```powershell
npm run lint
npm run typecheck
npm run build
```

Prepare the dedicated test database and run the browser suite:

```powershell
npm run db:test:prepare
$env:DATABASE_URL = "postgresql://coai:coai_local_password@localhost:5432/coai_test"
npm run db:migrate
npm run db:seed
npm run test:e2e
```

The test suite refuses to run against a database whose name is not `coai_test`. It covers section state and progress, save/reload restoration, unsaved navigation, requirement operations and validation, rejected invalid payloads, and failed-save recovery.

### MVP-9 synthetic end-to-end gate

Use a dedicated, initially empty `coai_test` database. `db:test:prepare` creates it if missing but does not drop an existing database. Migrate and seed the fixed synthetic tasks and single-use C2/C3 tokens, then run the full suite:

```powershell
$env:DATABASE_URL = "postgresql://coai:coai_local_password@localhost:5432/coai_test"
npm run db:test:prepare
npm run db:migrate
npm run db:seed
npm run test:e2e
```

For a focused rerun after migration and seed, use `npx playwright test --project=mvp-9 --no-deps`. The MVP-9 test clears prior synthetic task runs and sessions so the two seeded single-use tokens can start again. In the full suite, the `mvp-9` project runs after the MVP-6, MVP-7, and MVP-8 projects.

The gate opens separate browser contexts for the seeded C2 and C3 tokens. Each saves an SRS, receives a fake assistant response, records an explicit suggestion decision, confirms a locked submission, then authors and submits the separate AI-free assessment. It checks cross-session task, document, assistant, and decision access; verifies both assessment assistant API methods are denied; and checks persisted submissions, requests, and decisions. C3 also checks the full-document redirect.

This is a synthetic acceptance gate for the two seeded scenarios and the deterministic `fake-ai-v1` provider. It uses no live participant data or real API key and does not measure performance, grade SRS quality, exercise a live AI service, or export research data.

## API summary

- `GET /api/session` returns the configured synthetic notice and the current session, if any.
- `POST /api/session` accepts an issued token, the current notice version, and acknowledgement; it starts a single-use pseudonymous session.
- `GET /api/workspace` returns only the session's current task run, pinned scenario and template, document, and server-calculated progress.
- `GET/PATCH /api/task-runs/{runId}` reads the owned run or updates its optional plan.
- `PUT /api/tasks/{taskId}/document` validates ownership and atomically saves the session's document.
- `POST /api/assistant` accepts `{ "version": 1, "taskRunId": "...", "clientMessageId": "...", "text": "..." }` for the active session. It persists the user message before invoking the deterministic fake adapter. A completed request ID returns the stored reply without another provider call. Timeout and invalid-reply outcomes retain the user message and return a neutral error.

`POST /api/assistant` accepts only `version`, `taskRunId`, `clientMessageId` and `text`; the participant never sees or sets the C2/C3 condition or the C3 scaffold level (a `hintLevel` field is rejected with 400, and neither `condition` nor `policyVersion` appears in participant responses). For C3, the pinned `synthetic-c3-v1` rule order redirects requests for a complete SRS document, asks for a draft when the saved plan is empty, then applies a server-chosen bounded level (currently always the hint level; partial-example escalation is not yet reachable). Each response asks for justification or verification. The request record stores the selected rule, scaffold type, classification, plan-present flag, verification prompt, and fallback level; C2 records have none of these fields. The participant API does not expose the rule metadata. FR-12 and FR-13 require a pinned order and disabled full-solution level, but do not define exact keyword classification, numeric hint levels, or escalation thresholds. These are synthetic implementation choices for this job, not additional SRS requirements.

The MVP-3 synthetic assistant uses the same pinned limits for C2 and C3: 100 accepted messages and 50,000 reserved token units per session, with 20 requests per rolling minute and a 30-second hard timeout. Token units are a deterministic local estimate: one per four Unicode code points in the request, rounded up, plus 2,048 reserved reply units. These are implementation choices to freeze before any pilot; the SRS does not specify numeric budget values or a token-counting method. The adapter makes no external provider call and needs no key. In the fake adapter, `[synthetic:timeout]` and `[synthetic:invalid]` exercise failure paths.

## Current limitations

- Two synthetic scenarios are seeded. A task may be shared, while each session has an isolated task run and document.
- The registry contains one template version.
- Section notes are plain text; rich-text formatting is not implemented.
- The assistant is a deterministic fake provider for synthetic testing; no real provider is connected.
- This is a course running skeleton, not a production research system.
