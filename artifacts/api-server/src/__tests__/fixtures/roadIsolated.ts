import { GOLD_REFINERIES, GOLD_CUSTOMERS } from "../../data/twoEchelonDataset.js";
import { JADE_WAREHOUSES, JADE_CUSTOMERS } from "../../data/jadeDataset.js";
import { getReferenceDistances } from "../../data/referenceDistances.js";
import { requiredRoadPairs, savedOverrideKeys } from "../../services/activeNetwork.js";
import { pairKey } from "../../services/roadPairKey.js";
import { distanceModelInputs } from "./distanceMethodInputs.js";

// ROAD-2 — scenarios whose REQUIRED road pairs all involve an added entity at a coordinate unique to the call, so a real-
// Postgres test seeds and deletes only cache keys no other test or session can hold (the shared-nos_dev rule). Base
// facilities are closed (inactive/excluded); transport-coal has no statuses, so its base-by-base lanes are covered by saved
// overrides instead (a saved override needs no cache row).
const u = (base: number) => base + Math.round(Math.random() * 1e5) / 1e5 / 10;
const loc = { city: "Testville", state: "TS" };
const off = (ids: string[], status: string) => ids.map((id) => ({ id, status }));
const demands = { "product-1": 100, "product-2": 100, "product-3": 100, "product-4": 100 };

export function isolatedInputs(modelId: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const road = { distanceMethod: "road", timeLimitSec: 100 + Math.floor(Math.random() * 190) };
  switch (modelId) {
    case "p-median-brazil": {   // the brazil solver ignores base statuses (R-9 follows the solver), so base-by-base pairs are covered by saved overrides instead
      const base = getReferenceDistances(modelId)!.pairs.filter((p) => p.distance > 0).map((p) => ({ fromId: p.fromId, toId: p.toId, distance: p.distance }));   // a same-city pair is 0 and not a valid override
      return distanceModelInputs(modelId, { ...road, p: 1, capacityMode: "uniform", uniformCapacity: 200_000_000, distanceOverrides: base,
        addedWarehouses: [{ id: "XW1", ...loc, lat: u(-15), lng: u(-47), status: "active" }],
        addedCustomers: [{ id: "XC1", ...loc, lat: u(-20), lng: u(-44), demand: 1000 }], ...extra });
    }
    case "two-echelon-gold-au":
      return distanceModelInputs(modelId, { ...road,
        refineryOverrides: off(GOLD_REFINERIES.map((r) => r.id), "inactive"), customerOverrides: off(GOLD_CUSTOMERS.map((c) => c.id), "excluded"),
        addedRefineries: [{ id: "xref", ...loc, lat: u(-31), lng: u(115), status: "active" }],
        addedCustomers: [{ id: "xcust", ...loc, lat: u(-27), lng: u(153), demand: 1000 }], ...extra });
    case "two-echelon-jade-us":
      return distanceModelInputs(modelId, { ...road, p: 1,
        warehouseOverrides: off(JADE_WAREHOUSES.map((w) => w.id), "inactive"), customerOverrides: off(JADE_CUSTOMERS.map((c) => c.id), "excluded"),
        addedWarehouses: [{ id: "xwh", ...loc, lat: u(35), lng: u(-90), status: "active" }],
        addedCustomers: [{ id: "xcust", ...loc, lat: u(36), lng: u(-94), demands }], ...extra });
    case "transport-coal": {
      const base = getReferenceDistances(modelId)!.pairs.map((p) => ({ fromId: p.fromId, toId: p.toId, cost: 5 }));
      return distanceModelInputs(modelId, { ...road, laneCostOverrides: base,
        addedMines: [{ id: "XM1", ...loc, lat: u(38), lng: u(-85) }],
        addedStations: [{ id: "XS1", ...loc, lat: u(36), lng: u(-94), demand: 1000 }], ...extra });
    }
    default: throw new Error(`no isolated fixture for ${modelId}`);
  }
}

/** Every REQUIRED road pair of the inputs not covered by a saved override, as `{ key, miles }` rows ready for storeRoad (miles from `miles(i)`, null = unroutable). */
export const requiredRows = (modelId: string, inputs: object, miles: (i: number) => number | null = (i) => 100 + i) =>
  requiredRoadPairs(modelId, inputs).filter((p) => !savedOverrideKeys(inputs).has(p.from.id + "|" + p.to.id)).map((p, i) => ({ key: pairKey(p.from, p.to), miles: miles(i), from: p.from.id, to: p.to.id }));
