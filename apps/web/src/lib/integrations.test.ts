import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { generateToken, hashToken, signPayload } from "./integrations";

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
