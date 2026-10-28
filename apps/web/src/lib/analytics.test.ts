import { describe, expect, it } from "vitest";
import { groupStats, weekKey, weekRange, type Touch } from "./analytics";

const d = (s: string) => new Date(`${s}T10:00:00Z`);
const touch = (p: Partial<Touch> & Pick<Touch, "leadId" | "direction" | "occurredAt">): Touch => ({
  type: "EMAIL",
  classification: null,
  templateId: null,
  sequenceId: null,
  variant: null,
  niche: null,
  ...p,
});

describe("groupStats", () => {
  const touches: Touch[] = [
    touch({ leadId: "a", direction: "OUT", occurredAt: d("2026-10-01"), templateId: "t1" }),
    touch({ leadId: "a", direction: "OUT", occurredAt: d("2026-10-04"), templateId: "t1" }),
    touch({ leadId: "a", direction: "IN", occurredAt: d("2026-10-05"), classification: "INTERESTED" }),
    touch({ leadId: "b", direction: "OUT", occurredAt: d("2026-10-02"), templateId: "t1" }),
    touch({ leadId: "c", direction: "OUT", occurredAt: d("2026-10-03"), templateId: "t2" }),
    // c replied BEFORE being contacted with t2 — must not count.
    touch({ leadId: "c", direction: "IN", occurredAt: d("2026-09-20") }),
    touch({ leadId: "d", direction: "NONE", type: "NOTE", occurredAt: d("2026-10-03"), templateId: "t2" }),
  ];

  it("computes reply and positive rates per lead, not per message", () => {
    const stats = groupStats(touches, (t) => t.templateId);
    expect(stats).toEqual([
      { key: "t1", sent: 3, leads: 2, replied: 1, positive: 1, replyRate: 0.5, positiveRate: 0.5 },
      { key: "t2", sent: 1, leads: 1, replied: 0, positive: 0, replyRate: 0, positiveRate: 0 },
    ]);
  });

  it("ignores touches without a group key", () => {
    expect(groupStats(touches, (t) => t.sequenceId)).toEqual([]);
  });
});

describe("weeks", () => {
  it("buckets by Monday", () => {
    expect(weekKey(d("2026-10-28"))).toBe("2026-10-26"); // Wednesday
    expect(weekKey(d("2026-11-01"))).toBe("2026-10-26"); // Sunday
  });

  it("fills empty weeks", () => {
    expect(weekRange(d("2026-10-01"), d("2026-10-20"))).toEqual(["2026-09-28", "2026-10-05", "2026-10-12", "2026-10-19"]);
  });
});
