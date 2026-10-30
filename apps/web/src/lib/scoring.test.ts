import { describe, expect, it } from "vitest";
import { computeScore, type ScoreInput } from "./scoring";

const base: ScoreInput = {
  needs: null,
  fit: null,
  auditSeverity: null,
  hasProblemNote: false,
  email: false,
  phone: false,
  website: false,
  socials: 0,
  niche: null,
  preferredNiches: [],
  inboundCount: 0,
  callsConnected: 0,
  meetings: 0,
  classifications: [],
  won: false,
  lost: false,
};

describe("computeScore", () => {
  it("is 0 with an explanation when nothing is known", () => {
    expect(computeScore(base)).toEqual({ score: 0, reason: "No data yet — add contact details or run an audit" });
  });

  it("ranks need, ability to pay and intent above contact data", () => {
    const r = computeScore({
      ...base,
      needs: [
        { service: "mobile", level: "high", reasons: ["Hiring: flutter developer"] },
        { service: "web", level: "medium", reasons: [] },
        { service: "qa", level: "low", reasons: [] },
      ],
      fit: { budget: 60, intent: 80, signals: [] },
      email: true,
      phone: true,
      website: true,
      socials: 2,
    });
    expect(r.score).toBe(27 + 12 + 12 + 10);
    expect(r.reason).toBe("Needs Mobile Apps +1 more (+27), can afford it (+12), buying signals (+12)");
  });

  it("falls back to severity for audits without service detection", () => {
    const r = computeScore({ ...base, auditSeverity: 80, niche: "Dental clinic", preferredNiches: ["dental"] });
    expect(r.score).toBe(24 + 10);
    expect(r.reason).toBe("Audit found issues (+24), preferred niche (+10)");
  });

  it("gives no need points when nothing you sell is needed", () => {
    expect(computeScore({ ...base, needs: [], auditSeverity: 90 })).toEqual({ score: 0, reason: "Audited — no need found for the services you sell" });
  });

  it("caps engagement at 15 and highlights positive replies", () => {
    const r = computeScore({ ...base, inboundCount: 5, callsConnected: 1, meetings: 1, classifications: ["INTERESTED"] });
    expect(r.score).toBe(15);
    expect(r.reason).toMatch(/positive reply/i);
  });

  it("never exceeds 100", () => {
    const r = computeScore({
      ...base,
      needs: [{ service: "web", level: "high", reasons: [] }, { service: "ai", level: "high", reasons: [] }, { service: "qa", level: "high", reasons: [] }],
      fit: { budget: 100, intent: 100, signals: [] },
      email: true, phone: true, website: true, socials: 5, niche: "Law", preferredNiches: ["law"],
      inboundCount: 3, meetings: 2, classifications: ["MEETING_REQUEST"],
    });
    expect(r.score).toBe(100);
  });

  it("caps leads who said no, and maxes won deals", () => {
    expect(computeScore({ ...base, auditSeverity: 90, email: true, classifications: ["UNSUBSCRIBE"] })).toEqual({ score: 10, reason: "Said no / unsubscribed" });
    expect(computeScore({ ...base, won: true }).score).toBe(100);
  });

  it("gives partial credit for a noted problem without an audit", () => {
    expect(computeScore({ ...base, hasProblemNote: true }).score).toBe(8);
  });
});
