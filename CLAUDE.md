# LeadFlow — guide for coding on this repo

Read this first (humans and AI assistants alike). Then: [PLAN.md](PLAN.md) for architecture, schema,
checklist and **current status / open items**; [WORKING.md](WORKING.md) for how every feature works
end to end.

## Hard rules — never break these

1. **The app never sends email or messages.** No Gmail API, SMTP, Resend, Twilio, social APIs that
   post. The user talks to clients elsewhere and logs or pastes the conversation on the lead's timeline.
2. **Free and self-hosted only.** No paid SaaS, no paid tiers, no AI model APIs. Only open-source
   libraries. It's a simple client book: leads + their conversation timeline. No AI service, background
   worker, notifications, tasks, templates, scoring or analytics — keep it that way unless asked.
3. **No bot scraping** of Google Maps, LinkedIn, Instagram, Facebook; no CAPTCHA bypass. Lead
   sources: OpenStreetMap, official free APIs, the businesses' own websites.
4. The app stores no third-party secrets. Backups can be encrypted with `BACKUP_ENCRYPTION_KEY`
   (`src/lib/backup-crypto.ts`).

## Layout

| Path | What |
|---|---|
| `apps/web` | Next.js 16 App Router app (`src/app`), business logic (`src/lib`), UI (`src/components`, shadcn-style on Radix in `components/ui`) |
| `packages/db` | MongoDB access with the official driver: document types (`src/types.ts`), typed collections `col.*`, `ensureIndexes()`, seed (`@leadflow/db`) |
| `scripts/` | `with-env.mjs` (loads root `.env`), `decrypt-backup.mjs`, `docker-entrypoint.sh` |
| `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `Dockerfile.vercel` | Docker setup: `web` + `mongo:8` containers for self-hosting, volumes for Mongo data and backups; `Dockerfile.vercel` is the slim single-container image for Vercel's Container Runtime (no `mongodump`) |

## Run & check

```bash
# MongoDB runs as a plain local service on :27017 (no replica set) — or in Docker:
# docker compose up -d --build, then http://localhost:3000.
npm run start:all          # db:setup (indexes) + web dev server → http://localhost:3000
npm run dev                # web only

npm run typecheck && npm run lint && npm test   # must all pass before you finish a change
```

Web tests alone: `cd apps/web && npx vitest run < /dev/null` (without `< /dev/null` it can hang in
a non-TTY shell).

## Conventions

- **Server Actions** live in `actions.ts` next to their page (`"use server"`, export only async
  functions — put Zod schemas/consts in `src/lib`). Start with `requireUserId()`, validate with Zod,
  return `ActionResult` (`src/lib/action-result.ts`: `{ ok, message }` / `fail()` / `firstIssue()`),
  then `revalidatePath`.
- **Every query is scoped by `userId`.** Leads use soft delete (`deletedAt`).
- Shared logic goes in `src/lib`; files that must not reach the browser `import "server-only"`.
- Timeline writes go through `addInteraction` / `changeStage` in `src/lib/leads/service.ts`.
- **Database rules** (official `mongodb` driver, no ORM):
  - Use the typed collections from `@leadflow/db` (`col.leads()`, `col.interactions()`…). Ids are strings
    in `_id` (`newId()` / `stamp()` give a new id and timestamps); foreign keys are plain strings. Pages
    and components use `id` — map with `withId()`.
  - No transactions (they'd need a replica set): keep each change a single atomic write, or order the
    writes so a half-finished step is harmless. Uniqueness comes from the indexes in `ensureIndexes()`;
    catch `isDuplicateKey(err)`.
  - Create documents with every field set (`newLead()`, `newInteraction()`, or all fields spelled out);
    store `null` for empty optional fields. `{ field: null }` also matches documents without the field.
  - Joins are explicit: load related rows in bulk (`src/lib/leads/relations.ts`), never one query per row.
  - Search with `$regex` on `escapeRegex(text)`; aggregate with `.aggregate()` or in TypeScript.
- Dates shown to the user: format on the server with `formatDate(date, tz)` from `src/lib/time.ts`
  to avoid hydration mismatches.
- Keep comments sparse and explanatory (why, not what), matching the existing code.

## Environment gotchas (Windows dev box)

- Use `127.0.0.1`, not `localhost`, in `DATABASE_URL` (IPv6 stall).
- **New fields:** add them to `packages/db/src/types.ts` and to the factories that create documents;
  older documents simply lack the field (read it with a fallback). New indexes go in `ensureIndexes()`.
- `mongosh` is at `%LOCALAPPDATA%\Programs\mongosh\mongosh.exe` and `mongodump` in
  `C:\Program Files\MongoDB\Tools\100\bin` (may not be on PATH in older shells).
- Root `.env` is loaded by `scripts/with-env.mjs` (Next ignores it; don't reintroduce dotenv-cli).
- One-off TS scripts in `apps/web` must be `.mts` and run with
  `node ../../scripts/with-env.mjs --import tsx --conditions=react-server <file>.mts`.
- Keep `experimental.mcpServer: false` in `next.config.ts` (otherwise endless dev reloads).
- Keep `experimental.workerThreads: dev` in `next.config.ts`: on Node 26 the forked static-paths worker
  crashes on dynamic routes ("Jest worker encountered 2 child process exceptions").
- Keep `experimental.reactDebugChannel: false` in `next.config.ts`: with it on (Next 16 default) dev pages
  never hydrate here — the HTML renders but no button, input or checkbox responds.
- npm 11 blocks install scripts: approve new native deps with `npm install-scripts approve <pkg>`
  (recorded in root `package.json` `allowScripts`).
- shadcn CLI can't reach ui.shadcn.com here — write components by hand in `components/ui`.

## When you finish a change

1. typecheck, lint, tests green (add tests for new pure logic in `*.test.ts`).
2. Update docs: tick/add items in **PLAN.md** (and its *Current status* section), explain new
   behaviour in **WORKING.md**, user-facing setup in **README.md**, new env vars in `.env.example`.
