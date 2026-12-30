import { db } from "@workspace/db";
import { getManifest } from "../registry/modelRegistry.js";
import { resolveOverlay } from "./distanceMethod.js";
import { requiredRoadPairs, type RoadPair as RequiredPair } from "./activeNetwork.js";
import { lookupRoad, lookupRoadPairs, pairKey, storeRoad, type Executor, type RoadCacheEntry } from "./roadCache.js";
import { validRoadPairs } from "./superRoad.js";
import { pairKey as legacyKey, type SuperInputs } from "../validation/inputs/superInputs.js";
import type { ResolvedSolveInput, SolveInput } from "../solver/pmedian.js";

/** D-16 — lazy adoption of a legacy per-scenario `roadDistances` blob into the shared cache. Only required pairs the cache
 *  lacks and whose coordinates still match (`validRoadPairs`) are inserted, with the blob's own `fetchedAt`; the blob and
 *  the scenario row are never touched, and a second resolve finds the rows and inserts nothing. Returns the lookup map with
 *  the adopted rows merged in (re-read, so a concurrent first writer's value wins, as everywhere else in the cache). */
export async function adoptLegacyRoad(v: SuperInputs, required: RequiredPair[], found: Map<string, RoadCacheEntry>, ex: Executor = db): Promise<Map<string, RoadCacheEntry>> {
  const legacy = new Map(validRoadPairs(v).map(p => [legacyKey(p.fromId, p.toId), p.miles]));
  const adopt = required.flatMap(p => {
    const miles = legacy.get(legacyKey(p.from.id, p.to.id));
    return miles === undefined || found.has(pairKey(p.from, p.to)) ? [] : [{ key: pairKey(p.from, p.to), miles }];
  });
  if (adopt.length === 0) return found;
  await storeRoad(adopt, new Date(v.roadDistances!.fetchedAt), ex);
  for (const [k, e] of await lookupRoad(adopt.map(a => a.key), ex)) found.set(k, e);
  return found;
}

// MUX-9 (CX-1) — the ONLY caller of `resolveOverlay`. Called once, by the
// enqueue authority; everything downstream (job hash, cache key, snapshot,
// buildPayload, cache hit, recovery) consumes the returned object and never
// resolves again. Async because Road reads the shared cache (one lookup, here). A caller inside a transaction passes its `tx`
// (enqueueScenarioSolve does): the cache read/adoption then runs on that connection, never a second one from the pool.
export async function resolveSolveInput(row: { modelId: string; inputs: unknown }, ex: Executor = db): Promise<ResolvedSolveInput> {
  const input = row as SolveInput;
  const method = (row.inputs as { distanceMethod?: string }).distanceMethod;
  // Gate on the manifest capability, never the model id: super-model's own
  // `distanceMethod` (haversine/circuity/road) is a different field and must pass through.
  const caps = getManifest(row.modelId)?.capabilities;
  const offered = (caps?.distanceMethods as string[] | undefined) ?? [];
  // Road is gated on `supportsRoadDistances`, never on `distanceMethods` (RS-8); super-model's own "road" included.
  const isRoad = method === "road" && !!caps?.supportsRoadDistances;
  if (!method || method === "textbook" || (!isRoad && !offered.includes(method))) return { ...input, resolved: null };
  const inputs = row.inputs as object;
  const required = isRoad ? requiredRoadPairs(row.modelId, inputs) : [];
  let road = isRoad ? await lookupRoadPairs(required, ex) : undefined;
  if (road && row.modelId === "super-model") road = await adoptLegacyRoad(inputs as SuperInputs, required, road, ex);   // D-16
  const resolved = resolveOverlay(row.modelId, inputs, road);
  return { ...input, resolved };
}
