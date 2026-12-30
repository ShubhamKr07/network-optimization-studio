// MUX-9 — display helpers for a scenario's distance method. Absent means Textbook.
export type DistanceMethodKey = "textbook" | "haversine" | "road";

export const DISTANCE_METHOD_LABELS: Record<DistanceMethodKey, string> = {
  textbook: "Textbook",
  haversine: "Haversine (straight-line)",
  road: "Road (truck routes)",
};

const asKey = (v: unknown): DistanceMethodKey => (v === "haversine" || v === "road" ? v : "textbook");

/**
 * The method to SHOW. Once a result exists its own stamp (`details.distanceMethod`)
 * is the truth — a result cached before the stamp existed was always Textbook —
 * and the scenario's current inputs must never relabel it. With no result
 * (`details` null/undefined), the inputs are what the next solve will use.
 */
export function distanceMethodOf(
  inputs: { distanceMethod?: unknown } | null | undefined,
  details: Record<string, unknown> | null | undefined,
): DistanceMethodKey {
  return asKey(details ? details.distanceMethod : inputs?.distanceMethod);
}
