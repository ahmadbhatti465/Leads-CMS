# LeadFlow — Build Plan

AI outreach CRM for a freelance SEO / web developer. Self-hosted, free/open-source everywhere
except the AI model APIs (user's own OpenRouter / Gemini / OpenCode Zen keys).

## Hard rules

1. **LeadFlow never sends email.** No Gmail API, SMTP, Resend, etc. It writes drafts; the user sends
   them from their own mailbox (copy / Gmail compose URL / `mailto:`) and clicks **Mark as sent**.
   Replies are pasted in by hand.
2. **No paid services.** Only OSS libraries + self-hosted Postgres/Redis. Notifications go through
   in-app, Web Push (self-generated VAPID) and a free Telegram bot.

---

## Architecture

```
┌──────────────┐  HTTPS (Caddy on VPS)  ┌────────────────────────────┐
│   Browser    │ ─────────────────────▶ │ apps/web  (Next.js 16)     │
│  (PWA/Push)  │ ◀── SSE progress ───── │  App Router, Server Actions│
└──────────────┘                        │  Auth.js (credentials)     │
                                        │  /api/* route handlers     │
                                        └──────┬──────────┬──────────┘
                              Prisma (pg)      │          │ REST + SSE, X-Internal-Secret
                                               ▼          ▼
┌──────────────────────┐   ┌─────────────────────┐   ┌──────────────────────────────┐
│ Postgres 17+pgvector │◀──│ apps/web worker     │   │ apps/agents (FastAPI)        │
│  app data, vectors,  │   │ BullMQ consumers:   │──▶│  LangGraph graph + PG ckpt   │
│  LangGraph ckpts     │   │  sequence tick,     │   │  get_llm() factory+fallback  │
└──────────────────────┘   │  reminders, digest, │   │  fastembed (bge-small, 384d) │
           ▲               │  push / telegram    │   │  audit: bs4 + Lighthouse CLI │
           │               └─────────┬───────────┘   └──────────────────────────────┘
           │                         ▼
           │                   ┌──────────┐
           └───────────────────│  Redis   │ (BullMQ queues, AI result cache)
                               └──────────┘
```

- **Monorepo** (npm workspaces): `apps/web`, `packages/db`. `apps/agents` is a separate Python
  project (uv/pip) in the same repo.
- **Web ↔ agents:** Next.js server code calls `AGENTS_URL` with header `X-Internal-Secret`. The agents
  service is never exposed publicly. Decrypted API keys are passed per request from web → agents over
  the internal network only (agents does not store keys).
- **Worker:** same codebase as web (`apps/web/worker/*.ts`), started as a second container with
  `npm run worker`. Repeatable BullMQ jobs: `sequence-tick` (every 5 min), `reminders` (every minute),
  `daily-digest` (per user, cron in the user's timezone), `backup` (daily), `triage-tick` (every 2 min;
  quick audits, with full `deep-audit` jobs on a separate `leadflow-audit` queue, concurrency 1).
- **Secrets:** AI keys + Telegram token encrypted with AES-256-GCM (`ENCRYPTION_KEY`, 32 bytes,
  base64). Browser only ever sees masked values (`sk-...abcd`).
- **AI cost control:** Redis/DB cache keyed by (agent, lead, input hash); results persisted
  (Audit, Script rows) and reused; "uses AI" badge on every button that calls an LLM; every call
  logged to `AiUsageLog` with tokens + estimated cost; optional monthly budget warning.
- **Automation (optional):** self-hosted **n8n** container (`docker compose up -d n8n`, port 5678)
  calls LeadFlow's token-protected `/api/integrations/*` API; LeadFlow posts signed webhook events to
  n8n. Ready-made workflows in `integrations/n8n/`. n8n never sends email either.

### Tech choices

| Area | Choice |
|---|---|
| Web | Next.js 16 (App Router, TS), Tailwind CSS 4, shadcn/ui, TanStack Table, RHF + Zod, dnd-kit, Recharts, next-themes |
| Auth | Auth.js (next-auth v5) credentials provider, bcrypt hashes, JWT session cookie, built-in CSRF |
| DB | PostgreSQL 17 + pgvector, Prisma 7 (`@prisma/adapter-pg`) |
| Jobs | BullMQ + Redis 7 |
| Agents | Python 3.12, FastAPI, LangGraph (+ `langgraph-checkpoint-postgres`), LangChain (`langchain-openai` for OpenRouter + OpenCode, `langchain-google-genai`), fastembed |
| Audit | httpx, BeautifulSoup, trafilatura, Lighthouse CLI + Chromium (in agents image) |
| PDF | `@react-pdf/renderer` (audit export) |
| Import | papaparse (CSV), SheetJS `xlsx` community build (XLSX), libphonenumber-js |
| Notify | `web-push` (VAPID), Telegram Bot HTTP API |
| Tests | Vitest (web), pytest + fake LLMs (agents) |
| CI | GitHub Actions: lint, typecheck, test |
| Deploy | Dockerfiles + docker-compose; Caddy for HTTPS on a VPS |

---

## Database schema (Prisma, summary)

All tables: `id cuid`, `createdAt`, `updatedAt`. Single owner today, but every row carries `userId`
so team members can be added later.

| Model | Key fields |
|---|---|
| User | email (unique), passwordHash, name, role |
| Settings | userId (1:1), profile (myName, signature, services, offeredServices[], portfolioLinks, pastResults), bookingLink, youtubeApiKeyEnc/Last4, dailyEmailLimit, timezone (Asia/Karachi), workingHours, defaultCountry (PK), defaultProvider/model, agentOverrides (json), monthlyBudgetUsd, optOutFooterEnabled/Text, preferredNiches[], autoTriage, deepAuditMinScore, deepAuditAi, telegramChatId, telegramTokenEnc, digestTime, digestLastSentOn, quietHours, integrationTokenHash/Last4/UsedAt (n8n API token, SHA-256 only), webhookUrl, webhookSecretEnc, webhookEvents[] |
| ApiKey | userId, provider (GEMINI/OPENCODE/OPENROUTER, unique per user), ciphertext, iv, tag, last4, lastTestedAt, lastTestOk |
| PipelineStage | userId, name, key, order, color, isWon, isLost |
| Lead | userId, name, firstName, company, email, phone, website, websiteDomain, country, city, niche, source, notes, problemFound, needs[] (service keys), triageRequestedAt, intentSignals[], sourceNeeds[], score, scoreReason, dealValue, stageId, nextFollowUpAt, lastContactedAt, customValues (json), deletedAt (soft delete) — indexes on (userId, stageId), email, phone, websiteDomain, nextFollowUpAt, score |
| LeadSocial | leadId, platform (INSTAGRAM/FACEBOOK/LINKEDIN/X/TIKTOK/YOUTUBE/OTHER), url, resolves (bool?), checkedAt |
| CustomField | userId, key, label, type (TEXT/NUMBER/DATE/URL/SELECT), options |
| Tag / LeadTag | userId, name, color / leadId+tagId (PK) |
| Interaction | leadId, type (EMAIL/CALL/LOOM/DM/NOTE/STAGE_CHANGE/AI_ACTION/MEETING), direction (IN/OUT/NONE), channel/platform, subject, body, outcome, url, scriptId, templateId, sequenceStepId, classification, occurredAt, `embedding vector(384)` |
| Script | leadId, kind (LOOM/CALL/COLD_EMAIL/FOLLOWUP_EMAIL/DM_INSTAGRAM/DM_LINKEDIN/DM_FACEBOOK), version, tone, language, title, content (json: subjects[], body, sections), provider, model, usedAt |
| Template | userId, name, kind, channel, subject, body (with `{vars}`), isActive |
| Sequence / SequenceStep | name, isActive / order, dayOffset, channel, mode (TEMPLATE/AI), templateId, variantB templateId (A/B) |
| SequenceEnrollment | leadId, sequenceId, status (ACTIVE/PAUSED/COMPLETED/STOPPED), currentStep, nextRunAt, pausedReason |
| Task | userId, leadId, enrollmentId, stepId, type (EMAIL/CALL/LOOM/DM/FOLLOWUP/REMINDER/MEETING), title, dueAt, status (OPEN/DONE/SKIPPED/SNOOZED), draft (json), variant |
| SocialAudit | leadId, platform, url, source (youtube_api/youtube_rss/assisted/manual), metrics (json), issues (json), score (health 0–100), summary, hook |
| Audit | leadId, url, status, raw (json, incl. signals + hiring), lighthouseMobile/Desktop (json), problems (json ranked), hook, summary, severity score, depth (quick/full), needs (json), fit (json) |
| Notification / NotificationPreference | userId, type, title, body, link, readAt / type, inApp, push, telegram |
| PushSubscription | userId, endpoint, p256dh, auth |
| DoNotContact | userId, value (email/domain/phone), kind, reason |
| ImportJob / ImportMappingPreset | file name, status, counts, errors (json) / name, mapping (json) |
| AiUsageLog | userId, agent, provider, model, inputTokens, outputTokens, costUsd, leadId, ok, error |
| Deal | leadId, title, value, currency, status (OPEN/WON/LOST), closedAt |
| Meeting | leadId, startsAt, durationMin, location/link, notes, reminderSentAt |

LangGraph checkpoint tables live in the same Postgres (separate schema `langgraph`).

---

## Agent graph (`apps/agents`)

State: `lead, history, audit, research, scripts, request, next_action, reply, classification`.

Nodes: `research_node` → `audit_node` → `script_writer_node`; `followup_node` (RAG over pgvector
history); `reply_classifier_node`; `human_review` (LangGraph `interrupt`). Every node returns a
Pydantic model. Entry routing by `request.task`. Endpoints `POST /research | /audit | /social | /scripts |
/followup | /classify` (+ `?stream=1` SSE), `/embed`, `/health`. Prompts in `apps/agents/prompts/*.md`.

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

### Phase 6 — Integrations & automation (n8n)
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
- [ ] Later: slimmer web runtime image; CI check that migrations match `schema.prisma` (needs a DB);
      limit the webhook URL to an allowlist when there's more than one user

---

## Current status (2026-11-12)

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
- [ ] n8n: create the owner account at http://localhost:5678; add an IMAP credential to activate workflow 03;
      set the webhook in Settings → Integrations (`http://localhost:5678/webhook/leadflow`) and activate
      02/04 (the DB re-seed cleared the webhook; the integration token was restored from `.env`).
- [ ] Demo data from the seed: 20 leads with fake `*.example` websites (their audits fail by design).

**Ideas for later (all free)**
- More lead sources via official free tiers (Google Places API, Foursquare Places) as n8n workflows
- `lead.won` → Telegram / invoice draft workflow; weekly summary workflow
- Local LLM support (Ollama) as a fourth provider for zero-cost AI
- Multi-user / team members (every table already carries `userId`)
