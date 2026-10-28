import { prisma } from "@leadflow/db";
import { computeScore } from "@/lib/scoring";

/**
 * Recomputes and stores the rule-based score for the given leads (or every lead of a user).
 * Plain DB code so both the app and the worker can call it.
 */
export async function rescoreLeads(where: { leadIds: string[] } | { userId: string }) {
  const leads = await prisma.lead.findMany({
    where: "leadIds" in where ? { id: { in: where.leadIds }, deletedAt: null } : { userId: where.userId, deletedAt: null },
    select: {
      id: true,
      userId: true,
      email: true,
      phone: true,
      website: true,
      niche: true,
      problemFound: true,
      score: true,
      scoreReason: true,
      stage: { select: { isWon: true, isLost: true } },
      _count: { select: { socials: true, meetings: true } },
      audits: { where: { status: "DONE" }, orderBy: { createdAt: "desc" }, take: 1, select: { severity: true } },
      interactions: {
        where: { OR: [{ direction: "IN" }, { type: "CALL" }] },
        select: { direction: true, type: true, outcome: true, classification: true },
      },
    },
  });
  if (!leads.length) return 0;

  const niches = new Map<string, string[]>();
  for (const userId of new Set(leads.map((l) => l.userId))) {
    const s = await prisma.settings.findUnique({ where: { userId }, select: { preferredNiches: true } });
    niches.set(userId, s?.preferredNiches ?? []);
  }

  let changed = 0;
  for (const l of leads) {
    const { score, reason } = computeScore({
      auditSeverity: l.audits[0]?.severity ?? null,
      hasProblemNote: !!l.problemFound,
      email: !!l.email,
      phone: !!l.phone,
      website: !!l.website,
      socials: l._count.socials,
      niche: l.niche,
      preferredNiches: niches.get(l.userId) ?? [],
      inboundCount: l.interactions.filter((i) => i.direction === "IN").length,
      callsConnected: l.interactions.filter((i) => i.type === "CALL" && /connected|booked/i.test(i.outcome ?? "")).length,
      meetings: l._count.meetings,
      classifications: l.interactions.map((i) => i.classification).filter(Boolean) as string[],
      won: !!l.stage?.isWon,
      lost: !!l.stage?.isLost,
    });
    if (score !== l.score || reason !== l.scoreReason) {
      await prisma.lead.update({ where: { id: l.id }, data: { score, scoreReason: reason } });
      changed++;
    }
  }
  return changed;
}

/** Fire-and-forget rescore used after user actions — never blocks or fails the action. */
export function rescoreSoon(leadIds: (string | null | undefined)[]) {
  const ids = leadIds.filter(Boolean) as string[];
  if (ids.length) rescoreLeads({ leadIds: ids }).catch((err) => console.error("[rescore]", err));
}
