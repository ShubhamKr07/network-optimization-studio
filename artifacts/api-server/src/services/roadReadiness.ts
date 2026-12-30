import type { PrecheckError } from "./precheck.js";
import type { ResolvedOverlay } from "../solver/pmedian.js";

/** ROAD (spec §7.3) — the two Road readiness errors, from the resolver's own lists (already net of saved overrides and
 *  restricted to the active network). One body for the six models (precheck.ts) and Super (precheckSuper.ts), so the
 *  readiness panel and the solve error say the same thing. `road: true` lets the studio tell "fetch on Run resolves this". */
export function roadReadinessErrors(resolved: ResolvedOverlay): PrecheckError[] {
  const { missing = [], unroutable = [] } = resolved;
  const errors: PrecheckError[] = [];
  if (missing.length > 0) errors.push({ code: "completeness", road: true, message: `Road distances are missing for ${missing.length} pairs. Fetch road distances first.` });
  if (unroutable.length > 0) {
    const named = unroutable.slice(0, 5).map((p) => `${p.fromId} to ${p.toId}`).join(", ");
    const more = unroutable.length > 5 ? ` and ${unroutable.length - 5} more` : "";
    errors.push({ code: "completeness", road: true, message: `No road route exists for ${unroutable.length} pairs (${named}${more}). Enter a distance for each below, or choose another method.` });
  }
  return errors;
}
