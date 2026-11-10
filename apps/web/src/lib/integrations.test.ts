import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { emitSoon, generateToken, hashToken, signPayload, withDeferredEvents } from "./integrations";

describe("deferred webhook events", () => {
  it("sends events raised inside the work only after it succeeds", async () => {
    const sent: string[] = [];
    const result = await withDeferredEvents(
      async () => {
        emitSoon("u1", "lead.created", { id: "a" });
        await Promise.resolve();
        emitSoon("u1", "lead.won", { id: "a" });
        expect(sent).toEqual([]); // nothing goes out before the work finishes
        return 42;
      },
      (_u, event) => sent.push(event),
    );
    expect(result).toBe(42);
    expect(sent).toEqual(["lead.created", "lead.won"]);
  });

  it("drops the events when the work fails (rolled-back transaction)", async () => {
    const sent: string[] = [];
    await expect(
      withDeferredEvents(
        async () => {
          emitSoon("u1", "lead.created", { id: "a" });
          throw new Error("rollback");
        },
        (_u, event) => sent.push(event),
      ),
    ).rejects.toThrow("rollback");
    expect(sent).toEqual([]);
  });
});

describe("integration tokens", () => {
  it("creates prefixed random tokens and stores only a hash", () => {
    const a = generateToken();
    const b = generateToken();
    expect(a.token).toMatch(/^lf_[A-Za-z0-9_-]{32}$/);
    expect(a.token).not.toBe(b.token);
    expect(a.hash).toBe(hashToken(a.token));
    expect(a.hash).not.toContain(a.token);
    expect(a.last4).toBe(a.token.slice(-4));
  });
});

describe("webhook signatures", () => {
  it("signs the exact body with HMAC-SHA256", () => {
    const body = JSON.stringify({ event: "lead.created", data: { id: "1" } });
    const expected = "sha256=" + createHmac("sha256", "secret").update(body).digest("hex");
    expect(signPayload("secret", body)).toBe(expected);
    expect(signPayload("other", body)).not.toBe(expected);
  });
});
