import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { backupKey, encryptStream } from "./backup-crypto";

const PREFIX = "leadflow-";
const isBackupFile = (f: string) => f.startsWith(PREFIX) && (f.endsWith(".archive.gz") || f.endsWith(".archive.gz.enc"));

/** False on Vercel: its filesystem is temporary, so a backup written there is lost when the instance stops. */
export function backupsAvailable(env: Record<string, string | undefined> = process.env) {
  return env.VERCEL !== "1";
}

/** Repo root: npm scripts run from apps/web. */
function repoRoot() {
  return process.cwd().replace(/[\\/]apps[\\/]web$/, "");
}

export function backupDir() {
  const dir = process.env.BACKUP_DIR || "./backups";
  return path.isAbsolute(dir) ? dir : path.resolve(repoRoot(), dir);
}

/** mongodump from MONGO_TOOLS_DIR, PATH, or the default Windows install folder of MongoDB Database Tools. */
export function mongoTool(name: "mongodump" | "mongorestore") {
  const exe = process.platform === "win32" ? `${name}.exe` : name;
  if (process.env.MONGO_TOOLS_DIR) return path.join(process.env.MONGO_TOOLS_DIR, exe);
  if (spawnSync(name, ["--version"], { stdio: "ignore" }).status === 0) return name;
  const windowsDefault = path.join(process.env.ProgramFiles ?? "C:\\Program Files", "MongoDB", "Tools", "100", "bin", exe);
  return existsSync(windowsDefault) ? windowsDefault : name;
}

/**
 * Daily MongoDB backup: mongodump --archive --gzip → BACKUP_DIR/leadflow-YYYY-MM-DD-HH-MM.archive.gz, keeping
 * the newest BACKUP_KEEP files (default 14). Needs MongoDB Database Tools (mongodump).
 * With BACKUP_ENCRYPTION_KEY set, the file is encrypted (….archive.gz.enc; see lib/backup-crypto.ts).
 */
export async function runBackup(): Promise<{ file: string; bytes: number; removed: string[] }> {
  if (!backupsAvailable()) {
    throw new Error("Backups aren't available on Vercel — use MongoDB Atlas backups or Export all data.");
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const dir = backupDir();
  // Dumps hold every lead's contact details: keep them readable by this user only (no effect on Windows).
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const key = backupKey(); // validate before running mongodump
  const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 16);
  const file = path.join(dir, `${PREFIX}${stamp}.archive.gz${key ? ".enc" : ""}`);

  // The URI (it may hold a password) goes in a private config file, not the command line, so it never
  // shows up in the process list.
  const config = path.join(dir, `.mongodump-${process.pid}.yaml`);
  await writeFile(config, `uri: ${JSON.stringify(url)}\n`, { mode: 0o600 });
  const tool = mongoTool("mongodump");
  // mongodump is an external program, not a project file: nothing for the bundler to trace.
  const child = spawn(/*turbopackIgnore: true*/ tool, [`--config=${config}`, "--archive", "--gzip", "--quiet"], {
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  const exited = new Promise<number>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => resolve(code ?? 1));
  });
  // Write to a temp name and rename only after mongodump succeeded, so a failed run never leaves a
  // half-written file that counts towards BACKUP_KEEP and pushes out a good backup.
  const tmp = `${file}.tmp`;
  const out = createWriteStream(tmp, { mode: 0o600 });
  const written = key ? pipeline(child.stdout, encryptStream(key), out) : pipeline(child.stdout, out);
  const [piped, exit] = await Promise.allSettled([written, exited]);
  await rm(config, { force: true });
  const code = exit.status === "fulfilled" ? exit.value : 1;
  if (piped.status === "rejected" || code !== 0) {
    await rm(tmp, { force: true });
    if (exit.status === "rejected") {
      throw new Error(`mongodump couldn't start (install MongoDB Database Tools or set MONGO_TOOLS_DIR): ${exit.reason instanceof Error ? exit.reason.message : exit.reason}`);
    }
    if (code !== 0) throw new Error(`mongodump failed: ${stderr.trim().split("\n").pop() ?? code}`);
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
