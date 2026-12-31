// RRT — the persisted route queue. Lane identity lives in roadRouteLanes.ts (DB-free) and is re-exported here, so
// the queue, the endpoint and the script all use the same `laneKey`/`laneIndex`/`laneKeys` (RT-9).
import { inArray, sql } from "drizzle-orm";
import { db, roadRouteCacheTable, roadRoutePendingTable } from "@workspace/db";
import { lookupRoad, type Executor } from "./roadCache.js";
import { laneKeys, roadRoutesEnabled, type LaneEdge } from "./roadRouteLanes.js";
import { ROUTE_CACHE_BUDGET_BYTES, ROUTE_MAX_ENQUEUE } from "./roadRouteConfig.js";

export * from "./roadRouteLanes.js";

let bytesMemo: { at: number; bytes: number } | null = null;
let bytesForTests: number | null = null;
/** Test-only seam (module variable, like setLockedModelsForTests). */
export const setRouteCacheBytesForTests = (n: number | null) => { bytesForTests = n; bytesMemo = null; };
/** pg_total_relation_size of the cache, read at most once per 60 s per process. */
export async function routeCacheBytes(ex: Pick<typeof db, "execute"> = db): Promise<number> {
  if (bytesForTests !== null) return bytesForTests;
  const now = Date.now();
  if (bytesMemo && now - bytesMemo.at < 60_000) return bytesMemo.bytes;
  const r = await ex.execute(sql`select pg_total_relation_size('road_route_cache') as b`);
  bytesMemo = { at: now, bytes: Number((r.rows[0] as { b: string | number }).b) };
  return bytesMemo.bytes;
}

const CHUNK = 5_000;
type QueueExecutor = Executor & Pick<typeof db, "execute">;
export interface EnqueueResult { queued: number; cached: number; skipped: number; budgetFull: boolean }

/** Queue the uncached lanes of a Road result. A no-op unless ROAD_ROUTES_ENABLED is verify/1 and a key is set (RT-7). Callers swallow errors. */
export async function enqueueRoadRoutes(o: { modelId: string; inputs: object; edges: LaneEdge[] }, ex: QueueExecutor = db): Promise<EnqueueResult> {
  const none: EnqueueResult = { queued: 0, cached: 0, skipped: 0, budgetFull: false };
  if (!roadRoutesEnabled()) return none;
  const lanes = laneKeys(o.modelId, o.inputs, o.edges).filter((l) => !l.zero);   // RT-16
  const keys = [...new Set(lanes.map((l) => l.key))];
  if (!keys.length) return none;
  const cached = new Set<string>();
  for (let i = 0; i < keys.length; i += CHUNK)
    for (const r of await ex.select({ k: roadRouteCacheTable.pairKey }).from(roadRouteCacheTable).where(inArray(roadRouteCacheTable.pairKey, keys.slice(i, i + CHUNK)))) cached.add(r.k);
  const matrix = await lookupRoad(lanes.filter((l) => !cached.has(l.key)).map((l) => l.matrixKey), ex);
  let skipped = 0;
  const todo = new Map<string, (typeof lanes)[number]>();
  for (const l of lanes) {
    if (cached.has(l.key) || todo.has(l.key)) continue;
    if (matrix.get(l.matrixKey)?.miles === null) { skipped++; continue; }   // RT-3: the matrix says no route; a Directions request cannot do better
    todo.set(l.key, l);
  }
  if ((await routeCacheBytes(ex)) > ROUTE_CACHE_BUDGET_BYTES) return { queued: 0, cached: cached.size, skipped, budgetFull: true };
  const rows = [...todo.values()].slice(0, ROUTE_MAX_ENQUEUE).map((l) => ({ pairKey: l.key, fromLat: l.from.lat, fromLng: l.from.lng, toLat: l.to.lat, toLng: l.to.lng }));
  const got = rows.length ? await ex.insert(roadRoutePendingTable).values(rows).onConflictDoNothing().returning({ k: roadRoutePendingTable.pairKey }) : [];
  return { queued: got.length, cached: cached.size, skipped, budgetFull: false };
}
