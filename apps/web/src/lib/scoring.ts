/**
 * Rule-based lead score, 0–100 (free — no AI). Higher = better use of your time.
 *   Opportunity  up to 35  — audit severity (more problems = bigger opportunity)
 *   Data         up to 20  — how reachable the lead is (email, phone, website, socials)
 *   Engagement   up to 30  — replies, answered calls, meetings, positive replies
 *   Niche fit    up to 15  — matches one of your preferred niches
 * A firm "no" or an unsubscribe caps the score at 10.
 */

export type ScoreInput = {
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

export function computeScore(i: ScoreInput): ScoreResult {
  const parts: { label: string; points: number }[] = [];

  const opportunity = i.auditSeverity != null ? Math.round(Math.min(100, i.auditSeverity) * 0.35) : i.hasProblemNote ? 10 : 0;
  if (opportunity) parts.push({ label: i.auditSeverity != null ? `audit found issues (+${opportunity})` : `problem noted (+${opportunity})`, points: opportunity });

  const data = (i.email ? 7 : 0) + (i.phone ? 5 : 0) + (i.website ? 5 : 0) + Math.min(3, i.socials);
  if (data) parts.push({ label: `contact data (+${data})`, points: data });

  const positive = i.classifications.some((c) => c === "INTERESTED" || c === "MEETING_REQUEST");
  let engagement = 0;
  if (i.inboundCount) engagement += 12 + Math.min(6, (i.inboundCount - 1) * 3);
  if (i.callsConnected) engagement += 5;
  if (i.meetings) engagement += 10;
  if (positive) engagement += 8;
  engagement = Math.min(30, engagement);
  if (engagement) parts.push({ label: `${positive ? "positive reply" : i.meetings ? "meeting" : "engaged"} (+${engagement})`, points: engagement });

  const niche = i.niche?.toLowerCase().trim();
  const fit = !!niche && i.preferredNiches.some((p) => {
    const want = p.toLowerCase().trim();
    return !!want && (niche.includes(want) || want.includes(niche));
  });
  if (fit) parts.push({ label: "preferred niche (+15)", points: 15 });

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
    : "No data yet — add contact details or run an audit";
  return { score, reason: reason.charAt(0).toUpperCase() + reason.slice(1) };
}
