import { readFileSync } from "fs";
import path from "path";
import { SOLVERS_ROOT, readVersion } from "@workspace/dataset-schema";
import { WAREHOUSES, CUSTOMERS, type WarehouseCandidate, type Customer } from "./dataset.js";
import { MAX_COVERAGE_WAREHOUSES, MAX_COVERAGE_CUSTOMERS } from "./maxCoverageDataset.js";
import { BRAZIL_WAREHOUSES, BRAZIL_REGIONS } from "./dataset.js";
import { TRANSPORT_COAL_WAREHOUSES, TRANSPORT_COAL_CUSTOMERS } from "./transportCoalDataset.js";
import { GOLD_MINES, GOLD_REFINERIES } from "./twoEchelonDataset.js";

// Bundle 2.2 (B2.2-T2, B3 backend) — boot-time loader for the immutable
// base×base reference-distance matrix backing GET
// /models/:id/reference-distances. Only p-median-us has
// capabilities.supportsReferenceDistances:true today (T0); this module is
// deliberately structured as a per-model lookup (REFERENCE_DISTANCES_BY_MODEL)
// so a future model can register its own build*() without the route needing
// to change.
//
// solvers/p-median-us/dataset/distances.json is keyed by 1-based ordinal
// pairs "w,c" (warehouse ordinal, customer ordinal) — NOT by entity id. The
// ordinal→id mapping is array order: ordinal N -> WAREHOUSES[N-1] /
// CUSTOMERS[N-1] (data/dataset.ts's WAREHOUSES/CUSTOMERS are already sorted
// by their own index keys, so this is the same array order solve.py itself
// relies on). DD-1: base dataset files are read-only here — never mutated,
// never merged with scenario-local addedWarehouses/addedCustomers/
// distanceOverrides (those are a purely scenario-scoped, separate concern —
// see services/precheck.ts / solver/pmedian.ts's own override merging).

export interface ReferenceDistancePair {
  fromId: string;
  /** Base entities' `id` IS already a short display code (e.g. "ALN", "C1") — fromCode/toCode echo fromId/toId here. Kept as separate fields to match the added-entity `displayCode` shape used elsewhere (DistancesTab.tsx), even though for this read-only base×base matrix the two always coincide (added entities are never included). */
  fromCode: string;
  toId: string;
  toCode: string;
  distance: number;
  /** Chapter 9 JADE only — which leg this pair belongs to, since its single distances.json mixes both leg key-namespaces (plant->warehouse + warehouse->customer). Absent for single-leg models. */
  leg?: "plant_to_warehouse" | "warehouse_to_customer" | "mine_to_refinery" | "refinery_to_customer";
}

export interface ReferenceDistancesData {
  modelId: string;
  pairs: ReferenceDistancePair[];
  /** Explicit ETag (quoted per RFC 9110) derived from the dataset package's version.json sha256 — the app disables Express's automatic weak ETags globally (app.set("etag", false)), so this route must set its own. */
  etag: string;
}

/**
 * Pure ordinal->id mapping, exported for testing (including a deliberately
 * corrupted-ordinal case) without touching the real on-disk dataset.
 */
export function buildReferenceDistancePairs(
  distancesRaw: Record<string, number>,
  warehouses: WarehouseCandidate[],
  customers: Customer[],
): ReferenceDistancePair[] {
  const pairs: ReferenceDistancePair[] = [];
  for (const [key, distance] of Object.entries(distancesRaw)) {
    const [wOrdinalStr, cOrdinalStr] = key.split(",");
    const wOrdinal = Number(wOrdinalStr);
    const cOrdinal = Number(cOrdinalStr);
    const warehouse = Number.isInteger(wOrdinal) ? warehouses[wOrdinal - 1] : undefined;
    const customer = Number.isInteger(cOrdinal) ? customers[cOrdinal - 1] : undefined;
    if (!warehouse || !customer) {
      throw new Error(
        `referenceDistances: unmapped ordinal pair "${key}" (warehouse ordinal=${wOrdinalStr}, customer ordinal=${cOrdinalStr})`,
      );
    }
    pairs.push({
      fromId: warehouse.id,
      fromCode: warehouse.id,
      toId: customer.id,
      toCode: customer.id,
      distance,
    });
  }
  return pairs;
}

function buildPMedianUsReferenceDistances(): ReferenceDistancesData {
  const distancesPath = path.join(SOLVERS_ROOT, "p-median-us", "dataset", "distances.json");
  const raw = JSON.parse(readFileSync(distancesPath, "utf8")) as Record<string, number>;
  const pairs = buildReferenceDistancePairs(raw, WAREHOUSES, CUSTOMERS);
  const { sha256 } = readVersion("p-median-us");
  return {
    modelId: "p-median-us",
    pairs,
    etag: `"${sha256}"`,
  };
}

// Chapter 9 (jade-T10) — JADE's distances.json is a single composite-key map
// covering BOTH legs (`"plant-1,wh-8"` for the 100 inbound plant->warehouse
// pairs, `"wh-11,customer-76"` for the 2500 outbound warehouse->customer
// pairs), keyed directly by canonical id (not ordinal, unlike p-median-us) —
// so this needs its own builder rather than reusing
// buildReferenceDistancePairs. The leg is derived from each id's own
// canonical prefix (`plant-`/`wh-`/`customer-`), never guessed from key
// position, and a pair whose prefixes don't match either known leg throws
// (same "fail loud on corruption" contract as the ordinal builder above).
export function buildJadeReferenceDistancePairs(
  distancesRaw: Record<string, number>,
): ReferenceDistancePair[] {
  const pairs: ReferenceDistancePair[] = [];
  for (const [key, distance] of Object.entries(distancesRaw)) {
    const [fromId, toId] = key.split(",");
    if (!fromId || !toId) {
      throw new Error(`referenceDistances: malformed JADE distance key "${key}"`);
    }
    let leg: "plant_to_warehouse" | "warehouse_to_customer";
    if (fromId.startsWith("plant-") && toId.startsWith("wh-")) {
      leg = "plant_to_warehouse";
    } else if (fromId.startsWith("wh-") && toId.startsWith("customer-")) {
      leg = "warehouse_to_customer";
    } else {
      throw new Error(`referenceDistances: unrecognized JADE leg for pair "${key}" (fromId=${fromId}, toId=${toId})`);
    }
    pairs.push({ fromId, fromCode: fromId, toId, toCode: toId, distance, leg });
  }
  return pairs;
}

function buildJadeReferenceDistances(): ReferenceDistancesData {
  const distancesPath = path.join(SOLVERS_ROOT, "two-echelon-jade-us", "dataset", "distances.json");
  const raw = JSON.parse(readFileSync(distancesPath, "utf8")) as Record<string, number>;
  const pairs = buildJadeReferenceDistancePairs(raw);
  const { sha256 } = readVersion("two-echelon-jade-us");
  return {
    modelId: "two-echelon-jade-us",
    pairs,
    etag: `"${sha256}"`,
  };
}

// Chapter 4 (max-coverage-us) — this model's distances.json is a flat
// DistanceMap keyed DIRECTLY by entity id ("ALN,C1"), like
// two-echelon/JADE, NOT by ordinal like p-median-us — so it needs its own
// builder rather than reusing the ordinal buildReferenceDistancePairs. Every
// key resolves as exactly one warehouse->customer pair (role membership is
// validated strictly: fromId must be a warehouse, toId a customer — a
// malformed or unresolved key throws, same "fail loud on corruption"
// contract as the ordinal/JADE builders), and the full 26×200 = 5200-pair
// matrix must be present (a JSON object can't hold a duplicate key, so 5200
// unique keys all resolving inside the cartesian product means they ARE the
// complete product — no pair missing/extra).
export function buildMaxCoverageReferenceDistancePairs(
  distancesRaw: Record<string, number>,
  warehouses: readonly { id: string }[],
  customers: readonly { id: string }[],
): ReferenceDistancePair[] {
  const warehouseIds = new Set(warehouses.map((w) => w.id));
  const customerIds = new Set(customers.map((c) => c.id));
  const pairs: ReferenceDistancePair[] = [];
  for (const [key, distance] of Object.entries(distancesRaw)) {
    const [fromId, toId] = key.split(",");
    if (!fromId || !toId) {
      throw new Error(`referenceDistances: malformed max-coverage-us distance key "${key}"`);
    }
    if (!warehouseIds.has(fromId) || !customerIds.has(toId)) {
      throw new Error(
        `referenceDistances: unresolved max-coverage-us pair "${key}" (fromId "${fromId}" must be a warehouse, toId "${toId}" must be a customer)`,
      );
    }
    pairs.push({ fromId, fromCode: fromId, toId, toCode: toId, distance });
  }
  const expected = warehouseIds.size * customerIds.size;
  if (pairs.length !== expected) {
    throw new Error(`referenceDistances: expected ${expected} max-coverage-us pairs (${warehouseIds.size}×${customerIds.size}), got ${pairs.length}`);
  }
  return pairs;
}

function buildMaxCoverageReferenceDistances(): ReferenceDistancesData {
  const distancesPath = path.join(SOLVERS_ROOT, "max-coverage-us", "dataset", "distances.json");
  const raw = JSON.parse(readFileSync(distancesPath, "utf8")) as Record<string, number>;
  const pairs = buildMaxCoverageReferenceDistancePairs(raw, MAX_COVERAGE_WAREHOUSES, MAX_COVERAGE_CUSTOMERS);
  const { sha256 } = readVersion("max-coverage-us");
  return {
    modelId: "max-coverage-us",
    pairs,
    etag: `"${sha256}"`,
  };
}

// MUX-9 — the three remaining distance models. Brazil and transport-coal are
// id-keyed warehouse->customer products exactly like max-coverage-us, so they
// reuse its builder (and its full-product check); transport-coal's matrix is
// `costs.json` (a lane cost IS a distance in miles). Gold is two legs in one flat file.
function idKeyedReferenceDistances(
  modelId: string,
  file: string,
  warehouses: readonly { id: string }[],
  customers: readonly { id: string }[],
): ReferenceDistancesData {
  const raw = JSON.parse(readFileSync(path.join(SOLVERS_ROOT, modelId, "dataset", file), "utf8")) as Record<string, number>;
  return { modelId, pairs: buildMaxCoverageReferenceDistancePairs(raw, warehouses, customers), etag: `"${readVersion(modelId).sha256}"` };
}

export function buildGoldReferenceDistancePairs(distancesRaw: Record<string, number>): ReferenceDistancePair[] {
  const mines = new Set(GOLD_MINES.map((m) => m.id));
  const refineries = new Set(GOLD_REFINERIES.map((r) => r.id));
  return Object.entries(distancesRaw).map(([key, distance]) => {
    const [fromId, toId] = key.split(",");
    const leg = mines.has(fromId) && refineries.has(toId) ? "mine_to_refinery" : refineries.has(fromId) ? "refinery_to_customer" : undefined;
    if (!leg) throw new Error(`referenceDistances: unrecognized gold leg for pair "${key}"`);
    return { fromId, fromCode: fromId, toId, toCode: toId, distance, leg };
  });
}

function buildGoldReferenceDistances(): ReferenceDistancesData {
  const raw = JSON.parse(readFileSync(path.join(SOLVERS_ROOT, "two-echelon-gold-au", "dataset", "distances.json"), "utf8")) as Record<string, number>;
  return { modelId: "two-echelon-gold-au", pairs: buildGoldReferenceDistancePairs(raw), etag: `"${readVersion("two-echelon-gold-au").sha256}"` };
}

const REFERENCE_DISTANCES_BY_MODEL: Record<string, ReferenceDistancesData> = {
  "p-median-us": buildPMedianUsReferenceDistances(),
  "two-echelon-jade-us": buildJadeReferenceDistances(),
  "max-coverage-us": buildMaxCoverageReferenceDistances(),
  "p-median-brazil": idKeyedReferenceDistances("p-median-brazil", "distances.json", BRAZIL_WAREHOUSES, BRAZIL_REGIONS),
  "transport-coal": idKeyedReferenceDistances("transport-coal", "costs.json", TRANSPORT_COAL_WAREHOUSES, TRANSPORT_COAL_CUSTOMERS),
  "two-echelon-gold-au": buildGoldReferenceDistances(),
};

/** Undefined for any model that hasn't registered a builder above (route 422s on that, gated first by the manifest capability). */
export function getReferenceDistances(modelId: string): ReferenceDistancesData | undefined {
  return REFERENCE_DISTANCES_BY_MODEL[modelId];
}
