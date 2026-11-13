# How LeadFlow Works — End to End

This document explains how every part of LeadFlow works together: what runs where, how data
moves, and what happens behind each button. For setup instructions see [README.md](README.md);
for the plan, schema, checklist and current status / open items see [PLAN.md](PLAN.md);
for coding conventions and environment gotchas see [CLAUDE.md](CLAUDE.md).

---

## 1. The big picture

LeadFlow is an outreach CRM for a freelance SEO / web developer. You find leads, LeadFlow helps
you research them, audit their websites, write personalized outreach, and remember every
follow-up. Two rules shape everything:

1. **LeadFlow never sends anything.** It writes drafts. You copy them (or open them in Gmail /
   your mail app / the social profile), send them yourself, then click **Mark as sent** so
   LeadFlow can log it and schedule the next step. Replies are pasted in by you.
2. **Everything is free and self-hosted except AI.** AI calls use your own OpenRouter / Gemini /
   OpenCode Zen keys. Everything else — database, queue, audits, embeddings, notifications — runs on
   your machine or VPS at no cost.

### The five running pieces

```
 Browser (you)
    │  HTTPS (Caddy on a VPS) / http://localhost:3000 locally
    ▼
 ┌─────────────────────────────┐        ┌──────────────────────────────┐
 │ WEB APP  (apps/web)         │  REST  │ AI SERVICE  (apps/agents)    │
 │ Next.js 16 · Auth.js        │──────▶ │ FastAPI · LangGraph          │
 │ pages, server actions,      │  + SSE │ research · audit · scripts   │
 │ API routes                  │◀────── │ follow-up · reply classifier │
 └──────────────┬──────────────┘        │ fastembed · Lighthouse       │
                │ Prisma                └───────────────┬──────────────┘
                ▼                                       │ psycopg
 ┌─────────────────────────────┐                        │
 │ POSTGRES 17 + pgvector      │◀───────────────────────┘
 │ all app data, embeddings,   │
 │ LangGraph checkpoints       │◀──────────┐
 └─────────────────────────────┘           │ Prisma
                                ┌──────────┴──────────────────┐
 ┌─────────────────────────┐    │ WORKER  (apps/web/worker)   │
 │ REDIS 7                 │◀──▶│ BullMQ: sequences, AI       │
 │ BullMQ job queue        │    │ drafts, reminders, digest,  │
 └─────────────────────────┘    │ rescoring, nightly backup   │
                                └─────────────────────────────┘
```

| Piece | Code | Started by | Port |
|---|---|---|---|
| Web app | `apps/web/src` | `npm run dev` (or `web` container) | 3000 |
| Background worker | `apps/web/worker` | `npm run worker` (or `worker` container) | — |
| AI service | `apps/agents/app` | `npm run agents` (or `agents` container) | 8000 (internal only) |
| PostgreSQL + pgvector | `packages/db/prisma` | `docker compose up -d postgres` | 5432 |
| Redis | — | `docker compose up -d redis` | 6379 |
| n8n (optional automation) | `integrations/n8n` | `docker compose up -d n8n` | 5678 |

The web app and the worker share one codebase (`apps/web`), so the scheduling, notification and
AI-calling logic lives in one place (`apps/web/src/lib`) and is used by both.

---

## 2. Repository map

```
AI-Lead-CRM/
├── apps/
│   ├── web/                         Next.js app + worker
│   │   ├── src/app/(auth)/          login & first-run setup pages
│   │   ├── src/app/(app)/           every signed-in page (Today, Leads, Pipeline, …)
│   │   │   ├── page.tsx             Today view (home)
│   │   │   ├── leads/               list, import wizard, lead profile, server actions
│   │   │   ├── pipeline/            Kanban board
│   │   │   ├── sequences/           sequence list, builder, enrollment actions
│   │   │   ├── templates/           template library
│   │   │   ├── tasks/               Mark as sent / snooze / skip / classify actions
│   │   │   ├── analytics/  ai-usage/  notifications/
│   │   │   └── settings/            profile, AI keys, outreach, hours, notifications,
│   │   │                            stages, tags, custom fields, do-not-contact, backups,
│   │   │                            integrations (n8n token + webhook)
│   │   ├── src/app/api/             route handlers: auth, AI streaming, exports, PDF,
│   │   │                            notifications, push subscriptions,
│   │   │                            integrations/* (token API used by n8n, §16)
│   │   ├── src/lib/                 all business logic (see §12)
│   │   ├── src/components/          UI (shadcn-style on Radix), charts, composer, panels
│   │   ├── worker/                  BullMQ worker entry + scheduled jobs
│   │   └── public/sw.js             service worker for browser push
│   └── agents/                      Python AI service
│       ├── app/main.py              FastAPI routes + SSE streaming
│       ├── app/graph.py             LangGraph graph (nodes, routing, human review)
│       ├── app/agents.py            the five agents
│       ├── app/llm.py               get_llm() factory, provider fallback, error messages
│       ├── app/audit/               website checks, Lighthouse runner, rule-based problems
│       ├── app/embeddings.py        fastembed + pgvector storage and search
│       ├── app/fetch.py             SSRF-safe website fetching
│       ├── prompts/*.md             editable prompts
│       └── lighthouse/              local Lighthouse CLI install
├── packages/db/                     Prisma schema, migrations, seed, shared client
├── integrations/n8n/                ready-to-import n8n workflows + API reference
├── scripts/                         with-env.mjs (loads .env), agents.mjs (Python helper)
├── deploy/Caddyfile                 free HTTPS on a VPS
├── docker-compose.yml               full stack; docker-compose.prod.yml adds Caddy
└── backups/                         nightly pg_dump files
```

---

## 3. Configuration and startup

- **One `.env` file at the repo root** is shared by everything.
  - The web app and worker load it through `scripts/with-env.mjs`, which reads `.env` (if it
    exists) and then starts Next.js / the worker. In Docker there is no `.env`; the variables come
    from `docker-compose.yml`, and the wrapper does nothing.
  - Prisma loads it in `packages/db/prisma.config.ts`; the AI service loads it through
    `pydantic-settings` (`apps/agents/app/config.py`).
- **Important variables:** `DATABASE_URL`, `REDIS_URL`, `AUTH_SECRET`, `ENCRYPTION_KEY`
  (encrypts API keys), `AGENTS_URL` + `AGENTS_INTERNAL_SECRET` (web ↔ AI service),
  `VAPID_*` (browser push), `BACKUP_DIR` / `BACKUP_KEEP`. Every variable is documented in
  `.env.example`.
- **Database schema** lives in `packages/db/prisma/schema.prisma`; migrations are in
  `packages/db/prisma/migrations`. The web container runs `prisma migrate deploy` on start.
- **Prisma client** (`packages/db/src/index.ts`) is created lazily on first use, so builds and
  imports work without a database.

---

## 4. Signing in and security

**First run.** If no user exists, `/login` redirects to `/setup`. Setup creates the owner
account (bcrypt-hashed password), default settings and the 8 default pipeline stages, then signs
you in. `/setup` disables itself once an owner exists; the account is created under a Postgres
advisory lock with a re-check, so two simultaneous setups can't both create an owner. If
`SETUP_TOKEN` is set, `/setup` asks for it (compared in constant time) — use it on a public server so
nobody can claim the owner account first. (Alternatively `npm run db:seed` creates the owner from
`SEED_OWNER_*` plus 20 sample leads.)

**Login.** Auth.js (next-auth v5) with an email + password credentials provider
(`apps/web/src/auth.ts`). Sessions are signed JWT cookies. Wrong passwords take the same time as
unknown emails, so the login can't be used to discover which emails exist. Failed logins are
counted in memory (`src/lib/rate-limit.ts`): 5 per account *from one IP*, or 20 from one IP in total,
within 15 minutes; then that IP is refused with *"Too many failed attempts"* until the window ends.
Counting per account + IP means a stranger who knows the owner's email can only lock out their own
address, never the owner; a correct password clears that pair's counter. The client IP is the
`X-Forwarded-For` entry added by the last trusted proxy (`TRUSTED_PROXY_HOPS`, default 1 = Caddy);
entries further left are client-supplied and ignored.

**Sessions and password changes.** The JWT carries the user's `sessionVersion` from sign-in.
`getUserId()` / `requireUserId()` (`src/lib/session.ts`) compare it with `User.sessionVersion` on every
request. Changing the password (Settings → Profile → Password, current password required) increments
it, which invalidates every session issued before — other browsers and any stolen cookie are signed
out — and then signs the current browser in again with the new password. `/login` uses
`getUserId()` too, so a revoked session isn't bounced back into the app.

**Protection layers**
- `src/proxy.ts` redirects signed-out visitors to `/login` (a fast first check).
- Every page and server action calls `requireUserId()`, and every database query is filtered by
  `userId` — a lead, task or script can only be touched by its owner.
- Server Actions get Next.js's built-in CSRF protection (Origin must match Host). API route
  handlers that change data use the same check (`src/lib/http.ts`).
- AI keys and the Telegram bot token are encrypted with **AES-256-GCM** (`src/lib/crypto.ts`)
  before being stored. The browser only ever sees a masked value like `sk-...abcd`.
- The AI service is internal: every request needs the `X-Internal-Secret` header, and in Docker
  it isn't exposed outside the network.
- The website fetcher refuses localhost / private-network addresses (incl. carrier-grade NAT
  100.64/10) and re-checks every redirect (protects your network from a malicious lead URL). The
  check and the connection use the same DNS answer: the HTTP client's connection layer
  (`_PinnedBackend` in `fetch.py`) resolves, checks and connects to that address, so a domain
  can't pass the check and then re-resolve to an internal IP (DNS rebinding). TLS still verifies the
  certificate for the real hostname.
- Lighthouse's Chrome resolves hostnames itself, so the audited host is pinned to the public address
  that just passed the check (`--host-resolver-rules`, `audit/lighthouse.py`), its final URL is checked
  afterwards and the result discarded if it landed on a private address. Subresources and redirects
  to *other* hosts are contained by Docker: the AI service sits on its own network (`agents`: only
  Postgres and the web app), runs as a non-root user, and logs in to Postgres as `leadflow_agents`,
  which can only read interactions, write their embeddings and own the `langgraph` schema
  (created by `packages/db/prisma/agents-role.ts` when the web container starts). Running the AI
  service outside Docker (`npm run agents`) doesn't have that containment.
- Links that come from outside data (scanned websites, booking webhooks, AI output) are rendered only
  if they are `http(s)` (`src/lib/safe-href.ts`); URL fields in forms accept only `http(s)` too.
- Integration API errors return only messages written for users (`PublicError`, `AgentsError` in
  `src/lib/errors.ts`); anything else is logged and replaced with a generic message.
- The YouTube Data API key is sent as an `X-Goog-Api-Key` header, never in a URL, and the AI
  service doesn't log request URLs (httpx logging is set to warnings only).
- Every AI prompt ends with a rule that website text, replies and screenshots are data, not
  instructions (`UNTRUSTED_RULE` in `apps/agents/app/prompts.py`). Nothing is ever sent
  automatically, so the worst a crafted reply can do is mislabel itself.
- Website fetches have a 45 s overall deadline (not just per read), and the 5 MB body cap is applied
  while decompressing, so a slow-drip or gzip-bomb site can't hang or flood an audit. IPv6 ranges that
  embed IPv4 addresses (NAT64, 6to4) and site-local addresses are refused like private ones, and every
  address a name resolves to is tried in turn.
- Lighthouse's Chrome can't resolve the stack's own service names (`postgres`, `web`, `redis`, `n8n`, …),
  `localhost` or `*.internal` (`INTERNAL_HOSTS` in `audit/lighthouse.py`), even if an audited page
  redirects or loads resources there.
- Redis needs a password (`REDIS_PASSWORD`, part of `REDIS_URL`); n8n sits on its own Docker network
  (`automation`) with only the web app and worker, so it can't reach Postgres or Redis. The web and
  worker containers run as the unprivileged `node` user.
- Headers: a Content-Security-Policy (same-origin only, no plugins, no framing; `next.config.ts`),
  `X-Frame-Options: DENY`, `nosniff`; Caddy adds HSTS in production.

---

## 5. Leads

### 5.1 Importing a CSV / Excel file

Page: **Leads → Import** (`src/app/(app)/leads/import/`)

1. **Upload.** The file is read **in your browser** (`src/lib/leads/parse-file.ts` — papaparse
   for CSV, SheetJS for XLSX). Up to 20,000 rows / 15 MB.
2. **Map columns.** `guessMapping()` (`src/lib/leads/fields.ts`) matches headers like
   "E-mail Address" → Email, "IG" → Instagram, "Industry" → Niche. You can adjust, map to custom
   fields, and save the mapping as a **preset** for next time.
3. **Validate + detect duplicates** (`src/lib/leads/import.ts`, all pure and unit-tested):
   - `mapRow()` cleans every row: emails lowercased and validated, websites given `https://`,
     phones normalized to international format with libphonenumber (default country from
     Settings, e.g. `0300 7654321` → `+923007654321`), country names → codes (`Pakistan` → `PK`).
     Invalid fields are dropped with a warning; rows with nothing identifying are rejected.
   - The browser sends only the emails/phones/domains to the server, which returns matching
     existing leads. `findDuplicates()` then flags rows matching an **existing lead** (by email,
     phone or website domain — shared domains like facebook.com are ignored) or an **earlier row
     in the same file**.
4. **Review.** For each duplicate choose **Skip**, **Merge** or **Create anyway**. Pick a stage
   and tags for the new leads.
5. **Import.** Rows are sent in chunks of 200. The server **re-validates every field** (never
   trusts the browser), creates leads with their socials and tags, or merges: `mergeLead()` only
   fills empty fields and appends notes — it never overwrites your data. An `ImportJob` row
   records the counts.
6. **Summary** shows imported / merged / skipped / errors, with a downloadable **error CSV**.
   All imported leads are then scored (§9).

### 5.2 Leads table, Kanban, profile

- **Leads table** (`leads/page.tsx`, `leads-table.tsx`): filtering, sorting and paging happen on
  the server (`src/lib/leads/query.ts`), driven by the URL (`?stage=…&followUp=overdue`), so
  filtered views are bookmarkable. Bulk actions: change stage, tag/untag, add to sequence,
  export CSV, delete (soft delete — `deletedAt` is set, history is kept).
- **Pipeline (Kanban)** (`pipeline/kanban-board.tsx`): dnd-kit drag-and-drop. Dropping a card
  calls `moveLead()`, which changes the stage and stores a fractional `stageOrder` (midpoint
  between the neighbouring cards) so ordering never needs renumbering. Every stage change writes
  a `STAGE_CHANGE` entry on the lead's timeline.
- **Lead profile** (`leads/[id]/page.tsx`): contact details (copy, call, WhatsApp link), socials,
  problem found, research, tags, follow-up date, sequences, and tabs: Overview · Timeline ·
  Scripts · Audit · Tasks.

### 5.3 The timeline and quick-log

Everything that happens with a lead is an **Interaction** row: emails sent, replies, calls,
DMs, Looms, meetings, notes, stage changes and AI actions. Each has a type, direction (IN / OUT /
NONE), text, date, and optional attribution (template, sequence step, A/B variant, script).

**Quick-log** buttons (or press **L**) open a dialog to record something you did outside
LeadFlow. Automatic side effects (`leads/actions.ts → logInteraction`):

| You log | LeadFlow also |
|---|---|
| Email / call / DM / Loom sent | updates "last contacted", moves the lead to **Contacted** (only forward) |
| Reply pasted (IN) | moves to **Replied**, **pauses all their sequences**, then runs the classifier (§8.4) |
| Call outcome "Meeting booked" or a meeting | moves to **Call Booked**; a meeting also creates a `Meeting` row and pauses sequences |
| Any of the above | recalculates the lead score |

---

## 6. The AI service (apps/agents)

### 6.1 How the web app calls it

```
Browser ──POST /api/ai/{research|audit|scripts}──▶ Next.js route (src/app/api/ai/[task])
                                                   │  1. auth + same-origin check
                                                   │  2. cache check (§6.5)
                                                   │  3. resolveProviders(): decrypt keys,
                                                   │     order = chosen provider, then fallbacks
                                                   ▼
                                     AI service POST /{task}?stream=1
                                     (X-Internal-Secret header)
                                                   │
          ◀── SSE "progress" events ───────────────┤  e.g. "Running Lighthouse (mobile)…"
          ◀── SSE "done" / "error" ────────────────┘
                                                   │  4. save results (Audit, Script, Lead.research)
                                                   │  5. log token usage + cost (AiUsageLog)
                                                   │  6. add an AI_ACTION entry to the timeline
```

The browser hook `useAgentTask()` (`src/hooks/use-agent-task.ts`) reads the stream and shows the
progress lines live. If the browser goes away mid-run (tab closed, **Cancel**), the route stops
sending progress but the run continues and its result and token usage are saved — the AI work is
already paid for. Follow-up drafting and reply classification use the non-streaming call
(`callAgent()` in `src/lib/ai/agents-client.ts`).

**Keys are never stored by the AI service.** The web app decrypts them per request and passes
them along; inside the AI service they live only in memory for that run and are deliberately
kept out of the LangGraph state that gets saved to Postgres.

### 6.2 The LangGraph graph

`apps/agents/app/graph.py` — one graph, routed by task:

```
START ─┬─ research ──────────────────────────▶ research_node ─────────────────▶ END
       ├─ audit ─────────────────────────────▶ audit_node ────────────────────▶ END
       ├─ scripts ─▶ (research_node if no     ─▶ script_writer_node ─▶ human_review ─▶ END
       │             research yet & has website)
       ├─ followup ──────────────────────────▶ followup_node ────▶ human_review ─▶ END
       └─ classify ──────────────────────────▶ reply_classifier_node ─▶ human_review ─▶ END
```

- **Shared state:** task, request, lead, research, audit, scripts, next_action, classification,
  result, usage (accumulated), warnings.
- **human_review** is a LangGraph `interrupt`: every draft stops and waits. The run is
  checkpointed in Postgres (schema `langgraph`, separate from the app tables) and can be resumed
  via `POST /review/{thread_id}`. In practice the review *is* you reading the draft in LeadFlow
  and choosing whether to send it.
- **Progress** is emitted from inside nodes with LangGraph's stream writer and forwarded as SSE.

### 6.3 Models, fallback and errors

`apps/agents/app/llm.py`:
- `get_llm(provider, model, temperature, api_key)` builds a LangChain chat model for **OpenRouter**
  (`ChatOpenAI` pointed at `https://openrouter.ai/api/v1`; model ids like
  `particle-ai/particle-1:free` (default: 11–20 s for an email sequence and reads images; `nvidia/nemotron-3.5-super-vl:free`
  is a good alternative), structured output via tool calling — the web app tests a key with
  `/key` and lists only models whose `supported_parameters` include `tools`), Gemini
  (`langchain-google-genai`) or OpenCode Zen (`ChatOpenAI` pointed at `https://opencode.ai/inference/openai/v1`; bare model ids like
  `big-pickle`, structured output via tool calling). The web app tests an OpenCode key by listing
  `/models` with it (401 on a bad key).
- Every agent asks for **structured output** (a Pydantic model in `schemas.py`), so results are
  always well-formed JSON — never free text that needs parsing.
- `LangChainRunner.structured()` tries providers **in order**. If one fails (bad key, no credit,
  rate limit, timeout, wrong model name, malformed answer) it records the failed attempt and
  tries the next. Errors are translated into plain English, e.g. *"Your OpenRouter key is invalid.
  Check Settings → AI providers."*
- Each successful or failed call returns a usage entry (tokens, estimated cost from
  `pricing.py`), which the web app saves to `AiUsageLog`.

**Which model runs which agent** (Settings → AI providers): a default provider + model, optional
per-agent overrides (e.g. a cheap model for the reply classifier), and every other saved key as
automatic fallback. Keys whose last test failed are tried last.

### 6.4 The five agents

| Agent | Input | What it does | Output |
|---|---|---|---|
| **Research** | lead + website | Fetches the homepage and up to 2 "about/services" pages, extracts readable text (trafilatura / BeautifulSoup), LLM summarizes — facts only | summary, services, audience, location, brand tone, personalization hooks |
| **Audit** | lead website | See §6.6 — free checks + Lighthouse, then the LLM rewrites findings in plain English (optional) | ranked problems, summary, outreach hook, severity, scores |
| **Social** | one social profile | See §6.8 — YouTube data, or pasted text/screenshot read by the LLM, or typed numbers; then rules | metrics, ranked issues, health score, summary, hook |
| **Script writer** | lead, profile, research, audit, tone, language | One LLM call per requested kind, run in parallel | Loom script (timestamped sections), call script (6+ objections, voicemail), cold email + 3–4 follow-ups (subject options), Instagram/LinkedIn/Facebook DMs |
| **Follow-up** | lead, recent history, step info | Reads the last 12 interactions plus the 5 most relevant older ones (semantic search, §6.7); decides the best next action | action (email/call/loom/dm/wait/stop), reason, subject, body |
| **Reply classifier** | pasted reply + history | Classifies the reply and drafts an answer | label, confidence, summary, remind-in-days, suggested subject/response |

Prompts are plain Markdown files in `apps/agents/prompts/` — edit them and restart the service.
Every prompt starts from `$seller`, filled by `seller()` in `app/context.py` from **Settings →
Profile** (business name + services, e.g. "Acme Labs, a digital services company (services
offered: Web Development, Mobile Apps, …)"). So research, audits, scripts, follow-ups and reply
answers speak for *your* business, and outreach pitches the one offered service that best fixes
the lead's biggest problem instead of listing everything. With no services filled in it falls
back to web development and SEO. Tone (friendly / professional / direct) and language (English / Urdu / Roman Urdu) are appended
as rules.

### 6.5 Keeping AI costs low

- **Buttons that spend AI credit show an "AI" badge.** Templates, audits without a key, scoring,
  analytics and everything else are free.
- **Caching** (`src/lib/ai/run.ts`): research is reused for 30 days, an audit for 7 days, and an
  identical script request (same lead data, research, audit, profile, tone, language, kinds —
  hashed into `Script.inputHash`) returns the saved scripts instead of calling AI. "Refresh" /
  "Re-run" / "Regenerate anyway" bypass the cache.
- Prompts are compact: lead, research and audit are condensed into short context blocks
  (`app/context.py`); history is trimmed to a character budget.
- **Budget:** set a monthly budget in Settings → AI. Spend is summed from `AiUsageLog`; when it's
  exceeded you get a one-time notification per month and a warning on AI runs. By default it's a
  soft limit. Turn on **Stop AI at the budget** and `resolveProviders()` (the one place every AI call
  gets its keys) refuses with *"Monthly AI budget reached"* (`assertWithinBudget` in
  `src/lib/ai/usage.ts`) until next month; audits still run their free checks without the AI summary,
  and automatic AI drafts record the refusal on the task instead of calling the provider.
- **Script versions** are numbered under a per-lead Postgres advisory lock (`src/lib/script-version.ts`),
  so two saves at once (two tabs, an AI run and a manual edit) never get the same version.

### 6.6 Website audit (free)

`apps/agents/app/audit/`:

1. **Fetch** the homepage safely (`fetch.py`: SSRF guard, manual redirects, 5 MB cap).
2. **On-page checks** (`checks.py → analyze_html`): title & length, meta description, H1/H2
   structure and skipped heading levels, canonical, noindex (meta or header), mobile viewport,
   `lang`, images missing alt text, Open Graph tags, schema.org markup (JSON-LD/microdata),
   favicon, word count, social links found on the site.
   **Business signals** (`signals.py`, matched on code/asset paths, not page text): tech stack
   (WordPress, Wix, Shopify, Next.js, old jQuery…), online store, analytics, ad pixels (Meta,
   Google Ads, TikTok, LinkedIn), chat widgets, booking/ordering tools, App Store / Play links,
   careers page, enquiry forms, footer copyright year, mixed content, missing security headers,
   site size, multiple locations/languages.
   A homepage answering 401/403/429 is **bot-blocked**, not broken: the audit stops with "the site
   blocks automated checks", and no problems or needs are invented.
3. **Site checks, in parallel:** HTTPS and http→https redirect / SSL errors, robots.txt (and
   whether it blocks everything), sitemap.xml, **broken links** (up to 50, HEAD then GET; bot
   blocks like 403/429 are not counted as broken), **image sizes** (flags >300 KB), and whether
   the lead's **social profiles** load, and the **careers page** (if linked) is read for tech roles
   (React/Flutter/DevOps/QA/ML… developer).
4. **Lighthouse** (`lighthouse.py`): the free Lighthouse CLI runs headless Chrome twice
   (mobile, desktop) in a worker thread; only scores, key metrics (LCP, FCP, TBT, CLS, speed
   index), top speed opportunities and failed SEO audits are kept.
5. **Rule-based problems** (`rules.py`): turns the findings into a ranked list (high / medium /
   low impact) with a fix for each, plus a **severity score 0–100** (more problems = bigger
   opportunity). This works with **no AI key at all**.
6. **Service needs & fit** (`needs.py`, free): maps everything above onto the agency's nine
   services (web, e-commerce, mobile, AI, n8n automation, cloud/DevOps, marketing/SEO, UI/UX,
   QA). Each need has a level (high/medium/low) and the reasons, e.g. *Mobile Apps — high —
   "Hiring: flutter developer"*. **Fit** scores *can afford it* (store, ad spend, careers page,
   size, multiple locations) and *buying signals* (hiring tech roles weighs most, then ads), 0–100
   each. All needs are stored. Settings → Profile → **Services you sell** filters them wherever
   they're used, so changing what you sell needs no re-audit.
7. **AI rewrite (optional):** if a key is set, the audit agent rewrites the problems in plain,
   jargon-free English, re-ranks them by business impact and writes a one-sentence outreach
   **hook**. It also sees the top needs, so fixes are phrased as your services, and script
   writers get a "best-fit services to pitch" line.

The web app saves everything to the `Audit` table (`needs`, `fit` included) and copies the
high/medium need keys to `Lead.needs`. It fills the lead's empty "Problem found" with the top 3
problems, and shows everything on the **Audit tab**: score rings, hook with copy, **Service
opportunities** (meters + needs with reasons), problems, and details including business signals. It and can export it as a **PDF** (`/api/leads/{id}/audit/pdf`, built with
@react-pdf/renderer) to attach to your own emails.

### 6.7 Embeddings and memory

`apps/agents/app/embeddings.py`:
- Uses **fastembed** with `BAAI/bge-small-en-v1.5` (free, local, CPU, 384 dimensions; ~130 MB
  downloaded on first use).
- Each interaction's text is embedded and stored in `Interaction.embedding` (a pgvector column
  with an HNSW cosine index).
- The follow-up agent embeds a query (the lead's latest reply, or the step instruction / problem)
  and retrieves the most similar past messages, so long histories still fit in a small prompt.

---

### 6.8 Social media audit

Lead page → **Social** tab (`components/ai/social-panel.tsx`). Hard rule 3 holds: LeadFlow never
logs into or scrapes Instagram, Facebook, LinkedIn, TikTok or X.

- **From their website (free, automatic):** `siteSocialIssues()` in `src/lib/social.ts` reads the
  latest website audit: no social presence at all, a site that doesn't link its profiles, profiles
  not linked, broken social links, and missing Open Graph tags (poor share previews).
- **Per platform.** Each saved profile, plus any the website links to, gets a card with **Audit**:
  - **YouTube:** *Fetch channel stats* uses the official **YouTube Data API** with your own free key
    (Settings → Integrations, stored AES-256-GCM encrypted, tested on save). It reads subscribers,
    video count, upload dates, average views and the description. Without a key, YouTube's public RSS
    feed works for `/channel/UC…` links (latest 15 uploads; no subscriber count).
  - **Other platforms (assisted):** you open the profile and paste its text and/or a screenshot. The
    screenshot can be pasted with Ctrl+V and is shrunk to 1600 px JPEG in the browser. The `social`
    agent (`apps/agents/app/agents.py`, prompt `social.md`) uses your AI key to extract the visible
    metrics and up to 4 content issues numbers can't show, plus a summary and hook. Needs a
    vision-capable model (the defaults are).
  - **Manual (free):** type followers, last post date, posts in the last 30 days, and whether there's a
    website link / contact button / complete profile. Typed values always win over extracted ones.
- **Rules** (`apps/agents/app/social.py`, free): no posts in 1–3+ months, fewer than one post a week,
  empty profile, very small audience (not on LinkedIn), engagement under 1%, low video views, no
  website link, no contact/booking button, incomplete profile, weak bio, inconsistent name. Each
  issue costs points (high 25 / medium 12 / low 5) from a **health score** of 100.
- **Saved** as `SocialAudit` rows (newest per platform shown). An audited link that wasn't saved
  on the lead is added to its socials.
- **Used for selling:** profiles scoring under 70 become a *Digital Marketing* need (under 40 =
  high) merged into the lead's needs and score (`socialNeed`/`mergeNeeds`, run in `rescore.ts`).
  The script writer and follow-up drafts receive lines like "Instagram: No Instagram posts in 5
  months" (`socialContext()` in `src/lib/ai/run.ts`), and part of the script cache key.
- **Privacy:** the YouTube key and screenshots are passed to the agents service per run and kept
  out of LangGraph's Postgres checkpoints (`UNCHECKPOINTED` in `app/main.py`). The data export omits
  the encrypted key.

### 6.9 Fast triage (automatic audits)

Auditing every lead fully is slow (Lighthouse takes about a minute) and can cost AI credit, so the
worker sorts leads in two passes (`src/lib/triage.ts`, pure rules in `triage-rules.ts`):

1. **Quick audit:** `triage-tick` runs every 2 minutes. It picks up to 20 leads with a website:
   first those queued with **Leads → select → Quick audit** (`Lead.triageRequestedAt`), then
   never-audited leads of users with **Settings → Outreach → Auto-audit new leads** on (default),
   newest first. Each gets the audit with `quick: true`: homepage checks, signals, careers page,
   10 links. No Lighthouse and no AI, so it's free and takes 1–5 s. They run 4 at a time. The rows
   are saved as `Audit.depth = "quick"`, and needs, fit and score are computed as usual. A failed or
   bot-blocked site is recorded and not retried automatically. The exception is the AI service being
   down: a tick first checks its `/health` (`agentsOnline()`) and waits for the next tick if it's
   offline, and leads that fail mid-pass because it went away are queued again. A tick never
   overlaps the previous one. The database is the queue, so the web app never talks to Redis.
2. **Full audit:** leads whose new score reaches **Full audit when the score reaches** (default 45;
   0 = off) and that have no full audit yet go to the `leadflow-audit` queue. It runs one at a
   time, with Lighthouse, and uses AI only if **Let automatic full audits use AI** is on (off by
   default). If the lead still scores above the threshold afterwards, you get a **Hot lead**
   notification linking to its Audit tab (`/leads/{id}?tab=audit`).

Audit caching respects depth: a recent *quick* audit never stands in when you ask for a full one.

An audit whose run died with the process (restart, deploy, crash) would stay "running" forever, so each
triage tick first marks audits still RUNNING/PENDING after 15 minutes as failed
(`failStaleAudits()` in `src/lib/triage.ts`) — run them again from the Audit tab.
On the Audit tab a quick result is labelled, and the button reads **Run full audit**.

## 7. Scripts and templates

**Scripts tab** (`src/components/ai/scripts-panel.tsx`):
- **Generate (AI):** pick kinds (email sequence, Loom, call, DMs), tone, language and optional
  instructions. If the lead has a website but no research yet, research runs first automatically.
- Every generation is saved as a **new version** per kind (and per position in an email
  sequence). Switch versions, **edit** (save as a new version or overwrite), **copy**, **mark as
  used**, delete a version.
- **Send…** on email and DM scripts opens the composer (§8.3); for DMs, **Open profile** links to
  the lead's social page.

**Templates** (`/templates`, `src/lib/templates.ts`):
- Reusable text with variables: `{first_name}`, `{name}`, `{company}`, `{website}`, `{problem}`,
  `{hook}`, `{niche}`, `{city}`, `{my_name}`, `{my_business}`, `{booking_link}`.
- `fillTemplate()` replaces them with the lead's values. Missing values get friendly fallbacks
  ("there", "your business", …) and are listed so you can check the wording. `{problem}` takes
  the first sentence of "Problem found", lower-cased to read mid-sentence (acronyms like HTTP or
  SEO are kept).
- **Free** — no AI. Use a template on any lead from the Scripts tab, or attach templates to
  sequence steps.

---

## 8. Follow-ups: sequences, Today, sending, replies

### 8.1 Sequences

**Builder** (`/sequences/new`, `/sequences/{id}`): a sequence is an ordered list of steps. Each
step has:
- **Day** (days after the lead is added, e.g. 0, 3, 5, 7, 14)
- **Channel**: email, Loom, call or DM
- **Draft with**: a **template** (free; optionally a **B template** for an A/B test) or the
  **AI follow-up agent** (with optional guidance)

New sequences start from the plan in the brief: Day 0 email → Day 3 follow-up → Day 5 Loom →
Day 7 call → Day 14 breakup email.

**Enrolling:** from the leads table (select → **Add to sequence**) or a lead's page.
`enrollLeads()` (`src/lib/sequences/engine.ts`) skips leads already in the sequence and anyone
on the do-not-contact list, creates a `SequenceEnrollment`, and sets the first step's due time.

**Editing a sequence leads are already in.** Enrollments keep their place *by step*, not by
position (`remapStepIndex` in `src/lib/sequences/remap.ts`, unit-tested): delete or reorder steps and
each lead continues with the same step; if their current step was deleted they continue with the next
surviving one (its open task is skipped and the next step becomes due); steps inserted *before* their
position aren't sent to them. Step ids sent by the browser are only honoured if they belong to the
sequence being saved. Deleting a sequence skips its open tasks but keeps all its tasks as history
(`Task.enrollment` is `SET NULL`).

### 8.2 Scheduling rules

All in `src/lib/sequences/schedule.ts` (pure, unit-tested), using **your timezone** and
**working hours/days** from Settings:
- A step is due `dayOffset` calendar days after enrollment, at the start of your working day
  (day 0 = right away if you're inside working hours).
- Anything that would land outside working hours/days moves to the next working start
  (e.g. Saturday evening → Monday 09:00 if you don't work Sundays).
- After you complete a step, the next one is never scheduled sooner than 1 day later.
- **A/B split:** `pickVariant()` hashes enrollment + step, so each lead always gets the same
  variant and leads split ~50/50.

### 8.3 The worker turns due steps into tasks

`apps/web/worker/` runs these BullMQ jobs (Redis-backed, survive restarts):

| Job | When | What it does |
|---|---|---|
| `sequence-tick` | every 5 min (and at startup) | `createDueTasks()`: for each active enrollment whose step is due and has no open task, creates a **Task**. Template steps get their **filled draft immediately**. AI steps are queued as `ai-draft`. |
| `ai-draft` | on demand | calls the follow-up agent with the lead's history and stores the draft on the task (retries twice), then notifies "Draft ready". |
| `minute-tick` | every minute | wakes snoozed tasks, sends **meeting reminders** (30 min before), sends **"follow-ups due"** alerts once per task, and sends the **morning digest** at your chosen time. |
| `rescore` | every 6 h (and at startup) | recalculates every lead's score. |
| `triage-tick` | every 2 min | fast triage (§6.9): quick-audits up to 20 new or requested leads, rescores them, queues `deep-audit` for strong ones. |
| `deep-audit` | on demand, separate `leadflow-audit` queue, one at a time | full audit (Lighthouse; AI only if allowed), then a *Hot lead* notification if the score holds. Job id `deep-audit-<leadId>` keeps a lead from being queued twice while it waits; an old finished or failed job with that id is removed first, since BullMQ would otherwise silently skip the re-queue. |
| `backup` | 03:00 daily (your TZ) | `pg_dump` → gzip → `BACKUP_DIR`, keeping the newest `BACKUP_KEEP` (14). |

While a task is waiting for you, the enrollment's `nextRunAt` is cleared, so the same step is
never created twice: `createDueTasks()` *claims* the enrollment inside the task's transaction
(`updateMany` on the `nextRunAt` / step / ACTIVE status it read), so two overlapping ticks — or a
second worker — create one task, and an enrollment paused mid-tick gets none. One failing enrollment
is logged and skipped instead of stopping the batch. Each scheduled job (`sequence-tick`,
`minute-tick`, `triage-tick`) is skipped while its previous run is still going, and meeting
reminders / due alerts claim their rows (`reminderSentAt`, `notifiedAt`) before sending, so nothing
is announced twice. Deleting a lead stops its sequences and closes its open tasks, and the
minute-tick alerts ignore tasks of deleted leads.

In Docker the worker waits for the web container's healthcheck (migrations applied, server
answering) before it starts.

### 8.4 Today view and the manual email workflow

**Today** (`src/app/(app)/page.tsx` + `today-board.tsx`) is the home page:
- Stats: due today, overdue, AI drafts ready, **emails sent today vs your daily soft limit**,
  meetings.
- Meetings for today/tomorrow, **Overdue** tasks, then today's tasks grouped as **Emails to
  send**, **Calls to make**, **Looms to record**, **DMs to send**, **Reminders**; plus the next 3
  days.
- Each task shows its draft status (template ready / AI draft ready / suggested reply / AI
  drafting / draft failed) and offers: **Open**, **Draft with AI**, **Snooze** (1 day, 3 days,
  1 week), **Reschedule** (pick a date), **Skip this step**, **Mark done**.

**Open → the composer** (`src/components/outreach/composer.tsx`):
1. Shows the recipient, the draft subject(s) and body, and the **sent today: x / limit** counter.
2. Optional **signature** and **opt-out line** are appended once (Settings → Outreach).
3. **Copy subject**, **Copy body**, **Open in Gmail** (a prefilled
   `mail.google.com/mail/?view=cm&to=…&su=…&body=…` link), **Open in mail app** (`mailto:`).
   These are just links — LeadFlow sends nothing.
4. If the lead is on the **do-not-contact** list, a red warning appears and you must tick
   "I understand" before logging.
5. You send it yourself, then click **Mark as sent** → `markSent()` (`tasks/actions.ts`):
   - saves the **exact text** to the timeline, attributed to the template, sequence step,
     A/B variant and script;
   - moves the lead to Contacted, marks the script used, completes the task;
   - **advances the sequence** and schedules the next step (`advanceEnrollment()`), updating the
     lead's next follow-up date — or completes the sequence after the last step;
   - warns if you've passed your daily email limit (to protect your inbox from spam flags).
   - The task is claimed first, inside the same transaction (`status` OPEN/SNOOZED → DONE), so a
     double click or a second tab gets *"This task was already completed or skipped"* instead of
     logging twice and advancing the sequence by two steps. **Skip** and **Snooze** use the same
     check (a finished task can't be snoozed back to life), and a task must belong to the lead it's
     logged against. An AI draft that finishes after the task was closed is discarded.

Calls, Looms and DMs use the same composer: log the call outcome, paste the Loom link, or pick
the DM platform and open the profile.

### 8.5 When a lead replies

1. On the lead's page click **Paste reply** and paste their message.
2. Immediately (no AI needed): the reply is saved, the lead moves to **Replied**, and **all their
   active sequences are paused** with open steps closed — nothing goes out on autopilot.
3. If an AI key is set, the **reply classifier** runs (`classifyAndApply()` in
   `src/lib/ai/followup.ts`) and applies `planForReply()` (`src/lib/replies.ts`):

| Classification | Stage | Sequence | Also |
|---|---|---|---|
| Interested / Meeting request / Question | Replied | stopped | task "Reply to …" with the suggested answer |
| Not now | Replied | stopped | reminder task in N days (their date, else 60) + suggested answer |
| Out of office | — | paused | reminder when they're back (their date, else 7 days) |
| Not interested | Lost | stopped | polite suggested answer |
| Unsubscribe | Lost | stopped | email added to **do-not-contact** |

4. A dialog shows the label, summary, actions taken and the suggested reply ready in the
   composer. The same reply task also appears on Today. You get a notification too.

A *stop* (unsubscribe, not interested, …) also ends sequences the pasted reply had already paused,
so an unsubscribed lead can't be resumed by accident.

Paused sequences can be resumed from the lead page or the sequence page; resuming makes the
current step due at the next working time and updates the lead's follow-up date. Resuming a lead on
the do-not-contact list is refused.

---

## 9. Lead scoring

`src/lib/scoring.ts` (pure, unit-tested) — a free, rule-based score from 0 to 100:

| Part | Max | From |
|---|---|---|
| Need | 30 | strongest need for a service you sell: high 24 / medium 14 / low 4, +3 per extra high/medium need. Older audits without service detection: severity × 0.3; a noted problem without an audit: 8 |
| Can afford it | 20 | audit fit budget × 0.2 |
| Buying signals | 15 | audit fit intent × 0.15 |
| Contact data | 10 | email 4, phone 3, website 2, any social 1 |
| Engagement | 15 | replies, answered calls, meetings, positive replies |
| Niche fit | 10 | niche matches one of your preferred niches (Settings → Profile) |

So a growing business that needs what you sell and is hiring/spending outranks a tiny site with
lots of problems. A firm "no" or unsubscribe caps the score at 10; a won deal is 100. Each score
comes with a one-line reason, e.g. *"Needs Mobile Apps +1 more (+27), can afford it (+12), buying
signals (+12)"*. Saving your profile rescores every lead.
**Source signals:** leads added through `POST /api/integrations/leads` can carry `intent`
(e.g. *"Hiring: android developer (HN Who is hiring, October 2026)"*) and `needs` (service keys).
They're stored on `Lead.intentSignals` / `Lead.sourceNeeds`, kept and merged when a known lead
shows up again, and shown as green chips under the score. `applySourceSignals()` in
`src/lib/services.ts` turns each source need into a *high* need and raises buying signals to at
least 50, so a company hiring for what you sell scores well even before its audit.
`src/lib/rescore.ts` recalculates after saving/moving a lead, logging activity, Mark as sent,
reply classification, audits and imports — and the worker rescores everyone every 6 hours.
Sort or filter the leads table by score, or by **Needs service** (uses `Lead.needs`); each row
shows the services the lead needs under its score.

---

## 10. Notifications

`src/lib/notify.ts` sends every notification through up to three free channels:

| Channel | How |
|---|---|
| **In-app** | a `Notification` row; the bell in the header polls every 60 s; `/notifications` lists all |
| **Browser push** | Web Push with your own VAPID keys (`web-push`). "Enable on this device" registers `public/sw.js` and saves the subscription; expired subscriptions are removed automatically |
| **Telegram** | the free Bot API with your bot token (encrypted) and chat ID; "Save & send test" verifies them |

Types: follow-up due, overdue, AI draft ready, reply classified, meeting reminder, morning
digest, AI budget warning. **Per-type preferences** choose which channels each uses
(Settings → Notifications). **Quiet hours** (Settings → Working hours) silence push and Telegram
(in-app still records them); the morning digest is sent at the time you pick. The budget warning goes through the same channels.

**Morning digest** (`src/lib/digest.ts`): tasks due today by type, overdue count, AI drafts
ready, today's meetings, and yesterday's touches and replies. "Today" and "yesterday" run from
local midnight to local midnight, so days with a DST change (23 or 25 hours) are counted exactly. Sent once per day (guarded by
`Settings.digestLastSentOn`), or on demand with "Send one now".

---

## 11. Insights, safety lists and your data

- **Analytics** (`/analytics`, `src/lib/analytics.ts`): leads added, touches sent, reply rate,
  positive reply rate, won revenue; pipeline funnel, leads per week, touches per week by channel,
  AI cost per month; reply-rate tables by channel, niche, template, sequence and A/B variant.
  **Reply rate** = contacted leads who wrote back after your first touch in that group (per lead,
  not per message). Time range: 30 days / 90 days / 12 months / all time.
- **AI usage** (`/ai-usage`): this month's spend vs budget, calls and tokens, daily cost, cost by
  agent and by model, recent calls (including failed attempts). An answer that came back in the
  wrong format still counts its tokens and cost, since the provider bills for it.
- **Do-not-contact** (Settings): paste emails, whole domains or phone numbers. Matching leads
  are listed, are skipped when enrolling, and trigger a warning before logging a message.
  Unsubscribes are added automatically.
- **Backups** (Settings → Backup & export): nightly `pg_dump` (uses a local `pg_dump` if
  installed, otherwise the one inside the Postgres container), newest 14 kept, **Back up now**
  button. The database password reaches `pg_dump` through `PGPASSWORD`, never the command line,
  and dumps are written with owner-only permissions (`0600`, folder `0700`; no effect on Windows).
  A dump is written to `….tmp` and renamed only when `pg_dump` succeeded, so a failed night never
  leaves a broken file that would count towards the 14 kept.
  With `BACKUP_ENCRYPTION_KEY` set, the gzip stream is encrypted with AES-256-GCM
  (`src/lib/backup-crypto.ts`; file `….sql.gz.enc` = `LFBK1` + IV + ciphertext + tag) and
  `node scripts/decrypt-backup.mjs <file>` turns it back into a `.sql.gz` (refusing a wrong key or a
  modified file). Restore with
  `gunzip -c backups/<file>.sql.gz | docker compose exec -T postgres psql -U leadflow -d leadflow`.
- **Export all data** (`/api/export-all`): everything as one JSON file — never includes password
  hashes, API keys, bot tokens, the webhook signing secret or the integration token hash. Leads alone can be exported as CSV.
- **Integrations / n8n** (Settings → Integrations, `src/lib/integrations.ts`,
  `src/app/api/integrations/*`): a Bearer token (only its SHA-256 hash is stored) lets n8n add
  leads (same cleanup + dedupe as CSV import, `src/lib/leads/ingest.ts`), log replies and meetings,
  and run audits/research. LeadFlow posts events (`lead.created`, `reply.classified`, `task.due`, …)
  to one webhook URL, signed with `X-LeadFlow-Signature: sha256=<HMAC>`. Ready-made workflows and
  the API reference live in `integrations/n8n/README.md`.

---

## 12. Where the logic lives (`apps/web/src/lib`)

| File | Responsibility |
|---|---|
| `crypto.ts` | AES-256-GCM encrypt/decrypt for secrets |
| `session.ts`, `settings.ts` | current user, settings loading |
| `time.ts` | timezone conversion and formatting |
| `leads/fields.ts`, `normalize.ts`, `import.ts`, `parse-file.ts` | import mapping, validation, duplicates, merge, CSV |
| `leads/query.ts`, `service.ts`, `export.ts`, `schemas.ts` | list filters, stage changes, timeline writes, exports, form validation |
| `templates.ts` | `{variable}` filling |
| `ai/agents-client.ts`, `providers.ts`, `run.ts`, `usage.ts`, `followup.ts` | calling the AI service, provider order + key decryption, caching + saving results, cost logging, follow-up drafts + reply handling |
| `sequences/schedule.ts`, `engine.ts` | scheduling rules; enroll, create tasks, advance, pause/stop, do-not-contact matching |
| `replies.ts` | what each reply type triggers |
| `outreach.ts`, `email-compose.ts` | send counter, do-not-contact check, signature/opt-out, Gmail/mailto links |
| `notify.ts`, `digest.ts` | notification channels, morning digest |
| `scoring.ts`, `rescore.ts` | lead score |
| `analytics.ts` | reply-rate math, weekly buckets |
| `backup.ts`, `audit-pdf.tsx` | backups, audit PDF |
| `integrations.ts`, `integration-api.ts`, `leads/ingest.ts` | API tokens, signed webhook events, the auth/validation wrapper for `/api/integrations/*`, adding leads from the API with import cleanup + dedupe |

---

## 13. The database at a glance

Defined in `packages/db/prisma/schema.prisma`. Every user-owned table carries `userId`, and
every table has `createdAt` / `updatedAt`.

| Group | Tables |
|---|---|
| Account | `User`, `Settings`, `ApiKey` (encrypted) |
| Leads | `Lead` (soft delete, score, research, custom values), `LeadSocial`, `Tag`, `LeadTag`, `CustomField`, `PipelineStage` |
| History | `Interaction` (timeline + `vector(384)` embedding), `Meeting`, `Deal` |
| AI output | `Script` (versions, input hash), `Audit` |
| Outreach | `Template`, `Sequence`, `SequenceStep` (A/B), `SequenceEnrollment`, `Task` (drafts) |
| Notifications | `Notification`, `NotificationPreference`, `PushSubscription` |
| Safety & ops | `DoNotContact`, `ImportJob`, `ImportMappingPreset`, `AiUsageLog` |

LangGraph keeps its own checkpoint tables in the separate `langgraph` schema.

---

## 14. One lead, start to finish

1. **Import** a CSV → "Fresh Bites Cafe" is created, phone normalized, Instagram link saved,
   tagged "hot", scored.
2. **Audit website** → free checks + Lighthouse find "slow on phones" and "no meta description";
   AI writes a hook; "Problem found" is filled; score goes up.
3. **Generate scripts** → research runs first, then a cold email + 3 follow-ups, a Loom script and
   an Instagram DM are saved as version 1.
4. **Add to sequence** "Cold outreach — 14 days" → step 1 is due now.
5. The **worker** creates the step-1 task with the filled draft; a **due** notification reaches
   your phone via Telegram.
6. On **Today**: Open → Open in Gmail → you send it → **Mark as sent** → logged with template and
   variant, lead moves to Contacted, step 2 scheduled for day 3 at 09:00.
7. Day 5 is an **AI step** → the worker asks the follow-up agent, which reads the history and
   drafts Loom talking points; you get "Draft ready".
8. The owner replies "Busy until Eid, ask me later" → you **Paste reply** → sequence paused →
   classified **Not now** → reminder in 45 days + a friendly suggested answer on Today.
9. 45 days later the **reminder** fires; you reconnect, book a call (**Meeting** → Call Booked,
   reminder 30 min before), win the deal (stage **Won**, deal value) → **Analytics** shows the
   revenue and which template and channel worked.
10. Every night the database is **backed up**; the AI cost of all of this shows on **AI usage**.

---

## 15. Running, testing, deploying

| Task | Command |
|---|---|
| Databases only | `docker compose up -d postgres redis` |
| Web / AI service / worker (dev) | `npm run dev` · `npm run agents` · `npm run worker` |
| First-time Python setup | `npm run agents:setup` |
| Migrations / seed | `npm run db:deploy` · `npm run db:seed` |
| Checks | `npm run lint` · `npm run typecheck` · `npm test` (Vitest + pytest with fake LLMs — costs nothing) |
| Full stack in Docker (auto-restarts with Docker) | `docker compose up -d --build` (`npm run up`) · stop `npm run down` · logs `npm run logs` |
| n8n automation | `docker compose up -d n8n` → http://localhost:5678 (see §16) |
| VPS with HTTPS | `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build` (set `DOMAIN`) |

GitHub Actions (`.github/workflows/ci.yml`) runs lint, typecheck and tests for the web app and
ruff + pytest for the AI service on every push and pull request.

---

## 16. Automation with n8n (optional)

n8n (free, self-hosted Community Edition) runs as one more container and does the "glue" work
LeadFlow deliberately doesn't: finding leads, enriching them, reading your inbox, catching bookings.
It still never sends email or messages.

```
 n8n ──(Authorization: Bearer lf_…)──▶ LeadFlow /api/integrations/*
 n8n ◀──(POST, X-LeadFlow-Signature)── LeadFlow webhook events
```

**Token.** Settings → Integrations → **Create token**. The token (`lf_` + 32 random chars) is shown
once; only its SHA-256 hash is stored (`Settings.integrationTokenHash`). Every `/api/integrations/*`
route is wrapped by `integrationRoute()` (`src/lib/integration-api.ts`): it looks the user up by the
token hash, validates the body (or query for GET) with Zod and returns `401` / `400 {issues}` /
`500` as JSON. These routes are excluded from the login redirect in `src/proxy.ts`.

**API** (`src/app/api/integrations/`): `GET /ping`; `POST /leads` (one or many leads — same
cleanup and duplicate rules as CSV import via `src/lib/leads/ingest.ts`, optional stage, tags,
sequence enrollment, then rescoring); `GET /leads?email|phone|website|q`; `POST /leads/{id}/audit`;
`POST /leads/{id}/research`; `POST /leads/{id}/sequence`; `GET /sequences`; `POST /replies` (find
lead by email, log the reply, move to Replied, pause sequences, optionally classify; identical
replies within 30 days are ignored); `POST /meetings` (create the lead if needed, log the meeting,
move to Call Booked, pause sequences). Full reference: `integrations/n8n/README.md`.

**Webhook events** (`emitEvent` in `src/lib/integrations.ts`): `lead.created`,
`lead.stage_changed`, `lead.won`, `reply.received`, `reply.classified`, `task.due`,
`meeting.created`. Only ticked events are sent, to one URL, as
`{ id, event, sentAt, attempt, data }` with `X-LeadFlow-Event`, `X-LeadFlow-Delivery` (= `id`) and
`X-LeadFlow-Signature: sha256=<HMAC of raw body>`. Each event is first written to the
`WebhookDelivery` outbox, then sent right away with a 10 s timeout, so a down n8n never breaks the
app. A failed attempt (network error or non-2xx) is retried by the worker's minute tick
(`retryWebhooks`) after 1 min, 5 min, 30 min, 2 h and 6 h; rows are claimed before sending so
nothing goes out twice, delivered rows are deleted, and events that ran out of attempts stay as
FAILED for 7 days and are listed in Settings → Integrations. A row that can't even be signed (e.g. `ENCRYPTION_KEY` changed) counts as a failed attempt, so
it runs out of retries like any other. So a hanging n8n can't stall the
minute tick (reminders, digests), a retry pass stops trying a user's endpoint after its first
failure (their other rows wait, untouched, for the next tick) and ends after 30 s. `id` is stable across retries and
`sentAt` is fresh on each attempt, which lets receivers drop duplicates and replays. Events
are emitted from lead create/import, stage changes, quick-log replies and meetings, reply
classification and the worker's due-task check. Events raised inside a database transaction are
held back until it commits: write such transactions with `transaction()` from
`src/lib/integrations.ts` instead of `prisma.$transaction(fn)` (an `AsyncLocalStorage` queue that
`emitSoon` fills and that is dropped on rollback), so n8n never hears about a change that didn't happen.

**Webhook authentication in n8n.** Workflow 02 recomputes the HMAC with `LEADFLOW_WEBHOOK_SECRET`
and ignores unsigned or forged events, events whose `sentAt` is over 10 minutes old, and `id`s it
already handled (kept for a day in the workflow's static data); workflow 04 only accepts bookings whose URL carries
`?token=<BOOKING_WEBHOOK_TOKEN>`. Both fail closed when their secret isn't set. Workflow 02's email
finder resolves the lead's host first and skips private/internal addresses and single-label names,
and doesn't follow redirects (lead websites come from public, editable sources). The Code nodes
need `NODE_FUNCTION_ALLOW_BUILTIN=crypto,dns` (set in `docker-compose.yml`).

**Workflows** (`integrations/n8n/*.json`, mounted into the container at `/workflows`):

| # | Trigger | What it does |
|---|---|---|
| 01 | Manual / Run now / webhook `leadflow-run-osm` | Nominatim finds the city centre → Overpass (OpenStreetMap) searches a category within a radius → leads with a website are sent to `POST /leads` (duplicates skipped, tag `osm`). Edit the "Search settings" node. With `ONLY_WITH_WEBSITE = false` it also adds businesses with only a phone, email or social page (a Facebook/Instagram URL in the website tag counts as social, not a website), each with a *"No website listed"* `intent` + `needs: ["web"]`; businesses with no way to reach them are skipped. |
| 02 | Webhook `/webhook/leadflow` (`lead.created`, signed) | Verifies the signature, reads the lead's own homepage + /contact for a public email (public hosts only), saves it, runs the free audit. |
| 03 | IMAP (read-only) | New inbox mail from known leads → `POST /replies` (needs your IMAP credential). |
| 04 | Webhook `/webhook/booking?token=…` | Cal.com / Calendly booking with the right token → `POST /meetings`. |
| 05 | Manual / Run now / webhook `leadflow-run-hn-hiring` | HN search API → newest "Who is hiring?" thread → posts hiring for roles you offer → company website (not job boards) → `POST /leads` with `intent` + `needs` (tag `hn-hiring`). |
| 06 | Manual / Run now / webhook `leadflow-run-show-hn` | HN search API → Show HN launches (last `DAYS`, ≥ `MIN_POINTS`) with their own domain → `POST /leads` with an `intent` signal (tag `show-hn`). |
| 07 | Manual / Run now / webhook `leadflow-run-yc` | Downloads the open YC company directory (`yc-oss.github.io/api`, `hiring.json` or `all.json`) → active startups from batches that started in the last `MAX_AGE_MONTHS` (upcoming ones included), hiring, team ≤ `MAX_TEAM`, optional industry/region filters, own website → `POST /leads` with *"YC Fall 2026 startup, hiring now, team of 5"* as `intent` (tag `yc`). |

**Automations page (run the finders from LeadFlow).** `/automations` lists the four lead finders
(01, 05, 06, 07) from `src/lib/automations/definitions.ts`: each has a Zod schema, defaults matching its
"Search settings" node, and form fields, so the browser and the server validate the same way.
**Run now** calls `startAutomation()` → `runAutomation()` (`src/lib/automations/run.ts`), which POSTs
`{ id, automation, sentAt, settings }` to `N8N_URL/webhook/leadflow-run-<id>`, signed with the webhook
signing secret (`X-LeadFlow-Signature`, as for events). In n8n the **Check LeadFlow signature** node
drops unsigned, stale (> 10 min) or repeated requests and passes `settings` to **Search settings**, whose
constants become fallbacks (`const CITY = o.city ?? 'Lahore, Pakistan'`). n8n answers once it accepts the
run; the leads come back through `POST /leads` as usual. The last settings and run time are kept in
`Settings.automations`; each card shows how many leads with the finder's tag arrived since. The schedule
triggers are disabled in the files so that activating a workflow (needed for its webhook) doesn't also
start weekly runs. Errors are explained: no signing secret, n8n unreachable, 404 = workflow not active.
Workflow 03 has no button: the IMAP trigger watches the inbox continuously while it's active.

**Config.** `.env`: `N8N_ENCRYPTION_KEY`, `N8N_URL` (for `npm run dev`; Docker uses `http://n8n:5678`), `LEADFLOW_API` (`http://host.docker.internal:3000/api/integrations`
when LeadFlow runs with `npm run dev`, `http://web:3000/api/integrations` when it runs in Docker),
`LEADFLOW_TOKEN`. Workflows read them as `{{ $env.LEADFLOW_API }}` / `{{ $env.LEADFLOW_TOKEN }}`
(allowed by `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`). In LeadFlow set the webhook URL to
`http://localhost:5678/webhook/leadflow` (or `http://n8n:5678/...` inside Docker).

**Useful n8n CLI** (inside the container; in Git Bash prefix with `MSYS_NO_PATHCONV=1`):
`n8n import:workflow --separate --input=/workflows`, `n8n list:workflow`,
`n8n publish:workflow --id=<id>` then restart the container. The n8n Code node sandbox has no
`URL` class — parse URLs with a regex.

**Lead sources — stay legal and free.** OpenStreetMap open data and the businesses' own websites
are fine; official free tiers (Google Places API, Foursquare) can be added the same way. Don't
scrape Google Maps / LinkedIn / Instagram / Facebook with bots.
