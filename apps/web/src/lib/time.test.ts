import { describe, expect, it } from "vitest";
import { startOfDayInTz, toDateInput, toDateTimeInput, zonedToUtc } from "./time";

describe("timezone helpers", () => {
  it("converts Karachi wall-clock time to UTC (UTC+5)", () => {
    expect(zonedToUtc("2026-10-28T14:30", "Asia/Karachi")?.toISOString()).toBe("2026-10-28T09:30:00.000Z");
    expect(zonedToUtc("2026-10-28", "Asia/Karachi")?.toISOString()).toBe("2026-10-28T04:00:00.000Z");
  });

  it("handles DST zones", () => {
    expect(zonedToUtc("2026-07-01T09:00", "America/New_York")?.toISOString()).toBe("2026-07-01T13:00:00.000Z");
    expect(zonedToUtc("2026-12-01T09:00", "America/New_York")?.toISOString()).toBe("2026-12-01T14:00:00.000Z");
  });

  it("finds the start of the user's day", () => {
    // 21:00 UTC on the 28th is already the 29th in Karachi.
    const d = new Date("2026-10-28T21:00:00Z");
    expect(toDateInput(d, "Asia/Karachi")).toBe("2026-10-29");
    expect(startOfDayInTz(d, "Asia/Karachi").toISOString()).toBe("2026-10-28T19:00:00.000Z");
    expect(toDateTimeInput(d, "Asia/Karachi")).toBe("2026-10-29T02:00");
  });

  it("rejects malformed input", () => {
    expect(zonedToUtc("28/10/2026", "Asia/Karachi")).toBeNull();
  });
});
