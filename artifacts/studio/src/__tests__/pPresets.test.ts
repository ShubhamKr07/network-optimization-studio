import { describe, it, expect } from "vitest";
import { pPresets, pProblem } from "@/lib/pPresets";

describe("pPresets", () => {
  it("P ± 2 clamped to 1..pMax", () => {
    expect(pPresets(3, 50)).toEqual([1, 2, 3, 4, 5]);
    expect(pPresets(1, 50)).toEqual([1, 2, 3]);
    expect(pPresets(26, 26)).toEqual([24, 25, 26]);
    expect(pPresets(2, 2)).toEqual([1, 2]);
  });
});

describe("pPresets above the bound (MPR-10c F1)", () => {
  it("never offers a value above pMax, even when P itself is above it", () => {
    expect(pPresets(32, 26)).toEqual([24, 25, 26]);
    expect(Math.max(...pPresets(50, 26))).toBe(26);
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
