export const COMPARE_NEEDS_TWO = "Compare needs two scenarios of this model that have been solved.";

/** Number of the model's scenarios with a stored result (stale and no-plan ones count: CompareTab explains them). */
export function solvedCount(scenarios: ReadonlyArray<{ modelId: string; result: unknown | null }>, modelId: string): number {
  return scenarios.filter(s => s.modelId === modelId && s.result != null).length;
}

/** null = unlocked. */
export function compareLockReason(solved: number): string | null {
  return solved >= 2 ? null : COMPARE_NEEDS_TWO;
}
