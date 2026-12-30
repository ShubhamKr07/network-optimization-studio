// ROAD-2b — R-9 is "the pairs the SOLVER actually uses". For each of the six models, a status change must move the Road
// required set exactly as it moves what buildPayload hands the solver. `solverUses` below is each solver's own rule read off
// the payload (solve.py: solve_pmedian, solve_capacitated_pmedian, solve_max_coverage, solve_two_echelon, solve_two_echelon_jade,
// transport); the required set (services/activeNetwork.ts) must equal the legs restricted to it. A precheck-only rule would
// pass its own tests and still under-require against a solver that ignores it (Brazil did).
import { describe, it, expect } from "vitest";
import { spawnSync } from "child_process";
import path from "path";
import { fileURLToPath } from "url";
import { WAREHOUSES, CUSTOMERS, BRAZIL_WAREHOUSES, BRAZIL_REGIONS } from "../data/dataset.js";
import { MAX_COVERAGE_WAREHOUSES, MAX_COVERAGE_CUSTOMERS } from "../data/maxCoverageDataset.js";
import { GOLD_REFINERIES, GOLD_CUSTOMERS } from "../data/twoEchelonDataset.js";
import { JADE_WAREHOUSES, JADE_CUSTOMERS } from "../data/jadeDataset.js";
import { enumerateRoadPairs, legsFor } from "../services/distanceMethod.js";
import { requiredRoadPairs } from "../services/activeNetwork.js";
import { buildPayload } from "../solver/pmedian.js";
import { distanceModelInputs } from "./fixtures/distanceMethodInputs.js";

type Row = { id?: string; status?: string; warehouseId?: string; refineryId?: string };
type Payload = Record<string, Row[] & string[]>;
const loc = { city: "Testville", state: "TS" };
const statusOf = (rows: Row[] | undefined, key: "id" | "warehouseId" | "refineryId") => new Map((rows ?? []).map((r) => [r[key], r.status]));
const isNot = (m: Map<unknown, string | undefined>, id: string, s: string) => m.get(id) !== s;

/** Per leg (in `legsFor` order): which ids the solver can use on each side, read off the payload. */
function solverUses(model: string, p: Payload): { from: (id: string) => boolean; to: (id: string) => boolean }[] {
  const added = (key: string) => new Map(((p[key] ?? []) as Row[]).map((r) => [r.id, r.status]));
  const excluded = new Set(p.excludedCustomerIds ?? []);
  const always = () => true;
  switch (model) {
    case "p-median-us": {   // base status from warehouseStatuses; an added warehouse's own status; exclusions from excludedCustomerIds
      const base = statusOf(p.warehouseStatuses, "warehouseId"), aw = added("addedWarehouses");
      return [{ from: (id) => (aw.has(id) ? aw.get(id) !== "inactive" : isNot(base, id, "inactive")), to: (id) => !excluded.has(id) }];
    }
    case "p-median-brazil": {   // solve_capacitated_pmedian: only an added warehouse's own status; no customer exclusion at all
      const aw = added("addedWarehouses");
      return [{ from: (id) => (aw.has(id) ? aw.get(id) !== "inactive" : true), to: always }];
    }
    case "max-coverage-us": {   // merge_inputs max-coverage: warehouseOverrides + added status, customerOverrides + added status
      const wo = statusOf(p.warehouseOverrides, "id"), aw = added("addedWarehouses"), co = statusOf(p.customerOverrides, "id"), ac = added("addedCustomers");
      return [{ from: (id) => (aw.has(id) ? aw.get(id) !== "inactive" : isNot(wo, id, "inactive")), to: (id) => (ac.has(id) ? ac.get(id) !== "excluded" : isNot(co, id, "excluded")) }];
    }
    case "two-echelon-gold-au": {
      const rs = statusOf(p.refineryStatuses, "refineryId"), ar = added("addedRefineries");
      const ref = (id: string) => (ar.has(id) ? ar.get(id) !== "inactive" : isNot(rs, id, "inactive"));
      return [{ from: always, to: ref }, { from: ref, to: (id) => !excluded.has(id) }];   // the one mine is fixed
    }
    case "two-echelon-jade-us": {
      const ws = statusOf(p.warehouseStatuses, "warehouseId"), aw = added("addedWarehouses");
      const wh = (id: string) => (aw.has(id) ? aw.get(id) !== "inactive" : isNot(ws, id, "inactive"));
      return [{ from: always, to: wh }, { from: wh, to: (id) => !excluded.has(id) }];   // plants are never closed
    }
    default: return [{ from: always, to: always }];   // transport-coal: no status concept
  }
}

const jadeDemands = { "product-1": 100, "product-2": 100, "product-3": 100, "product-4": 100 };
const VARIANTS: { model: string; name: string; extra: Record<string, unknown> }[] = [
  { model: "p-median-us", name: "base wh inactive + forced_open, base customer excluded, added customer excluded, added wh inactive",
    extra: { warehouseOverrides: [{ id: WAREHOUSES[0]!.id, status: "inactive" }, { id: WAREHOUSES[1]!.id, status: "forced_open" }], customerOverrides: [{ id: CUSTOMERS[0]!.id, status: "excluded" }],
      addedWarehouses: [{ id: "XW1", ...loc, lat: 35.1, lng: -90, status: "inactive" }], addedCustomers: [{ id: "XC1", ...loc, lat: 36.2, lng: -94.1, demand: 1000, status: "excluded" }] } },
  { model: "p-median-brazil", name: "base wh inactive, base region excluded, added customer excluded (solver ignores all three), added wh inactive (honoured)",
    extra: { warehouseOverrides: [{ id: BRAZIL_WAREHOUSES[0]!.id, status: "inactive" }], customerOverrides: [{ id: BRAZIL_REGIONS[0]!.id, status: "excluded" }],
      addedWarehouses: [{ id: "XW1", ...loc, lat: -15, lng: -47, status: "inactive" }], addedCustomers: [{ id: "XC1", ...loc, lat: -20, lng: -44, demand: 1000, status: "excluded" }] } },
  { model: "max-coverage-us", name: "base wh inactive, base customer excluded, added customer excluded, added wh inactive",
    extra: { objective: "min_distance", warehouseOverrides: [{ id: MAX_COVERAGE_WAREHOUSES[0]!.id, status: "inactive" }], customerOverrides: [{ id: MAX_COVERAGE_CUSTOMERS[0]!.id, status: "excluded" }],
      addedWarehouses: [{ id: "XW1", ...loc, lat: 35.1, lng: -90, status: "inactive" }], addedCustomers: [{ id: "XC1", ...loc, lat: 36.2, lng: -94.1, demand: 1000, status: "excluded" }] } },
  { model: "two-echelon-gold-au", name: "base refinery inactive, base customer excluded, added customer excluded, added refinery inactive",
    extra: { refineryOverrides: [{ id: GOLD_REFINERIES[0]!.id, status: "inactive" }], customerOverrides: [{ id: GOLD_CUSTOMERS[0]!.id, status: "excluded" }],
      addedRefineries: [{ id: "xref", ...loc, lat: -31.9, lng: 115.8, status: "inactive" }], addedCustomers: [{ id: "xcust", ...loc, lat: -27.4, lng: 153, demand: 1000, status: "excluded" }] } },
  { model: "two-echelon-jade-us", name: "base wh inactive, base customer excluded, added customer excluded, added wh inactive",
    extra: { warehouseOverrides: [{ id: JADE_WAREHOUSES[0]!.id, status: "inactive" }], customerOverrides: [{ id: JADE_CUSTOMERS[0]!.id, status: "excluded" }],
      addedWarehouses: [{ id: "xwh", ...loc, lat: 35.1, lng: -90, status: "inactive" }], addedCustomers: [{ id: "xcust", ...loc, lat: 36.2, lng: -94.1, status: "excluded", demands: jadeDemands }] } },
  { model: "transport-coal", name: "capacities zeroed (the only 'closing' a mine has) changes nothing", extra: { mineCapacities: { KY: 0 } } },
];

const sig = (leg: string | undefined, f: string, t: string) => `${leg ?? ""}|${f}|${t}`;

describe.each(VARIANTS)("ROAD-2b required pairs = solver-used pairs: $model ($name)", ({ model, extra }) => {
  it("agrees with the payload, and the change is observable (the status variant differs from the all-active scenario)", () => {
    const inputs = distanceModelInputs(model, { distanceMethod: "road", ...extra });
    const payload = buildPayload({ modelId: model, inputs, resolved: null } as never) as unknown as Payload;
    const uses = solverUses(model, payload);
    const expected = legsFor(model, inputs).flatMap(({ leg, from, to }, k) =>
      from.filter((f) => uses[k]!.from(f.id)).flatMap((f) => to.filter((t) => uses[k]!.to(t.id)).map((t) => sig(leg, f.id, t.id))));
    const required = requiredRoadPairs(model, inputs).map((p) => sig(p.leg, p.from.id, p.to.id));
    expect(required.sort()).toEqual(expected.sort());
    expect(required.length).toBeGreaterThan(0);
    // non-vacuous: the variant really closes something, except transport-coal which has nothing to close
    const full = enumerateRoadPairs(model, inputs).length;
    if (model === "transport-coal") expect(required.length).toBe(full);
    else expect(required.length).toBeLessThan(full);
  });
});

describe("ROAD-2b Brazil: the solver really does ignore base statuses (so the required set may not shrink)", () => {
  it("with EVERY base warehouse inactive and every base region excluded, solve.py still opens a base warehouse and serves base regions", () => {
    const inputs = distanceModelInputs("p-median-brazil", {
      p: 1, capacityMode: "uniform", uniformCapacity: 200_000_000,
      warehouseOverrides: BRAZIL_WAREHOUSES.map((w) => ({ id: w.id, status: "inactive" })), customerOverrides: BRAZIL_REGIONS.map((r) => ({ id: r.id, status: "excluded" })),
    });
    const payload = buildPayload({ modelId: "p-median-brazil", inputs, resolved: null } as never);
    const payloadStatuses = (payload as unknown as Payload).warehouseStatuses;
    expect(payloadStatuses.length).toBe(BRAZIL_WAREHOUSES.length);   // non-vacuous: the statuses really are in the payload
    const solve = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../solver/solve.py");
    const r = spawnSync("python3", [solve], { input: JSON.stringify(payload), encoding: "utf8" });
    const out = JSON.parse(r.stdout) as { status: string; edges: { fromId: string; toId: string }[] };
    expect(out.status).toBe("optimal");
    expect(out.edges.some((e) => BRAZIL_WAREHOUSES.some((w) => w.id === e.fromId) && BRAZIL_REGIONS.some((g) => g.id === e.toId))).toBe(true);
  });
});
