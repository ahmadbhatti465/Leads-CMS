# LeadFlow

A simple, self-hosted client book: upload your leads, keep every client's details in one place, and log
every conversation with them, so you can always look back at what was said.

- **It never sends anything.** You talk to clients in your own email, WhatsApp, DMs or calls, then log
  (or paste) the conversation on the client's page.
- **Free and self-hosted.** No AI, no paid services, no notifications, no background jobs. One web app
  and a MongoDB database.

---

## What's inside

| Area | Features |
|---|---|
| Leads | CSV/XLSX import with column mapping & presets, validation (email, URL, phone), duplicate detection (email/phone/domain → skip / merge / create), error CSV, searchable table with filters and bulk actions, tags, custom fields, CSV export |
| Client page | Contact details & socials, notes, the **conversation timeline** (emails, replies, calls, DMs, Looms, meetings, notes — press **L** to log), stage, follow-up date, deal value |
| Pipeline | Kanban board to drag clients between stages (New → Contacted → … → Won / Lost) |
| Your data | "Back up now" (`mongodump`, keeps 14), "Export all data" (JSON), do-not-contact list |

**Stack:** Next.js 16 (App Router, TypeScript, Tailwind, shadcn-style UI on Radix), Auth.js, Prisma 6 +
MongoDB 8. No Docker: everything runs from the terminal.

```
apps/web       Next.js app
packages/db    Prisma schema (MongoDB), seed, shared client
scripts/       mongo.mjs (local replica set without admin rights), with-env.mjs, decrypt-backup.mjs
```

Docs: [PLAN.md](PLAN.md) — architecture, schema, checklist and **current status / open items** ·
[WORKING.md](WORKING.md) — how everything works end to end ·
[CLAUDE.md](CLAUDE.md) — guide for coding on this repo (humans and AI assistants).

---

## Requirements

- **Node.js 22+**
- **MongoDB 8** (free Community Server), **run as a replica set** — see below
- **MongoDB Database Tools** (`mongodump`, for backups); **MongoDB Shell** (`mongosh`) is handy

On Windows all of it installs with winget (an admin prompt appears for some):

```powershell
winget install MongoDB.Server MongoDB.Shell MongoDB.DatabaseTools
```

### Turn MongoDB into a replica set (one time)

Prisma needs transactions, and MongoDB only offers them on a replica set — a single server works fine.

1. Open `C:\Program Files\MongoDB\Server\<version>\bin\mongod.cfg` as administrator and add at the end:

   ```yaml
   replication:
     replSetName: rs0
   ```

2. Restart MongoDB (admin PowerShell): `Restart-Service MongoDB`
3. Initiate the set once:

   ```powershell
   mongosh --eval "rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: '127.0.0.1:27017' }] })"
   ```

On Linux/macOS: start `mongod --replSet rs0` (or add the same `replication` block to `/etc/mongod.conf`)
and run the same `rs.initiate(...)`.

**No admin rights?** Run `npm run mongo` instead (after `npm install`). It starts a separate, user-owned
`mongod` as replica set `rs0` on port **27018**, with its data in `.mongo-data/` (gitignored), and initiates
the set the first time. Then set
`DATABASE_URL=mongodb://127.0.0.1:27018/leadflow?replicaSet=rs0&directConnection=true`.
`npm run start:all` runs `npm run mongo` first, so after a reboot it starts again on its own. In Compass, connect to
`mongodb://localhost:27018/?directConnection=true`.

## Install

```powershell
git clone <your repo> leadflow; cd leadflow
copy .env.example .env               # Linux/macOS: cp .env.example .env — then fill it in (table below)
npm install                          # if npm asks to approve install scripts: npm install-scripts approve <pkg>
npm run db:push                      # create the collections and indexes
npm run db:seed                      # optional: owner account + 20 sample leads (uses SEED_OWNER_* from .env)
```

Fill in `.env`:

| Variable | How to generate |
|---|---|
| `DATABASE_URL` | `mongodb://127.0.0.1:27017/leadflow?replicaSet=rs0&directConnection=true` (the default) |
| `AUTH_SECRET` | `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `BACKUP_ENCRYPTION_KEY` | optional, recommended: same command as `AUTH_SECRET`; encrypts backups — keep a copy elsewhere |

## Run

```powershell
npm run start:all     # MongoDB on :27018 (see above) + web app → http://localhost:3000
npm run dev           # web app only, if your MongoDB is already running (e.g. the Windows service)
```

Open <http://localhost:3000> and create your owner account (or sign in with the seeded one).

For everyday use without dev reloads: `npm run build` once (and after every update), then
`npm run start:prod`.

> Use `127.0.0.1` (not `localhost`) in `DATABASE_URL` on Windows — `localhost` tries IPv6 first and can stall.

**If you open the app from other devices:**
- Set `SETUP_TOKEN` before the first start: `/setup` (creating the owner account) then asks for it, so
  nobody else can claim the account first. Or create the owner with `npm run db:seed` instead.
- After 5 wrong passwords for an account from one IP (or 20 from one IP in total), that IP has to wait
  15 minutes. Someone who knows your email can't lock *you* out — only their own address.
- Change your password in **Settings → Profile → Password**. This signs out every other device.
- Keep MongoDB on `127.0.0.1` (the default `bindIp`): it has no password out of the box.

---

## Using it

1. **Leads → Import** — upload your CSV/XLSX (or **Add lead** for one client).
2. Open a client and press **L** (or the log buttons) to record what happened: an email you sent, their
   reply (paste it in), a call and its outcome, a DM, a meeting, or a plain note. Everything lands on
   that client's **timeline**, newest first.
3. Set a **follow-up date** on the client page; filter the leads table by follow-up **Due today** or
   **Overdue** to see who to contact.
4. **Settings → Region** — your timezone (for dates) and default country (for phone numbers without a
   country code).

---

## Backups & your data

- **Settings → Backup & export → Back up now** runs `mongodump` into `./backups` (`BACKUP_DIR`), keeping
  the newest 14 (`BACKUP_KEEP`). It finds `mongodump` on PATH, in the default Windows install folder, or
  in `MONGO_TOOLS_DIR`. Nothing runs on a schedule — click it regularly.
- Backups hold every lead's contact details. Set `BACKUP_ENCRYPTION_KEY` (32 random bytes, base64) and
  they're written encrypted (AES-256-GCM) as `….archive.gz.enc`. **Keep a copy of that key somewhere other
  than the server** — without it the backups can't be restored. Without the key they're plain `.archive.gz`,
  readable by the owner only (on Linux).
- Copy the `backups` folder to another drive or a cloud folder now and then.
- **Restore** a backup (replaces current data; stop the app first):

  ```powershell
  # encrypted backups: decrypt first (reads BACKUP_ENCRYPTION_KEY from the environment or .env)
  node scripts/decrypt-backup.mjs backups/leadflow-YYYY-MM-DD-HH-MM.archive.gz.enc
  mongorestore --uri "mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true" --archive=backups/leadflow-YYYY-MM-DD-HH-MM.archive.gz --gzip --drop
  ```

- **Export all data** (Settings → Backup & export) downloads everything as JSON (never includes passwords).

## Development

```bash
npm run lint            # ESLint
npm run typecheck       # TypeScript (web + db)
npm test                # Vitest (web)
npm run db:studio       # browse the database
```

Changing the schema: edit `packages/db/prisma/schema.prisma`, then `npm run db:push`. MongoDB has no
migrations: `db push` creates new indexes and regenerates the client, then `prisma/normalize.ts` stores
`null` in new optional fields of existing documents.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Port 3000 already in use | Stop the other program |
| "Transactions are not supported" / "needs to perform transactions" | MongoDB isn't a replica set yet — see *Turn MongoDB into a replica set* (or use `npm run mongo`) |
| "mongodump couldn't start" | Install MongoDB Database Tools, or set `MONGO_TOOLS_DIR` to the folder with `mongodump` |
