import { describe, expect, it } from "vitest";
import { composeEmailBody, gmailComposeUrl, mailtoUrl } from "./email-compose";

describe("email compose helpers", () => {
  it("adds signature and opt-out once", () => {
    const opts = { signature: "Ahmad\nSEO", optOut: "Reply 'no' to opt out.", addSignature: true, addOptOut: true };
    const once = composeEmailBody("Hi Ayesha", opts);
    expect(once).toBe("Hi Ayesha\n\nAhmad\nSEO\n\nReply 'no' to opt out.");
    expect(composeEmailBody(once, opts)).toBe(once);
  });

  it("respects the toggles", () => {
    expect(composeEmailBody("Hi", { signature: "A", optOut: "B", addSignature: false, addOptOut: false })).toBe("Hi");
  });

  it("builds Gmail and mailto links with encoded text", () => {
    const g = gmailComposeUrl("a@b.example", "Quick note & idea", "Line 1\nLine 2");
    expect(g).toContain("view=cm");
    expect(g).toContain("to=a%40b.example");
    expect(g).toContain("su=Quick%20note%20%26%20idea");
    expect(g).toContain("body=Line%201%0ALine%202");
    expect(mailtoUrl("a@b.example", "Hi there", "x")).toBe("mailto:a%40b.example?subject=Hi%20there&body=x");
  });
});
