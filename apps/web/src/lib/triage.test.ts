import { describe, expect, it } from "vitest";
import { mapLimit, shouldDeepAudit } from "./triage-rules";

describe("shouldDeepAudit", () => {
  it("runs once for leads at or above the threshold", () => {
    expect(shouldDeepAudit({ score: 45, minScore: 45, hasFullAudit: false })).toBe(true);
    expect(shouldDeepAudit({ score: 44, minScore: 45, hasFullAudit: false })).toBe(false);
    expect(shouldDeepAudit({ score: 90, minScore: 45, hasFullAudit: true })).toBe(false);
  });

  it("is off when the threshold is 0", () => {
    expect(shouldDeepAudit({ score: 100, minScore: 0, hasFullAudit: false })).toBe(false);
  });
});

describe("mapLimit", () => {
  it("caps concurrency, keeps order and isolates failures", async () => {
    let active = 0;
    let peak = 0;
    const results = await mapLimit([1, 2, 3, 4, 5, 6], 2, async (n) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      if (n === 3) throw new Error("boom");
      return n * 10;
    });
    expect(peak).toBe(2);
    expect(results.map((r) => (r.status === "fulfilled" ? r.value : "x"))).toEqual([10, 20, "x", 40, 50, 60]);
  });

  it("handles an empty list", async () => {
    expect(await mapLimit([], 4, async () => 1)).toEqual([]);
  });
});
