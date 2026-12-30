import { superInputsSchema, SUPER_DEFAULT_INPUTS, type RoadDistances, type SuperInputs } from "../../validation/inputs/superInputs.js";

// ROAD-3 — a small Super network at call-unique coordinates (so every shared-cache key a test seeds is its own; nos_dev is
// shared and the cache is immutable). Required Road pairs (active-network rule): plants {P1,P2} x eligible warehouses
// {W1 active, W3 forced_open} = 4, plus {W1,W3} x active customers {C1,C3} = 4. W2 (inactive) and C2 (excluded) require nothing.
export const LEGACY_AT = "2026-10-23T00:00:00.000Z";
const jitter = () => Math.round(Math.random() * 5e4) / 1e5;
export const superNet = (over: Record<string, unknown> = {}): SuperInputs => {
  const at = (i: number) => ({ lat: 31 + i * 0.5 + jitter(), lng: -100 + i * 0.5 + jitter() });
  return superInputsSchema.parse({
    ...SUPER_DEFAULT_INPUTS, distanceMethod: "road", p: 1, timeLimitSec: 100 + Math.floor(Math.random() * 190),
    products: [{ id: "K", name: "K" }],
    plants: [{ id: "P1", ...at(0) }, { id: "P2", ...at(1) }],
    warehouses: [{ id: "W1", ...at(2), status: "active" }, { id: "W2", ...at(3), status: "inactive" }, { id: "W3", ...at(4), status: "forced_open" }],
    customers: [{ id: "C1", ...at(5), status: "active" }, { id: "C2", ...at(6), status: "excluded" }, { id: "C3", ...at(7), status: "active" }],
    plantProducts: [{ plantId: "P1", productId: "K", capacity: 100, costPerUnit: 0 }, { plantId: "P2", productId: "K", capacity: 100, costPerUnit: 0 }],
    demand: [{ customerId: "C1", productId: "K", demand: 10 }, { customerId: "C3", productId: "K", demand: 10 }],
    ...over,
  });
};
export const REQUIRED_PAIRS = ["P1|W1", "P1|W3", "P2|W1", "P2|W3", "W1|C1", "W1|C3", "W3|C1", "W3|C3"];

/** A legacy per-scenario blob (the pre-ROAD server-written cache) holding `pairs` ("from|to" strings) at the net's current coordinates. */
export const legacyBlob = (v: SuperInputs, pairs: string[], miles: (i: number) => number = (i) => 10 + i): RoadDistances => ({
  fetchedAt: LEGACY_AT, profile: "driving-hgv",
  coords: Object.fromEntries([...v.plants, ...v.warehouses, ...v.customers].map((l) => [l.id, [l.lat, l.lng] as [number, number]])),
  pairs: pairs.map((p, i) => { const [fromId, toId] = p.split("|"); return { fromId: fromId!, toId: toId!, miles: miles(i) }; }),
});
export const S1_PAIRS = ["P1|W1", "P1|W3", "P2|W1", "W1|C1", "W3|C3", "P1|W2"];   // 5 required + 1 to the inactive warehouse
