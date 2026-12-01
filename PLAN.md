Classification: PUBLIC | Version Date: 2026-12-01 | Status: DRAFT

# Implementation Plan

Deadline: submit by **14:00**. Feature freeze at 12:45, deploy by 13:15, README and buffer until 14:00.
Phases are ordered by risk: the hard parts (store, drag and drop, real time) come before the cheap ones.

| Phase | Scope | Brief req |
|-------|-------|-----------|
| P1 | Scaffold | – |
| P2 | Server API | 1 (backend), 5 (failure injection), 6 (version) |
| P3 | Store + board CRUD | 1, 5 |
| P4 | Drag and drop | 2, 5 |
| P5 | Real-time | 6 |
| P6 | Task drawer | 4, 5 |
| P7 | Search, filters, URL | 3, 7 |
| P8 | Deploy, e2e, README | submission |

## P1 Scaffold

- pnpm workspaces; `apps/web` (Vite React TS + Tailwind), `apps/server` (Fastify), `packages/shared`.
- Shared Zod schemas: `Task` (+`version`), `CreateTask`, `PatchTask` (partial, at least 1 field), `BoardEvent`.
- ESLint + strict tsconfig, plus a GitHub Actions workflow running lint, test and build.

**Acceptance:** `pnpm dev` serves both apps; `pnpm lint test build` passes in CI.

## P2 Server API

- Drizzle `tasks` table (id uuid pk, title, description, priority enum, assignee, status enum,
  position double, version int, updated_at), plus a migration and seed data.
- `GET /api/board`, `POST /api/tasks` (client-supplied id), `PATCH /api/tasks/:id` (merges only the fields sent,
  version+1), `DELETE /api/tasks/:id`. Zod validates every request; 400/404 bodies have a consistent shape.
- `FAILURE_RATE` hook: a random 500 on mutations.
- Writes call `broadcast({ type, task | id, version, originClientId })`; `X-Client-Id` is read from a header.

**Acceptance:** route tests pass (Fastify inject): create, patch, delete, 404, 400, version increments,
and a PATCH of one field leaves the others untouched.

## P3 Client store + board CRUD (Req 1, 5)

- Zustand store: `server: Record<id, Task>`, `known: Record<id, version>`, `pending: Mutation[]`.
- Selector `visibleTasks`: folds pending (create/patch/delete) over server and groups by status, sorted by position.
- `mutate()`: push to pending, call the API; success → apply the response to server and remove from pending;
  failure → remove from pending and show an error toast.
- Columns render; create form, inline delete.

**Acceptance:** unit tests for fold, rollback (other pending edits survive) and success reconciliation;
with `FAILURE_RATE=0.5` failed creates/deletes visibly roll back with a toast.

## P4 Drag and drop (Req 2)

- dnd-kit sortable across 4 droppable columns; keyboard sensor for accessibility.
- On drop, compute the fractional position between the neighbours and PATCH `{ status?, position }`.

**Acceptance:** moving across columns and reordering within a column both persist across a reload; a failed PATCH
snaps the card back; fractional-index helper unit-tested (ends, empty column, between).

## P5 Real-time (Req 6)

- `GET /api/events` SSE with a 15 s heartbeat comment; client `EventSource`.
- Connect order: open the SSE first, then `GET /api/board`, so no event falls into the gap. Board merge is per task,
  version-guarded. On reconnect (`onerror` → `open`) refetch the board the same way.
- Event handler: skip own clientId; skip version <= known; else write to `server`.

**Acceptance:** two browsers see each other's create/update/delete within ~1 s; a remote edit to field A while
there is a pending local edit to field B shows both; a stale/out-of-order event is ignored (unit test).

## P6 Task drawer (Req 4)

- Clicking a card opens a drawer (`/?task=<id>`, keeping filters) to edit title, description,
  priority, assignee and status. Each field commits on blur/change and PATCHes only that field.
- Untouched fields keep showing live server values; a field being edited keeps its local draft.
- A remote delete of the open task closes the drawer with a notice.

**Acceptance:** edits persist; a failed PATCH reverts only that field; a remote change to another field updates live.

## P7 Search, filters, URL (Req 3, 7)

- `useSearchParams`: `q`, `priority` (multi), `assignee`. Client-side filtering on the folded board;
  filters combine with AND. Assignee options come from the current tasks.
- Search input debounced (~200 ms), written with `replace` to avoid history spam.

**Acceptance:** combined filters work; a refresh restores the query and filters; dragging still works while filtered.

## P8 Deploy, e2e, README

- Render (Docker, `render.yaml`): the image ships only the server bundle + web dist; Fastify serves web + SPA fallback.
  Neon `DATABASE_URL`; migrate on start. Check that SSE survives the Render proxy (heartbeat).
- One Playwright e2e: create a task, drag it to Done, reload, it is still in Done.
- README: install/run, done vs not done, optimistic/rollback design, real-time merge design, agents used,
  plus every "README" item under Decisions below.

**Acceptance:** the deployed URL works in two browsers; README covers all 5 brief bullets.

## Decisions (after PR #1)

- `Task` keeps `version: number` beyond the brief's type. README: explain why.
- A remote delete wins over a pending local edit: the edit rolls back with a toast.
- Same-field concurrent edits are last-write-wins. README: list as a known gap.
- Render free tier. README: note the ~30 s cold start after 15 min idle.
- `FAILURE_RATE` defaults: 0.1 in production (`render.yaml`), 0 locally and in tests. README: document it.
- Node 24 LTS instead of Node 20: Node 20 is end-of-life (April 2026) and Vitest 5 needs Node >= 22.12.
- Status values are `backlog | todo | in_progress | done`, with display labels in `STATUS_LABELS`.
  The `Task.status` field is typed as this enum (a narrowing of the brief's `string`).

## Scope cuts

- No Last-Event-ID replay: on reconnect the client refetches the board.
- No position rebalancing: float midpoints lose precision after about 50 inserts at the same spot (noted in the README).
- No conflict prompt in the drawer: the local draft wins for the field being edited, and server values show elsewhere.
- One e2e test only; logic is covered by Vitest unit tests.
- Single server instance: SSE fan-out is in memory (Postgres LISTEN/NOTIFY would be needed to scale out).
- No auth; assignee is free text.

Authored by: Engineering, Nyagrodhah Futures Pvt. Ltd.
