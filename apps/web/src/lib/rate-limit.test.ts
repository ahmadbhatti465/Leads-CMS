import { describe, expect, it } from "vitest";
import { clientIp, FailureLimiter } from "./rate-limit";

describe("FailureLimiter", () => {
  it("blocks a key after max failures until the window ends", () => {
    const l = new FailureLimiter(3, 1000);
    for (let i = 0; i < 3; i++) {
      expect(l.blocked("a", 0)).toBe(false);
      l.fail("a", 0);
    }
    expect(l.blocked("a", 500)).toBe(true);
    expect(l.blocked("b", 500)).toBe(false);
    expect(l.blocked("a", 1000)).toBe(false); // window over
  });

  it("reset clears a key (successful login)", () => {
    const l = new FailureLimiter(1, 1000);
    l.fail("a", 0);
    expect(l.blocked("a", 1)).toBe(true);
    l.reset("a");
    expect(l.blocked("a", 1)).toBe(false);
  });
});

describe("clientIp", () => {
  it("trusts only the address the proxy appended, not ones the client sent", () => {
    // Client forged "6.6.6.6"; the proxy appended the real address last.
    expect(clientIp(new Headers({ "x-forwarded-for": "6.6.6.6, 1.2.3.4" }), 1)).toBe("1.2.3.4");
    expect(clientIp(new Headers({ "x-forwarded-for": "1.2.3.4" }), 1)).toBe("1.2.3.4");
  });

  it("walks back one entry per trusted proxy hop", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "6.6.6.6, 1.2.3.4, 10.0.0.2" }), 2)).toBe("1.2.3.4");
    expect(clientIp(new Headers({ "x-forwarded-for": "1.2.3.4" }), 3)).toBe("1.2.3.4");
  });

  it("falls back to X-Real-IP, then unknown", () => {
    expect(clientIp(new Headers({ "x-real-ip": "5.6.7.8" }), 1)).toBe("5.6.7.8");
    expect(clientIp(undefined, 1)).toBe("unknown");
  });
});
