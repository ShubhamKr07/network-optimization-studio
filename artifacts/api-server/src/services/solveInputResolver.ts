import { getManifest } from "../registry/modelRegistry.js";
import { resolveOverlay } from "./distanceMethod.js";
import type { ResolvedSolveInput, SolveInput } from "../solver/pmedian.js";

// MUX-9 (CX-1) — the ONLY caller of `resolveOverlay`. Called once, by the
// enqueue authority; everything downstream (job hash, cache key, snapshot,
// buildPayload, cache hit, recovery) consumes the returned object and never
// resolves again. Async because Road (MUX-11) will read the shared cache.
export async function resolveSolveInput(row: { modelId: string; inputs: unknown }): Promise<ResolvedSolveInput> {
  const input = row as SolveInput;
  const method = (row.inputs as { distanceMethod?: string }).distanceMethod;
  // Gate on the manifest capability, never the model id: super-model's own
  // `distanceMethod` (haversine/circuity/road) is a different field and must pass through.
  const offered = (getManifest(row.modelId)?.capabilities.distanceMethods as string[] | undefined) ?? [];
  if (!method || method === "textbook" || !offered.includes(method)) return { ...input, resolved: null };
  const { pairs, digest } = resolveOverlay(row.modelId, row.inputs as object);
  return { ...input, resolved: { method: method as "haversine", pairs, digest } };
}
