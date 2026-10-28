/**
 * LeadFlow background worker (BullMQ + Redis, all self-hosted).
 *   npm run worker            (loads the repo-root .env)
 * Schedules:
 *   sequence-tick  every 5 min — create tasks for due sequence steps, queue AI drafts
 *   minute-tick    every 1 min — meeting reminders, due alerts, snooze wake-ups, morning digests
 *   rescore        every 6 h   — recompute lead scores
 *   backup         03:00 daily — pg_dump to BACKUP_DIR, keep the newest BACKUP_KEEP
 */
import { Queue, Worker, type Job } from "bullmq";
import IORedis from "ioredis";
import { prisma } from "@leadflow/db";
import { runBackup } from "@/lib/backup";
import { aiDraft, minuteTick, rescoreAll, sequenceTick } from "./jobs";

const QUEUE = "leadflow";
const connection = new IORedis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379", { maxRetriesPerRequest: null });
const queue = new Queue(QUEUE, { connection });

const log = (...args: unknown[]) => console.log(new Date().toISOString(), "[worker]", ...args);

async function handle(job: Job) {
  switch (job.name) {
    case "sequence-tick": {
      const taskIds = await sequenceTick();
      for (const taskId of taskIds) {
        await queue.add("ai-draft", { taskId }, { jobId: `ai-draft:${taskId}`, attempts: 2, backoff: { type: "exponential", delay: 60_000 }, removeOnComplete: 500, removeOnFail: 500 });
      }
      if (taskIds.length) log(`queued ${taskIds.length} AI draft(s)`);
      return { aiDrafts: taskIds.length };
    }
    case "minute-tick":
      await minuteTick();
      return {};
    case "backup": {
      const { file, bytes, removed } = await runBackup();
      return { file, kb: Math.round(bytes / 1024), removed: removed.length };
    }
    case "rescore":
      return { changed: await rescoreAll() };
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
  await queue.upsertJobScheduler("rescore", { every: 6 * 60 * 60_000 }, { name: "rescore", opts: { removeOnComplete: 20, removeOnFail: 20 } });

  const worker = new Worker(QUEUE, handle, { connection, concurrency: 2 });
  worker.on("completed", (job) => job.name !== "minute-tick" && log(`✓ ${job.name}`, JSON.stringify(job.returnvalue ?? {})));
  worker.on("failed", (job, err) => log(`✗ ${job?.name}`, err.message));
  log(`started — queue "${QUEUE}" on ${process.env.REDIS_URL ?? "redis://127.0.0.1:6379"}`);

  // Run a tick right away so a freshly started worker catches up immediately.
  await queue.add("sequence-tick", {}, { removeOnComplete: 100 });
  await queue.add("rescore", {}, { removeOnComplete: 20 });

  const shutdown = async () => {
    log("shutting down…");
    await worker.close();
    await queue.close();
    await connection.quit();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
