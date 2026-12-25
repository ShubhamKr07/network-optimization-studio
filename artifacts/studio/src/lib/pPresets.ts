/** DU-2.8 — quick P choices around the current value; manifests carry no default P. */
export function pPresets(p: number, pMax: number): number[] {
  const hi = Math.max(1, pMax);
  p = Math.min(p, hi); // a P above the bound still gets presets (they pull it back in range)
  const out = new Set<number>();
  for (let n = p - 2; n <= p + 2; n++) if (n >= 1 && n <= hi) out.add(n);
  return [...out].sort((a, b) => a - b);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** MPR-10c (F1/F2) — why this P cannot be solved, where the studio can know it: more P than candidates
 * that can open, or more forced-open sites than P. `short` fits the Run reason; `cause` fits a no-plan result. */
export function pProblem(p: number | undefined, candidates: number, forcedOpen: number): { short: string; cause: string } | null {
  if (p == null) return null;
  if (p > candidates) {
    return { short: `P can't exceed ${plural(candidates, "candidate", "candidates")}.`, cause: `P is ${p}, but only ${plural(candidates, "candidate", "candidates")} can open.` };
  }
  if (forcedOpen > p) {
    return { short: `${plural(forcedOpen, "site is", "sites are")} forced open, more than P (${p}).`, cause: `${plural(forcedOpen, "site is", "sites are")} forced open, more than P (${p}).` };
  }
  return null;
}

export const GENERIC_NO_PLAN_CAUSE = "These settings can't all be met. Check P, any forced-open or closed sites, and capacity limits.";
