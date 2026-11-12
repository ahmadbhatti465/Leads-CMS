import { afterEach, describe, expect, it, vi } from "vitest";

type Row = { id: string; userId: string; event: string; data: unknown; attempts: number; status: string; nextAttemptAt: Date };
const rows: Row[] = [];
let secretEnc: string | null = null;

vi.mock("@leadflow/db", () => ({
  prisma: {
    settings: { findUnique: async () => ({ webhookUrl: "https://n8n.example/hook", webhookSecretEnc: secretEnc }) },
    webhookDelivery: {
      deleteMany: async () => ({ count: 0 }),
      findMany: async () => rows.filter((r) => r.status === "PENDING").map((r) => ({ ...r })),
      updateMany: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
        const r = rows.find((x) => x.id === where.id);
        if (r) Object.assign(r, data);
        return { count: r ? 1 : 0 };
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => Object.assign(rows.find((x) => x.id === where.id)!, data),
      delete: async ({ where }: { where: { id: string } }) => rows.splice(rows.findIndex((x) => x.id === where.id), 1)[0],
    },
  },
}));

const { retryWebhooks } = await import("./integrations");

afterEach(() => {
  vi.unstubAllGlobals();
  rows.length = 0;
  secretEnc = null;
});

const due = (id: string, userId: string): Row => ({ id, userId, event: "lead.created", data: {}, attempts: 1, status: "PENDING", nextAttemptAt: new Date(0) });

describe("retryWebhooks", () => {
  it("stops trying a user's endpoint after its first failure in a pass", async () => {
    rows.push(due("a1", "u1"), due("a2", "u1"), due("a3", "u1"), due("b1", "u2"));
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      void url;
      const id = JSON.parse(String(init.body)).id as string;
      return new Response(null, { status: id.startsWith("a") ? 503 : 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await retryWebhooks(new Date());

    // u1: one attempt (a1 failed), a2/a3 left untouched for the next tick; u2 still delivered.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.sent).toBe(1);
    expect(rows.map((r) => [r.id, r.attempts])).toEqual([["a1", 2], ["a2", 1], ["a3", 1]]);
    expect(rows.find((r) => r.id === "a2")!.nextAttemptAt).toEqual(new Date(0));
  });

  it("counts a secret that no longer decrypts as a failed attempt", async () => {
    rows.push(due("a1", "u1"), due("b1", "u2"));
    secretEnc = "v1.not.a.secret";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await retryWebhooks(new Date());

    // Neither row threw out of the pass; both recorded an attempt instead of looping forever.
    expect(result.sent).toBe(0);
    expect(rows.map((r) => r.attempts)).toEqual([2, 2]);
  });
});
