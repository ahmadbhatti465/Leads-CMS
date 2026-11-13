import { prisma } from "@leadflow/db";
import { AgentsError, agentsOnline } from "@/lib/ai/agents-client";
import { runLeadTask } from "@/lib/ai/run";
import { notify } from "@/lib/notify";
import { rescoreLeads } from "@/lib/rescore";
import { serviceLabel } from "@/lib/services";
import { mapLimit, shouldDeepAudit, TRIAGE_BATCH, TRIAGE_CONCURRENCY } from "@/lib/triage-rules";

/**
 * Fast triage (worker). Every few minutes: quick-audit new leads (homepage checks only — free, a few
 * seconds each), rescore them, and queue a full audit (Lighthouse, ~1 min) only for leads whose
 * score reaches Settings.deepAuditMinScore. Uses the DB as the queue, so the web app only has to
 * set Lead.triageRequestedAt (bulk "Quick audit") — it never talks to Redis.
 */

const silent = () => {};

// Longer than any real run (the agents stream times out after 11 min), so only orphans match.
const STALE_AUDIT_MS = 15 * 60_000;

/**
 * Audits whose run died with the process (restart, crash, deploy) would stay "RUNNING" forever, so the
 * Audit tab spins and the lead looks busy. Mark them failed so they can simply be run again.
 */
export async function failStaleAudits(now = new Date()) {
  const { count } = await prisma.audit.updateMany({
    where: { status: { in: ["RUNNING", "PENDING"] }, updatedAt: { lt: new Date(now.getTime() - STALE_AUDIT_MS) } },
    data: { status: "FAILED", error: "The audit was interrupted (the app restarted). Run it again." },
  });
  return count;
}

/** Picks the next leads: explicit requests first, then never-audited leads of users with auto-triage on. */
async function pickLeads(limit: number) {
  const requested = await prisma.lead.findMany({
    where: { triageRequestedAt: { not: null }, deletedAt: null, website: { not: null } },
    orderBy: { triageRequestedAt: "asc" },
    take: limit,
    select: { id: true, userId: true },
  });
  const auto =
    requested.length < limit
      ? await prisma.lead.findMany({
          where: {
            deletedAt: null,
            website: { not: null },
            triageRequestedAt: null,
            audits: { none: {} },
            user: { settings: { autoTriage: true } },
          },
          orderBy: { createdAt: "desc" }, // fresh imports first
          take: limit - requested.length,
          select: { id: true, userId: true },
        })
      : [];
  return [...requested.map((l) => ({ ...l, force: true })), ...auto.map((l) => ({ ...l, force: false }))];
}

/** One triage pass. Returns how many leads were checked and which ones earned a full audit. */
export async function triageTick(limit = TRIAGE_BATCH) {
  const idle = { checked: 0, failed: 0, deep: [] as { leadId: string; userId: string }[] };
  await failStaleAudits();
  // Audits run in the AI service: while it's down (e.g. the worker started first), wait for the next tick
  // instead of recording a failed audit on every lead, which would stop them being picked again.
  if (!(await agentsOnline())) return { ...idle, offline: true };
  const leads = await pickLeads(limit);
  if (!leads.length) return idle;
  // Clear requests up front so a crash can't loop on the same lead.
  await prisma.lead.updateMany({ where: { id: { in: leads.map((l) => l.id) } }, data: { triageRequestedAt: null } });

  const results = await mapLimit(leads, TRIAGE_CONCURRENCY, (l) =>
    runLeadTask(l.userId, "audit", { leadId: l.id, force: l.force, quick: true, ai: false }, silent),
  );
  for (const [i, r] of results.entries()) if (r.status === "rejected") console.error("[triage]", leads[i].id, (r.reason as Error)?.message);
  // The service went away mid-pass: ask again, so these leads are retried once it's back.
  const offline = leads.filter((_, i) => {
    const r = results[i];
    return r.status === "rejected" && r.reason instanceof AgentsError && r.reason.status === 503;
  });
  if (offline.length) await prisma.lead.updateMany({ where: { id: { in: offline.map((l) => l.id) } }, data: { triageRequestedAt: new Date() } });

  await rescoreLeads({ leadIds: leads.map((l) => l.id) });
  const scored = await prisma.lead.findMany({
    where: { id: { in: leads.map((l) => l.id) } },
    select: {
      id: true,
      userId: true,
      score: true,
      user: { select: { settings: { select: { deepAuditMinScore: true } } } },
      audits: { where: { status: "DONE", depth: "full" }, take: 1, select: { id: true } },
    },
  });
  const deep = scored
    .filter((l) => shouldDeepAudit({ score: l.score, minScore: l.user.settings?.deepAuditMinScore ?? 0, hasFullAudit: l.audits.length > 0 }))
    .map((l) => ({ leadId: l.id, userId: l.userId }));
  return { checked: leads.length, failed: results.filter((r) => r.status === "rejected").length, deep };
}

/** Full audit for one triaged lead; notifies if it's still a strong lead afterwards. */
export async function deepAudit(userId: string, leadId: string) {
  const settings = await prisma.settings.findUnique({ where: { userId }, select: { deepAuditAi: true, deepAuditMinScore: true } });
  await runLeadTask(
    userId,
    "audit",
    { leadId, ai: settings?.deepAuditAi ?? false, runLighthouse: true },
    silent,
  );
  await rescoreLeads({ leadIds: [leadId] });
  const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { name: true, company: true, score: true, needs: true } });
  if (lead && settings && lead.score >= settings.deepAuditMinScore) {
    const needs = lead.needs.slice(0, 2).map(serviceLabel).join(", ");
    await notify(userId, {
      type: "hot_lead",
      title: `Hot lead: ${lead.company ?? lead.name} (score ${lead.score})`,
      body: needs ? `Needs ${needs}. Full audit is ready.` : "Full audit is ready.",
      link: `/leads/${leadId}?tab=audit`,
    });
  }
  return lead?.score ?? null;
}
