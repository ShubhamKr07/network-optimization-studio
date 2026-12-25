import type { SolveResult } from "@workspace/api-client-react";

// MPR-4c — the ONE place that decides how a solve's run time reads. A result
// served from the result cache carries `reused: true` and its runTimeSec is the
// ORIGINAL solve's time, so it must never be shown as a fresh (or "0.0 s") run.
// Returns null for a fresh solve; callers then keep their existing timing text.
export function reusedResultLabel(result: Pick<SolveResult, "reused" | "runTimeSec"> | null | undefined): string | null {
  return result?.reused ? `Reused saved result (originally ${result.runTimeSec.toFixed(1)} s)` : null;
}

// MPR-6 (O13) — the Compare table's runtime cell: a reused result reads "7.1 s (reused)" (its time is the
// ORIGINAL solve's); a fresh one keeps the table's existing two-decimal text. The CSV stays numeric.
export function compareRuntimeText(result: Pick<SolveResult, "reused" | "runTimeSec">): string {
  return result.reused ? `${result.runTimeSec.toFixed(1)} s (reused)` : `${result.runTimeSec.toFixed(2)}s`;
}
