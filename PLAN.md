# LeadFlow — Build Plan

A simple, self-hosted client book: upload leads, keep each client's details, and log every conversation
on the client's timeline. Since 2026-11-18 (Phases 14–16) there is no AI service, worker, notifications,
tasks, templates, scoring or analytics; phases below that describe them are history.

## Hard rules

1. **LeadFlow never sends email.** No Gmail API, SMTP, Resend, etc. It writes drafts; the user sends
   them from their own mailbox (copy / Gmail compose URL / `mailto:`) and clicks **Mark as sent**.
   Replies are pasted in by hand.
2. **No paid services.** Only OSS libraries + self-hosted MongoDB. No notifications (removed
   2026-11-17, Phase 15).

---

## Architecture

```
┌──────────────┐ http://localhost:3000  ┌────────────────────────────┐   driver   ┌──────────────────┐
│   Browser    │ ─────────────────────▶ │ apps/web  (Next.js 16)     │ ─────────▶ │ MongoDB 8        │
│  (PWA/Push)  │ ◀───────────────────── │  App Router, Server Actions│            │  app data, locks │
└──────────────┘                        │  Auth.js, /api/* routes    │            └──────────────────┘
                                        └────────────────────────────┘
```

- **Monorepo** (npm workspaces): `apps/web`, `packages/db`. One process: the Next.js app.
- **No background jobs.** Everything happens in a request; backups run from Settings → Backup & export.
- **Secrets:** none stored. Backups can be encrypted with `BACKUP_ENCRYPTION_KEY`.

### Tech choices

| Area | Choice |
|---|---|
| Web | Next.js 16 (App Router, TS), Tailwind CSS 4, shadcn/ui, TanStack Table, RHF + Zod, dnd-kit, Recharts, next-themes |
| Auth | Auth.js (next-auth v5) credentials provider, bcrypt hashes, JWT session cookie, built-in CSRF |
| DB | MongoDB 8 (plain server, no replica set) through the official `mongodb` driver 7.8 — no ORM (Prisma 6 until 2026-11-18; PostgreSQL 17 + Prisma 7 until 2026-11-17) |
| Jobs | None since 2026-11-17 (worker removed; BullMQ + Redis before that) |
| Import | papaparse (CSV), SheetJS `xlsx` community build (XLSX), libphonenumber-js |
| Tests | Vitest (web) |
| CI | GitHub Actions: lint, typecheck, test |
| Run | Terminal: `npm run start:all` (`db:setup` + `next dev`), or Docker: `docker compose up -d --build` (`web` + `mongo:8`, indexes applied by the entrypoint) |

---

## Database schema (summary — `packages/db/src/types.ts`)

All tables: `id cuid`, `createdAt`, `updatedAt`. Single owner today, but every row carries `userId`
so team members can be added later.

| Model | Key fields |
|---|---|
| User | email (unique), passwordHash, name, role |
| Settings | userId (1:1), timezone (Asia/Karachi), defaultCountry (PK) |
| PipelineStage | userId, name, key, order, color, isWon, isLost |
| Lead | userId, name, firstName, company, email, phone, website, websiteDomain, country, city, niche, source, notes, problemFound, dealValue, stageId, nextFollowUpAt, lastContactedAt, customValues (json), deletedAt (soft delete) — indexes on (userId, stageId), email, phone, websiteDomain, nextFollowUpAt |
| LeadSocial | leadId, platform (INSTAGRAM/FACEBOOK/LINKEDIN/X/TIKTOK/YOUTUBE/OTHER), url, resolves (bool?), checkedAt |
| CustomField | userId, key, label, type (TEXT/NUMBER/DATE/URL/SELECT), options |
| Tag / LeadTag | userId, name, color / leadId+tagId (PK) |
| Interaction | leadId, type (EMAIL/CALL/LOOM/DM/NOTE/STAGE_CHANGE/MEETING), direction (IN/OUT/NONE), channel/platform, subject, body, outcome, url, classification, occurredAt |
| DoNotContact | userId, value (email/domain/phone), kind, reason |
| ImportJob / ImportMappingPreset | file name, status, counts, errors (json) / name, mapping (json) |
| Deal | leadId, title, value, currency, status (OPEN/WON/LOST), closedAt |
| Meeting | leadId, startsAt, durationMin, location/link, notes |

Collection names are the type names above (`Lead`, `Interaction`, …). Every id is a string stored as
`_id`, money is a number, `LeadTag` has its own id plus a unique (leadId, tagId), and `Lock` holds
one-time keys (first-run setup). Indexes: `ensureIndexes()` in `packages/db/src/index.ts`.

---

## Feature checklist

### Phase 1 — Foundation
- [x] Monorepo (npm workspaces), root scripts, `.editorconfig`, `.gitignore`
- [x] `docker-compose.yml` — postgres (pgvector), redis, web, worker, agents (app Dockerfiles land in Phase 5)
- [x] `.env.example` documenting every variable
- [x] Prisma schema (all models above) + pgvector extension migration
- [x] Seed: owner user, default stages, settings, 20 realistic sample leads
- [x] Auth.js credentials login, first-run owner setup page, route protection
- [x] App shell: sidebar nav, mobile nav, dark mode, toasts
- [x] Settings: Profile, AI Providers (encrypted keys, masked, test connection, default provider/model, per-agent overrides), Outreach (daily limit, opt-out footer, booking link), Working hours/timezone
- [x] AES-256-GCM crypto util + unit tests

### Phase 2 — Leads
- [x] CSV/XLSX upload → preview → column mapping (incl. custom fields) → presets
- [x] Validation: email, URL, phone (libphonenumber, configurable default country)
- [x] Duplicate detection (email, phone, domain) with Skip / Merge / Create
- [x] Import summary + error CSV download
- [x] Manual add / edit lead, export CSV
- [x] Leads table: search, filters, sort, bulk tag/stage/delete/export (bulk “add to sequence” ships with sequences in Phase 4)
- [x] Kanban pipeline (dnd-kit), editable stages
- [x] Lead profile: contact & socials, problem found, tabs Overview/Timeline/Scripts/Audit/Tasks
- [x] Unified timeline + quick-log buttons + keyboard shortcut
- [x] Tags & custom fields management

### Phase 3 — AI
- [x] FastAPI service, shared-secret auth, health
- [x] `get_llm()` factory with provider fallback + usage/cost callback
- [x] Local embeddings (fastembed) + pgvector storage
- [x] research_node, audit_node (bs4 checks + Lighthouse mobile/desktop + links/images/socials)
- [x] script_writer_node (Loom, call, cold email + follow-ups, DMs; tone & language)
- [x] LangGraph Postgres checkpointer + human_review interrupt
- [x] SSE progress → UI
- [x] Scripts UI: generate, edit, versions, copy, mark used
- [x] Template library with variable fill (no AI)
- [x] Audit tab + PDF export

### Phase 4 — Follow-ups & manual email
- [x] Sequences builder (multi-step, multi-channel, A/B)
- [x] Bulk enroll; auto-pause on reply
- [x] BullMQ scheduler + worker
- [x] followup_node drafts next message/action
- [x] Copy subject/body, Open in Gmail, Open in mail app, Mark as sent
- [x] Daily send counter + soft-limit warning; do-not-contact warning
- [x] Paste reply → reply classifier → stage/sequence updates, remind-later, suggested response
- [x] Snooze / skip / reschedule
- [x] Today view (home)
- [x] Notifications: in-app center, Web Push, Telegram + morning digest, preferences, quiet hours

### Phase 5 — Insights & polish
- [x] Rule-based lead scoring + explanation
- [x] Analytics dashboard (funnel, weekly adds, activity, reply rates by template/sequence/channel/niche, A/B, revenue, AI cost)
- [x] AI Usage page + monthly budget warning
- [x] Meetings: log, timeline, Today, reminder
- [x] Do-not-contact management
- [x] Backups (pg_dump, keep 14) + Export all data
- [x] Tests: import, dedupe, scheduler, scoring, crypto; agents API tests with fake LLMs
- [x] GitHub Actions CI
- [x] Dockerfiles, Caddy example, README (Windows + Linux VPS)

### Phase 6 — Integrations & automation (n8n) — removed 2026-11-17 (see Phase 11)
- [x] Settings → Integrations: create/revoke API token (shown once, only the SHA-256 hash stored)
- [x] `/api/integrations/*`: ping, leads (bulk add with import cleanup + dedupe, lookup), audit, research, sequence enroll, sequences, replies, meetings
- [x] Outgoing webhooks (HMAC-SHA256 signed): lead.created, lead.stage_changed, lead.won, reply.received, reply.classified, task.due, meeting.created; test event button
- [x] n8n service in docker-compose (n8nio/n8n 2.45.6, localhost only, `$env.LEADFLOW_API` / `$env.LEADFLOW_TOKEN`)
- [x] Workflows: 01 find leads (OpenStreetMap/Overpass), 02 new lead → find email on own site + audit, 03 IMAP replies (read-only), 04 Cal.com/Calendly → meeting
- [x] Tested end to end locally (20 OSM leads imported; webhook → enrich → audit; booking → meeting)
- [x] Docs: `integrations/n8n/README.md`, README, WORKING.md, CLAUDE.md

### Phase 7 — Agency fit: find leads that need *our* services
The user runs a software agency (web, mobile, AI/ML, cloud/DevOps, digital marketing, UI/UX,
n8n automation, QA & testing), not only SEO. Goal: surface leads that actually need those
services and can pay. Done in this order:
- [x] Prompts follow the profile: `$seller` (business name + services from Settings → Profile)
      replaces the hard-coded "freelance SEO & web developer"; outreach pitches the single best-fit service
- [x] Service-need detection (`audit/signals.py`, `audit/needs.py`): homepage signals (tech stack,
      store, app-store links, chat/booking, analytics & ad pixels, security headers, careers page read
      for tech roles) → per-service needs (level + reasons) and fit (budget, intent); bot-blocked sites
      (401/403/429) aren't treated as broken; Audit tab "Service opportunities"; leads filter "Needs service";
      Settings → Profile "Services you sell"; n8n audit API returns needs/fit
- [x] New score: need 30 · can afford 20 · buying signals 15 · contact 10 · engagement 15 · niche 10
- [ ] Rough deal-size estimate per need (later — needs the user's price list)
- [x] Social media audit (lead → Social tab): website-derived checks (free); YouTube via official Data API
      (user's free key, encrypted) or public RSS for /channel/ links; assisted mode for Instagram/Facebook/
      LinkedIn/TikTok/X (pasted text or screenshot → `social` agent with image input) or typed numbers
      (free); rule-based issues + health score + hook; `SocialAudit` table; weak profiles → marketing need
      in score; social findings fed to scripts and follow-ups; key/screenshots never checkpointed
- [x] Fast triage (`lib/triage.ts`): worker `triage-tick` every 2 min quick-audits new/requested leads (no
      Lighthouse/AI, 4 parallel, DB as queue), rescores, sends strong ones (≥ Settings.deepAuditMinScore)
      to a `leadflow-audit` queue (concurrency 1, AI only if allowed) + Hot lead notification; bulk
      "Quick audit"; Audit.depth; settings in Outreach; lead page `?tab=`
- [x] Agency lead sources (n8n, official HN search API, free): 05 "Who is hiring?" (companies hiring for roles
      we offer → `intent` + `needs`), 06 Show HN launches (new startups with their own domain). `POST /leads`
      accepts `intent`/`needs` → `Lead.intentSignals`/`sourceNeeds` → score via `applySourceSignals`
      (tested on live data: 73 of 261 October posts matched). Skipped on purpose: We Work Remotely RSS
      (7 of 25 posts link a company site, mostly recruiters), Product Hunt (needs a token; website links
      are PH redirects that break duplicate detection), UK Companies House (no website/email/phone).
- [x] More free lead sources (n8n): 07 YC startups from the open yc-oss directory (recent batches, hiring,
      small teams, own website → `intent`; 246 matches on 31 Oct 2026 data); 01 OpenStreetMap now gives
      no-website businesses (phone/email/social only) a "No website listed" `intent` + `web` need and skips
      unreachable ones. Skipped on purpose: Remote OK / Arbeitnow / Jobicy job APIs (~25% have an
      identifiable company site, mostly big firms or agencies: 7 usable leads from ~500 jobs), Remotive
      (12 jobs, terms aimed at re-listing).

### Phase 8 — Security & reliability audit (2026-11-11)
- [x] n8n webhooks authenticated: 02 verifies LeadFlow's HMAC (`LEADFLOW_WEBHOOK_SECRET`), 04 needs
      `?token=BOOKING_WEBHOOK_TOKEN`; 02's email finder skips private/internal hosts and redirects
- [x] Deep audits can be re-queued (old finished/failed BullMQ job with the same id removed first)
- [x] AI runs survive the browser disconnecting (progress stream tolerates a closed client)
- [x] Login lockout (5 per account / 20 per IP per 15 min), change password, optional `SETUP_TOKEN`,
      race-free first-run setup
- [x] SSRF: DNS pinned at connect time (no rebinding), CGNAT blocked, Lighthouse final URL checked,
      agents container on its own Docker network
- [x] Webhook events from transactions sent only after commit (`transaction()` helper)
- [x] Deleted leads: open tasks closed, no due alerts; user scoping tightened (metadata, enrollments,
      interaction lookup, `getUserId` checks the user exists)
- [x] Export-all omits webhook secret + token hash; malformed AI answers still log tokens/cost
- [x] CSP + HSTS, backups with `PGPASSWORD` + owner-only files, prompt rule against injected instructions
- [x] Docker: web healthcheck, worker waits for it; CI runs `next build` and builds both images
- [x] Encrypted backups (needs a matching restore tool) — done in Phase 9

### Phase 9 — Second audit fixes (2026-11-12)
- [x] Login lockout can't be used against the owner: failures counted per account + IP (5) and per IP
      (20); client IP = entry added by the last trusted proxy (`TRUSTED_PROXY_HOPS`)
- [x] Password change signs out every other session (`User.sessionVersion` in the JWT, checked by
      `getUserId`), current browser re-signed in
- [x] Tasks can't be completed/skipped twice (claimed inside the transaction); snoozing a finished task
      refused; task must belong to the lead; late AI drafts don't overwrite closed tasks
- [x] AI service in Docker: non-root user, restricted Postgres login `leadflow_agents`
      (`AGENTS_DB_PASSWORD`, created by `db:agents-role` at web start), new `fastembed-models` volume
- [x] YouTube key sent as `X-Goog-Api-Key` header (dropped on cross-host redirects); httpx URL logging off
- [x] `meeting.created` from the app sends the real meeting id (+ `lead`, like the API route)
- [x] Sequence edits keep enrollments on the same step (`remapStepIndex`); step ids scoped to the sequence;
      deleting a sequence keeps task history (`Task.enrollment` SET NULL)
- [x] Orphaned RUNNING audits marked failed after 15 min (`failStaleAudits`, each triage tick)
- [x] Lighthouse pins the audited host to its checked IP (`--host-resolver-rules`)
- [x] Integration API returns only user-facing error messages (`PublicError` / `publicMessage`)
- [x] Webhook outbox (`WebhookDelivery`) with retries 1m/5m/30m/2h/6h, delivery id + `attempt`, failures
      shown in Settings → Integrations; n8n 02 rejects stale (`sentAt` > 10 min) and repeated ids
- [x] Outside links rendered only if http(s) (`safeHref`); URL inputs restricted to http(s)
- [x] Script version numbers serialized per lead (advisory lock)
- [x] Optional AI budget hard stop (Settings → AI → "Stop AI at the budget")
- [x] Encrypted backups (`BACKUP_ENCRYPTION_KEY`, AES-256-GCM) + `scripts/decrypt-backup.mjs`

### Phase 10 — Third audit fixes (2026-11-12)
- [x] Sequence tasks can't be created twice: `createDueTasks` claims the enrollment in the task's
      transaction; per-enrollment errors don't stop the batch; worker ticks never overlap
- [x] Stop (unsubscribe / not interested) also ends paused sequences; resuming refuses do-not-contact
      leads and sets the follow-up date; completion clears it
- [x] Meeting reminders and due alerts claimed before sending (no duplicates)
- [x] Webhook rows that can't be signed count as failed attempts (no endless retries)
- [x] Backups written to a temp file, renamed on success; worker logs unhandled rejections, idempotent shutdown
- [x] Fetch: 45 s overall deadline, size cap applied while decompressing, NAT64/6to4/site-local blocked,
      fallback across resolved addresses
- [x] Lighthouse: stack service names / localhost / `*.internal` don't resolve in Chrome; Node 22 +
      lockfile in the agents image (Lighthouse 13 needs Node ≥ 22.19)
- [x] Redis password (`REDIS_PASSWORD`); n8n on its own `automation` network; web/worker run as `node`
- [x] Claude/OpenAI price table updated (budget hard stop uses it)
- [x] Smaller fixes: stage save can't delete a stage it keeps or moves leads into; `scriptId` ownership on
      Mark as sent; input checks on import/move/tag/script actions; user-facing errors only; push
      subscription can't change owner; same-origin check on lead export; 16-byte GCM tag enforced; budget
      warning via `notify()`; DST-exact day ranges; keys registered only when an SSE stream starts; seed
      refuses the example password in production; CI token read-only; n8n 03 skips bad `Date:` headers
- [x] Automations page (2026-11-13): Run now + per-run settings for the n8n lead finders 01/05/06/07 via signed
      `leadflow-run-*` webhooks (`src/lib/automations/*`, `Settings.automations`, migration
      `20261113120000_automations`); schedule triggers disabled in the workflow files
- [ ] Later: slimmer web runtime image; CI check that migrations match `schema.prisma` (needs a DB)

### Phase 11 — n8n and the integration layer removed (2026-11-17)
- [x] Deleted `integrations/n8n/` (all 7 workflows + API docs), the `n8n` Docker service, its
      `automation` network and `n8n-data` volume, and the n8n env vars (`N8N_*`, `LEADFLOW_API`,
      `LEADFLOW_TOKEN`, `LEADFLOW_WEBHOOK_SECRET`, `BOOKING_WEBHOOK_TOKEN`)
- [x] Deleted the Automations page (`/automations`, `src/lib/automations/*`)
- [x] Deleted the token API (`/api/integrations/*`, `integration-api.ts`, `leads/ingest.ts`), outgoing
      webhooks (`src/lib/integrations.ts`: `emitSoon`, `transaction()`, worker `retryWebhooks`, `task.due`)
      and Settings → Integrations; transactions use `prisma.$transaction` again
- [x] Migration `20261117120000_remove_integrations` (hand-written, Docker was off): drops `WebhookDelivery`
      and `Settings.integrationToken*`, `webhook*`, `automations`
- [x] The YouTube Data API key card moved to its own page, Settings → YouTube API (`/settings/youtube`)
- Kept: `Lead.intentSignals` / `sourceNeeds` (existing leads keep their source signals; nothing writes new
  ones) and "n8n" as a hiring keyword in `audit/signals.py` (detects leads that need automation work)

### Phase 12 — Redis removed (2026-11-17)
- [x] `bullmq` / `ioredis` uninstalled; `redis` service, `redisdata` volume, `REDIS_*` env vars gone
- [x] Worker runs on plain timers (`worker/index.ts`); Postgres is the queue: AI drafts from tasks with
      `draft.aiPending` (`draftPendingTasks`), full audits from `Lead.deepAuditQueuedAt` (`takeDeepAudit`,
      migration `20261117130000_deep_audit_queue`), quick audits from `Lead.triageRequestedAt` as before
- [x] Daily backup via `backupDue()` (`src/lib/backup-schedule.ts`, tested): from 03:00 local, catches up
      on start when missed, 3 tries 10 min apart
- Trade-off: run a single worker (BullMQ shared jobs between several; the claims on tasks, reminders and
  enrollments still hold, but two workers could draft the same AI task twice)

### Phase 13 — Docker and Postgres removed; MongoDB (2026-11-17)
- [x] Deleted `docker-compose.yml`, `docker-compose.prod.yml`, both Dockerfiles, `.dockerignore`s and
      `deploy/Caddyfile` (the VPS/HTTPS setup is gone on purpose); npm `up`/`down`/`logs`/`services:*`
      replaced by `start:all` / `start:prod` (`scripts/run-all.mjs`, no new dependency)
- [x] Prisma 7 + `@prisma/adapter-pg` → Prisma 6.19.3 with the MongoDB connector (Prisma 7 has no
      MongoDB support); `prisma/migrations` and `agents-role.ts` deleted; `npm run db:push` replaces
      migrate/deploy and runs `prisma/normalize.ts`
- [x] Local MongoDB 8.0 service turned into replica set `rs0` (mongod.cfg, backup `mongod.cfg.bak`) —
      Prisma needs transactions; mongosh + Database Tools installed with winget
- [x] Null handling: client extension (`packages/db/src/nulls.ts`) stores null for unset optional fields
      on every create (nested too), so `{ field: null }` filters match; `normalize.ts` backfills
- [x] Postgres-only code replaced: raw SQL cost charts → `costBuckets()` (tested); advisory locks →
      `Lock` model + `lockedTransaction`/`takeLock`; `skipDuplicates` → filter existing rows first;
      Json path filters → `findRaw` (`taskIdsWhere`); `nulls: "last"` dropped (empty values sort first
      ascending); `Decimal` → `Float`
- [x] Backups: `mongodump --archive --gzip` (URI in a temp owner-only config file), `.archive.gz(.enc)`,
      restore with `mongorestore --drop`; `MONGO_TOOLS_DIR` env var
- [x] AI service: psycopg → pymongo (async client for app data, sync client for `MongoDBSaver`);
      embeddings stored as a float array on Interaction documents, ranked with numpy (`cosine_rank`,
      tested); onnxruntime import is tried in a child process first because an old Visual C++ runtime
      crashes the process (history search then switches off)
- [x] Seed: empty `SEED_OWNER_*` values fall back to the defaults (`||` instead of `??`)
- Not ported: the restricted DB login for the AI service (local MongoDB has no auth); Docker network
  containment of Lighthouse subresources

### Phase 14 — AI service and background worker removed (2026-11-17)
- [x] Deleted `apps/agents` (FastAPI + LangGraph, prompts, Lighthouse, embeddings, pytest suite),
      `scripts/agents.mjs`, `scripts/run-all.mjs` and the npm scripts `agents*` / `worker`;
      `npm run start:all` = `scripts/mongo.mjs` + `next dev`, `start:prod` = `mongo.mjs` + `next start`
- [x] Deleted the worker (`apps/web/worker`): sequence tick, AI drafts, triage / deep audits, meeting
      reminders, due-task alerts, morning digest, 6-hourly rescore, scheduled backups (`backup-schedule.ts`)
- [x] Web app: removed `src/lib/ai/*`, `ai-providers`, `triage*`, `digest`, `replies`, `social`,
      `script-version`, `audit-pdf`, `sequences/engine` + `remap`, `src/hooks/use-agent-task`;
      `/api/ai/*` and the audit PDF route; pages AI usage, Sequences, Settings → AI providers / YouTube
      API; AI panels on the lead page (research, scripts, audit, social), reply classifier,
      add-to-sequence / enrollment controls, bulk "Quick audit", AI draft button and badges on Today,
      AI cost chart and sequence / A-B tables in analytics, morning digest and auto-audit settings,
      the `{hook}` template variable; `@react-pdf/renderer` uninstalled
- [x] Kept and moved: `src/lib/schedule.ts` (working hours, quiet hours, today range — was
      `sequences/schedule.ts`), `src/lib/dnc.ts` (do-not-contact matching — was in `sequences/engine.ts`)
- [x] Schema: dropped `ApiKey`, `Script`, `Sequence`, `SequenceStep`, `SequenceEnrollment`, `Audit`,
      `SocialAudit`, `AiUsageLog`, enums `AiProvider` / `StepMode` / `EnrollmentStatus`,
      `InteractionType.AI_ACTION`, and the fields for AI settings, YouTube key, digest, triage queue,
      research cache, script / sequence links, `Task.notifiedAt`, `Meeting.reminderSentAt`
- [x] Lead score: no audit inputs any more; needs and buying signals come only from the lead source,
      otherwise a "problem found" note counts (+8)
- [x] Snoozed tasks wake up when Today loads (was the worker's minute tick)
- [x] `scripts/mongo.mjs` initiates the replica set through Prisma (`$runCommandRaw`) instead of the
      agents venv's pymongo (tested on a throwaway mongod)
- Left in place: `src/lib/raw-ids.ts` (`taskIdsWhere`) has no callers
- Gap: nothing creates tasks now (sequences made them; `createReminder` has no UI), so Today shows
  meetings and leftover tasks only. Follow-up dates are tracked on the lead (filter the leads table)

### Phase 15 — Notifications removed (2026-11-17)
- [x] Deleted `src/lib/notify.ts`, the bell (`notification-bell.tsx`), `/notifications`, Settings →
      Notifications, `/api/notifications`, `/api/push`, `public/sw.js`; `web-push` uninstalled
- [x] Quiet hours removed (Settings → Working hours, `inQuietHours`); `src/lib/crypto.ts` removed (it only
      stored the Telegram token), so `ENCRYPTION_KEY`, `APP_URL` and `VAPID_*` are no longer used
- [x] Schema: dropped `Notification`, `NotificationPreference`, `PushSubscription` and
      `Settings.telegramTokenEnc` / `telegramChatId` / `quietStart` / `quietEnd`; the empty leftover
      collections from Phases 14–15 were dropped from the dev database
- [x] Checks: typecheck, lint, 61 Vitest

### Phase 16 — Simplified to a client book (2026-11-18)
- [x] Removed the Today page (`/` now redirects to `/leads`), tasks (`/tasks` actions, `Task` model,
      snooze / skip / Mark as sent), the composer and email helpers (`email-compose`, `outreach.ts`,
      daily send limit), templates (`/templates`, `Template` model), lead scoring (`scoring`, `rescore`,
      `services`, `Lead.score` / `scoreReason` / `needs` / `intentSignals` / `sourceNeeds`) and analytics
      (`/analytics`, `analytics.ts`); `schedule.ts`, `raw-ids.ts`, charts and the switch component deleted;
      `recharts` and `date-fns` uninstalled
- [x] Settings: Profile and Outreach / Working hours replaced by **Account** (password) and **Region**
      (timezone + default phone country); `Settings` keeps only `timezone` and `defaultCountry`;
      `Interaction.templateId` / `variant` dropped
- [x] Leads table: score column and score / "needs service" filters removed; Kanban cards and the lead
      page lose the score badge and the Tasks tab; the setup page now lands on `/leads`
- [x] Seed no longer creates templates or profile settings; the empty `Template` / `Task` collections
      were dropped from the dev database
- [x] Checks: typecheck, lint, 30 Vitest

### Phase 17 — Prisma removed; native MongoDB driver (2026-11-18)
- [x] `packages/db` rewritten on the official `mongodb` driver 7.8.0: document types (`src/types.ts`),
      typed collections `col.*` (same collection names as before, so stored data is read as-is),
      `newId()` / `stamp()` / `newLead()` / `newInteraction()` / `createOwner()`, `ensureIndexes()`,
      `withId()`, `isDuplicateKey()`, `escapeRegex()`; scripts `db:setup` (indexes) and `db:seed`
- [x] Deleted `schema.prisma`, `prisma.config.ts`, `normalize.ts`, `nulls.ts`, `src/lib/lock.ts` and
      `scripts/mongo.mjs`; uninstalled `prisma`, `@prisma/client`, `dotenv`; npm scripts `db:push`,
      `db:generate`, `db:studio`, `mongo` replaced by `db:setup`
- [x] Every query ported (~30 files). No transactions: single atomic writes, a stage change logs its
      timeline entry only if it actually moved the lead, tag links rely on their unique index, and
      first-run setup inserts a one-time `Lock` document instead of a locked transaction; bulk joins in
      `src/lib/leads/relations.ts`; search via `$regex` on escaped text
- [x] **No replica set needed:** `DATABASE_URL=mongodb://127.0.0.1:27017/leadflow` — the normal MongoDB
      Windows service. All data (1 user, 439 leads, 439 interactions, 476 socials, stages, settings,
      import job) copied from the old :27018 instance and compared document by document; the :27018
      server was shut down, its `.mongo-data/` folder kept as a backup
- [x] Checks: typecheck, lint, 30 Vitest, production build; signed-in test account: every page 200;
      add lead, log email and meeting, follow-up, tag (twice, no duplicate), import, Kanban move,
      delete and region save checked in the database; test account deleted afterwards

---

## Current status (2026-11-25)

**Vercel readiness (19 Dec):** added `Dockerfile.vercel` (same multi-stage build without
`mongodump`/volume/healthcheck, for Vercel's Container Runtime) and Vercel deploy steps in README
(Atlas `DATABASE_URL`, `AUTH_URL`, `PORT=3000`, `SETUP_TOKEN`). Backups detect Vercel (`backupsAvailable()`,
tested): the settings card explains to use Atlas backups / Export all data and `runBackup()` refuses
there; `docker-entrypoint.sh` is reused unchanged (waits for Mongo, `db:setup`, then `next start`).

**Docker setup (18 Dec):** added `Dockerfile` (multi-stage: deps → Next build → runtime with
MongoDB Database Tools for `mongodump`), `docker-compose.yml` (`mongo:8` with auth + healthcheck and
`web`, named volumes `mongo-data` and `backups`), `.dockerignore` and `scripts/docker-entrypoint.sh`
(waits for MongoDB, runs `db:setup`, then starts the app / handles `seed` and `setup` commands).
`.env.example` gained `MONGO_ROOT_USERNAME`, `MONGO_ROOT_PASSWORD`, `WEB_PORT`; root npm scripts
`docker:up`, `docker:down`, `docker:logs`, `docker:seed`. README has a Docker section.

**Pages & components audit (25 Nov, latest):** fixed: (1) pipeline-stage editor re-syncs after save
(saving twice created new stages again) and refers to unsaved stages by a temp id, not position;
(2) a failed Kanban move snaps back with a message; (3) an import request error no longer leaves the
wizard stuck on "Importing…"; (4) lead actions return "Lead not found" instead of throwing (`ownsLead`);
(5) meeting location accepts free text; (6) do-not-contact warning on the lead page and log dialog;
(7) leads list redirects past-the-end pages to the last page, and sorting no longer says "matching
filters"; (8) login keeps the typed email after an error and the callback keeps its query; (9) timeline
Meetings filter, empty-filter message, entry buttons visible on touch screens; (10) JSON export groups
socials/tags in one pass; (11) tag counts exclude deleted leads; (12) deal value 0 kept in the edit form.
Checks: typecheck, lint, 33 Vitest.

**Project audit (18 Nov, latest):** fixed: (1) Server Actions now check every id argument is a plain
string (`src/lib/ids.ts`) — before, an operator object like `{ $ne: null }` passed to `deleteTag`
removed tag links of every account, and similar ids reached other queries; (2) lead custom values are
limited to the user's defined custom-field keys (manual form and import), so keys with `$`/`.` can't
reach MongoDB; (3) an invalid meeting time returns a message instead of throwing; (4) the login
`callbackUrl` rejects backslashes (`/\evil.com`); (5) the lead page links the website only if it's
http(s); (6) `proxy.ts` no longer exempts the unused `api/internal` path; (7) `next dev` crashed on
`/leads/[id]` under Node 26 on Windows ("Jest worker encountered 2 child process exceptions") —
`experimental.workerThreads` is on in dev. Checks: typecheck, lint, 33 Vitest.

**Native MongoDB driver (18 Nov, later):** see Phase 17. The app runs on the plain MongoDB service at
`mongodb://127.0.0.1:27017/leadflow` — no Prisma, no replica set, no extra database process.
`.mongo-data/` (the old :27018 copy) can be deleted once you're happy with the move. Work is on branch
`simplify-client-book`.

**Simplified to a client book (18 Nov):** see Phases 14–16. Next.js upgraded 16.4.3 → 16.4.6 (with `eslint-config-next`):
16.4.3 had a security advisory and `next dev` exited after printing it. Verified: production build
clean (no warnings — `backup.ts` spawn marked `turbopackIgnore`), every page 200 for a signed-in test
account, and save lead / log conversation / set follow-up checked against the database (test account
deleted afterwards). Remaining `npm audit` items are in the Prisma 6 CLI (`deepmerge-ts`); the fix is
Prisma 7, which has no MongoDB support. The app is the Next.js web app + MongoDB:
leads (import, table, pipeline, client page) and each client's conversation timeline. Checks: typecheck,
lint, 30 Vitest; `db:push` against the dev database (MongoDB on :27018 via `npm run mongo`). Undo
snapshots: git refs `refs/backup/before-remove-ai-worker` and `refs/backup/before-simplify` (tracked
files only). **Open items:** older `Settings` / `Lead` documents still carry fields the schema no longer
has (harmless; Prisma ignores them).

**AI service and worker removed (17 Nov, later):** see Phase 14. The app is now the Next.js web app
+ MongoDB only. Checks: typecheck, lint, 70 Vitest; `db:push` against the dev database (MongoDB on
:27018 via `npm run mongo`, because the Windows service couldn't be made a replica set without admin
rights). A snapshot of the tree before the removal is at git ref `refs/backup/before-remove-ai-worker`.
**Docker and Postgres removed, MongoDB in (17 Nov):** everything runs from the terminal on the local
MongoDB 8 service (Phase 13). The old Postgres data stays in the Docker volume untouched — the user chose
a fresh start. Checks: typecheck, lint, 107 Vitest, 46 pytest, ruff; `db:push` + seed; the full stack ran
with `npm run start:all` and 33 pages (incl. lead tabs, exports) returned 200 with seeded data; write
paths checked against the live DB (transactions, stage change, 5 parallel script saves → versions 1–5,
sequence → template task → AI task queued and picked up by `draftPendingTasks`, deep-audit claim,
digest, soft/hard delete with cascade, case-insensitive search, groupBy); a real `mongodump` backup.
**Actions for the user:**
- Install the latest Visual C++ Redistributable (`winget install Microsoft.VCRedist.2015+.x64`, admin):
  with the current 14.31 runtime onnxruntime crashes on import, so semantic history search is off
  (follow-up drafts still work from recent history).
- Re-enter AI keys and settings in the app (fresh database). Sign in as `owner@leadflow.local` /
  `change-me-please` (from the seed — change it in Settings → Profile), or set `SEED_OWNER_*` in `.env`.
- Optional cleanup: the old Docker volumes (`docker volume ls`), and Docker Desktop itself if nothing
  else uses it. Old `backups/*.sql.gz` files are Postgres dumps the app no longer lists.
- Next.js 16.4.3 reports a known security advisory when `next dev` starts; consider upgrading Next.js.

The n8n (Phase 11) and Redis (Phase 12) "actions" from earlier today are obsolete: their migrations and
containers went away with Postgres and Docker.

### Status 2026-11-12

**Third audit (12 Nov, branch `phase-10-third-audit`):** findings fixed (Phase 10). Checks: typecheck,
lint, 109 Vitest, 44 pytest, ruff. Docker images weren't rebuilt here.
**Actions for the user:**
- Add `REDIS_PASSWORD` (hex) to `.env` and change `REDIS_URL` to `redis://:<password>@127.0.0.1:6379`
  — `docker compose` refuses to start without it. Then `docker compose up -d --build`.
- Linux VPS only: `sudo chown 1000 backups` (the worker now runs as uid 1000).
- Re-import n8n workflow 03.

### Second audit (2026-11-12)

**Second audit (12 Nov):** all findings fixed (Phase 9). Checks: typecheck, lint, Vitest, pytest, ruff.
Migration `20261112120000_audit_fixes` (User.sessionVersion, Settings.budgetHardStop, Task.enrollment
SET NULL, WebhookDelivery) is hand-written — Docker wasn't running, so it hasn't been applied or
tested against a live database yet.
**Actions for the user:**
- Add `AGENTS_DB_PASSWORD` (16+ random chars) to `.env` — `docker compose` refuses to start without
  it — then `docker compose up -d --build`. The web container applies the migration and creates the
  `leadflow_agents` login before the AI service starts. The old `fastembed-cache` volume can be removed
  (`docker volume rm leadflow_fastembed-cache`); the model downloads once into `fastembed-models`.
- Optional: set `BACKUP_ENCRYPTION_KEY` and keep a copy off the server.
- Re-import n8n workflow 02 (replay protection) and keep n8n's clock in sync.
- Nobody is signed out by the upgrade itself: existing sessions count as version 0 and stay valid.

### Status 2026-11-11

**Everything in Docker (11 Nov):** `docker compose up -d --build` (`npm run up`) runs the whole stack
(Postgres, Redis, web, worker, agents, n8n); `restart: unless-stopped` brings it back whenever Docker
Desktop starts. Fixed the agents container crashing on start (`config.py` assumed a repo around
`/app`). n8n now defaults to `LEADFLOW_API=http://web:3000/api/integrations`; the app's webhook URL
inside Docker is `http://n8n:5678/webhook/leadflow`. Checked: all six containers up, agents `/health`
ok (db + Lighthouse), web ↔ agents ↔ n8n reachable.

**Security audit (11 Nov):** every finding above fixed except backup encryption. Checks: typecheck,
lint, 85 Vitest tests, 36 pytest tests, ruff, production build — all green. The n8n webhook checks were
tested inside the running n8n (signed/forged events, private hosts, booking token).
**Actions for the user:** put `LEADFLOW_WEBHOOK_SECRET` (rotate it in Settings → Integrations to see
one) and `BOOKING_WEBHOOK_TOKEN` in `.env`, then `docker compose up -d n8n`; set `SETUP_TOKEN` before
deploying to a VPS; delete the two `probe` workflows from n8n.

### Earlier status (2026-10-31)

Phases 1–7 are done (branch `phase-7-agency-fit`): prompts follow the profile, service-need
detection, the new score, the social media audit, fast triage, agency lead sources and more free sources (YC startups, no-website OSM businesses).
Checks: `npm run typecheck`, `npm run lint`, 80 Vitest tests, 35 pytest tests, ruff, production
build — all green. Signals, the YouTube feed and quick-audit timing (0.6–4.5 s) were checked
against live sites; the worker's import chain was checked to load under its real runtime flags.
**End-to-end run (31 Oct, Docker on):** the four hand-written migrations are applied (DB matches the
schema); all 7 n8n workflows imported, and 01 (incl. the no-website mode), 05, 06 and 07 executed
inside n8n against live data → LeadFlow (21 + 6 OSM, 73 HN hiring, 14 Show HN, 100 YC leads); the
worker quick-audited them and queued/finished full Lighthouse audits; every page and lead tab loads.
Fixed on the way: BullMQ 6 rejects `:` in job ids, so `deep-audit:` / `ai-draft:` jobs never queued
(now `-`); triage recorded a failed audit on every lead when the worker started before the AI service
(now waits via `agentsOnline()` and re-queues offline failures); n8n container got public DNS.
**Actions for the user:**
- Switch Windows DNS to 1.1.1.1 / 8.8.8.8: the router (192.168.100.1) fails to resolve many real
  domains (e.g. hn.algolia.com, taigabilling.com), so ~40 audits of real sites failed with "DNS
  lookup failed". Then re-queue them: Leads → filter → select → **Quick audit**.
- Optional: add a YouTube Data API key in Settings → Integrations.
- Fill in Settings → Profile → business name, description, and tick **Services you sell**.
- Re-run audits (Force) on existing leads to get needs/fit; until then their score uses severity.
Next ideas: deal-size estimate per need (needs a price list); PDF export of the social audit.

**Open items**
- [x] AI keys (2026-11-13): OpenRouter replaces OpenAI and Anthropic (migration
      `20261113000000_openrouter_provider`). The OpenRouter key is saved, verified and the default provider
      (`nvidia/nemotron-3.5-lightning:free`, $0, text-only — screenshot social audits need a vision model).
- [x] AI speed (2026-11-13): 12 free OpenRouter models benchmarked on the real email-sequence writer. The
      default moved to `particle-ai/particle-1:free` (11–20 s, proper formatting, reads images); the old
      `nemotron-3.5-lightning:free` took 100–250 s and ignored formatting. `LLM_TIMEOUT_S` default 300 s (web
      waits up to 660 s for a slow model plus its fallback). Email/follow-up/reply prompts now ask for normal
      capitalization and line breaks.
      A real reply classification ran through it. The OpenCode key still can't call models (needs billing).
- [ ] Demo data from the seed: 20 leads with fake `*.example` websites (their audits fail by design).

**Ideas for later (all free)**
- More lead sources via official free tiers (Google Places API, Foursquare Places)
- `lead.won` → Telegram / invoice draft; weekly summary
- Local LLM support (Ollama) as a fourth provider for zero-cost AI
- Multi-user / team members (every table already carries `userId`)
