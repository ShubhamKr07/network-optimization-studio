// MUX-13 (D-9, F24): plain wording for a reused result - no "(reused)" jargon.
import { describe, it, expect } from "vitest";
import { reusedResultLabel, compareRuntimeText } from "@/lib/solveRunTime";
import { SOLVE_QUIPS } from "@/lib/solveQuips";

describe("reused result wording (MUX-13)", () => {
  it("reusedResultLabel is a plain sentence, null when fresh", () => {
    expect(reusedResultLabel({ reused: true, runTimeSec: 7.14 })).toBe("Same inputs as an earlier run: result reused (originally 7.1 s)");
    expect(reusedResultLabel({ reused: false, runTimeSec: 7.14 })).toBeNull();
  });
  it("compareRuntimeText never says '(reused)'", () => {
    expect(compareRuntimeText({ reused: true, runTimeSec: 7.14 })).toBe("7.1 s, same inputs as an earlier run, result reused");
    expect(compareRuntimeText({ reused: false, runTimeSec: 0.449 })).toBe("0.45s");
  });
  it("the running overlay says no 'Branching and bounding'", () => {
    expect(SOLVE_QUIPS[0]).toBe("Searching for the best plan…");
    expect(SOLVE_QUIPS.join(" ")).not.toMatch(/branching and bounding/i);
  });
});
