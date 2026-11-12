# LeadFlow

An outreach CRM for freelance SEO & web developers: import leads, audit their websites, generate
personalized Loom / call / email / DM scripts with AI, run multi-step follow-up sequences, and never
miss a follow-up.

**Two rules it is built around**

1. **LeadFlow never sends email (or anything else).** It writes the message; you send it from your own
   inbox (Copy · Open in Gmail · Open in mail app), then click **Mark as sent**. Replies are pasted in.
2. **Everything is free and self-hosted** — except the AI calls, which use *your own* OpenRouter / Gemini /
   OpenCode Zen API keys (OpenRouter has free `:free` models). No paid SaaS, no subscriptions.

---

## What's inside

| Area | Features |
|---|---|
| Leads | CSV/XLSX import with column mapping & presets, validation (email, URL, phone via libphonenumber), duplicate detection (email/phone/domain → skip / merge / create), error CSV, table with search/filters/bulk actions, Kanban pipeline, tags, custom fields, CSV export |
| Lead page | Contact & socials, unified timeline, quick-log (email sent, paste reply, call, DM, Loom, meeting, note — press **L**), research, audit, scripts, tasks |
| AI (your keys) | Website research, website audit summary, scripts (Loom, cold call with objections, cold email + 3–4 follow-ups, Instagram/LinkedIn/Facebook DMs) in English, Urdu or Roman Urdu, follow-up drafts from conversation history, reply classification. Automatic provider fallback, per-agent model routing, caching, cost tracking & monthly budget |
| Free audit | On-page SEO checks, HTTPS, sitemap/robots, broken links, image sizes, social links, **local Lighthouse** (mobile + desktop), rule-based problem list & score, PDF export. Business signals (tech stack, store, ad pixels, chat, booking, careers page) → which of your services each lead needs, plus budget & buying-signal scores |
| Social audit | Per-platform profile health (posting frequency, audience, engagement, link/contact button, profile completeness) + outreach hook. YouTube from official data; Instagram/Facebook/LinkedIn/TikTok/X from text or a screenshot you paste (AI) or numbers you type (free). Never scraped |
| Follow-ups | Sequences (multi-step, multi-channel, template or AI, A/B variants), working-hours scheduling, auto-pause on reply, Today view, snooze/skip/reschedule, daily send counter, do-not-contact list |
| Notifications | In-app, browser push (self-generated VAPID keys), Telegram bot alerts + morning digest, quiet hours |
| Insights | Rule-based lead score (0–100 with a one-line reason), analytics (funnel, weekly activity, reply rates by channel/template/sequence/niche, A/B, revenue), AI usage & cost page |
| Automation | Optional self-hosted **n8n**: token API + signed webhooks; ready workflows to find leads on OpenStreetMap, find emails on a lead's own site + auto-audit, log inbox replies (read-only IMAP), turn Cal.com/Calendly bookings into meetings |
| Ops | Nightly `pg_dump` backups (keeps 14), "Export all data" (JSON), Docker Compose, Caddy HTTPS, GitHub Actions CI |

**Stack:** Next.js 16 (App Router, TypeScript, Tailwind, shadcn-style UI on Radix), Auth.js, Prisma 7 +
PostgreSQL 17 + pgvector, BullMQ + Redis, Python 3.12 FastAPI + LangGraph + LangChain, fastembed (local
embeddings), Lighthouse + Chromium.

```
apps/web       Next.js app + background worker (worker/)
apps/agents    Python AI service (FastAPI + LangGraph); prompts in apps/agents/prompts/*.md
packages/db    Prisma schema, migrations, seed
integrations/  n8n workflows + integration API reference
deploy/        Caddyfile for HTTPS on a VPS
```

Docs: [PLAN.md](PLAN.md) — architecture, schema, checklist and **current status / open items** ·
[WORKING.md](WORKING.md) — how everything works end to end ·
[CLAUDE.md](CLAUDE.md) — guide for coding on this repo (humans and AI assistants) ·
[integrations/n8n/README.md](integrations/n8n/README.md) — automation.

---

## Option A — Run everything with Docker (simplest)

Needs only [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Windows/macOS) or Docker
Engine (Linux).

```bash
git clone <your repo> leadflow && cd leadflow
cp .env.example .env          # Windows PowerShell: copy .env.example .env
```

Edit `.env` and fill in the blanks:

| Variable | How to generate |
|---|---|
| `POSTGRES_PASSWORD` | any long random string (also update it inside `DATABASE_URL`) |
| `AUTH_SECRET`, `ENCRYPTION_KEY` | `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` (run twice) |
| `AGENTS_INTERNAL_SECRET` | any long random string |
| `AGENTS_DB_PASSWORD` | `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"` (hex: it goes into a URL) — password of the AI service's restricted database login, created automatically |
| `REDIS_PASSWORD` | same command (hex) — Redis password; also put it in `REDIS_URL` as `redis://:<password>@127.0.0.1:6379` |
| `BACKUP_ENCRYPTION_KEY` | optional, recommended: same command as `ENCRYPTION_KEY`; encrypts the nightly backups — keep a copy off the server |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | `npx web-push generate-vapid-keys` (optional — only for browser push) |

> ⚠️ Keep `ENCRYPTION_KEY` safe. If it changes, saved API keys can't be decrypted (you'd re-enter them).

```bash
docker compose up -d --build     # or: npm run up
```

This starts everything: Postgres, Redis, the web app, the worker, the AI service and n8n.
Open <http://localhost:3000>, create your owner account, and you're in. The first build takes a while
(it installs Chromium for Lighthouse). Migrations run automatically when the web container starts.

Every container has `restart: unless-stopped`, so after this first run the whole stack comes back by
itself whenever Docker Desktop starts (turn on *Settings → General → Start Docker Desktop when you
sign in* and it starts with Windows). `npm run down` stops it, `npm run logs` follows the logs, and
`npm run up` again after pulling code rebuilds. Inside Docker, set the n8n webhook URL in
**Settings → Integrations** to `http://n8n:5678/webhook/leadflow` (not `localhost`).

Load the 20 sample leads (optional):

```bash
docker compose exec web npm run db:seed
```

---

## Option B — Local development on Windows (Docker Desktop for the databases)

Requirements: **Node.js 22+**, **Python 3.11+**, **Docker Desktop**, and Google Chrome (Lighthouse uses it).

```powershell
copy .env.example .env               # then fill it in (see the table above)
npm install                          # if npm asks to approve install scripts: npm approve-scripts --allow-scripts-pending
docker compose up -d postgres redis  # Postgres + pgvector and Redis
npm run db:generate
npm run db:deploy                    # create the tables
npm run db:seed                      # optional: owner account + 20 sample leads (uses SEED_OWNER_* from .env)
npm run agents:setup                 # Python venv + dependencies + local Lighthouse (one time)
```

Then run these in **three terminals**:

```powershell
npm run dev       # web app      → http://localhost:3000
npm run agents    # AI service   → http://127.0.0.1:8000/health
npm run worker    # scheduler: sequences, reminders, digest, backups
```

> Use `127.0.0.1` (not `localhost`) in `DATABASE_URL`, `REDIS_URL` and `AGENTS_URL` on Windows — `localhost`
> tries IPv6 first and the Python database driver stalls ~10 s on every connection.

---

## Option C — Linux VPS with free HTTPS

1. Get a small VPS (2 GB RAM is enough; 4 GB if you run many Lighthouse audits) with Docker installed.
2. Point a DNS **A record** (e.g. `crm.yourdomain.com`) at the VPS's IP.
3. On the server:

```bash
git clone <your repo> leadflow && cd leadflow
cp .env.example .env && nano .env        # fill secrets, set DOMAIN=crm.yourdomain.com and SETUP_TOKEN
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

Caddy gets a free Let's Encrypt certificate automatically (with HSTS) and proxies to the app. Postgres,
Redis and the AI service are only reachable inside the Docker network; the AI service, which opens
untrusted websites in headless Chrome, sits on its own network and can't reach Redis or n8n.

**Security on a public server:**
- Set `SETUP_TOKEN` before the first start: `/setup` (creating the owner account) then asks for it, so a
  stranger can't claim the account before you do. Or create the owner with `npm run db:seed` instead.
- After 5 wrong passwords for an account from one IP (or 20 from one IP in total), that IP has to wait
  15 minutes. Someone who knows your email can't lock *you* out — only their own address.
- Change your password in **Settings → Profile → Password**. This signs out every other device (a
  stolen session stops working); you stay signed in on the one you used.
- `TRUSTED_PROXY_HOPS` (default 1, for Caddy) tells the login limit which `X-Forwarded-For` entry is the
  real client address. Don't expose port 3000 directly — keep the app behind the proxy.
- The AI service container runs as a non-root user and connects to Postgres with its own login
  (`leadflow_agents`) that can only read interactions, write their embeddings and keep its checkpoints:
  it opens untrusted websites in Chrome, so it never holds the owner password.

Update later with `git pull && docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build`.

---

## First-time setup inside the app

1. **Settings → Profile** — your name, business name, services (every AI prompt is built from these, so list what you actually sell), past results, booking link (Cal.com / Calendly free link).
   The AI uses this to personalize everything.
2. **Settings → AI providers** — paste at least one key (OpenRouter, Gemini or OpenCode Zen) and click **Test
   connection**; it lists the model names your key can use. Optionally route agents to different models
   (e.g. a cheap model for the reply classifier) and set a monthly budget.
3. **Leads → Import** — upload your CSV/XLSX.
4. **Sequences → New** — start from the default 14-day plan and pick your templates.
5. **Settings → Notifications** — connect Telegram for phone alerts and the morning digest:
   create a bot with [@BotFather](https://t.me/BotFather) (`/newbot`), press **Start** in your new bot, get
   your chat ID from [@userinfobot](https://t.me/userinfobot), paste both, and click **Save & send test**.
   Click **Enable on this device** for browser push.
6. **Settings → Integrations → YouTube Data API** (optional) — for YouTube social audits from any
   channel link: in [Google Cloud Console](https://console.cloud.google.com/) create a project, enable
   **YouTube Data API v3**, create an API key, paste it. Free quota: 10,000 units/day (~3,000 audits).

## Daily workflow

New leads with a website are audited automatically by the worker: a free quick check within a few
minutes, and a full audit for the ones that score high enough, with a **Hot lead** notification
(Settings → Outreach). Sort the leads table by score and work from the top.

Open **Today** → each due task opens a composer with the draft ready → **Open in Gmail** (or copy) → send
it yourself → **Mark as sent**. The next step is scheduled automatically. When someone replies, paste it
via **Paste reply** on their page: the sequence pauses immediately, and (with an AI key) the reply is
classified, the stage updated, and a suggested answer waits on Today.

## Automation with n8n (optional, free)

`docker compose up -d n8n` starts a self-hosted n8n at <http://localhost:5678>. Create a token in
**Settings → Integrations (n8n)**, put it in `.env` as `LEADFLOW_TOKEN`, and import the ready-made
workflows in [`integrations/n8n/`](integrations/n8n/README.md): find leads on OpenStreetMap
(including local businesses with no website), find companies hiring for the roles you offer
(HN "Who is hiring?"), new startups (Show HN) and young funded startups (open YC directory), find a
lead's email on its own website + auto-audit, log inbox replies (read-only IMAP), and turn
Cal.com/Calendly bookings into meetings. n8n never sends email either. The two webhook workflows only
accept authenticated calls: set `LEADFLOW_WEBHOOK_SECRET` (workflow 02) and `BOOKING_WEBHOOK_TOKEN`
(workflow 04) in `.env` — see the n8n README.

The lead finders can be started from LeadFlow itself: **Automations** (sidebar) has a card per finder
with its settings and a **Run now** button. Activate workflows 01, 05, 06 and 07 in n8n first.

---

## Costs & AI

- AI is only called when you click a button marked **AI** (or a sequence step set to "AI" becomes due).
- Results are cached: research for 30 days, audits for 7 days, and identical script requests reuse the
  saved scripts. Templates are always free.
- Every call is logged with tokens and an estimated cost (**AI usage** page). Prices are estimates in
  `apps/agents/app/pricing.py`; override them with `PRICES_OVERRIDE` in `.env`.
- If your chosen provider fails (bad key, no credit, outage), LeadFlow retries with your other saved keys.

## Backups & your data

- The worker runs `pg_dump` every night at 03:00 into `./backups` (`BACKUP_DIR`), keeping the newest 14
  (`BACKUP_KEEP`). **Settings → Backup & export → Back up now** runs one immediately.
- Backups hold every lead's contact details. Set `BACKUP_ENCRYPTION_KEY` (32 random bytes, base64) and
  they're written encrypted (AES-256-GCM) as `….sql.gz.enc`. **Keep a copy of that key somewhere other
  than the server** — without it the backups can't be restored. Without the key they're plain `.sql.gz`,
  readable by the owner only (on Linux).
- Copy the `backups` folder to another drive or a cloud folder now and then.
- **Restore** a backup (replaces current data) — on Windows run this in Git Bash:

  ```bash
  # encrypted backups: decrypt first (reads BACKUP_ENCRYPTION_KEY from the environment or .env)
  node scripts/decrypt-backup.mjs backups/leadflow-YYYY-MM-DD-HH-MM.sql.gz.enc
  gunzip -c backups/leadflow-YYYY-MM-DD-HH-MM.sql.gz | docker compose exec -T postgres psql -U leadflow -d leadflow
  ```

- **Export all data** (Settings → Backup & export) downloads everything as JSON (never includes passwords,
  API keys, bot tokens, the webhook signing secret or the integration token hash).

## Development

```bash
npm run lint            # ESLint
npm run typecheck       # TypeScript (web + db)
npm test                # Vitest (web) + pytest (agents, mocked LLMs — costs nothing)
npm run db:studio       # browse the database
```

Adding a migration: edit `packages/db/prisma/schema.prisma`, then

```bash
cd packages/db
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script > prisma/migrations/<timestamp>_<name>/migration.sql
# delete any 'DROP INDEX "Interaction_embedding_idx"' line (Prisma can't model the pgvector index)
npx prisma migrate deploy && npx prisma generate
```

Prompts live in `apps/agents/prompts/*.md` — edit them freely; restart `npm run agents` to reload.

## Troubleshooting

| Symptom | Fix |
|---|---|
| "The AI service isn't running" | Start it: `npm run agents` (or `docker compose up -d agents`) |
| Lighthouse scores missing from audits | Run `npm run agents:setup` (installs Lighthouse); make sure Chrome/Chromium is installed or set `CHROME_PATH` |
| "Your … key is invalid / out of credit" | Fix the key or billing on the provider's site; Settings → AI providers → Test connection |
| Telegram "chat not found" | Open your bot in Telegram and press **Start** first, then re-check the chat ID |
| Nothing appears on Today | The worker must be running (`npm run worker`); steps only become due within your working hours |
| OpenCode: "key can't call models yet" | The key is valid but the OpenCode account has no billing set up — add billing details/credits at opencode.ai (even `-free` models need this for API use) |
| OpenRouter: "model can't do structured output (no tool support)" | Pick a model with tool support — **Test connection** lists only those. Free models end in `:free` and have rate limits |
| Gemini: "free tier is not available for this project" | Google doesn't offer the free tier to that account/project — enable billing at aistudio.google.com/billing, or use an OpenRouter key |
| n8n workflow can't reach LeadFlow (401 / connection refused) | Check `LEADFLOW_TOKEN` and `LEADFLOW_API` in `.env`, then `docker compose up -d n8n` to reload them |
| OpenStreetMap workflow fails with 502/504 | The free Overpass server is busy — wait or switch `OVERPASS_URL` in the Search settings node |
| Port 3000 / 5432 already in use | Change `POSTGRES_PORT` in `.env`, or stop the other program |
