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

**Stack:** Next.js 16 (App Router, TypeScript, Tailwind, shadcn-style UI on Radix), Auth.js, MongoDB 8
through the official `mongodb` Node.js driver. Runs from the terminal or as Docker containers
(`docker compose up -d --build`).

```
apps/web       Next.js app
packages/db    MongoDB access: document types, collections, indexes, seed
scripts/       with-env.mjs (loads .env), decrypt-backup.mjs, docker-entrypoint.sh
Dockerfile     web image (Next.js build + mongodump)
docker-compose.yml  web + MongoDB 8, volumes for data and backups
```

Docs: [PLAN.md](PLAN.md) — architecture, schema, checklist and **current status / open items** ·
[WORKING.md](WORKING.md) — how everything works end to end ·
[CLAUDE.md](CLAUDE.md) — guide for coding on this repo (humans and AI assistants).

---

## Requirements

- **Node.js 22+**
- **MongoDB 8** (free Community Server) running as a normal service — no replica set or other setup
- **MongoDB Database Tools** (`mongodump`, for backups); **MongoDB Compass** or **Shell** are handy

On Windows all of it installs with winget (an admin prompt appears for some):

```powershell
winget install MongoDB.Server MongoDB.Shell MongoDB.DatabaseTools
```

With Docker you only need Docker Desktop / Docker Engine (Compose v2); MongoDB runs in a container.

## Install

```powershell
git clone <your repo> leadflow; cd leadflow
copy .env.example .env               # Linux/macOS: cp .env.example .env — then fill it in (table below)
npm install                          # if npm asks to approve install scripts: npm install-scripts approve <pkg>
npm run db:setup                     # create the indexes (also run by start:all)
npm run db:seed                      # optional: owner account + 20 sample leads (uses SEED_OWNER_* from .env)
npm run db:reset-password -- you@example.com "new password"   # locked out? set a new password
```

Fill in `.env`:

| Variable | How to generate |
|---|---|
| `DATABASE_URL` | `mongodb://127.0.0.1:27017/leadflow` (the default: your local MongoDB, database `leadflow`) |
| `AUTH_SECRET` | `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `BACKUP_ENCRYPTION_KEY` | optional, recommended: same command as `AUTH_SECRET`; encrypts backups — keep a copy elsewhere |

## Run

```powershell
npm run start:all     # checks the database indexes, then starts the web app → http://localhost:3000
npm run dev           # web app only
```

Open <http://localhost:3000> and create your owner account (or sign in with the seeded one).

In MongoDB Compass, connect to `mongodb://localhost:27017/` and open the `leadflow` database to see your data.

For everyday use without dev reloads: `npm run build` once (and after every update), then
`npm run start:prod`.

> Use `127.0.0.1` (not `localhost`) in `DATABASE_URL` on Windows — `localhost` tries IPv6 first and can stall.

### Run with Docker (optional)

Needs Docker Engine / Docker Desktop with Compose v2. The stack is two containers: `web` (the app)
and `mongo` (MongoDB 8, not published on the host). Data and backups live in named volumes, so
`docker compose down` keeps everything.

1. In the root `.env`, set `AUTH_SECRET` (same command as above) and add a URL-safe MongoDB password:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
   ```
   Put it in `.env` as `MONGO_ROOT_PASSWORD=...` (optionally change `MONGO_ROOT_USERNAME`, `WEB_PORT`).
   Compose builds the container's `DATABASE_URL` itself (`mongo:27017/leadflow`); the `DATABASE_URL`
   above stays for non-Docker runs.
2. Build and start:
   ```powershell
   npm run docker:up        # docker compose up -d --build
   docker compose logs -f web
   ```
   Open <http://localhost:3000>. On startup the container waits for MongoDB and applies the indexes
   (`db:setup`), then starts the production server. First run: create the owner on `/setup`
   (`SETUP_TOKEN` applies if set in `.env`).
3. Optional sample data (owner + 20 leads) — set `SEED_OWNER_PASSWORD` (12+ chars, not the example
   value) in `.env` first:
   ```powershell
   npm run docker:seed      # docker compose run --rm web seed
   ```
4. Everyday commands:
   ```powershell
   npm run docker:down      # stop the containers (volumes and data stay)
   docker compose up -d     # start again
   docker compose build --no-cache web && docker compose up -d   # rebuild after updating the code
   ```
   Logs: `npm run docker:logs`. Backups: **Settings → Backup & export → Back up now** writes
   `leadflow-*.archive.gz(.enc)` into the `backups` volume (`/app/backups`); `mongodump` is bundled in
   the image. Copy them out with `docker compose cp web:/app/backups ./backups-copy`. The `web` image
   also contains `scripts/decrypt-backup.mjs` if you set `BACKUP_ENCRYPTION_KEY`.
5. Put it behind HTTPS on a server: point a reverse proxy (Caddy, nginx, Traefik) at
   `http://127.0.0.1:${WEB_PORT}` and set `AUTH_URL=https://your-domain` and a strong `SETUP_TOKEN`
   in `.env`. Keep a single `web` container — the login rate limiter is in memory. If the proxy adds
   one `X-Forwarded-For` entry, leave `TRUSTED_PROXY_HOPS=1`. Ensure the proxy allows request bodies
   larger than 4 MB (lead imports).

### Deploy to Vercel with Docker

Vercel runs a single root container image as a stateless Function (Container Runtime, beta).
`Dockerfile.vercel` is picked up automatically instead of the Next.js builder; `docker-compose.yml`
and the `mongo` service are **not** used on Vercel.

1. Create a free MongoDB Atlas cluster + database user and copy the connection string for the
   `leadflow` database, e.g.
   `mongodb+srv://user:pass@cluster.mongodb.net/leadflow?retryWrites=true&w=majority`.
   In Atlas → Network Access, allow Vercel (`0.0.0.0/0` with a strong password is the simplest).
2. Push the repo to GitHub/GitLab/Bitbucket and import it in Vercel with **Root Directory** = repo
   root. Vercel detects `Dockerfile.vercel` and selects the Container runtime.
3. Add these Environment Variables for Production (Project → Settings → Environment Variables):

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | your Atlas URI above |
   | `AUTH_SECRET` | 32+ random bytes, base64 (same command as above) |
   | `AUTH_URL` | `https://<your-production-domain>` |
   | `AUTH_TRUST_HOST` | `true` |
   | `SETUP_TOKEN` | a long random string (protects `/setup`) |
   | `PORT` | `3000` (tells Vercel which port the container listens on) |

   Do not set `MONGO_ROOT_*`, `WEB_PORT`, or `BACKUP_*`.
4. Deploy, open the URL and create the owner on `/setup` (enter `SETUP_TOKEN`). Or seed from your
   machine against Atlas — real environment variables override `.env`, and in production shells use a
   12+ character `SEED_OWNER_PASSWORD`:
   ```powershell
   $env:DATABASE_URL = "mongodb+srv://..."; $env:SEED_OWNER_EMAIL = "you@example.com"
   $env:SEED_OWNER_PASSWORD = "a-long-password-12-plus"; npm run db:seed
   ```
5. Things to know on Vercel: instances scale to zero after 5 minutes idle (the next request
   cold-starts the container and re-runs `db:setup`, a few seconds); request and response bodies are
   capped at 4.5 MB; and **"Back up now" is disabled** (its filesystem is temporary) — use MongoDB
   Atlas backups/snapshots or **Export all data**. Keep one container instance in mind for the login
   rate limiter, which is in memory.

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
  in `MONGO_TOOLS_DIR`. Nothing runs on a schedule — click it regularly. On Vercel this button is
  disabled (`Dockerfile.vercel` leaves out `mongodump` and Vercel's filesystem is temporary); use Atlas
  backups/snapshots or **Export all data** there.
- Backups hold every lead's contact details. Set `BACKUP_ENCRYPTION_KEY` (32 random bytes, base64) and
  they're written encrypted (AES-256-GCM) as `….archive.gz.enc`. **Keep a copy of that key somewhere other
  than the server** — without it the backups can't be restored. Without the key they're plain `.archive.gz`,
  readable by the owner only (on Linux).
- Copy the `backups` folder to another drive or a cloud folder now and then.
- **Restore** a backup (replaces current data; stop the app first):

  ```powershell
  # encrypted backups: decrypt first (reads BACKUP_ENCRYPTION_KEY from the environment or .env)
  node scripts/decrypt-backup.mjs backups/leadflow-YYYY-MM-DD-HH-MM.archive.gz.enc
  mongorestore --uri "mongodb://127.0.0.1:27017/" --archive=backups/leadflow-YYYY-MM-DD-HH-MM.archive.gz --gzip --drop
  ```

- **Export all data** (Settings → Backup & export) downloads everything as JSON (never includes passwords).

## Development

```bash
npm run lint            # ESLint
npm run typecheck       # TypeScript (web + db)
npm test                # Vitest (web)
```

The document shapes live in `packages/db/src/types.ts` and the indexes in `ensureIndexes()`
(`packages/db/src/index.ts`); `npm run db:setup` applies new indexes. MongoDB needs no migrations.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Port 3000 already in use | Stop the other program |
| "connect ECONNREFUSED 127.0.0.1:27017" | MongoDB isn't running: start the **MongoDB** service (`services.msc`) |
| "mongodump couldn't start" | Install MongoDB Database Tools, or set `MONGO_TOOLS_DIR` to the folder with `mongodump` |
