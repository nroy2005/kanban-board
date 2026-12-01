Classification: PUBLIC | Version Date: 2026-12-01 | Status: FINAL

# Collaborative Kanban Board

A Kanban board (Backlog, Todo, In Progress, Done) that several people edit at once, with
optimistic updates, rollback on failure and real-time sync over Server-Sent Events.

## 1. Live demo and repo

- **Live demo:** https://kanban-board-0u9s.onrender.com
- **Repo:** https://github.com/nroy2005/kanban-board

The demo runs on Render's free tier, which sleeps after ~15 min idle: the first load can take ~30 s.
In production 10% of mutating requests fail on purpose (`FAILURE_RATE=0.1`), so you will see rollbacks.

## 2. Install and run

Requirements: **Node 24** and **pnpm**. No Docker locally: the server talks to a Postgres database
through `DATABASE_URL` in `.env` (we use Neon; any Postgres works). Copy `.env.example` to `.env`.

```sh
pnpm install
pnpm --filter server db:seed   # sample tasks, only if the table is empty (migrations run on server start)
pnpm dev                       # web (Vite) + server (tsx watch); Vite proxies /api to the server
pnpm test                      # Vitest in every package
pnpm test:e2e                  # Playwright, against the real server and the .env database
pnpm build                     # web bundle, then the server bundle that also serves it
```

`pnpm test:e2e` builds the app and serves it on port 4519 with `FAILURE_RATE=0`, against the database in
`.env`. The tests delete the tasks they create. The first run may need `pnpm exec playwright install chromium`.

| Variable | Meaning |
|----------|---------|
| `DATABASE_URL` | Postgres connection string (Neon needs `sslmode=require`) |
| `PORT` | Server port (default 3000) |
| `FAILURE_RATE` | Fraction (0–1) of mutating API requests that fail on purpose with 503. 0.1 in production, 0 locally and in tests |
| `NODE_ENV` | `production` on Render (set in the Docker image and `render.yaml`); turns on request logging |

Also available: `pnpm lint`, `pnpm typecheck`. CI runs lint, typecheck, test and build on every PR
(the e2e tests need a database, so they run locally, not in CI).

## 3. What is complete and what is not

| # | Requirement (BRIEF.md) | Status |
|---|------------------------|--------|
| 1 | Board: fetch, group by status, create / edit / delete | Done |
| 2 | Drag and drop between and within columns, persisted | Done (dnd-kit, keyboard support) |
| 3 | Search by title, filter by priority and assignee, combined | Done (debounced search; filters combine with AND, any-of within one filter) |
| 4 | Task details drawer: edit description, priority, assignee, status | Done (also title; delete with confirm) |
| 5 | Optimistic updates with rollback and an error | Done |
| 6 | Real-time create / update / delete from other users | Done (SSE) |
| 7 | Search and filters in the URL, restored on refresh | Done (`?q=&priority=&assignee=`, written with history replace) |
| – | End-to-end tests | Done: 3 Playwright tests (live sync across two browsers, drag to Done survives reload, filters survive reload) |

Beyond the brief, UI polish:

- **Remote-change glow:** a card created or updated by another user gets a short fading ring and an "updated live" label;
  cards fade in and out on create and delete.
- **Rollback shake:** a card shakes briefly when its request actually failed and was rolled back (signalled by the
  store's failure path), never when a save succeeded but a newer remote version won.
- **Drag feel:** a lifted drag overlay, smooth drop animation, and a highlighted target column.
- **Reduced motion:** with `prefers-reduced-motion`, the shake, glow animation, shimmer, pulse and layout motion are off.

Known gaps:

- No authentication; assignee is free text. An assignee name containing a comma can't be used as a filter.
- Single server instance: the event bus is in-process (Postgres `LISTEN/NOTIFY` would be needed to scale out).
- Same-field concurrent edits are last-write-wins.
- No `Last-Event-ID` replay: on reconnect the client refetches the board instead.
- No position rebalancing: positions are float midpoints, which lose precision after ~50 inserts into the same gap.
- A lost response is undone until the next reconnect reloads the board: if a save reaches the server but its response
  never arrives, the client rolls it back, and the server's event is skipped as our own echo.
- No backpressure for slow event-stream clients: events are written to every open stream without a per-client buffer limit.
- Render's proxy strips `X-Accel-Buffering`, but events still arrive promptly (verified for 45 s with heartbeats).
- The e2e tests run locally against a real database, not in CI; the logic is covered by Vitest unit and component tests.

## 4. Optimistic updates and rollback

The client store has two layers:

- **`server`**: the last-known server truth, one entry per task id.
- **`pending`**: an ordered list of in-flight mutations (`create | patch | delete`, with only the changed fields).

The UI always renders the **view = `server` with `pending` applied in order**, grouped by status and sorted
by position. A mutation is pushed to `pending` (the UI changes immediately), then sent to the API:

- **Success:** the response is written into `server` (only if its version is newer), then the mutation leaves `pending`.
- **Failure:** the mutation is removed from `pending` and a toast offers Retry. Rollback never restores a
  whole-task snapshot, so other pending edits and remote changes that arrived meanwhile survive. The card also
  shakes briefly; the shake comes only from a real failure, not from a success that lost to a newer version.

Example: a failed drag.

1. You drag card A from Todo to Done. `computeDrop` gives `{ status: 'done', position: 1536 }`.
2. `pending` gets `patch A { status, position }`; the view shows A in Done straight away.
3. Meanwhile another user renames A; the event updates `server` A's title. The view shows A in Done with the new title.
4. The PATCH fails with 503. The patch is removed from `pending`.
5. The view recomputes: A is back in Todo, *with the new title* (nothing was overwritten). A "Move failed" toast offers Retry.

## 5. Real-time without overwriting local changes

The browser opens `GET /api/events` (SSE). Rules:

- **Own echoes are skipped:** each tab sends an `X-Client-Id` (a UUID per tab); events carry it back as `clientId`,
  and a tab ignores its own (the HTTP response has already updated it).
- **Version check:** every task has a server `version` (+1 on every write). An event whose version is ≤ the known
  version for that id is dropped, so stale and out-of-order events are ignored. Known versions are kept after a
  delete (tombstones), so a late update cannot bring a deleted task back.
- **Events update only `server`.** `pending` stays on top, so your in-flight edits still show.
- **Field-level PATCH:** only changed fields are sent, so a remote edit to field A and your edit to field B both stand.
- **Drawer dirty fields:** while you type in a field it keeps your draft; remote updates fill only untouched fields,
  and your value wins (no prompt).
- **Remote delete wins:** it removes the task, drops your pending edits to it, and closes the drawer if open, with a
  "deleted by someone else" toast.
- **(Re)connect:** the server sends `board.resync` on every connection, and the client refetches the board then.
  Subscribing before fetching means no event falls into the gap; the snapshot is merged per task with the
  same version check, so events received mid-fetch are kept. A pill shows Live / Reconnecting.
- **Visible, not intrusive:** a remote change only adds a short glow to the card; it never moves focus or touches a draft.

## 6. Coding agents used

**Claude Code (Opus).** How it was used:

- A `CLAUDE.md` with the architecture, conventions and the store invariants above, so every session followed the same rules.
- Plan mode for each phase (see `PLAN.md`) before writing code.
- Two parallel sessions in separate git worktrees: one for the backend, one for the frontend.
- Every change went through a feature branch and a PR that I reviewed and merged, plus a manual browser
  check before merging.

## 7. Architecture

```mermaid
flowchart TB
  subgraph Clients["Browser tabs (React)"]
    T1[Tab 1]
    T2[Tab 2]
  end
  subgraph Render["Render (Docker web service)"]
    API["Fastify: REST /api/* + static web"]
    SSE["Fastify: SSE /api/events"]
    BUS["In-process event bus"]
  end
  DB[("Neon Postgres")]
  GH["GitHub repo + Actions CI"]

  T1 & T2 -- "REST + X-Client-Id" --> API
  SSE -- "events" --> T1 & T2
  API -- "Drizzle" --> DB
  API -- "publish after write" --> BUS
  BUS --> SSE
  GH -. "CI on PRs; Render builds main" .-> Render
```

| Layer | Technology |
|-------|------------|
| UI | React 18, TypeScript, Vite, Tailwind, dnd-kit, motion, sonner, React Router (URL state) |
| Client state | Zustand (`server` layer + `pending` layer) |
| Contract | `packages/shared`: TypeScript types inferred from Zod schemas |
| API | Node 24, Fastify, Zod |
| Real-time | Server-Sent Events, in-process event bus |
| Data | Drizzle ORM, PostgreSQL (Neon) |
| Deploy | Render Docker web service (`render.yaml`), serving API + built web |
| CI | GitHub Actions |
| Tests | Vitest, Testing Library, MSW (test-only fake API), Playwright (e2e) |

Authored by: Engineering, Nyagrodhah Futures Pvt. Ltd.
