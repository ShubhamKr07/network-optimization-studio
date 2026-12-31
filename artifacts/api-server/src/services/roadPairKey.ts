// ROAD — the one `pair_key` producer, in a module with no database import so the offline expected-key script can use it.
export const ROAD_PROFILE = "driving-hgv";
export interface Coord { lat: number; lng: number }

// toFixed(5) is about one metre; "-0.00000" (a tiny negative) is normalised so it equals "0.00000".
const f5 = (x: number): string => { const s = x.toFixed(5); return s === "-0.00000" ? "0.00000" : s; };

// R-14: two built-in sites sit off-road beyond ORS's snap radius (no route from anywhere). The ROAD lookup (pair_key and the
// ORS request) uses the city centre instead; markers, Haversine, Circuity, Textbook and the datasets keep the original point.
// Keyed by the original coordinate as pairKey rounds it, so it applies to every model/entity at that coordinate.
const ROUTING_POINTS = new Map<string, Coord>([
  ["34.04000,-80.89000", { lat: 34.0007, lng: -81.0348 }],     // C37 Columbia, SC (p-median-us, max-coverage-us)
  ["41.56000,-110.27000", { lat: 41.5875, lng: -109.2029 }],   // transport-coal mine WY, Rock Springs, WY
]);
/** The point a road lookup uses for `p` (same object when untouched). The ONE place road Pts are remapped. */
export const routingPt = <T extends Coord>(p: T): T => {
  const r = ROUTING_POINTS.get(`${f5(p.lat)},${f5(p.lng)}`);
  return r ? { ...p, ...r } : p;
};

/** Directional: A|B and B|A are different rows (an ORS matrix is sources to destinations). */
export const pairKey = (from: Coord, to: Coord): string =>
  `${ROAD_PROFILE}|${f5(from.lat)},${f5(from.lng)}|${f5(to.lat)},${f5(to.lng)}`;


/** RT-17: bump to refetch every shape (rows are immutable, so a new version just stops referencing the old rows). Matrix keys stay `pairKey`. */
export const ROUTE_KEY_VERSION = 2;
/** The ONE key of road_route_cache / road_route_pending rows. */
export const routeKey = (from: Coord, to: Coord): string => `v${ROUTE_KEY_VERSION}|${pairKey(from, to)}`;
/** RT-16: from and to are the same point (a warehouse and customer in one city): ORS rejects it, and it is drawn as the point it is. */
export const isZeroLength = (from: Coord, to: Coord): boolean => f5(from.lat) === f5(to.lat) && f5(from.lng) === f5(to.lng);

/** "fromId|toId" of every row a student authored (no `estimated` flag) — the one definition of a saved pair, shared with the overlay merge. */
export const nonEstimatedKeys = (rows: { fromId: string; toId: string; estimated?: boolean }[]): Set<string> =>
  new Set(rows.filter((r) => !r.estimated).map((r) => r.fromId + "|" + r.toId));
