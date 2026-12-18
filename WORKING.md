# How LeadFlow Works — End to End

This document explains how every part of LeadFlow works together: what runs where, how data
moves, and what happens behind each button. For setup instructions see [README.md](README.md);
for the plan, schema, checklist and current status / open items see [PLAN.md](PLAN.md);
for coding conventions and environment gotchas see [CLAUDE.md](CLAUDE.md).

---

## 1. The big picture

LeadFlow is a simple client book. You upload your leads, keep each client's details in one place, and
log every conversation with them on that client's timeline, so you can always look back at what was
said and agreed. Two rules shape everything:

1. **LeadFlow never sends anything.** You talk to clients in your own email, WhatsApp, DMs or calls,
   then log (or paste) the conversation on the client's page.
2. **Everything is free and self-hosted.** No AI, no paid services, no notifications. The app and its
   database run on your machine — from the terminal, or as two Docker containers
   (`docker compose up -d --build`: `web` + `mongo`).

### The running pieces

```
 Browser (you)
    │  http://localhost:3000
    ▼
 ┌─────────────────────────────┐  driver    ┌─────────────────────────────┐
 │ WEB APP  (apps/web)         │ ─────────▶ │ MONGODB 8 (plain server)    │
 │ Next.js 16 · Auth.js        │            │ all app data, locks         │
 │ pages, server actions,      │            └─────────────────────────────┘
 │ API routes                  │
 └─────────────────────────────┘
```

| Piece | Code | Started by | Port |
|---|---|---|---|
| Web app | `apps/web/src` | `npm run dev` (or the `web` container) | 3000 |
| MongoDB | `packages/db` | the MongoDB service (or the `mongo` container) | 27017 |

`npm run start:all` runs `npm run db:setup` (creates any missing indexes) and then `next dev`.

There is no background process: nothing runs on a timer. Backups run when you click **Back up now**.
The AI service, worker, notifications, tasks, templates, lead scoring and analytics were removed on
2026-11-17/18 (PLAN.md, Phases 14–16).

---

## 2. Repository map

```
Leads-CMS/
├── apps/
│   └── web/                         Next.js app
│       ├── src/app/(auth)/          login & first-run setup pages
│       ├── src/app/(app)/           every signed-in page (Leads, Pipeline, Settings)
│       │   ├── page.tsx             redirects to /leads (the home page)
│       │   ├── leads/               list, import wizard, client page, server actions
│       │   ├── pipeline/            Kanban board
│       │   └── settings/            account (password), region, stages, tags, custom fields,
│       │                            do-not-contact, backups
│       ├── src/app/api/             route handlers: auth, exports
│       ├── src/lib/                 all business logic (see §7)
│       └── src/components/          UI (shadcn-style on Radix), lead form, timeline, quick-log
├── packages/db/                     MongoDB access: types, collections, indexes, seed (scripts/)
├── scripts/                         with-env.mjs (loads .env),
│                                    decrypt-backup.mjs
└── backups/                         mongodump archives
```

---

## 3. Configuration and startup

- **One `.env` file at the repo root** is shared by everything. The web app loads it through
  `scripts/with-env.mjs`, which reads `.env` (if it exists) and then starts Next.js (or a db script).
- **Hosting:** self-hosted (terminal or `docker compose`) or Vercel with `Dockerfile.vercel`. On Vercel
  (`VERCEL=1`) backups are disabled because the filesystem is temporary; see README for the env vars.
- **Important variables:** `DATABASE_URL`, `AUTH_SECRET`, `BACKUP_DIR` / `BACKUP_KEEP` /
  `BACKUP_ENCRYPTION_KEY`. Every variable is documented in
  `.env.example`.
- **Database:** a plain MongoDB server, used through the official `mongodb` Node.js driver
  (`packages/db/src/index.ts`) — no ORM, no replica set, no transactions. `db()` opens one shared
  client on first use (so builds and imports work without a database); `col.leads()`,
  `col.interactions()`… are typed collections whose names match the documents already stored
  (`Lead`, `Interaction`, …). Document shapes are in `packages/db/src/types.ts`.
- **Ids** are strings in `_id` (`newId()`, 25 characters, like the ids already stored); foreign keys are
  plain strings. Pages and components use `id` (`withId()` maps it).
- **Indexes** are created by `ensureIndexes()` (`npm run db:setup`, also run by `npm run start:all`):
  unique ones keep a user's email, stage keys, tag names, custom-field keys, a lead's social platform
  and lead–tag links unique; the rest speed up the lead list and timeline. There are no migrations.
- **Without transactions** every change is a single atomic write, or a short sequence whose
  half-finished state is harmless (e.g. a lead is inserted before its timeline note). Where two
  requests could race, the write itself decides: a stage change only logs a timeline entry if it
  actually moved the lead, a duplicate tag link is rejected by its unique index, and first-run setup
  inserts a one-time `Lock` document that only one request can create.
- **Empty values** are stored as `null` (`newLead()` / `newInteraction()` fill every field), and
  `{ field: null }` also matches documents that don't have the field.

---

## 4. Signing in and security

**First run.** If no user exists, `/login` redirects to `/setup`. Setup creates the owner
account (bcrypt-hashed password), default settings and the 8 default pipeline stages, then signs
you in. `/setup` disables itself once an owner exists; it first inserts a one-time `Lock` document
(only one request can) and re-checks, so two simultaneous setups can't both create an owner. If
`SETUP_TOKEN` is set, `/setup` asks for it (compared in constant time) — use it on a public server so
nobody else can claim the owner account first. (Alternatively `npm run db:seed` creates the owner from
`SEED_OWNER_*` plus 20 sample leads.)

**Login.** Auth.js (next-auth v5) with an email + password credentials provider
(`apps/web/src/auth.ts`). Sessions are signed JWT cookies. Wrong passwords take the same time as
unknown emails, so the login can't be used to discover which emails exist. Failed logins are
counted in memory (`src/lib/rate-limit.ts`): 5 per account *from one IP*, or 20 from one IP in total,
within 15 minutes; then that IP is refused with *"Too many failed attempts"* until the window ends.
Counting per account + IP means a stranger who knows the owner's email can only lock out their own
address, never the owner; a correct password clears that pair's counter. The client IP is the
`X-Forwarded-For` entry added by the last trusted proxy (`TRUSTED_PROXY_HOPS`, default 1);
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
  `userId` — a lead can only be touched by its owner.
- Server Actions are public endpoints that accept any JSON-like value, so every id argument is checked
  to be a plain string (`isId` / `idSchema` in `src/lib/ids.ts`) before it reaches a query — an object
  would act as a MongoDB operator. Custom values are kept only for the user's defined custom fields.
- Server Actions get Next.js's built-in CSRF protection (Origin must match Host). API route
  handlers that change data use the same check (`src/lib/http.ts`).
- Links that come from outside data (imports, pasted text) are rendered only if they are `http(s)`
  (`src/lib/safe-href.ts`); URL fields in forms accept only `http(s)` too.
- API errors return only messages written for users (`PublicError` in `src/lib/errors.ts`); anything
  else is logged and replaced with a generic message.
- Headers: a Content-Security-Policy (same-origin only, no plugins, no framing; `next.config.ts`),
  `X-Frame-Options: DENY`, `nosniff`.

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

### 5.2 Leads table, Kanban, client page

- **Leads table** (`leads/page.tsx`, `leads-table.tsx`) is the home page. Search (name, company, email,
  phone, website, niche), filters (stage, tag, niche, country, last contacted, follow-up due) and sorting
  run on the server (`src/lib/leads/query.ts`), driven by the URL (`?stage=…&followUp=overdue`), so
  filtered views are bookmarkable. Bulk actions: change stage, tag/untag, export CSV, delete (soft
  delete — `deletedAt` is set, history is kept).
- **Pipeline (Kanban)** (`pipeline/kanban-board.tsx`): dnd-kit drag-and-drop. Dropping a card
  calls `moveLead()`, which changes the stage and stores a fractional `stageOrder` (midpoint
  between the neighbouring cards) so ordering never needs renumbering. Every stage change writes
  a `STAGE_CHANGE` entry on the lead's timeline.
- **Client page** (`leads/[id]/page.tsx`): contact details (copy, call, WhatsApp link), socials,
  problem found / notes, upcoming meetings, tags, follow-up date, deal value, custom fields, and tabs
  Overview · Timeline.

### 5.3 The conversation timeline and quick-log

Everything that happens with a client is an **Interaction** row: emails sent, replies, calls, DMs,
Looms, meetings, notes and stage changes. Each has a type, direction (IN / OUT / NONE), subject, text,
outcome, link and date. The timeline shows them newest first; entries can be deleted.

**Quick-log** buttons (or press **L**) open a dialog to record something that happened outside
LeadFlow — paste the email or WhatsApp message, note the call outcome, and so on. Automatic side
effects (`leads/actions.ts → logInteraction`):

| You log | LeadFlow also |
|---|---|
| Email / call / DM / Loom sent | updates "last contacted", moves the lead to **Contacted** (only forward) |
| Reply pasted (IN) | moves to **Replied** |
| Call outcome "Meeting booked" or a meeting | moves to **Call Booked**; a meeting also creates a `Meeting` row |
| A follow-up date in the dialog | sets the lead's next follow-up date |

---

## 6. Safety lists and your data

- **Do-not-contact** (Settings): paste emails, whole domains or phone numbers; matching leads are
  listed (`src/lib/dnc.ts`). A matching lead shows a red warning on its page and in the log dialog.
- **Meetings**: the "link or location" field is free text. A http(s) link becomes the timeline entry's
  link ("Join" on the lead page); anything else ("Office") is stored as `meta.location` and shown in the
  entry's title.
- **Backups** (Settings → Backup & export → **Back up now**): `mongodump --archive --gzip` of the whole
  database (`mongoTool()` finds `mongodump` on PATH, in `MONGO_TOOLS_DIR` or the default Windows
  install folder), newest 14 kept. Nothing runs on a schedule. The connection string reaches
  `mongodump` through a temporary owner-only config file, never the command line, and dumps are
  written with owner-only permissions (`0600`, folder `0700`; no effect on Windows). A dump is written
  to `….tmp` and renamed only when `mongodump` succeeded. With `BACKUP_ENCRYPTION_KEY` set, the archive
  is encrypted with AES-256-GCM (`src/lib/backup-crypto.ts`; file `….archive.gz.enc` = `LFBK1` + IV +
  ciphertext + tag) and `node scripts/decrypt-backup.mjs <file>` turns it back into a `.archive.gz`
  (refusing a wrong key or a modified file). Restore with
  `mongorestore --uri "<DATABASE_URL without the db name>" --archive=<file>.archive.gz --gzip --drop`.
- **Export all data** (`/api/export-all`): everything as one JSON file — never includes password
  hashes. Leads alone can be exported as CSV.

---

## 7. Where the logic lives (`apps/web/src/lib`)

| File | Responsibility |
|---|---|
| `session.ts`, `settings.ts` | current user, settings loading (timezone, default country) |
| `time.ts` | timezone conversion and formatting |
| `leads/fields.ts`, `normalize.ts`, `import.ts`, `parse-file.ts` | import mapping, validation, duplicates, merge, CSV |
| `leads/query.ts`, `service.ts`, `export.ts`, `schemas.ts` | list filters, stage changes, timeline writes, exports, form validation |
| `dnc.ts` | do-not-contact matching |
| `backup.ts`, `backup-crypto.ts` | backups |
| `leads/relations.ts` | bulk loading of stages, tags and social links for a list of leads |
| `rate-limit.ts`, `http.ts`, `safe-href.ts`, `errors.ts` | login throttling, same-origin checks, safe links, user-facing errors |

---

## 8. The database at a glance

MongoDB database `leadflow`, document shapes in `packages/db/src/types.ts` (one collection per
type). Every user-owned collection carries `userId`, and almost every one has `createdAt` / `updatedAt`.

| Group | Collections |
|---|---|
| Account | `User`, `Settings` (timezone, default country) |
| Leads | `Lead` (soft delete, custom values), `LeadSocial`, `Tag`, `LeadTag`, `CustomField`, `PipelineStage` |
| Conversations | `Interaction` (the timeline), `Meeting`, `Deal` |
| Safety & ops | `DoNotContact`, `ImportJob`, `ImportMappingPreset`, `Lock` |

---

## 9. One client, start to finish

1. **Import** a CSV → "Fresh Bites Cafe" is created, phone normalized, Instagram link saved, tagged "hot".
2. You email them from Gmail, then press **L** on their page → **Email sent**, paste what you wrote, set
   a follow-up date in 3 days. The lead moves to Contacted.
3. Three days later the leads table's **Follow-up: Due today** filter lists them; you follow up and log it.
4. The owner replies on WhatsApp "Busy until Eid, ask me later" → **Paste reply** → the lead moves to
   Replied; you set a follow-up date 45 days out and add a note.
5. You reconnect, book a call (**Meeting** → Call Booked), win the deal (stage **Won**, deal value).
   Months later, the timeline still shows every message.
6. Click **Back up now** now and then.

---

## 10. Running, testing

| Task | Command |
|---|---|
| Database | the MongoDB Windows service on :27017 (nothing to configure) |
| Everything (dev) | `npm run start:all` (`db:setup` + `next dev`) |
| Web only | `npm run dev` |
| Production build | `npm run build`, then `npm run start:prod` |
| Indexes / seed | `npm run db:setup` · `npm run db:seed` |
| Checks | `npm run lint` · `npm run typecheck` · `npm test` (Vitest) |
