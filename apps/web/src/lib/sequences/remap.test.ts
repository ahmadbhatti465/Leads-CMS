import { describe, expect, it } from "vitest";
import { remapStepIndex } from "./remap";

describe("remapStepIndex", () => {
  const old = ["a", "b", "c", "d"];

  it("keeps the same step when nothing changed", () => {
    expect(remapStepIndex(old, 2, old)).toBe(2);
  });

  it("follows the step when an earlier one is deleted (no skipped step)", () => {
    // Waiting on "c"; "a" is deleted → "c" is now index 1.
    expect(remapStepIndex(old, 2, ["b", "c", "d"])).toBe(1);
  });

  it("continues with the next surviving step when the current one is deleted", () => {
    expect(remapStepIndex(old, 1, ["a", "c", "d"])).toBe(1); // "b" gone → "c"
    expect(remapStepIndex(old, 1, ["a", "d"])).toBe(1); // "b","c" gone → "d"
  });

  it("does not send steps inserted before the current position", () => {
    expect(remapStepIndex(old, 2, ["a", "new", "b", "c", "d"])).toBe(3);
  });

  it("follows reordered steps", () => {
    expect(remapStepIndex(old, 1, ["b", "a", "c", "d"])).toBe(0);
  });

  it("finishes the enrollment when nothing after the current step survives", () => {
    expect(remapStepIndex(old, 2, ["a", "b"])).toBe(2);
    expect(remapStepIndex(old, 2, ["a", "b", "new"])).toBe(2); // continues with the new tail step
    expect(remapStepIndex(old, 4, old)).toBe(4); // already finished
    expect(remapStepIndex(old, 0, [])).toBe(0);
  });
});
