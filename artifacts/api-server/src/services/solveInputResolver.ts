import { getManifest } from "../registry/modelRegistry.js";
import { resolveOverlay } from "./distanceMethod.js";
import { requiredRoadPairs } from "./activeNetwork.js";
import { lookupRoadPairs } from "./roadCache.js";
import type { ResolvedSolveInput, SolveInput } from "../solver/pmedian.js";

// MUX-9 (CX-1) — the ONLY caller of `resolveOverlay`. Called once, by the
// enqueue authority; everything downstream (job hash, cache key, snapshot,
// buildPayload, cache hit, recovery) consumes the returned object and never
// resolves again. Async because Road reads the shared cache (one lookup, here).
export async function resolveSolveInput(row: { modelId: string; inputs: unknown }): Promise<ResolvedSolveInput> {
  const input = row as SolveInput;
  const method = (row.inputs as { distanceMethod?: string }).distanceMethod;
  // Gate on the manifest capability, never the model id: super-model's own
  // `distanceMethod` (haversine/circuity/road) is a different field and must pass through.
  const caps = getManifest(row.modelId)?.capabilities;
  const offered = (caps?.distanceMethods as string[] | undefined) ?? [];
  // Road is gated on `supportsRoadDistances`, never on `distanceMethods` (RS-8). super-model's own "road" is ROAD-3.
  const isRoad = method === "road" && !!caps?.supportsRoadDistances && row.modelId !== "super-model";
  if (!method || method === "textbook" || (!isRoad && !offered.includes(method))) return { ...input, resolved: null };
  const inputs = row.inputs as object;
  const road = isRoad ? await lookupRoadPairs(requiredRoadPairs(row.modelId, inputs)) : undefined;
  const resolved = resolveOverlay(row.modelId, inputs, road);
  return { ...input, resolved };
}
