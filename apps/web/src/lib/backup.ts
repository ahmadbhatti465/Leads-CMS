import { spawn, spawnSync } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { backupKey, encryptStream } from "./backup-crypto";

const PREFIX = "leadflow-";
const isBackupFile = (f: string) => f.startsWith(PREFIX) && (f.endsWith(".sql.gz") || f.endsWith(".sql.gz.enc"));

/** Repo root: npm scripts run from apps/web; in Docker the cwd is already the root. */
function repoRoot() {
  return process.cwd().replace(/[\\/]apps[\\/]web$/, "");
}

export function backupDir() {
  const dir = process.env.BACKUP_DIR || "./backups";
  return path.isAbsolute(dir) ? dir : path.resolve(repoRoot(), dir);
}

function hasPgDump() {
  return spawnSync("pg_dump", ["--version"], { stdio: "ignore" }).status === 0;
}

/**
 * Daily Postgres backup: pg_dump → gzip → BACKUP_DIR/leadflow-YYYY-MM-DD-HHmm.sql.gz, keeping the newest
 * BACKUP_KEEP files (default 14). Uses a local pg_dump if installed, otherwise the one inside the
 * postgres Docker container (works out of the box on Windows + Docker Desktop).
 * With BACKUP_ENCRYPTION_KEY set, the file is encrypted (…sql.gz.enc; see lib/backup-crypto.ts).
 */
export async function runBackup(): Promise<{ file: string; bytes: number; removed: string[] }> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const dir = backupDir();
  // Dumps hold every lead's contact details: keep them readable by this user only (no effect on Windows).
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const key = backupKey(); // validate before running pg_dump
  const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 16);
  const file = path.join(dir, `${PREFIX}${stamp}.sql.gz${key ? ".enc" : ""}`);

  const db = new URL(url.split("?")[0]);
  const args = ["--no-owner", "--no-privileges", "--clean", "--if-exists"];
  // The password goes through PGPASSWORD, not the command line, so it never shows up in `ps`.
  const child = hasPgDump()
    ? spawn(
        "pg_dump",
        [
          ...args,
          "-h", db.hostname,
          "-p", db.port || "5432",
          "-U", decodeURIComponent(db.username),
          decodeURIComponent(db.pathname.slice(1)),
        ],
        { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PGPASSWORD: decodeURIComponent(db.password) } },
      )
    : spawn(
        "docker",
        ["compose", "exec", "-T", "postgres", "pg_dump", ...args, "-U", decodeURIComponent(db.username), decodeURIComponent(db.pathname.slice(1))],
        { stdio: ["ignore", "pipe", "pipe"], cwd: repoRoot() },
      );

  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  const exited = new Promise<number>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => resolve(code ?? 1));
  });
  // Write to a temp name and rename only after pg_dump succeeded, so a failed run never leaves a
  // half-written file that counts towards BACKUP_KEEP and pushes out a good backup.
  const tmp = `${file}.tmp`;
  const out = createWriteStream(tmp, { mode: 0o600 });
  const written = key ? pipeline(child.stdout, createGzip(), encryptStream(key), out) : pipeline(child.stdout, createGzip(), out);
  const [piped, exit] = await Promise.allSettled([written, exited]);
  const code = exit.status === "fulfilled" ? exit.value : 1;
  if (piped.status === "rejected" || code !== 0) {
    await rm(tmp, { force: true });
    if (exit.status === "rejected") throw new Error(`pg_dump couldn't start: ${exit.reason instanceof Error ? exit.reason.message : exit.reason}`);
    if (code !== 0) throw new Error(`pg_dump failed: ${stderr.trim().split("\n").pop() ?? code}`);
    throw piped.status === "rejected" ? piped.reason : new Error("Backup failed");
  }
  await rename(tmp, file);

  const keep = Math.max(1, Number(process.env.BACKUP_KEEP ?? 14));
  const all = (await readdir(dir)).filter(isBackupFile).sort().reverse();
  const removed = all.slice(keep);
  for (const f of removed) await rm(path.join(dir, f), { force: true });
  return { file, bytes: (await stat(file)).size, removed };
}

export async function listBackups() {
  const dir = backupDir();
  try {
    const files = (await readdir(dir)).filter(isBackupFile).sort().reverse();
    return Promise.all(files.map(async (f) => ({ name: f, bytes: (await stat(path.join(dir, f))).size })));
  } catch {
    return [];
  }
}
