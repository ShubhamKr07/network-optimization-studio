// ROAD-1 (g0) — the Road requirement is the model's active network, computed by each model's EXISTING active-set helper.
import { describe, it, expect, vi } from "vitest";
import { WAREHOUSES, CUSTOMERS, BRAZIL_WAREHOUSES, BRAZIL_REGIONS } from "../data/dataset.js";
import { MAX_COVERAGE_WAREHOUSES, MAX_COVERAGE_CUSTOMERS } from "../data/maxCoverageDataset.js";
import { GOLD_REFINERIES, GOLD_CUSTOMERS } from "../data/twoEchelonDataset.js";
import { JADE_WAREHOUSES, JADE_CUSTOMERS } from "../data/jadeDataset.js";
import { TRANSPORT_COAL_WAREHOUSES, TRANSPORT_COAL_CUSTOMERS } from "../data/transportCoalDataset.js";
import { enumerateRoadPairs } from "../services/distanceMethod.js";
import { requiredRoadPairs, savedOverrideKeys } from "../services/activeNetwork.js";
import * as precheck from "../services/precheck.js";
import { buildPayload } from "../solver/pmedian.js";
import { distanceModelInputs } from "./fixtures/distanceMethodInputs.js";

vi.mock("../services/precheck.js", async (orig) => {
  const m = await orig<typeof import("../services/precheck.js")>();
  return {
    ...m,
    buildActivePMedianIds: vi.fn(m.buildActivePMedianIds), buildActiveTwoEchelonIds: vi.fn(m.buildActiveTwoEchelonIds),
    buildActiveJadeIds: vi.fn(m.buildActiveJadeIds), buildActiveTransportIds: vi.fn(m.buildActiveTransportIds),
  };
});

const loc = { city: "Testville", state: "TS" };
type Case = { model: string; helper: keyof typeof precheck; extra: Record<string, unknown>; closed: { from: string[]; to: string[] }[]; kept?: { leg: number; side: "from" | "to"; id: string } };
const CASES: Case[] = [
  { model: "p-median-us", helper: "buildActivePMedianIds",
    extra: { warehouseOverrides: [{ id: WAREHOUSES[0]!.id, status: "inactive" }, { id: WAREHOUSES[1]!.id, status: "forced_open" }],
      customerOverrides: [{ id: CUSTOMERS[0]!.id, status: "excluded" }],
      addedCustomers: [{ id: "XC1", ...loc, lat: 36.2, lng: -94.1, demand: 1000, status: "excluded" }] },
    closed: [{ from: [WAREHOUSES[0]!.id], to: [CUSTOMERS[0]!.id, "XC1"] }], kept: { leg: 0, side: "from", id: WAREHOUSES[1]!.id } },
  { model: "max-coverage-us", helper: "buildActivePMedianIds",
    extra: { warehouseOverrides: [{ id: MAX_COVERAGE_WAREHOUSES[0]!.id, status: "inactive" }], customerOverrides: [{ id: MAX_COVERAGE_CUSTOMERS[0]!.id, status: "excluded" }],
      addedCustomers: [{ id: "XC1", ...loc, lat: 36.2, lng: -94.1, demand: 1000, status: "excluded" }] },
    closed: [{ from: [MAX_COVERAGE_WAREHOUSES[0]!.id], to: [MAX_COVERAGE_CUSTOMERS[0]!.id, "XC1"] }] },
  // R-9 follows the SOLVER. Brazil's solver applies no base warehouse status, no customer exclusion and no ADDED-customer
  // exclusion, so only an added warehouse's own `inactive` shrinks its required set (the base overrides below must NOT).
  { model: "p-median-brazil", helper: "buildActivePMedianIds",
    extra: { warehouseOverrides: [{ id: BRAZIL_WAREHOUSES[0]!.id, status: "inactive" }], customerOverrides: [{ id: BRAZIL_REGIONS[0]!.id, status: "excluded" }],
      addedWarehouses: [{ id: "XW1", ...loc, lat: -15, lng: -47, status: "active" }, { id: "XW2", ...loc, lat: -16, lng: -48, status: "inactive" }],
      addedCustomers: [{ id: "XC1", ...loc, lat: -20, lng: -44, demand: 1000, status: "excluded" }] },
    closed: [{ from: ["XW2"], to: [] }], kept: { leg: 0, side: "to", id: "XC1" } },
  { model: "two-echelon-gold-au", helper: "buildActiveTwoEchelonIds",
    extra: { refineryOverrides: [{ id: GOLD_REFINERIES[0]!.id, status: "inactive" }], customerOverrides: [{ id: GOLD_CUSTOMERS[0]!.id, status: "excluded" }],
      addedCustomers: [{ id: "xcust", ...loc, lat: -27.4, lng: 153, demand: 1000, status: "excluded" }] },
    closed: [{ from: [], to: [GOLD_REFINERIES[0]!.id] }, { from: [GOLD_REFINERIES[0]!.id], to: [GOLD_CUSTOMERS[0]!.id, "xcust"] }] },
  { model: "two-echelon-jade-us", helper: "buildActiveJadeIds",
    extra: { warehouseOverrides: [{ id: JADE_WAREHOUSES[0]!.id, status: "inactive" }], customerOverrides: [{ id: JADE_CUSTOMERS[0]!.id, status: "excluded" }],
      addedCustomers: [{ id: "xcust", ...loc, lat: 36.2, lng: -94.1, status: "excluded", demands: { "product-1": 100, "product-2": 100, "product-3": 100, "product-4": 100 } }] },
    closed: [{ from: [], to: [JADE_WAREHOUSES[0]!.id] }, { from: [JADE_WAREHOUSES[0]!.id], to: [JADE_CUSTOMERS[0]!.id, "xcust"] }] },   // plants are never dropped
];
const sig = (p: { from: { id: string }; to: { id: string }; leg?: string | undefined }) => `${p.leg ?? ""}|${p.from.id}|${p.to.id}`;

describe.each(CASES)("requiredRoadPairs: $model", ({ model, helper, extra, closed, kept }) => {
  it("every entity active => equals the full enumerated matrix", () => {
    const inputs = distanceModelInputs(model);
    expect(requiredRoadPairs(model, inputs).map(sig)).toEqual(enumerateRoadPairs(model, inputs).map(sig));
  });
  it("drops exactly the pairs of closed/excluded entities, keeps forced_open, and calls the model's existing helper", () => {
    const inputs = distanceModelInputs(model, extra);
    const full = enumerateRoadPairs(model, inputs);
    const legs: string[] = [...new Set(full.map((p) => p.leg ?? ""))];
    const closedOf = (p: { leg?: string | undefined }) => closed[Math.min(legs.indexOf(p.leg ?? ""), closed.length - 1)]!;
    const expected = full.filter((p) => { const c = closedOf(p); return !c.from.includes(p.from.id) && !c.to.includes(p.to.id); });
    vi.mocked(precheck[helper] as never as () => unknown).mockClear();
    const got = requiredRoadPairs(model, inputs);
    expect(got.map(sig)).toEqual(expected.map(sig));
    expect(got.length).toBeLessThan(full.length);
    expect(precheck[helper]).toHaveBeenCalled();
    if (kept) expect(got.some((p) => (kept.side === "from" ? p.from.id : p.to.id) === kept.id)).toBe(true);
  });
});

describe("transport-coal has no status concept", () => {
  it("required equals the full matrix and buildActiveTransportIds is every base + added entity", () => {
    const inputs = distanceModelInputs("transport-coal");
    expect(requiredRoadPairs("transport-coal", inputs).map(sig)).toEqual(enumerateRoadPairs("transport-coal", inputs).map(sig));
    expect(precheck.buildActiveTransportIds).toHaveBeenCalled();
  });
  it("pin: for generated override sets the helper equals the entities buildPayload leaves active, and the payload carries no status keys", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let t = 0; t < 8; t++) {
      const mines = Array.from({ length: rnd(3) }, (_, i) => ({ id: `XM${i}`, ...loc, lat: 38 + i, lng: -85 }));
      const stations = Array.from({ length: rnd(3) }, (_, i) => ({ id: `XS${i}`, ...loc, lat: 36 + i, lng: -94, demand: 1000 }));
      const inputs = distanceModelInputs("transport-coal", { addedMines: mines, addedStations: stations, mineCapacities: { [TRANSPORT_COAL_WAREHOUSES[0]!.id]: 0 } });
      const payload = buildPayload({ modelId: "transport-coal", inputs, resolved: null } as never) as Record<string, unknown>;
      expect(payload).not.toHaveProperty("warehouseStatuses");
      expect(payload).not.toHaveProperty("excludedCustomerIds");
      const ids = precheck.buildActiveTransportIds(inputs as never);
      expect(ids.activeMineIds.sort()).toEqual([...TRANSPORT_COAL_WAREHOUSES.map((m) => m.id), ...mines.map((m) => m.id)].sort());
      expect(ids.activeStationIds.sort()).toEqual([...TRANSPORT_COAL_CUSTOMERS.map((s) => s.id), ...stations.map((s) => s.id)].sort());
    }
  });
});

describe("super-model requirement is its own status-aware enumeration", () => {
  const P = [{ id: "P1", lat: 1, lng: 1 }], W = [{ id: "W1", lat: 2, lng: 2, status: "active" }, { id: "W2", lat: 2, lng: 3, status: "inactive" }, { id: "W3", lat: 2, lng: 4, status: "forced_open" }];
  const C = [{ id: "C1", lat: 3, lng: 3, status: "active" }, { id: "C2", lat: 3, lng: 4, status: "excluded" }];
  it("plants to non-inactive warehouses, then non-inactive warehouses to non-excluded customers", () => {
    expect(requiredRoadPairs("super-model", { plants: P, warehouses: W, customers: C }).map(sig))
      .toEqual(["|P1|W1", "|P1|W3", "|W1|C1", "|W3|C1"]);
  });
});

describe("savedOverrideKeys", () => {
  it("covers non-estimated rows of distanceOverrides or laneCostOverrides only", () => {
    expect([...savedOverrideKeys({ distanceOverrides: [{ fromId: "a", toId: "b", distance: 1 }, { fromId: "c", toId: "d", distance: 1, estimated: true }] })]).toEqual(["a|b"]);
    expect([...savedOverrideKeys({ laneCostOverrides: [{ fromId: "m", toId: "s", cost: 3 }] })]).toEqual(["m|s"]);
    expect(savedOverrideKeys({}).size).toBe(0);
  });
});
