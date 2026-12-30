import { readFileSync } from "fs";
import { createHash } from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SOLVERS_ROOT = path.resolve(__dirname, "..", "..", "..", "solvers");

export const WarehouseEntry = z.object({
  id: z.string(),
  city: z.string(),
  state: z.string(),
  lat: z.number(),
  lng: z.number(),
  zip: z.string().optional(),
});

export const CustomerEntry = WarehouseEntry.extend({
  demand: z.number(),
});

export const DistanceMap = z.record(z.string(), z.number());

export const MineEntry = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  state: z.string(),
  lat: z.number(),
  lng: z.number(),
  capacity: z.number(),
  zip: z.string().optional(),
});

export const StationEntry = z.object({
  id: z.string(),
  city: z.string(),
  state: z.string(),
  lat: z.number(),
  lng: z.number(),
  demand: z.number(),
  zip: z.string().optional(),
});

export const CostMap = z.record(z.string(), z.number());

export const BrazilWarehouseEntry = WarehouseEntry;

export const BrazilStateEntry = z.object({
  id: z.string(),
  name: z.string(),
  lat: z.number(),
  lng: z.number(),
  demand: z.number(),
});

export const RefineryEntry = z.object({
  id: z.string(),
  city: z.string(),
  state: z.string(),
  lat: z.number(),
  lng: z.number(),
  zip: z.string().optional(),
});
export const GoldMineEntry = RefineryEntry;
export const GoldCustomerEntry = RefineryEntry.extend({ demand: z.number() });

// Chapter 9 — JADE multi-product two-echelon (plant -> warehouse -> customer).
export const JadePlantEntry = z.object({
  id: z.string(),
  sourceId: z.number(),
  name: z.string(),
  city: z.string(),
  state: z.string(),
  lat: z.number(),
  lng: z.number(),
});
export const JadeProductEntry = z.object({
  id: z.string(),
  sourceId: z.number(),
  name: z.string(),
});
export const JadeWarehouseEntry = z.object({
  id: z.string(),
  sourceId: z.number(),
  name: z.string(),
  city: z.string(),
  state: z.string(),
  lat: z.number(),
  lng: z.number(),
  zip: z.string().optional(),
});
export const JadeCustomerEntry = JadeWarehouseEntry.extend({
  demand: z.number(),
  demands: z.record(z.string(), z.number()),
});
export const JadeCapabilityEntry = z.object({
  plantId: z.string(),
  productId: z.string(),
  capacity: z.number(),
});

export const VersionFile = z.object({
  version: z.number(),
  sha256: z.string(),
});

export interface ModelPackageSpec {
  modelId: string;
  /** filename -> zod schema for the record map it should validate as (Record<id, Entry>) */
  files: Record<string, z.ZodTypeAny>;
}

export const PACKAGE_SPECS: ModelPackageSpec[] = [
  {
    modelId: "p-median-us",
    files: {
      "warehouses.json": z.record(z.string(), WarehouseEntry),
      "customers.json": z.record(z.string(), CustomerEntry),
      "distances.json": DistanceMap,
    },
  },
  {
    modelId: "transport-coal",
    files: {
      "mines.json": z.record(z.string(), MineEntry),
      "stations.json": z.record(z.string(), StationEntry),
      "costs.json": CostMap,
    },
  },
  {
    modelId: "p-median-brazil",
    files: {
      "warehouses.json": z.record(z.string(), BrazilWarehouseEntry),
      "states.json": z.record(z.string(), BrazilStateEntry),
      "distances.json": DistanceMap,
    },
  },
  {
    modelId: "two-echelon-gold-au",
    files: {
      "mines.json": z.record(z.string(), GoldMineEntry),
      "refineries.json": z.record(z.string(), RefineryEntry),
      "customers.json": z.record(z.string(), GoldCustomerEntry),
      "distances.json": DistanceMap,
    },
  },
  {
    modelId: "two-echelon-jade-us",
    files: {
      "plants.json": z.record(z.string(), JadePlantEntry),
      "products.json": z.record(z.string(), JadeProductEntry),
      "warehouses.json": z.record(z.string(), JadeWarehouseEntry),
      "customers.json": z.record(z.string(), JadeCustomerEntry),
      "distances.json": DistanceMap,
      "plant_product_capability.json": z.array(JadeCapabilityEntry),
    },
  },
  {
    modelId: "max-coverage-us",
    files: {
      "warehouses.json": z.record(z.string(), WarehouseEntry),
      "customers.json": z.record(z.string(), CustomerEntry),
      "distances.json": DistanceMap,
    },
  },
  {
    modelId: "delivery-teaching-us",
    files: {
      "warehouses.json": z.record(z.string(), WarehouseEntry),
      "customers.json": z.record(z.string(), CustomerEntry),
      "distances.json": DistanceMap,
      "costs.json": DistanceMap,
    },
  },
  {
    // Super Model: no base dataset; every entity is imported into scenario inputs.
    modelId: "super-model",
    files: {
      "plants.json": z.record(z.string(), z.never()),
      "warehouses.json": z.record(z.string(), z.never()),
      "customers.json": z.record(z.string(), z.never()),
      "products.json": z.record(z.string(), z.never()),
    },
  },
];

function packageDir(modelId: string): string {
  return path.join(SOLVERS_ROOT, modelId, "dataset");
}

/** Reads and Zod-validates every file in a package. Throws on schema mismatch. */
export function validatePackage(spec: ModelPackageSpec): Record<string, unknown> {
  const dir = packageDir(spec.modelId);
  const parsed: Record<string, unknown> = {};
  for (const [filename, schema] of Object.entries(spec.files)) {
    const raw = JSON.parse(readFileSync(path.join(dir, filename), "utf8"));
    parsed[filename] = schema.parse(raw);
  }
  return parsed;
}

/** sha256 of the package's data files' raw bytes concatenated in sorted filename order. */
export function computeSha256(spec: ModelPackageSpec): string {
  const dir = packageDir(spec.modelId);
  const hash = createHash("sha256");
  for (const filename of Object.keys(spec.files).sort()) {
    hash.update(readFileSync(path.join(dir, filename)));
  }
  return hash.digest("hex");
}

/** Reads and validates version.json for a package. */
export function readVersion(modelId: string): z.infer<typeof VersionFile> {
  const raw = JSON.parse(readFileSync(path.join(packageDir(modelId), "version.json"), "utf8"));
  return VersionFile.parse(raw);
}

// Phase 3.5 (G1.1) — model manifests. `inputsSchema` is a JSON Schema blob,
// intentionally left opaque here (z.record(z.string(), z.unknown())): its
// job is to describe the model's inputs shape to *other* consumers (e.g. a
// future generic form renderer), not to be re-validated by this schema —
// that would just be re-deriving D0.3's Zod validators a second time.
// WATBOT — sidebar entry ids from artifacts/studio/src/pages/Workspace.tsx.
// Drift-guarded by api-server watbotTutorManifest.test.ts.
export const WORKSPACE_TAB_IDS = [
  "input-map", "products", "plants", "warehouses", "customers", "demand", "distances",
  "optimization-parameters", "mines", "stations", "refineries", "capability-matrix",
  "output-map", "cost-summary", "open-warehouses", "customer-assignments", "flows", "service-stats",
  "plantProducts", "transportCosts", "deliveryCosts", "laneCosts", "compare",
] as const;
export type WorkspaceTabId = (typeof WORKSPACE_TAB_IDS)[number];

export const TutorSchema = z.object({
  readingList: z.array(z.object({
    kind: z.enum(["book", "notebook"]),
    chapter: z.number().int().positive(),
  })).min(1),
  fixedQuestions: z.array(z.object({
    id: z.string().regex(/^q\d+$/),
    text: z.string().min(1).max(200),
    tab: z.enum(WORKSPACE_TAB_IDS).nullable(),
  })).max(5),
});
export type Tutor = z.infer<typeof TutorSchema>;

export const ManifestSchema = z.object({
  id: z.string(),
  name: z.string(),
  chapter: z.string(),
  datasetDir: z.string(),
  countryBounds: z.object({
    sw: z.tuple([z.number(), z.number()]),
    ne: z.tuple([z.number(), z.number()]),
  }),
  capabilities: z.object({
    supportsP: z.boolean(),
    capacityModes: z.array(z.string()),
    demandEditable: z.boolean(),
    outputGrids: z.array(z.string()),
    // Bundle 2 (B2-T1) — true when the model has open/close + status
    // facilities that R3 (status paint) and R7 (hide-closed) act on. Never
    // gate R3/R7 on modelId directly (this repo's most-documented recurring
    // bug class) — gate on this capability instead. Optional+defaulted so
    // pre-Bundle-2 manifests (none exist on disk, but any future stale
    // fixture) still parse.
    supportsFacilityStatus: z.boolean().optional().default(false),
    // ch4-lock — true when this model is withheld from students. The api-server
    // refuses every scenario-scoped read and write for a locked model (403),
    // so the lock survives a student who bypasses the frontend route guard.
    //
    // It lives HERE, on the registry-backed capability record, for the same
    // reason every flag around it does: a hardcoded `modelId === "..."` list in
    // the routes is this repo's most-documented recurring bug class. The
    // frontend keeps its own `Chapter.locked` (chapters.ts) so Landing can grey
    // a card synchronously without waiting on GET /api/models — a student must
    // never see a live card flash before the lock resolves. The two are held in
    // agreement by an explicit drift test, not by convention.
    locked: z.boolean().optional().default(false),
    // Bundle 2.2 (B2.2-T0) — true when this model exposes the immutable
    // base×base reference-distance matrix via GET /models/:id/reference-distances
    // (T7's DistancesTab reference section). Optional+defaulted so pre-existing
    // manifests still parse; only p-median-us sets this true today.
    supportsReferenceDistances: z.boolean().optional().default(false),
    // Bundle 2.2 (B2.2-T0) — true when this model's solver honors an
    // Active/Excluded status on a user-added customer (addedCustomers[].status).
    // Gates T1's payload/precheck exclusion logic and T8's dialog controls for
    // added customers specifically — never gate on modelId directly (this
    // repo's most-documented recurring bug class). Brazil is explicitly false:
    // its solver applies no customer exclusion, even though base-customer
    // status (customerOverrides) is still allowed there. Optional+defaulted so
    // pre-existing manifests still parse.
    supportsAddedCustomerExclusion: z.boolean().optional().default(false),
    // Chapter 9 (JADE, jade-T2) — true when this model exposes a
    // plant x product capability matrix (`plantProductCapability` overrides)
    // for T11's Capability Matrix tab. Optional+defaulted so pre-existing
    // manifests still parse; only two-echelon-jade-us sets this true.
    supportsPlantProductCapability: z.boolean().optional().default(false),
    // Chapter 5 delivery — the cost table is the only editable input, and it
    // is a SPARSE override list, so a student who has overridden nothing would
    // see an empty table. This capability gates GET /models/:id/reference-costs,
    // the cost-side mirror of supportsReferenceDistances. Defaults false so no
    // existing model's behaviour changes.
    supportsReferenceCosts: z.boolean().optional().default(false),
    // MUX-9 (D-3) — the distance methods a student may pick for this model's
    // scenarios. Absent = the model offers no choice (Textbook only); delivery
    // is excluded on purpose (S-7) and super-model keeps its own method input.
    distanceMethods: z.array(z.enum(["textbook", "haversine"])).optional(),
    // ROAD — true when scenarios of this model can fetch truck road distances into the
    // shared server cache (POST /scenarios/:id/road-distances). Deliberately NOT a value of
    // `distanceMethods` (an old Studio would render an unknown option); the Studio offers Road
    // only when this is true. Gate on this, never on modelId.
    supportsRoadDistances: z.boolean().optional().default(false),
  }),
  inputsSchema: z.record(z.string(), z.unknown()),
  // R5 (Workspace UX bundle) — the unit distances/bands are reported in for
  // this model's UI (band editors, Service Stats, Solution Summary). Optional
  // and absent on manifests written before this field existed; consumers
  // default absent -> "mi" at the public boundary (registry/modelRegistry.ts).
  distanceUnit: z.enum(["mi", "km"]).optional(),
  // WATBOT — optional on purpose: never add to any required list (CLAUDE.md
  // gotcha on required[] being a data-compatibility decision).
  tutor: TutorSchema.optional(),
});

export type Manifest = z.infer<typeof ManifestSchema>;

export const MODEL_IDS = [
  "p-median-us",
  "transport-coal",
  "p-median-brazil",
  "two-echelon-gold-au",
  "two-echelon-jade-us",
  "max-coverage-us",
  "delivery-teaching-us",
  "super-model",
] as const;

/** Reads and Zod-validates a model's manifest.json. Throws on schema mismatch. */
export function readManifest(modelId: string): Manifest {
  const raw = JSON.parse(readFileSync(path.join(SOLVERS_ROOT, modelId, "manifest.json"), "utf8"));
  return ManifestSchema.parse(raw);
}
