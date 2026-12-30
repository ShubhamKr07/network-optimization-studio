import { nonEstimatedKeys, routingPt } from "./roadPairKey.js";
import { enumerateRoadPairs, legsFor, type PairLeg, type Pt } from "./distanceMethod.js";
import {
  BRAZIL_DATASET, DEFAULT_DATASET, MAX_COVERAGE_DATASET,
  buildActiveJadeIds, buildActivePMedianIds, buildActiveTransportIds, buildActiveTwoEchelonIds,
} from "./precheck.js";

// ROAD (R-9, RS-1) — the pairs a Road solve REQUIRES: the model's full matrix restricted to the entities its solver can
// use. One branch per model, each calling the helper that model's own precheck already uses, so the road requirement
// cannot drift from the active rules it mirrors. forced_open counts as usable everywhere.
type Inputs = object;
export type RoadPair = { from: Pt; to: Pt; leg?: PairLeg };

/** Active ids per leg, in the same order as `legsFor`. */
function activeIdsByLeg(modelId: string, inputs: Inputs): { from: Set<string>; to: Set<string> }[] {
  const i = inputs as Parameters<typeof buildActivePMedianIds>[0];
  const sets = (from: string[], to: string[]) => ({ from: new Set(from), to: new Set(to) });
  switch (modelId) {
    case "p-median-us": { const a = buildActivePMedianIds(i, DEFAULT_DATASET); return [sets(a.activeWarehouseIds, a.activeCustomerIds)]; }
    // R-9 is "the pairs the SOLVER uses": solve_capacitated_pmedian applies NO base warehouse status and NO customer exclusion
    // (only an added warehouse's own status), so Brazil's base statuses must not shrink the required set.
    case "p-median-brazil": { const a = buildActivePMedianIds({ addedWarehouses: i.addedWarehouses, addedCustomers: i.addedCustomers }, BRAZIL_DATASET); return [sets(a.activeWarehouseIds, a.activeCustomerIds)]; }
    case "max-coverage-us": { const a = buildActivePMedianIds(i, MAX_COVERAGE_DATASET); return [sets(a.activeWarehouseIds, a.activeCustomerIds)]; }
    case "two-echelon-gold-au": {
      const a = buildActiveTwoEchelonIds(inputs);
      return [sets(legsFor(modelId, inputs)[0]!.from.map((m) => m.id), a.activeRefineryIds), sets(a.activeRefineryIds, a.activeCustomerIds)];  // the fixed mine is always active
    }
    case "two-echelon-jade-us": {
      const a = buildActiveJadeIds(inputs);
      return [sets(a.activePlantIds, a.activeWarehouseIds), sets(a.activeWarehouseIds, a.activeCustomerIds)];
    }
    case "transport-coal": { const a = buildActiveTransportIds(inputs); return [sets(a.activeMineIds, a.activeStationIds)]; }
    default: return [];
  }
}

export function requiredRoadPairs(modelId: string, inputs: Inputs): RoadPair[] {
  if (modelId === "super-model") return enumerateRoadPairs(modelId, inputs);   // its enumeration already applies its status rule
  const active = activeIdsByLeg(modelId, inputs);
  return legsFor(modelId, inputs).flatMap(({ leg, from, to }, k) => {
    const a = active[k]!;
    const ts = to.filter((t) => a.to.has(t.id));
    return from.filter((f) => a.from.has(f.id)).flatMap((f) => ts.map((t) => ({ from: routingPt(f), to: routingPt(t), ...(leg ? { leg } : {}) })));
  });
}

/** "fromId|toId" of every saved non-estimated override (matrix `distanceOverrides`, transport `laneCostOverrides`, Super's
 *  `distanceOverrides`): the pairs a student already supplied, which win over any method and need no fetch. */
export function savedOverrideKeys(inputs: Inputs): Set<string> {
  const i = inputs as { distanceOverrides?: { fromId: string; toId: string; estimated?: boolean }[]; laneCostOverrides?: { fromId: string; toId: string; estimated?: boolean }[] };
  return nonEstimatedKeys(i.distanceOverrides ?? i.laneCostOverrides ?? []);
}
