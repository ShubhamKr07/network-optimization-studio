import { describe, it, expect } from "vitest";
import { pPresets, pProblem } from "@/lib/pPresets";

describe("pPresets (MUX-15 N5)", () => {
  it("is a fixed list bounded by pMax, never by P", () => {
    expect(pPresets(50)).toEqual([1, 2, 3, 4, 5, 7, 10, 15, 20, 25]);
    expect(pPresets(26)).toEqual([1, 2, 3, 4, 5, 7, 10, 15, 20, 25]);
    expect(pPresets(5)).toEqual([1, 2, 3, 4, 5]);
    expect(pPresets(1)).toEqual([1]);
  });
  it("never offers a value above pMax", () => {
    expect(Math.max(...pPresets(6))).toBeLessThanOrEqual(6);
  });
  it("offers at least P 1 even for a degenerate bound", () => {
    expect(pPresets(0)).toEqual([1]);
  });
});

describe("pProblem (MPR-10c F1/F2)", () => {
  it("P above the candidate count", () => {
    expect(pProblem(32, 26, 0)?.short).toBe("P can't exceed 26 candidates.");
    expect(pProblem(2, 1, 0)?.short).toBe("P can't exceed 1 candidate.");
  });
  it("forced-open above P", () => {
    expect(pProblem(2, 26, 3)?.short).toBe("3 sites are forced open, more than P (2).");
  });
  it("no problem otherwise, and none without P", () => {
    expect(pProblem(26, 26, 26)).toBeNull();
    expect(pProblem(undefined, 0, 0)).toBeNull();
  });
});
