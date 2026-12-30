// ROAD — the one `pair_key` producer, in a module with no database import so the offline expected-key script can use it.
export const ROAD_PROFILE = "driving-hgv";
export interface Coord { lat: number; lng: number }

// toFixed(5) is about one metre; "-0.00000" (a tiny negative) is normalised so it equals "0.00000".
const f5 = (x: number): string => { const s = x.toFixed(5); return s === "-0.00000" ? "0.00000" : s; };

/** Directional: A|B and B|A are different rows (an ORS matrix is sources to destinations). */
export const pairKey = (from: Coord, to: Coord): string =>
  `${ROAD_PROFILE}|${f5(from.lat)},${f5(from.lng)}|${f5(to.lat)},${f5(to.lng)}`;


/** "fromId|toId" of every row a student authored (no `estimated` flag) — the one definition of a saved pair, shared with the overlay merge. */
export const nonEstimatedKeys = (rows: { fromId: string; toId: string; estimated?: boolean }[]): Set<string> =>
  new Set(rows.filter((r) => !r.estimated).map((r) => r.fromId + "|" + r.toId));
