import { describe, expect, it } from "vitest";
import { planForReply } from "@/lib/replies";
import { inQuietHours, nextWorkingTime, pickVariant, stepDueAt, todayRange } from "./schedule";

// Karachi = UTC+5, Mon–Sat 09:00–18:00
const W = { timezone: "Asia/Karachi", workStartHour: 9, workEndHour: 18, workDays: [1, 2, 3, 4, 5, 6] };
const pk = (local: string) => new Date(`${local}+05:00`);

describe("nextWorkingTime", () => {
  it("keeps instants inside working hours", () => {
    const t = pk("2026-10-28T11:30:00"); // Wednesday
    expect(nextWorkingTime(t, W)).toEqual(t);
  });

  it("moves early-morning times to 9:00 the same day", () => {
    expect(nextWorkingTime(pk("2026-10-28T06:15:00"), W)).toEqual(pk("2026-10-28T09:00:00"));
  });

  it("moves evening times to 9:00 the next working day", () => {
    expect(nextWorkingTime(pk("2026-10-28T19:00:00"), W)).toEqual(pk("2026-10-29T09:00:00"));
  });

  it("skips non-working days (Sunday)", () => {
    expect(nextWorkingTime(pk("2026-10-31T20:00:00"), W)).toEqual(pk("2026-11-02T09:00:00")); // Sat evening → Mon
    expect(nextWorkingTime(pk("2026-11-01T12:00:00"), W)).toEqual(pk("2026-11-02T09:00:00")); // Sunday noon → Mon
  });
});

describe("stepDueAt", () => {
  const started = pk("2026-10-28T15:00:00"); // Wed afternoon

  it("day 0 is due right away during working hours", () => {
    expect(stepDueAt(started, 0, W)).toEqual(started);
  });

  it("day N is due at the start of that working day", () => {
    expect(stepDueAt(started, 3, W)).toEqual(pk("2026-10-31T09:00:00")); // Sat
    expect(stepDueAt(started, 4, W)).toEqual(pk("2026-11-02T09:00:00")); // Sun → Mon
  });

  it("never schedules before notBefore", () => {
    const late = pk("2026-11-05T10:00:00");
    expect(stepDueAt(started, 3, W, late)).toEqual(late);
  });
});

describe("pickVariant", () => {
  it("is A without a B template", () => {
    expect(pickVariant("e1", "s1", false)).toBe("A");
  });

  it("is deterministic and splits roughly evenly", () => {
    expect(pickVariant("e1", "s1", true)).toBe(pickVariant("e1", "s1", true));
    const bs = Array.from({ length: 400 }, (_, i) => pickVariant(`e${i}`, "s1", true)).filter((v) => v === "B").length;
    expect(bs).toBeGreaterThan(150);
    expect(bs).toBeLessThan(250);
  });
});

describe("inQuietHours", () => {
  it("handles windows that wrap past midnight", () => {
    expect(inQuietHours(pk("2026-10-28T23:00:00"), W.timezone, "22:00", "08:00")).toBe(true);
    expect(inQuietHours(pk("2026-10-28T07:59:00"), W.timezone, "22:00", "08:00")).toBe(true);
    expect(inQuietHours(pk("2026-10-28T08:00:00"), W.timezone, "22:00", "08:00")).toBe(false);
  });

  it("handles same-day windows and missing settings", () => {
    expect(inQuietHours(pk("2026-10-28T13:30:00"), W.timezone, "13:00", "14:00")).toBe(true);
    expect(inQuietHours(pk("2026-10-28T13:30:00"), W.timezone, null, null)).toBe(false);
  });
});

describe("todayRange", () => {
  it("uses the user's calendar day", () => {
    const r = todayRange(new Date("2026-10-28T20:30:00Z"), "Asia/Karachi"); // already the 29th in Karachi
    expect(r.date).toBe("2026-10-29");
    expect(r.start.toISOString()).toBe("2026-10-28T19:00:00.000Z");
  });

  it("covers a 25-hour day exactly when DST ends", () => {
    // Europe/London falls back on 2026-10-25: that day runs 00:00 BST → 00:00 GMT the next day.
    const r = todayRange(new Date("2026-10-25T12:00:00Z"), "Europe/London");
    expect(r.start.toISOString()).toBe("2026-10-24T23:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-10-26T00:00:00.000Z");
    expect(r.yesterdayStart.toISOString()).toBe("2026-10-23T23:00:00.000Z");
  });
});

describe("planForReply", () => {
  it("stops sequences and adds a reply task for interested leads", () => {
    expect(planForReply("INTERESTED")).toMatchObject({ stageKey: "replied", sequence: "stop", replyTask: true });
  });

  it("schedules a reminder for 'not now'", () => {
    expect(planForReply("NOT_NOW", 45).remindInDays).toBe(45);
    expect(planForReply("NOT_NOW", null).remindInDays).toBe(60);
  });

  it("only pauses for out-of-office", () => {
    expect(planForReply("OUT_OF_OFFICE", 10)).toMatchObject({ sequence: "pause", remindInDays: 10, stageKey: null });
  });

  it("marks unsubscribes as lost and do-not-contact", () => {
    expect(planForReply("UNSUBSCRIBE")).toMatchObject({ stageKey: "lost", addToDoNotContact: true, replyTask: false });
  });
});
