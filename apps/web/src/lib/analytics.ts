/**
 * Outreach analytics from logged interactions (pure, unit-tested).
 *
 * A lead counts as "replied" for a group (template, sequence, channel, niche, variant) when it has
 * any inbound message after its first outbound touch in that group; "positive" when one of those
 * replies was classified Interested or Meeting request.
 */

export type Touch = {
  leadId: string;
  direction: "IN" | "OUT" | "NONE";
  type: string;
  occurredAt: Date;
  classification: string | null;
  templateId: string | null;
  sequenceId: string | null;
  variant: string | null;
  niche: string | null;
};

export type GroupStat = { key: string; sent: number; leads: number; replied: number; positive: number; replyRate: number; positiveRate: number };

const POSITIVE = new Set(["INTERESTED", "MEETING_REQUEST"]);
const CHANNELS = new Set(["EMAIL", "DM", "CALL", "LOOM"]);

export function groupStats(touches: Touch[], keyOf: (t: Touch) => string | null): GroupStat[] {
  const inbound = new Map<string, Touch[]>();
  for (const t of touches) if (t.direction === "IN") inbound.set(t.leadId, [...(inbound.get(t.leadId) ?? []), t]);

  const groups = new Map<string, { sent: number; firstOut: Map<string, Date> }>();
  for (const t of touches) {
    if (t.direction !== "OUT" || !CHANNELS.has(t.type)) continue;
    const key = keyOf(t);
    if (!key) continue;
    const g = groups.get(key) ?? { sent: 0, firstOut: new Map() };
    g.sent++;
    const prev = g.firstOut.get(t.leadId);
    if (!prev || t.occurredAt < prev) g.firstOut.set(t.leadId, t.occurredAt);
    groups.set(key, g);
  }

  return [...groups.entries()]
    .map(([key, g]) => {
      let replied = 0;
      let positive = 0;
      for (const [leadId, first] of g.firstOut) {
        const after = (inbound.get(leadId) ?? []).filter((i) => i.occurredAt >= first);
        if (after.length) replied++;
        if (after.some((i) => i.classification && POSITIVE.has(i.classification))) positive++;
      }
      const leads = g.firstOut.size;
      return {
        key,
        sent: g.sent,
        leads,
        replied,
        positive,
        replyRate: leads ? replied / leads : 0,
        positiveRate: leads ? positive / leads : 0,
      };
    })
    .sort((a, b) => b.sent - a.sent);
}

/** Monday-based week start (UTC date string) for bucketing. */
export function weekKey(d: Date): string {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = (x.getUTCDay() + 6) % 7;
  x.setUTCDate(x.getUTCDate() - dow);
  return x.toISOString().slice(0, 10);
}

/** Consecutive week keys covering [from, to], so empty weeks still show as 0. */
export function weekRange(from: Date, to: Date): string[] {
  const out: string[] = [];
  const cur = new Date(`${weekKey(from)}T00:00:00Z`);
  const end = new Date(`${weekKey(to)}T00:00:00Z`);
  while (cur <= end && out.length < 260) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 7);
  }
  return out;
}
