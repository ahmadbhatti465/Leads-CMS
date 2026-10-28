import { describe, expect, it } from "vitest";
import { computeScore, type ScoreInput } from "./scoring";

const base: ScoreInput = {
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

  it("rewards audit severity, contact data and niche fit", () => {
    const r = computeScore({ ...base, auditSeverity: 80, email: true, phone: true, website: true, socials: 2, niche: "Dental clinic", preferredNiches: ["dental"] });
    expect(r.score).toBe(28 + 19 + 15);
    expect(r.reason).toBe("Audit found issues (+28), contact data (+19), preferred niche (+15)");
  });

  it("caps engagement at 30 and highlights positive replies", () => {
    const r = computeScore({ ...base, inboundCount: 5, callsConnected: 1, meetings: 1, classifications: ["INTERESTED"] });
    expect(r.score).toBe(30);
    expect(r.reason).toMatch(/positive reply/i);
  });

  it("never exceeds 100", () => {
    const r = computeScore({ ...base, auditSeverity: 100, email: true, phone: true, website: true, socials: 5, niche: "Law", preferredNiches: ["law"], inboundCount: 3, meetings: 2, classifications: ["MEETING_REQUEST"] });
    expect(r.score).toBe(100);
  });

  it("caps leads who said no, and maxes won deals", () => {
    expect(computeScore({ ...base, auditSeverity: 90, email: true, classifications: ["UNSUBSCRIBE"] })).toEqual({ score: 10, reason: "Said no / unsubscribed" });
    expect(computeScore({ ...base, won: true }).score).toBe(100);
  });

  it("gives partial credit for a noted problem without an audit", () => {
    expect(computeScore({ ...base, hasProblemNote: true }).score).toBe(10);
  });
});
