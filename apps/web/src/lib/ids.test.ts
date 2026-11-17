import { describe, expect, it } from "vitest";
import { isId, pickCustomValues } from "./ids";

describe("isId", () => {
  it("accepts plain id strings", () => {
    expect(isId("cmwl4s8s601rnv7bc8dl5qo9n")).toBe(true);
  });

  it("rejects operator objects, empty and oversized values", () => {
    expect(isId({ $ne: null })).toBe(false);
    expect(isId(["a"])).toBe(false);
    expect(isId("")).toBe(false);
    expect(isId("x".repeat(65))).toBe(false);
    expect(isId(null)).toBe(false);
  });
});

describe("pickCustomValues", () => {
  it("drops keys that aren't defined custom fields", () => {
    expect(pickCustomValues({ budget: "100", "$where": "x", "a.b": "y" }, ["budget"])).toEqual({ budget: "100" });
  });
});
