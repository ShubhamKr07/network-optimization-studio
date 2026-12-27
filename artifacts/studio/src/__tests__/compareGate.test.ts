import { describe, it, expect } from "vitest";
import { COMPARE_NEEDS_TWO, compareLockReason, solvedCount } from "@/lib/compareGate";

const sc = (modelId: string, result: unknown | null) => ({ modelId, result });

describe("compareGate (MUX-2)", () => {
  it("counts only this model's scenarios that have a stored result", () => {
    const list = [sc("a", {}), sc("a", null), sc("b", {}), sc("a", { stale: true })];
    expect(solvedCount(list, "a")).toBe(2);
    expect(solvedCount([], "a")).toBe(0);
  });
  it("locks below two, unlocks at two", () => {
    expect(compareLockReason(0)).toBe(COMPARE_NEEDS_TWO);
    expect(compareLockReason(1)).toBe(COMPARE_NEEDS_TWO);
    expect(compareLockReason(2)).toBeNull();
  });
});
