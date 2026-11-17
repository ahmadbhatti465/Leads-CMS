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
   database run on your machine, started from the terminal (no Docker).

### The running pieces

```
 Browser (you)
    │  http://localhost:3000
    ▼
 ┌─────────────────────────────┐   Prisma   ┌─────────────────────────────┐
 │ WEB APP  (apps/web)         │ ─────────▶ │ MONGODB 8 (replica set rs0) │
 │ Next.js 16 · Auth.js        │            │ all app data, locks         │
 │ pages, server actions,      │            └─────────────────────────────┘
 │ API routes                  │
 └─────────────────────────────┘
```

| Piece | Code | Started by | Port |
|---|---|---|---|
| Web app | `apps/web/src` | `npm run dev` | 3000 |
| MongoDB | `packages/db/prisma` | the MongoDB Windows service (`mongod --replSet rs0`), or `npm run mongo` | 27017 (service) / 27018 (`npm run mongo`) |

`npm run start:all` runs `scripts/mongo.mjs` (starts the user-owned MongoDB on :27018 if it isn't
running and initiates the replica set the first time) and then `next dev`.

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
├── packages/db/                     Prisma schema (MongoDB), seed, normalize.ts, shared client
├── scripts/                         mongo.mjs (local replica set), with-env.mjs (loads .env),
│                                    decrypt-backup.mjs
└── backups/                         mongodump archives
```

---

## 3. Configuration and startup

- **One `.env` file at the repo root** is shared by everything. The web app loads it through
  `scripts/with-env.mjs`, which reads `.env` (if it exists) and then starts Next.js; Prisma loads it
  in `packages/db/prisma.config.ts`.
- **Important variables:** `DATABASE_URL`, `AUTH_SECRET`, `BACKUP_DIR` / `BACKUP_KEEP` /
  `BACKUP_ENCRYPTION_KEY`. Every variable is documented in
  `.env.example`.
- **Database:** MongoDB through Prisma 6's MongoDB connector. MongoDB must run as a replica set
  (`rs0`, even with one server) because Prisma uses transactions. The schema lives in
  `packages/db/prisma/schema.prisma`; there are no migrations: `npm run db:push` creates collections
  and indexes, regenerates the client and runs `prisma/normalize.ts`. Ids are cuid strings stored as
  `_id`.
- **Prisma client** (`packages/db/src/index.ts`) is created lazily on first use, so builds and
  imports work without a database. It carries one extension (`src/nulls.ts`): on MongoDB, Prisma
  leaves unset optional fields out of a document, but its `{ field: null }` filter only matches a
  stored null, so queries like `deletedAt: null` would miss new documents. Every create therefore
  writes null for optional fields it doesn't set (nested creates included), and `normalize.ts`
  backfills documents that predate a new field.
- **MongoDB stand-ins** for Postgres features: "skip duplicates" inserts filter existing rows first;
  per-key locks use the `Lock` collection (`src/lib/lock.ts`).

---

## 4. Signing in and security

**First run.** If no user exists, `/login` redirects to `/setup`. Setup creates the owner
account (bcrypt-hashed password), default settings and the 8 default pipeline stages, then signs
you in. `/setup` disables itself once an owner exists; the account is created under a lock
(`lockedTransaction` + `takeLock`, `src/lib/lock.ts`) with a re-check, so two simultaneous setups can't both create an owner. If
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
  listed (`src/lib/dnc.ts`).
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
| `lock.ts` | MongoDB locks |
| `rate-limit.ts`, `http.ts`, `safe-href.ts`, `errors.ts` | login throttling, same-origin checks, safe links, user-facing errors |

---

## 8. The database at a glance

MongoDB database `leadflow`, defined in `packages/db/prisma/schema.prisma` (one collection per
model). Every user-owned collection carries `userId`, and almost every one has `createdAt` / `updatedAt`.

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
| Database | MongoDB service (replica set `rs0`; one-time setup in README), or `npm run mongo` (:27018) |
| Everything (dev) | `npm run start:all` (`mongo.mjs` + `next dev`) |
| Web only | `npm run dev` |
| Production build | `npm run build`, then `npm run start:prod` |
| Schema / seed | `npm run db:push` · `npm run db:seed` |
| Checks | `npm run lint` · `npm run typecheck` · `npm test` (Vitest) |
