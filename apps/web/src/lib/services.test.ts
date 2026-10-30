import { describe, expect, it } from "vitest";
import { applySourceSignals, SOURCE_INTENT } from "./services";

describe("applySourceSignals", () => {
  it("leaves leads without source signals alone (null needs keep the severity fallback)", () => {
    expect(applySourceSignals(null, null, [], [])).toEqual({ needs: null, fit: null });
  });

  it("turns a hiring post into a high need and an intent floor", () => {
    const { needs, fit } = applySourceSignals(
      [{ service: "web", level: "medium", reasons: ["Slow"] }],
      { budget: 30, intent: 10, signals: ["Sells online"] },
      ["mobile", "not-a-service"],
      ["Hiring: flutter developer (HN Who is hiring, October 2026)"],
    );
    expect(needs).toEqual([
      { service: "mobile", level: "high", reasons: ["Hiring: flutter developer (HN Who is hiring, October 2026)"] },
      { service: "web", level: "medium", reasons: ["Slow"] },
    ]);
    expect(fit).toEqual({ budget: 30, intent: SOURCE_INTENT, signals: ["Hiring: flutter developer (HN Who is hiring, October 2026)", "Sells online"] });
  });

  it("works before any audit and never lowers a stronger audit intent", () => {
    expect(applySourceSignals(null, null, [], ["Launched on Show HN"]).fit?.intent).toBe(SOURCE_INTENT);
    expect(applySourceSignals(null, { budget: 0, intent: 80, signals: [] }, [], ["x"]).fit?.intent).toBe(80);
    expect(applySourceSignals(null, null, ["qa"], []).needs?.[0].reasons).toEqual(["From the lead source"]);
  });
});
