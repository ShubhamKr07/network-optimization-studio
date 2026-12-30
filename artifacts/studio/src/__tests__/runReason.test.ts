import { describe, it, expect } from "vitest";
import { runDisabledReason, type RunReasonInput } from "@/lib/runReason";

const base: RunReasonInput = { hasScenario: true, browsingHistory: false, solveActive: false, solveIsHere: false, solveSeconds: 0, blocked: null };

describe("runDisabledReason (MPF-1, F8/F10)", () => {
  it("is null when Run is allowed", () => expect(runDisabledReason(base)).toBeNull());
  it("no scenario", () => expect(runDisabledReason({ ...base, hasScenario: false })).toEqual({ kind: "no-scenario", text: "Create a scenario first" }));
  it("a solve here names its age (O16)", () =>
    expect(runDisabledReason({ ...base, solveActive: true, solveIsHere: true, solveSeconds: 12 })).toEqual({ kind: "solving", text: "Solving… (started 12 s ago) · can't be stopped; ends by itself within Max time" }));
  it("ROAD-6b: while the road fetch runs (no job yet) only the fetching state shows", () => {
    const r = runDisabledReason({ ...base, solveActive: true, solveIsHere: true, solveSeconds: 1, fetchingRoad: true });
    expect(r?.text).toBe("Fetching road distances…");
    expect(r?.text).not.toMatch(/Solving|stopped/);
  });
  it("a solve elsewhere says so (the solve lock is global)", () =>
    expect(runDisabledReason({ ...base, solveActive: true, solveIsHere: false, solveSeconds: 3 })?.text).toBe("Another scenario is solving (started 3 s ago)"));
  it("history", () =>
    expect(runDisabledReason({ ...base, browsingHistory: true })).toEqual({ kind: "history", text: "You're viewing an earlier run. Go to the latest run to run the optimizer." }));
  it("blocked passes the existing sentence through", () =>
    expect(runDisabledReason({ ...base, blocked: "Max time must be above 0." })).toEqual({ kind: "blocked", text: "Max time must be above 0." }));
  it("a solve outranks history and blocked", () =>
    expect(runDisabledReason({ ...base, solveActive: true, solveIsHere: true, browsingHistory: true, blocked: "x" })?.kind).toBe("solving"));
});
