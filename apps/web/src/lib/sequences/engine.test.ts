import { beforeEach, describe, expect, it, vi } from "vitest";

type Enrollment = { id: string; leadId: string; status: string; currentStep: number; nextRunAt: Date | null };
const enrollments: Enrollment[] = [];
const tasks: { id: string; enrollmentId: string; stepId: string }[] = [];

const matches = (e: Enrollment, where: Record<string, unknown>) =>
  Object.entries(where).every(([k, v]) => {
    const actual = (e as Record<string, unknown>)[k];
    if (v && typeof v === "object" && "in" in v) return (v.in as unknown[]).includes(actual);
    if (v instanceof Date) return actual instanceof Date && actual.getTime() === v.getTime();
    return actual === v;
  });

const step = { id: "s1", order: 0, dayOffset: 0, channel: "EMAIL", mode: "MANUAL", templateId: null, templateBId: null };

const db = {
  sequenceEnrollment: {
    findMany: async ({ where }: { where: Record<string, unknown> }) => {
      if ("sequence" in where) {
        // createDueTasks: every ACTIVE enrollment that is due, as read at the start of a tick.
        return enrollments
          .filter((e) => e.status === "ACTIVE" && e.nextRunAt)
          .map((e) => ({ ...e, sequence: { userId: "u1", name: "Seq", steps: [step] }, lead: { id: e.leadId }, tasks: [] }));
      }
      return enrollments.filter((e) => matches(e, where)).map((e) => ({ id: e.id }));
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Partial<Enrollment> }) => {
      const hit = enrollments.filter((e) => matches(e, where));
      hit.forEach((e) => Object.assign(e, data));
      return { count: hit.length };
    },
  },
  task: {
    create: async ({ data }: { data: { enrollmentId: string; stepId: string } }) => {
      const t = { id: `t${tasks.length + 1}`, ...data };
      tasks.push(t);
      return t;
    },
    updateMany: async () => ({ count: 0 }),
  },
};

vi.mock("@leadflow/db", () => ({
  prisma: { ...db, $transaction: async (fn: (tx: typeof db) => unknown) => fn(db) },
}));
vi.mock("@/lib/settings", () => ({ loadSettings: async () => ({}) }));

const { createDueTasks, haltLeadSequences } = await import("./engine");

beforeEach(() => {
  enrollments.length = 0;
  tasks.length = 0;
});

describe("createDueTasks", () => {
  it("creates one task per due step even when two ticks overlap", async () => {
    enrollments.push({ id: "e1", leadId: "l1", status: "ACTIVE", currentStep: 0, nextRunAt: new Date(0) });
    await Promise.all([createDueTasks(new Date()), createDueTasks(new Date())]);
    expect(tasks).toHaveLength(1);
    expect(enrollments[0].nextRunAt).toBeNull();
  });

  it("creates no task for an enrollment paused after the tick read it", async () => {
    enrollments.push({ id: "e1", leadId: "l1", status: "ACTIVE", currentStep: 0, nextRunAt: new Date(0) });
    const original = db.sequenceEnrollment.findMany;
    db.sequenceEnrollment.findMany = async (args) => {
      const rows = await original(args);
      enrollments[0].status = "PAUSED"; // the user pauses it mid-tick
      return rows;
    };
    try {
      await createDueTasks(new Date());
    } finally {
      db.sequenceEnrollment.findMany = original;
    }
    expect(tasks).toHaveLength(0);
  });
});

describe("haltLeadSequences", () => {
  it("stop also ends sequences a reply already paused", async () => {
    enrollments.push({ id: "e1", leadId: "l1", status: "PAUSED", currentStep: 1, nextRunAt: null });
    const n = await haltLeadSequences(db as never, "l1", "stop", "Reply: unsubscribe");
    expect(n).toBe(1);
    expect(enrollments[0].status).toBe("STOPPED");
  });

  it("pause leaves paused and stopped ones alone", async () => {
    enrollments.push({ id: "e1", leadId: "l1", status: "PAUSED", currentStep: 1, nextRunAt: null });
    expect(await haltLeadSequences(db as never, "l1", "pause", "Lead replied")).toBe(0);
  });
});
