import { describe, expect, it } from "vitest";
import { safeHref } from "./safe-href";

describe("safeHref", () => {
  it("keeps http(s) links", () => {
    expect(safeHref("https://meet.google.com/abc-defg")).toBe("https://meet.google.com/abc-defg");
    expect(safeHref(" http://example.com/jobs ")).toBe("http://example.com/jobs");
  });

  it("rejects script and other schemes", () => {
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("JaVaScRiPt:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safeHref("mailto:jobs@example.com")).toBeNull();
  });

  it("rejects text that isn't a URL", () => {
    expect(safeHref("Office, 2nd floor")).toBeNull();
    expect(safeHref("")).toBeNull();
    expect(safeHref(null)).toBeNull();
  });
});
