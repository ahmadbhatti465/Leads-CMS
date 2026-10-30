import { serviceLabel, type Fit, type ServiceNeed } from "@/lib/services";

/**
 * Rule-based lead score, 0–100 (free — no AI). Higher = better use of your time.
 *   Need         up to 30  — strongest need for a service you sell (from the audit)
 *   Can pay      up to 20  — budget signals: store, ads, careers page, size
 *   Intent       up to 15  — buying now: hiring tech roles, running ads
 *   Reachable    up to 10  — email, phone, website, socials
 *   Engagement   up to 15  — replies, answered calls, meetings, positive replies
 *   Niche fit    up to 10  — matches one of your preferred niches
 * Audits from before service detection fall back to severity. A firm "no" or an unsubscribe
 * caps the score at 10.
 */

export type ScoreInput = {
  /** Needs for services the user sells; null = audit has no service detection (or no audit). */
  needs: ServiceNeed[] | null;
  fit: Fit | null;
  auditSeverity: number | null;
  hasProblemNote: boolean;
  email: boolean;
  phone: boolean;
  website: boolean;
  socials: number;
  niche: string | null;
  preferredNiches: string[];
  inboundCount: number;
  callsConnected: number;
  meetings: number;
  classifications: string[];
  won: boolean;
  lost: boolean;
};

export type ScoreResult = { score: number; reason: string };

const NEED_POINTS = { high: 24, medium: 14, low: 4 };

function needPart(i: ScoreInput): { label: string; points: number } | null {
  if (i.needs?.length) {
    const [top, ...rest] = i.needs;
    const extra = rest.filter((n) => n.level !== "low").length * 3;
    const points = Math.min(30, NEED_POINTS[top.level] + extra);
    return { label: `needs ${serviceLabel(top.service)}${extra ? ` +${rest.filter((n) => n.level !== "low").length} more` : ""} (+${points})`, points };
  }
  if (i.needs) return null; // audited with service detection, nothing we sell is needed
  if (i.auditSeverity != null) {
    const points = Math.round(Math.min(100, i.auditSeverity) * 0.3);
    return points ? { label: `audit found issues (+${points})`, points } : null;
  }
  return i.hasProblemNote ? { label: "problem noted (+8)", points: 8 } : null;
}

export function computeScore(i: ScoreInput): ScoreResult {
  const parts: { label: string; points: number }[] = [];

  const need = needPart(i);
  if (need) parts.push(need);

  const budget = Math.round(Math.min(100, i.fit?.budget ?? 0) * 0.2);
  if (budget) parts.push({ label: `can afford it (+${budget})`, points: budget });
  const intent = Math.round(Math.min(100, i.fit?.intent ?? 0) * 0.15);
  if (intent) parts.push({ label: `buying signals (+${intent})`, points: intent });

  const data = (i.email ? 4 : 0) + (i.phone ? 3 : 0) + (i.website ? 2 : 0) + Math.min(1, i.socials);
  if (data) parts.push({ label: `contact data (+${data})`, points: data });

  const positive = i.classifications.some((c) => c === "INTERESTED" || c === "MEETING_REQUEST");
  let engagement = 0;
  if (i.inboundCount) engagement += 6 + Math.min(3, (i.inboundCount - 1) * 2);
  if (i.callsConnected) engagement += 2;
  if (i.meetings) engagement += 5;
  if (positive) engagement += 4;
  engagement = Math.min(15, engagement);
  if (engagement) parts.push({ label: `${positive ? "positive reply" : i.meetings ? "meeting" : "engaged"} (+${engagement})`, points: engagement });

  const niche = i.niche?.toLowerCase().trim();
  const fit = !!niche && i.preferredNiches.some((p) => {
    const want = p.toLowerCase().trim();
    return !!want && (niche.includes(want) || want.includes(niche));
  });
  if (fit) parts.push({ label: "preferred niche (+10)", points: 10 });

  let score = Math.min(100, parts.reduce((s, p) => s + p.points, 0));
  const negative = i.classifications.some((c) => c === "NOT_INTERESTED" || c === "UNSUBSCRIBE");
  if (i.won) return { score: 100, reason: "Won deal" };
  if (negative || i.lost) {
    score = Math.min(score, 10);
    return { score, reason: negative ? "Said no / unsubscribed" : "Marked as lost" };
  }
  const reason = parts.length
    ? parts
        .sort((a, b) => b.points - a.points)
        .slice(0, 3)
        .map((p) => p.label)
        .join(", ")
    : i.needs
      ? "Audited — no need found for the services you sell"
      : "No data yet — add contact details or run an audit";
  return { score, reason: reason.charAt(0).toUpperCase() + reason.slice(1) };
}
