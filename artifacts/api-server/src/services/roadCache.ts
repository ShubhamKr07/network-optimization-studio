import { db, pool, roadDistanceCacheTable } from "@workspace/db";

// ROAD — the shared road-distance cache (spec §5). One producer of `pair_key`, immutable rows.
import { ROAD_PROFILE, pairKey, type Coord } from "./roadPairKey.js";
export { ROAD_PROFILE, pairKey, type Coord };

export interface RoadCacheEntry { miles: number | null; fetchedAt: Date }

const CHUNK = 5_000;

export async function lookupRoad(keys: string[]): Promise<Map<string, RoadCacheEntry>> {
  const out = new Map<string, RoadCacheEntry>();
  for (let i = 0; i < keys.length; i += CHUNK) {
    const { rows } = await pool.query<{ pair_key: string; miles: number | null; fetched_at: Date }>(
      "select pair_key, miles, fetched_at from road_distance_cache where pair_key = any($1)", [keys.slice(i, i + CHUNK)]);
    for (const r of rows) out.set(r.pair_key, { miles: r.miles, fetchedAt: r.fetched_at });
  }
  return out;
}

/** Cache rows for the given pairs, keyed by `pairKey` (the one lookup the resolver and the distance table share). */
export const lookupRoadPairs = (pairs: { from: Coord; to: Coord }[]) => lookupRoad([...new Set(pairs.map((p) => pairKey(p.from, p.to)))]);

/** Insert-only (ON CONFLICT DO NOTHING): the first stored value for a key is final. Returns rows actually inserted. */
export async function storeRoad(rows: { key: string; miles: number | null }[], fetchedAt?: Date): Promise<number> {
  let inserted = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const got = await db.insert(roadDistanceCacheTable)
      .values(rows.slice(i, i + CHUNK).map((r) => ({ pairKey: r.key, miles: r.miles, ...(fetchedAt ? { fetchedAt } : {}) })))
      .onConflictDoNothing().returning({ k: roadDistanceCacheTable.pairKey });
    inserted += got.length;
  }
  return inserted;
}
