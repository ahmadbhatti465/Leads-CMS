# LeadFlow + n8n (free, self-hosted automation)

n8n runs next to LeadFlow in Docker (Community Edition — free, no execution limits). It talks to
LeadFlow through a small token-protected API, and LeadFlow tells n8n when things happen through a
signed webhook. **Nothing here sends email or messages** — LeadFlow's rule still holds.

```
 n8n ──(Bearer token)──▶ LeadFlow /api/integrations/*     add leads, log replies/meetings, run audits
 n8n ◀──(signed webhook)── LeadFlow                        lead.created, reply.classified, task.due, …
```

## 1. Start n8n

```bash
docker compose up -d n8n          # → http://localhost:5678
```

The first time, open <http://localhost:5678> and create your n8n owner account (stored only on your
machine).

The container uses public DNS (1.1.1.1 / 8.8.8.8, set in `docker-compose.yml`) because some home
routers fail to resolve the lead-source APIs (*"getaddrinfo ENOTFOUND hn.algolia.com"*).

## 2. Connect it to LeadFlow

1. LeadFlow → **Settings → Integrations (n8n)** → **Create token**. Copy it.
2. Put it in the repo-root `.env`:
   ```
   LEADFLOW_TOKEN=lf_…
   LEADFLOW_API=http://web:3000/api/integrations                  # LeadFlow running in Docker (default)
   # LEADFLOW_API=http://host.docker.internal:3000/api/integrations # LeadFlow via `npm run dev`
   ```
3. Restart n8n so it picks them up: `docker compose up -d n8n`.

The workflows read these with `{{ $env.LEADFLOW_API }}` and `{{ $env.LEADFLOW_TOKEN }}`, so you never
paste the token into individual nodes.

## 3. Import the workflows

They're already mounted into the container at `/workflows`:

```bash
docker compose exec n8n n8n import:workflow --separate --input=/workflows
```

(Or in the n8n UI: **⋯ → Import from file** and pick the JSON files in this folder.)

| File | What it does | Trigger |
|---|---|---|
| `01-find-leads-openstreetmap.json` | Searches **OpenStreetMap** (free, legal open data) for a business category in a city — e.g. dentists in Lahore — keeps those with a website, and adds them to LeadFlow (duplicates skipped, tagged `osm`). Edit the **Search settings** node: `CITY`, `CATEGORY`, `LIMIT`. Set `ONLY_WITH_WEBSITE = false` to also add businesses that have only a phone, email or Facebook/Instagram page: they get a *"No website listed"* signal and a web need, so they score as website prospects. Businesses with no way to reach them are skipped. | Manual, LeadFlow's **Run now**, or a weekly schedule (disabled by default) |
| `02-new-lead-enrich-and-audit.json` | Needs `LEADFLOW_WEBHOOK_SECRET` (see below). When LeadFlow adds a lead, visits the lead's **own website** (homepage + /contact) to find a public business email, saves it, then runs LeadFlow's **free website audit** so the lead gets a problem list and score automatically. LeadFlow's own worker now quick-audits new leads anyway (Settings → Outreach → Auto-audit), so the audit step here is optional; the email lookup is still useful. | LeadFlow webhook (`lead.created`) |
| `03-import-email-replies-imap.json` | Reads new messages in your inbox (**read-only** IMAP; nothing is marked read or sent). Replies from known leads are logged in LeadFlow, their sequence pauses, and (with an AI key) the reply is classified with a suggested answer waiting on Today. Others are ignored. | IMAP (needs an IMAP credential) |
| `04-bookings-to-meetings.json` | Needs `BOOKING_WEBHOOK_TOKEN` (see below). Cal.com / Calendly booking webhook → logs the meeting on the lead (creates the lead if new), moves it to Call Booked, pauses its sequence. You get a reminder 30 min before. | Webhook `/webhook/booking` |
| `05-find-companies-hiring-hn.json` | Reads this month's **"Ask HN: Who is hiring?"** thread through Hacker News' official search API (free, no key). It keeps companies hiring for a role you offer (React / Flutter / DevOps / QA / ML / designer / SEO …), takes their own website (job boards and ATS links are ignored; a company email domain is the fallback), and adds them with a buying signal like *"Hiring: android developer (HN Who is hiring, October 2026)"* and the matching service need. The score counts both. Edit **Search settings**: `SERVICES`, `LOCATION_REGEX` (e.g. `remote`), `LIMIT`. Tested on the October 2026 thread: 73 of 261 posts matched. | Manual, LeadFlow's **Run now**, or monthly on the 2nd (disabled by default) |
| `06-find-startups-show-hn.json` | Finds new products launched on **Show HN** in the last `DAYS` with at least `MIN_POINTS` upvotes and their own website (code hosts, app stores and free `*.vercel.app`-style subdomains skipped; "I built…" hobby posts skipped by default). Adds them with a *"Launched on Show HN"* buying signal, tagged `show-hn`. Early-stage teams often need web, mobile, QA, design or marketing help. | Manual, LeadFlow's **Run now**, or weekly (disabled by default) |
| `07-find-startups-yc.json` | Downloads the open **YC company directory** ([yc-oss/api](https://github.com/yc-oss/api): a free, daily-updated copy of Y Combinator's public startup list, no key) and adds active startups from recent batches that are hiring, with their own website and a *"YC Fall 2026 startup, hiring now, team of 5"* buying signal, tagged `yc`. Funded, small teams that often buy web, mobile, design, QA or marketing work. Edit **Search settings**: `MAX_AGE_MONTHS` (12), `HIRING_ONLY`, `MAX_TEAM` (50), `INDUSTRIES` (e.g. `['B2B','Fintech']`), `REGION_REGEX` (e.g. `europe`), `LIMIT`. Tested on the 31 Oct 2026 data: 246 startups match the defaults (24 in Europe, 131 B2B). | Manual, LeadFlow's **Run now**, or weekly (disabled by default) |

### Turn on the LeadFlow → n8n webhook (needed for workflow 02)

1. In n8n open **LeadFlow – New lead: find email + audit website** and **Activate** it (toggle top right).
   Its production URL is `http://localhost:5678/webhook/leadflow`.
2. LeadFlow → **Settings → Integrations** → webhook URL `http://localhost:5678/webhook/leadflow`,
   tick `lead.created` (and anything else you want), **Save webhook**, then **Send test event**.
   - LeadFlow in Docker? Use `http://n8n:5678/webhook/leadflow` instead.
3. **Required:** copy the signing secret shown once into the repo-root `.env` as
   `LEADFLOW_WEBHOOK_SECRET=…` and restart n8n (`docker compose up -d n8n`). Workflow 02 checks
   `X-LeadFlow-Signature` (`sha256=` + HMAC-SHA256 of the body) and ignores anything not signed with it,
   so nobody who finds the webhook URL can feed it fake leads. It also drops events whose signed `sentAt`
   is more than 10 minutes old and event `id`s it has already handled, so a captured request can't be
   replayed (keep the n8n server's clock in sync). Missed the secret? **Rotate secret** in Settings →
   Integrations shows a new one.

Workflow 02 only reads public websites: it refuses hosts that resolve to private or internal addresses
(localhost, Docker service names, 10.x, 192.168.x, cloud metadata) and doesn't follow redirects, because
lead websites come from public sources anyone can edit. It needs `NODE_FUNCTION_ALLOW_BUILTIN=crypto,dns`,
which `docker-compose.yml` already sets.

One webhook URL receives every event you tick; each workflow filters for the events it handles
(look at the first Code node). Add your own workflows on the same webhook — e.g. post `lead.won` to
Telegram.

### Run the lead finders from LeadFlow (Automations page)

Workflows 01, 05, 06 and 07 each have a **Run from LeadFlow** webhook (`/webhook/leadflow-run-osm`,
`-hn-hiring`, `-show-hn`, `-yc`). LeadFlow's **Automations** page shows one card per finder with its
settings (city, kind of business, radius, services, regions, limits…), prefilled with your last values,
and a **Run now** button.

1. Do the webhook setup above first: the run requests are signed with the same secret, so n8n needs
   `LEADFLOW_WEBHOOK_SECRET`.
2. **Activate** workflows 01, 05, 06 and 07 in n8n (or `n8n publish:workflow --id=<id>`, then restart n8n).
   Their weekly/monthly schedule triggers are disabled in these files, so activating only turns on the
   webhook; enable a schedule node if you also want automatic runs.
3. LeadFlow reaches n8n at `N8N_URL`: `http://n8n:5678` in Docker (set in `docker-compose.yml`),
   `http://localhost:5678` with `npm run dev` (`.env`).

The **Check LeadFlow signature** node drops unsigned or forged requests, requests over 10 minutes old and
repeated run ids. The values it passes on override the constants in **Search settings (edit me)**, which
stay the defaults for **Run now** inside n8n. n8n answers as soon as it accepts the run; the leads arrive
through `POST /leads` a few minutes later, tagged as usual.

### Workflow 03 (inbox replies)

Create an **IMAP** credential in n8n (Gmail: enable IMAP and use an *App password*; Outlook/others:
your IMAP host). Open the workflow, select the credential on the first node, and activate it. It only
reads mail — LeadFlow still never sends anything.

### Workflow 04 (bookings)

1. Pick a long random token and put it in `.env` as `BOOKING_WEBHOOK_TOKEN=…`
   (`node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`), then
   `docker compose up -d n8n`.
2. Activate the workflow, then add `http://<your-host>:5678/webhook/booking?token=<BOOKING_WEBHOOK_TOKEN>`
   as a webhook in Cal.com (event `BOOKING_CREATED`) or Calendly (`invitee.created`).

Bookings without the right `token` are ignored: once n8n is reachable from the internet, anyone could
otherwise post fake bookings and create leads. Cal.com/Calendly must be able to reach your n8n — fine on
a VPS; on your PC use a tunnel or keep using manual logging. Exposing n8n also exposes workflow 02's
webhook, which is why that one checks LeadFlow's signature.

## API reference

All requests: `Authorization: Bearer lf_…`, JSON body. Base: `{LEADFLOW_API}` (e.g.
`http://localhost:3000/api/integrations`).

| Method & path | Body / query | Result |
|---|---|---|
| `GET /ping` | — | `{ ok, user }` — token check |
| `POST /leads` | `{ leads: [ {name, company, email, phone, website, instagram, facebook, linkedin, x, tiktok, youtube, city, country, niche, source, notes, problemFound, custom:{…}, intent: ["Hiring: …"], needs: ["mobile", …]} ], onDuplicate: "merge"\|"skip"\|"create", stage: "new", tags: [], source, sequenceId }` — or `{ lead: {…} }` | counts + per-lead `status` (`created` / `merged` / `skipped` / `invalid`), `leadId`, `matchedBy`, `warnings` |
| `GET /leads` | `?email=` \| `?phone=` \| `?website=` \| `?q=` | matching leads |
| `POST /leads/{id}/audit` | `{ force?: false, lighthouse?: true }` | audit summary, hook, problems, `needs` (per-service need: service, level, reasons) and `fit` (budget, intent, signals) (takes 30–90 s) |
| `POST /leads/{id}/research` | `{ force?: false }` | AI research (uses your AI key) |
| `POST /leads/{id}/sequence` | `{ sequenceId }` | enroll in a sequence |
| `GET /sequences` | — | your sequences |
| `POST /replies` | `{ fromEmail \| leadId, body, subject?, occurredAt?, classify?: true }` | logs the reply, pauses sequences, classifies; duplicates ignored |
| `POST /meetings` | `{ email \| leadId, startsAt (ISO), durationMin?, location?, notes?, name?, createLeadIfMissing?: true }` | logs the meeting |

Leads go through the same cleanup as CSV import: emails validated, websites normalized, phones in
international format (default country from Settings), duplicates matched by email / phone / website.

## Webhook events

`lead.created`, `lead.stage_changed`, `lead.won`, `reply.received`, `reply.classified`, `task.due`,
`meeting.created`. Payload:

```json
{ "id": "cmh…", "event": "lead.created", "sentAt": "2026-10-29T09:00:00.000Z", "attempt": 1,
  "data": { "lead": { "id": "…", "name": "…", "website": "…", "url": "http://localhost:3000/leads/…" }, "source": "OpenStreetMap" } }
```

Headers: `X-LeadFlow-Event`, `X-LeadFlow-Delivery` (= `id`), and `X-LeadFlow-Signature` when a signing
secret exists (HMAC-SHA256 of the exact body).

**Delivery and retries.** Every event is stored first (`WebhookDelivery` table) and sent right away.
If n8n is down or answers with a non-2xx status, the worker retries it after 1 min, 5 min, 30 min,
2 h and 6 h. `id` stays the same across retries (deduplicate on it); `sentAt` and `attempt` are fresh on
each try. After the last attempt the event is marked failed and shown in Settings → Integrations for
7 days. Retries need the worker running.

`meeting.created` carries `lead`, `leadId`, `meetingId`, `startsAt` and `location` whether the meeting
was logged in the app or through the API.

## Finding leads — keep it legal and free

- **OpenStreetMap / Overpass** (workflow 01) is open data and free. Be polite: one query per run.
  Coverage is best in big cities; add more categories in the Search settings node.
- Other official, free-tier sources you can wire in the same way: **Google Places API** (monthly free
  usage), **Foursquare Places API**.
- Free remote job-board APIs (Remote OK, Arbeitnow, Jobicy) were tried and left out: only about a
  quarter of their companies have an identifiable own website, and those are mostly large firms or
  other dev agencies (7 usable leads from ~500 jobs).
- Don't scrape Google Maps, LinkedIn, Instagram or Facebook with bots — it breaks their terms, triggers
  CAPTCHAs and bans, and can get the account you do outreach from blocked.
- Reading a business's **own public website** for its contact email (workflow 02) is fine; keep
  outreach relevant and honour opt-outs (LeadFlow's do-not-contact list does this for you).
