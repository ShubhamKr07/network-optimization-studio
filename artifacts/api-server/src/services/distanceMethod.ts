import crypto from "crypto";
import { WAREHOUSES, CUSTOMERS, BRAZIL_WAREHOUSES, BRAZIL_REGIONS } from "../data/dataset.js";
import { TRANSPORT_COAL_WAREHOUSES, TRANSPORT_COAL_CUSTOMERS } from "../data/transportCoalDataset.js";
import { GOLD_MINES, GOLD_REFINERIES, GOLD_CUSTOMERS } from "../data/twoEchelonDataset.js";
import { JADE_PLANTS, JADE_WAREHOUSES, JADE_CUSTOMERS } from "../data/jadeDataset.js";
import { MAX_COVERAGE_WAREHOUSES, MAX_COVERAGE_CUSTOMERS } from "../data/maxCoverageDataset.js";
import { getReferenceDistances } from "../data/referenceDistances.js";
import { haversineMiles } from "./autoDistance.js";

// MUX-9 (S-2, S-3) — turns a scenario's `distanceMethod` into a FULL pair
// overlay the server hands the solver through the override channel each payload
// already has. `solve.py` is not edited (root rule 6). Only
// services/solveInputResolver.ts calls `resolveOverlay`: the solve path must
// resolve exactly once (Codex CX-1).
//
// ponytail: Road is MUX-11. `DistanceMethod` and `resolveOverlay` grow that case
// then; nothing here pre-builds its cache lookup.

export type DistanceMethod = "textbook" | "haversine";
export type PairLeg = "plant_to_warehouse" | "warehouse_to_customer" | "mine_to_refinery" | "refinery_to_customer";
export interface PairRef { fromId: string; toId: string; leg?: PairLeg }
export interface ResolvedPair extends PairRef { distance: number }

export interface Pt { id: string; lat: number; lng: number }
export interface Leg { leg?: PairLeg; from: Pt[]; to: Pt[] }
type Inputs = object;

const added = (inputs: Inputs, key: string): Pt[] => ((inputs as Record<string, Pt[] | undefined>)[key] ?? []);

// Every pair a model needs, as legs of (from entities) x (to entities): the base
// role datasets plus the scenario's added entities, with no active/inactive
// filtering — the overlay is a full matrix, the solver ignores pairs it does not use.
export function legsFor(modelId: string, inputs: Inputs): Leg[] {
  switch (modelId) {
    case "p-median-us":
      return [{ from: [...WAREHOUSES, ...added(inputs, "addedWarehouses")], to: [...CUSTOMERS, ...added(inputs, "addedCustomers")] }];
    case "max-coverage-us":
      return [{ from: [...MAX_COVERAGE_WAREHOUSES, ...added(inputs, "addedWarehouses")], to: [...MAX_COVERAGE_CUSTOMERS, ...added(inputs, "addedCustomers")] }];
    case "p-median-brazil":
      return [{ from: [...BRAZIL_WAREHOUSES, ...added(inputs, "addedWarehouses")], to: [...BRAZIL_REGIONS, ...added(inputs, "addedCustomers")] }];
    case "transport-coal":
      return [{ from: [...TRANSPORT_COAL_WAREHOUSES, ...added(inputs, "addedMines")], to: [...TRANSPORT_COAL_CUSTOMERS, ...added(inputs, "addedStations")] }];
    case "two-echelon-gold-au": {
      const refineries = [...GOLD_REFINERIES, ...added(inputs, "addedRefineries")];
      return [
        { leg: "mine_to_refinery", from: GOLD_MINES, to: refineries },
        { leg: "refinery_to_customer", from: refineries, to: [...GOLD_CUSTOMERS, ...added(inputs, "addedCustomers")] },
      ];
    }
    case "two-echelon-jade-us": {
      const warehouses = [...JADE_WAREHOUSES, ...added(inputs, "addedWarehouses")];
      return [
        { leg: "plant_to_warehouse", from: [...JADE_PLANTS, ...added(inputs, "addedPlants")], to: warehouses },
        { leg: "warehouse_to_customer", from: warehouses, to: [...JADE_CUSTOMERS, ...added(inputs, "addedCustomers")] },
      ];
    }
    default:
      return [];
  }
}

/** ROAD — the full matrix a Road fetch MAY pull (and the warm-up pulls), with coordinates; one enumerator with Haversine,
 *  so the two cannot disagree on the pair set. super-model has no `legsFor` case (its network is entirely scenario data):
 *  plants to non-inactive warehouses, then non-inactive warehouses to non-excluded customers (its own required set, RS-1). */
export function enumerateRoadPairs(modelId: string, inputs: Inputs): { from: Pt; to: Pt; leg?: PairLeg }[] {
  if (modelId === "super-model") {
    const v = inputs as { plants?: Pt[]; warehouses?: (Pt & { status?: string })[]; customers?: (Pt & { status?: string })[] };
    const wh = (v.warehouses ?? []).filter((w) => w.status !== "inactive");
    const cu = (v.customers ?? []).filter((c) => c.status !== "excluded");
    return [...(v.plants ?? []).flatMap((a) => wh.map((b) => ({ from: a, to: b }))), ...wh.flatMap((a) => cu.map((b) => ({ from: a, to: b })))];
  }
  return legsFor(modelId, inputs).flatMap(({ leg, from, to }) => from.flatMap((a) => to.map((b) => ({ from: a, to: b, ...(leg ? { leg } : {}) }))));
}

export function enumeratePairs(modelId: string, inputs: Inputs): PairRef[] {
  return legsFor(modelId, inputs).flatMap(({ leg, from, to }) =>
    from.flatMap((a) => to.map((b) => ({ fromId: a.id, toId: b.id, ...(leg ? { leg } : {}) }))),
  );
}

function haversinePairs(modelId: string, inputs: Inputs): ResolvedPair[] {
  return legsFor(modelId, inputs).flatMap(({ leg, from, to }) =>
    from.flatMap((a) => to.map((b) => ({ fromId: a.id, toId: b.id, ...(leg ? { leg } : {}), distance: haversineMiles(a, b) }))),
  );
}

/** sha256 of the overlay sorted by (from, to) — names the exact numbers a solve used. */
function digestOf(pairs: ResolvedPair[]): string {
  const rows = pairs.map((p) => [p.fromId, p.toId, p.distance] as const).sort((x, y) => (x[0] + "|" + x[1]).localeCompare(y[0] + "|" + y[1]));
  return crypto.createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}

export function resolveOverlay(modelId: string, inputs: Inputs): { method: DistanceMethod; pairs: ResolvedPair[]; digest: string } {
  const method = (inputs as { distanceMethod?: DistanceMethod }).distanceMethod ?? "textbook";
  const pairs = method === "haversine" ? haversinePairs(modelId, inputs) : [];
  return { method, pairs, digest: digestOf(pairs) };
}

/** The immutable base-only Haversine matrix, for GET /models/:id/reference-distances?method=haversine. */
export function baseHaversinePairs(modelId: string): ResolvedPair[] {
  return haversinePairs(modelId, {});
}

export interface DistanceTableRow extends PairRef { distance: number | null; source: "textbook" | "haversine" | "override" | "estimated" }

type SavedRow = PairRef & { distance?: number; cost?: number; estimated?: boolean };

/** GET /scenarios/:id/distance-table — the numbers the chosen method gives each pair (saved non-estimated overrides win). */
export function buildDistanceTable(modelId: string, inputs: Inputs, method: DistanceMethod): { pairs: DistanceTableRow[]; missing: number } {
  const i = inputs as { distanceOverrides?: SavedRow[]; laneCostOverrides?: SavedRow[] };
  const saved = new Map((i.distanceOverrides ?? i.laneCostOverrides ?? []).map((r) => [r.fromId + "|" + r.toId, r]));
  const base = new Map((getReferenceDistances(modelId)?.pairs ?? []).map((p) => [p.fromId + "|" + p.toId, p.distance]));
  const hav = method === "haversine" ? new Map(haversinePairs(modelId, inputs).map((p) => [p.fromId + "|" + p.toId, p.distance])) : null;
  const pairs = enumeratePairs(modelId, inputs).map((p): DistanceTableRow => {
    const key = p.fromId + "|" + p.toId;
    const row = saved.get(key);
    if (row && !row.estimated) return { ...p, distance: row.distance ?? row.cost ?? null, source: "override" };
    if (hav) return { ...p, distance: hav.get(key) ?? null, source: "haversine" };
    if (base.has(key)) return { ...p, distance: base.get(key)!, source: "textbook" };
    if (row) return { ...p, distance: row.distance ?? row.cost ?? null, source: "estimated" };
    return { ...p, distance: null, source: "textbook" };
  });
  return { pairs, missing: pairs.filter((p) => p.distance === null).length };
}
