import { inArray } from "drizzle-orm";
import { db, roadDistanceCacheTable } from "@workspace/db";

// ROAD — the shared road-distance cache (spec §5). One producer of `pair_key`, immutable rows.
import { ROAD_PROFILE, pairKey, type Coord } from "./roadPairKey.js";
export { ROAD_PROFILE, pairKey, type Coord };

export interface RoadCacheEntry { miles: number | null; fetchedAt: Date }

const CHUNK = 5_000;

/** `db` or a transaction. A caller already inside `db.transaction` MUST pass its `tx`: a second pool connection taken while
 *  the transaction holds one deadlocks the pool once every connection is parked in such a transaction (ROAD-R1 H1). */
export type Executor = Pick<typeof db, "select" | "insert">;

export async function lookupRoad(keys: string[], ex: Executor = db): Promise<Map<string, RoadCacheEntry>> {
  const out = new Map<string, RoadCacheEntry>();
  for (let i = 0; i < keys.length; i += CHUNK) {
    const rows = await ex.select().from(roadDistanceCacheTable).where(inArray(roadDistanceCacheTable.pairKey, keys.slice(i, i + CHUNK)));
    for (const r of rows) out.set(r.pairKey, { miles: r.miles, fetchedAt: r.fetchedAt });
  }
  return out;
}

/** Cache rows for the given pairs, keyed by `pairKey` (the one lookup the resolver and the distance table share). */
export const lookupRoadPairs = (pairs: { from: Coord; to: Coord }[], ex: Executor = db) => lookupRoad([...new Set(pairs.map((p) => pairKey(p.from, p.to)))], ex);

/** Insert-only (ON CONFLICT DO NOTHING): the first stored value for a key is final. Returns rows actually inserted. */
export async function storeRoad(rows: { key: string; miles: number | null }[], fetchedAt?: Date, ex: Executor = db): Promise<number> {
  let inserted = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const got = await ex.insert(roadDistanceCacheTable)
      .values(rows.slice(i, i + CHUNK).map((r) => ({ pairKey: r.key, miles: r.miles, ...(fetchedAt ? { fetchedAt } : {}) })))
      .onConflictDoNothing().returning({ k: roadDistanceCacheTable.pairKey });
    inserted += got.length;
  }
  return inserted;
}
