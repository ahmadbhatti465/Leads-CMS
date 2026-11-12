/**
 * LeadFlow background worker (BullMQ + Redis, all self-hosted).
 *   npm run worker            (loads the repo-root .env)
 * Schedules:
 *   sequence-tick  every 5 min — create tasks for due sequence steps, queue AI drafts
 *   minute-tick    every 1 min — meeting reminders, due alerts, snooze wake-ups, morning digests,
 *                                 webhook retries
 *   rescore        every 6 h   — recompute lead scores
 *   triage-tick    every 2 min — quick-audit new leads; strong ones get a full audit on the
 *                                 "leadflow-audit" queue (one at a time — Lighthouse is heavy)
 *   backup         03:00 daily — pg_dump to BACKUP_DIR, keep the newest BACKUP_KEEP
 */
import { Queue, Worker, type Job } from "bullmq";
import IORedis from "ioredis";
import { prisma } from "@leadflow/db";
import { runBackup } from "@/lib/backup";
import { deepAudit, triageTick } from "@/lib/triage";
import { aiDraft, minuteTick, rescoreAll, sequenceTick } from "./jobs";

const QUEUE = "leadflow";
const connection = new IORedis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379", { maxRetriesPerRequest: null });
const queue = new Queue(QUEUE, { connection });
const AUDIT_QUEUE = "leadflow-audit";
const auditQueue = new Queue(AUDIT_QUEUE, { connection });
// A slow tick must not overlap the next one (the worker runs two jobs at a time).
const running = new Set<string>();
async function once<T>(name: string, fn: () => Promise<T>): Promise<T | { skipped: true }> {
  if (running.has(name)) return { skipped: true };
  running.add(name);
  try {
    return await fn();
  } finally {
    running.delete(name);
  }
}

const log = (...args: unknown[]) => console.log(new Date().toISOString(), "[worker]", ...args);

async function handle(job: Job): Promise<Record<string, unknown> | undefined> {
  switch (job.name) {
    case "sequence-tick":
      return once("sequence-tick", async () => {
        const taskIds = await sequenceTick();
        for (const taskId of taskIds) {
          // BullMQ rejects ":" in custom job ids.
          await queue.add("ai-draft", { taskId }, { jobId: `ai-draft-${taskId}`, attempts: 2, backoff: { type: "exponential", delay: 60_000 }, removeOnComplete: 500, removeOnFail: 500 });
        }
        if (taskIds.length) log(`queued ${taskIds.length} AI draft(s)`);
        return { aiDrafts: taskIds.length };
      });
    case "minute-tick":
      return once("minute-tick", async () => {
        await minuteTick();
        return {};
      });
    case "backup": {
      const { file, bytes, removed } = await runBackup();
      return { file, kb: Math.round(bytes / 1024), removed: removed.length };
    }
    case "rescore":
      return { changed: await rescoreAll() };
    case "triage-tick":
      return once("triage-tick", async () => {
        const { checked, failed, deep } = await triageTick();
        for (const d of deep) {
          // The fixed job id stops a lead being queued twice while it waits, but BullMQ also ignores the
          // id while a finished job keeps it, so clear an old finished/failed run first.
          const jobId = `deep-audit-${d.leadId}`;
          const old = await auditQueue.getJob(jobId);
          if (old && ((await old.isCompleted()) || (await old.isFailed()))) await old.remove();
          await auditQueue.add("deep-audit", d, { jobId, attempts: 1, removeOnComplete: 500, removeOnFail: 500 });
        }
        return { checked, failed, deepQueued: deep.length };
      });
    case "deep-audit":
      return { score: await deepAudit(job.data.userId, job.data.leadId) };
    case "ai-draft": {
      const draft = await aiDraft(job.data.taskId);
      return { ok: !draft.aiError, error: draft.aiError };
    }
    default:
      log("unknown job", job.name);
  }
}

async function main() {
  await queue.upsertJobScheduler("sequence-tick", { every: 5 * 60_000 }, { name: "sequence-tick", opts: { removeOnComplete: 100, removeOnFail: 100 } });
  await queue.upsertJobScheduler("minute-tick", { every: 60_000 }, { name: "minute-tick", opts: { removeOnComplete: 100, removeOnFail: 100 } });
  await queue.upsertJobScheduler(
    "backup",
    { pattern: "0 3 * * *", tz: process.env.TZ || "Asia/Karachi" },
    { name: "backup", opts: { attempts: 3, backoff: { type: "exponential", delay: 10 * 60_000 }, removeOnComplete: 30, removeOnFail: 30 } },
  );
  await queue.upsertJobScheduler("triage-tick", { every: 2 * 60_000 }, { name: "triage-tick", opts: { removeOnComplete: 50, removeOnFail: 50 } });
  await queue.upsertJobScheduler("rescore", { every: 6 * 60 * 60_000 }, { name: "rescore", opts: { removeOnComplete: 20, removeOnFail: 20 } });

  const worker = new Worker(QUEUE, handle, { connection, concurrency: 2 });
  const auditWorker = new Worker(AUDIT_QUEUE, handle, { connection, concurrency: 1 });
  for (const w of [worker, auditWorker]) {
    w.on("completed", (job) => {
      const quiet = job.name === "minute-tick" || (job.name === "triage-tick" && !(job.returnvalue as { checked?: number } | undefined)?.checked);
      if (!quiet) log(`✓ ${job.name}`, JSON.stringify(job.returnvalue ?? {}));
    });
    w.on("failed", (job, err) => log(`✗ ${job?.name}`, err.message));
  }
  // The URL carries the Redis password: log only where it points.
  const redis = new URL(process.env.REDIS_URL ?? "redis://127.0.0.1:6379");
  log(`started — queue "${QUEUE}" on redis://${redis.host}`);

  // Run a tick right away so a freshly started worker catches up immediately.
  await queue.add("sequence-tick", {}, { jobId: "sequence-tick-startup", removeOnComplete: true, removeOnFail: true });
  await queue.add("rescore", {}, { removeOnComplete: 20 });

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    log("shutting down…");
    try {
      await worker.close();
      await auditWorker.close();
      await queue.close();
      await auditQueue.close();
      await connection.quit();
      await prisma.$disconnect();
    } catch (err) {
      log("shutdown error", err);
    }
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

// A stray rejection is logged, not fatal: the scheduled jobs keep running.
process.on("unhandledRejection", (err) => log("unhandled rejection", err));

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
