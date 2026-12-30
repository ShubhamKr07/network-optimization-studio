export type RunReasonKind = "no-scenario" | "solving" | "other-solving" | "history" | "blocked";
export interface RunReasonInput {
  hasScenario: boolean;
  browsingHistory: boolean;
  /** A solve is active (saving or solving), including one hidden by Keep working. */
  solveActive: boolean;
  /** The active solve belongs to the open scenario. */
  solveIsHere: boolean;
  solveSeconds: number;
  /** ROAD-6b — the pre-solve road fetch is running; no job exists yet. */
  fetchingRoad?: boolean;
  /** Workspace's existing solveBlockedReason (autosave error, objective hint, draft, P limit, Super readiness). */
  blocked: string | null;
}

/** MPF-1 (F8/F10) — why Run is disabled, or null when it is allowed. */
export function runDisabledReason(i: RunReasonInput): { kind: RunReasonKind; text: string } | null {
  if (!i.hasScenario) return { kind: "no-scenario", text: "Create a scenario first" };
  if (i.solveActive) {
    if (i.solveIsHere && i.fetchingRoad) return { kind: "solving", text: "Fetching road distances…" };
    return i.solveIsHere
      ? { kind: "solving", text: `Solving… (started ${i.solveSeconds} s ago) · can't be stopped; ends by itself within Max time` }
      : { kind: "other-solving", text: `Another scenario is solving (started ${i.solveSeconds} s ago)` };
  }
  if (i.browsingHistory) return { kind: "history", text: "You're viewing an earlier run. Go to the latest run to run the optimizer." };
  if (i.blocked) return { kind: "blocked", text: i.blocked };
  return null;
}
