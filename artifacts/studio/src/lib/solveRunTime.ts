import type { SolveResult } from "@workspace/api-client-react";

// MPR-4c — the ONE place that decides how a solve's run time reads. A result
// served from the result cache carries `reused: true` and its runTimeSec is the
// ORIGINAL solve's time, so it must never be shown as a fresh (or "0.0 s") run.
// Returns null for a fresh solve; callers then keep their existing timing text.
export function reusedResultLabel(result: Pick<SolveResult, "reused" | "runTimeSec"> | null | undefined): string | null {
  return result?.reused ? `Reused saved result (originally ${result.runTimeSec.toFixed(1)} s)` : null;
}
