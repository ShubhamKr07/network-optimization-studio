/** MUX-15 (N5) — fixed quick P choices up to pMax; they never move with P, so a P above the bound cannot reshuffle them. */
const P_QUICK = [1, 2, 3, 4, 5, 7, 10, 15, 20, 25];
export function pPresets(pMax: number): number[] {
  const hi = Math.max(1, pMax);
  return P_QUICK.filter(n => n <= hi);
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
