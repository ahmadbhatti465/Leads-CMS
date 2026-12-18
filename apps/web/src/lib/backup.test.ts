import { describe, expect, it } from "vitest";
import { backupsAvailable } from "./backup";

describe("backupsAvailable", () => {
  it("is off on Vercel and on everywhere else", () => {
    expect(backupsAvailable({ VERCEL: "1" })).toBe(false);
    expect(backupsAvailable({})).toBe(true);
  });
});
