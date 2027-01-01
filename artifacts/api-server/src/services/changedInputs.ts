import { isDeepStrictEqual } from "node:util";

// IPD1.3 -- the model's default scenario inputs, as a new scenario gets them (spec §2.1 `changed_inputs`).
// A TS constant, not a JSON import: see api-server/CLAUDE.md on bundled paths. changedInputs.test.ts proves this equals
// watbot/eval/defaultInputs.json (with Brazil's documented singleSource deviation reversed), which the studio's
// watbotEvalDefaults.test.ts proves equals defaultInputsForModel. super-model is absent on purpose: no server defaults.
export const MODEL_DEFAULT_INPUTS: Record<string, Record<string, unknown>> = {
  "p-median-us": { p: 3, distanceBands: [200, 400, 800, 1600], capacityMode: "none", uniformCapacity: null, warehouseOverrides: [], customerOverrides: [], gap: 0, timeLimitSec: 120 },
  "max-coverage-us": {
    p: 3, highServiceDistMi: 450, maxDistMi: 3400, avgServiceDistCapMi: 650, coverageFloorDemand: 0, gap: 0, timeLimitSec: 120, capacityMode: "none",
    distanceBands: [450, 900, 1800, 3400], warehouseOverrides: [], customerOverrides: [], addedWarehouses: [], addedCustomers: [], distanceOverrides: [],
  },
  "p-median-brazil": {
    p: 7, distanceBands: [500, 1000, 2000, 4000], capacityMode: "uniform", uniformCapacity: 20000000, warehouseOverrides: [], customerOverrides: [],
    gap: 0, timeLimitSec: 120, singleSource: true,
  },
  "delivery-teaching-us": {
    p: 3, distanceBands: [400, 800, 1200, 1600], gap: 0, timeLimitSec: 120, costAdjustEnabled: false, distanceThreshold: 800, costPerMile: 1,
    costPerMileOver: 10, laneCostOverrides: [], warehouseOverrides: [], customerOverrides: [],
  },
  "transport-coal": { distanceBands: [500, 1000, 1500, 2000], gap: 0, timeLimitSec: 120, capacityFactor: 1.0, singleSource: false, capacityInactive: false },
  "two-echelon-jade-us": {
    p: 3, distanceBands: [200, 400, 800, 1600], gap: 0, timeLimitSec: 120, warehouseOverrides: [], customerOverrides: [], plantProductCapability: [],
    addedPlants: [], addedWarehouses: [], addedCustomers: [], distanceOverrides: [],
  },
  "two-echelon-gold-au": { bomRatio: 1.1, refineryOverrides: [], customerOverrides: [], distanceBands: [500, 1000, 1500, 2000, 2600], gap: 0, timeLimitSec: 120 },
};

/**
 * The top-level input keys whose value differs from the model's default, sorted. Rules (the exact reading of spec §2.1):
 * a key the defaults carry is changed when its value is not deep-equal to the default (a key missing from the inputs is
 * not a change); a key the defaults do NOT carry counts only when it holds a non-empty list, because those are added
 * entities, while Zod-filled scalars (for example `distanceMethod`) must never read as edits. `null` = no defaults known.
 */
export function computeChangedInputs(modelId: string, inputs: Record<string, unknown>): string[] | null {
  const defaults = MODEL_DEFAULT_INPUTS[modelId];
  if (!defaults) return null;
  const changed: string[] = [];
  for (const [key, value] of Object.entries(inputs)) {
    if (key in defaults) {
      if (!isDeepStrictEqual(value, defaults[key])) changed.push(key);
    } else if (Array.isArray(value) && value.length > 0) {
      changed.push(key);
    }
  }
  return changed.sort();
}
