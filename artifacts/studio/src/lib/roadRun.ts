import type { RoadFetchResult, RoadPairRef } from "@workspace/api-client-react";
import { describeRoadError } from "@/lib/describeRoadError";

/** The one wording for a capped fetch; the panel/dialog say "Fetch", Run says "Run". */
export const roadPartialMessage = (fetched: number, remaining: number, again: "Fetch" | "Run") =>
  `Fetched ${fetched}, ${remaining} remaining. ${again} again to continue.`;

export type RoadRunDecision =
  | { kind: "proceed" }
  | { kind: "blockUnroutable"; pairs: RoadPairRef[] }
  | { kind: "blockRemaining"; message: string }
  | { kind: "blockError"; message: string };

/** Spec §8.4 — what Run Optimizer does with the outcome of its pre-solve road fetch. Unroutable wins over remaining:
 *  the student can act on it at once, whereas "run again" would only land on the same form. */
export function decideRoadRun(out: { result: RoadFetchResult } | { error: unknown }): RoadRunDecision {
  if ("error" in out) return { kind: "blockError", message: describeRoadError(out.error) };
  const { unroutablePairs, remaining, fetched } = out.result;
  if (unroutablePairs.length > 0) return { kind: "blockUnroutable", pairs: unroutablePairs };
  if (remaining > 0) return { kind: "blockRemaining", message: roadPartialMessage(fetched, remaining, "Run") };
  return { kind: "proceed" };
}
