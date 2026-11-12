# LeadFlow — guide for coding on this repo

Read this first (humans and AI assistants alike). Then: [PLAN.md](PLAN.md) for architecture, schema,
checklist and **current status / open items**; [WORKING.md](WORKING.md) for how every feature works
end to end; [integrations/n8n/README.md](integrations/n8n/README.md) for the automation API.

## Hard rules — never break these

1. **The app never sends email or messages.** No Gmail API, SMTP, Resend, Twilio, social APIs that
   post. It writes drafts; the user sends them and clicks **Mark as sent**. Replies are pasted in
   (or read read-only from IMAP by n8n). This applies to n8n workflows too.
2. **Free and self-hosted only, except AI model APIs** (user's own OpenRouter / Gemini / OpenCode Zen keys).
   No paid SaaS, no paid tiers. Only open-source libraries.
3. **No bot scraping** of Google Maps, LinkedIn, Instagram, Facebook; no CAPTCHA bypass. Lead
   sources: OpenStreetMap, official free APIs, the businesses' own websites.
4. Secrets (AI keys, Telegram token, webhook secret) are encrypted with AES-256-GCM
   (`src/lib/crypto.ts`, `ENCRYPTION_KEY`); the browser only sees masked values. Integration
   tokens are stored as SHA-256 hashes only.

## Layout

| Path | What |
|---|---|
| `apps/web` | Next.js 16 App Router app (`src/app`), business logic (`src/lib`), UI (`src/components`, shadcn-style on Radix in `components/ui`), BullMQ worker (`worker/`) |
| `apps/agents` | Python 3.12 FastAPI + LangGraph AI service; prompts in `prompts/*.md`; tests with fake LLMs |
| `packages/db` | Prisma 7 schema, migrations, seed, lazy shared client (`@leadflow/db`) |
| `integrations/n8n` | n8n workflow JSON + API docs |
| `scripts/` | `with-env.mjs` (loads root `.env`), `agents.mjs` (Python venv helper) |

## Run & check

```bash
npm run services:up        # Postgres + Redis in Docker (start Docker Desktop first)
npm run dev                # web  → http://localhost:3000
npm run agents             # AI service → :8000   (first time: npm run agents:setup)
npm run worker             # BullMQ worker (sequences, reminders, digest, backups)
docker compose up -d n8n   # optional automation → http://localhost:5678

npm run typecheck && npm run lint && npm test   # must all pass before you finish a change
```

Web tests alone: `cd apps/web && npx vitest run < /dev/null` (without `< /dev/null` it can hang in
a non-TTY shell). Agents: `npm run agents:test`; lint Python with `apps/agents/.venv/Scripts/ruff check app`
(Windows) or `.venv/bin/ruff` (Linux).

## Conventions

- **Server Actions** live in `actions.ts` next to their page (`"use server"`, export only async
  functions — put Zod schemas/consts in `src/lib`). Start with `requireUserId()`, validate with Zod,
  return `ActionResult` (`src/lib/action-result.ts`: `{ ok, message }` / `fail()` / `firstIssue()`),
  then `revalidatePath`.
- **Every query is scoped by `userId`.** Leads use soft delete (`deletedAt`).
- Shared logic goes in `src/lib` so the web app **and** the worker can use it; files that must not
  reach the browser `import "server-only"`.
- Timeline writes go through `addInteraction` / `changeStage` in `src/lib/leads/service.ts`
  (both take a Prisma transaction; `changeStage` also emits the stage/won webhook events). After data
  that affects the score changes, call `rescoreSoon(leadIds)` from `src/lib/rescore.ts`.
- New webhook-worthy moments: call `emitSoon(userId, "<event>", data)` from `src/lib/integrations.ts`
  and add the event to `WEBHOOK_EVENTS`. Interactive transactions that emit (directly or via
  `changeStage` / `advanceStageTo`) use `transaction(fn)` from the same file, not
  `prisma.$transaction(fn)`, so events go out only after the commit.
- New integration endpoints: `src/app/api/integrations/<name>/route.ts` using
  `integrationRoute(schema, handler)` from `src/lib/integration-api.ts`; document them in
  `integrations/n8n/README.md`.
- AI calls go web → agents (`src/lib/ai/agents-client.ts`, `run.ts`) with decrypted keys per
  request; results are cached/persisted and logged to `AiUsageLog`. Buttons that use AI show the
  AI badge. Agents return Pydantic models; tests use the fake runner (never real API calls).
- Dates shown to the user: format on the server with `formatDate(date, tz)` from `src/lib/time.ts`
  to avoid hydration mismatches.
- Keep comments sparse and explanatory (why, not what), matching the existing code.

## Environment gotchas (Windows dev box)

- Use `127.0.0.1`, not `localhost`, in `DATABASE_URL` / `REDIS_URL` (IPv6 stall with psycopg).
- **Migrations:** `prisma migrate dev` hangs here. Instead edit `schema.prisma`, then in `packages/db`:
  `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script > prisma/migrations/<YYYYMMDDHHMMSS>_<name>/migration.sql`,
  **delete any `DROP INDEX "Interaction_embedding_idx"` line** (pgvector HNSW index Prisma can't model),
  then `npx prisma migrate deploy && npx prisma generate`.
- Root `.env` is loaded by `scripts/with-env.mjs` (Next ignores it; don't reintroduce dotenv-cli).
- One-off TS scripts in `apps/web` must be `.mts` and run with
  `node ../../scripts/with-env.mjs --import tsx --conditions=react-server <file>.mts`.
- Keep `experimental.mcpServer: false` in `next.config.ts` (otherwise endless dev reloads).
- npm 11 blocks install scripts: approve new native deps with `npm approve-scripts <pkg>`
  (recorded in root `package.json` `allowScripts`).
- shadcn CLI can't reach ui.shadcn.com here — write components by hand in `components/ui`.
- Git Bash + `docker compose exec` with container paths: prefix `MSYS_NO_PATHCONV=1`.
- n8n Code nodes have no `URL` global; `n8n execute` needs `-e N8N_RUNNERS_BROKER_PORT=5690`
  while the server is running.

## When you finish a change

1. typecheck, lint, tests green (add tests for new pure logic in `*.test.ts` / `apps/agents/tests`).
2. Update docs: tick/add items in **PLAN.md** (and its *Current status* section), explain new
   behaviour in **WORKING.md**, user-facing setup in **README.md**, new env vars in `.env.example`.
