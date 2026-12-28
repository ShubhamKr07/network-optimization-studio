import { validateInputsForModel } from "../../validation/inputs/index.js";
import { normalizeAddedEntityDistances } from "../../services/autoDistance.js";

// MUX-9 — one validated scenario per distance-based model, each with an added
// entity so the estimated stand-in rows (Textbook's behaviour) exist. Shared by
// the golden-payload and the method tests so they exercise the same inputs.
const BANDS = [200, 400, 800, 1600];
const loc = { city: "Testville", state: "TS" };

const RAW: Record<string, Record<string, unknown>> = {
  "p-median-us": {
    p: 3, capacityMode: "none", distanceBands: BANDS, gap: 0, timeLimitSec: 120,
    addedWarehouses: [{ id: "XW1", ...loc, lat: 35.1, lng: -90.0, status: "active" }],
    addedCustomers: [{ id: "XC1", ...loc, lat: 36.2, lng: -94.1, demand: 1000 }],
  },
  "max-coverage-us": {
    p: 3, highServiceDistMi: 300, maxDistMi: 600, avgServiceDistCapMi: 500, coverageFloorDemand: 0,
    gap: 0, timeLimitSec: 120,
    addedWarehouses: [{ id: "XW1", ...loc, lat: 35.1, lng: -90.0, status: "active" }],
    addedCustomers: [{ id: "XC1", ...loc, lat: 36.2, lng: -94.1, demand: 1000 }],
  },
  "p-median-brazil": {
    p: 3, capacityMode: "none", distanceBands: [500, 1000, 2000, 4000], gap: 0, timeLimitSec: 120,
    addedWarehouses: [{ id: "XW1", ...loc, lat: -15.0, lng: -47.0, status: "active" }],
    addedCustomers: [{ id: "XC1", ...loc, lat: -20.0, lng: -44.0, demand: 1000 }],
  },
  "two-echelon-gold-au": {
    bomRatio: 2, distanceBands: BANDS, gap: 0, timeLimitSec: 120,
    addedRefineries: [{ id: "xref", ...loc, lat: -31.9, lng: 115.8, status: "active" }],
    addedCustomers: [{ id: "xcust", ...loc, lat: -27.4, lng: 153.0, demand: 1000 }],
  },
  "two-echelon-jade-us": {
    p: 3, distanceBands: BANDS, gap: 0, timeLimitSec: 120,
    addedPlants: [{ id: "xplant", ...loc, lat: 41.0, lng: -87.0 }],
    addedWarehouses: [{ id: "xwh", ...loc, lat: 35.1, lng: -90.0, status: "active" }],
    addedCustomers: [{ id: "xcust", ...loc, lat: 36.2, lng: -94.1, demands: { "product-1": 100, "product-2": 100, "product-3": 100, "product-4": 100 } }],
  },
  "transport-coal": {
    capacityFactor: 1.1, singleSource: false, capacityInactive: false, distanceBands: BANDS,
    gap: 0, timeLimitSec: 120,
    addedMines: [{ id: "XM1", ...loc, lat: 38.0, lng: -85.0 }],
    addedStations: [{ id: "XS1", ...loc, lat: 36.2, lng: -94.1, demand: 1000 }],
  },
};

export const DISTANCE_MODEL_IDS = Object.keys(RAW);

/** Validated inputs for `modelId`, with Textbook's estimated added-entity rows filled in. */
export function distanceModelInputs(modelId: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const v = validateInputsForModel(modelId, { ...RAW[modelId], ...extra });
  if (!v.success) throw new Error(`fixture ${modelId} invalid: ${v.error}`);
  return normalizeAddedEntityDistances(modelId, v.data as Record<string, unknown>);
}
