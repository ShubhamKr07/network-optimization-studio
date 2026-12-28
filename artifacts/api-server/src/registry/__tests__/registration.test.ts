import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import path from "node:path";
import request from "supertest";
import {
  getManifest,
  listModels,
  validateInputs,
  KNOWN_MODEL_IDS,
} from "../modelRegistry.js";
import { PACKAGE_SPECS, readVersion, MODEL_IDS } from "@workspace/dataset-schema";
import { VALID_MODEL_IDS } from "../../routes/scenarios.js";
import { buildPayload, type SolveInput } from "../../solver/pmedian.js";
import { SUPER_DEFAULT_INPUTS } from "../../validation/inputs/superInputs.js";
import { noOverlay } from "../../__tests__/fixtures/noOverlay.js";

// The five models that are fully solvable end-to-end today (each has a
// manifest + dataset package + Zod input validator + solver dispatch).
// two-echelon-gold-au (Chapter 10) was added once its solver, schema, and
// allowlist entries all landed; two-echelon-jade-us (Chapter 9, JADE) joins
// here in jade-T5, the atomic commit that registers its KNOWN_SCHEMAS entry
// + VALID_MODEL_IDS + buildPayload branch simultaneously (OBS-5 needs all
// three at once) — this test is the drift guard that catches a model
// registered in one place but missing from the others.
const SOLVABLE = [
  "p-median-us",
  "transport-coal",
  "p-median-brazil",
  "two-echelon-gold-au",
  "two-echelon-jade-us",
  // C4.6: Chapter 4 Al's Athletics — Max Coverage joins here in the atomic
  // commit that registers its KNOWN_SCHEMAS entry + VALID_MODEL_IDS +
  // buildPayload branch simultaneously (OBS-5 needs all three at once).
  "max-coverage-us",
  // ch5-del-4: Chapter 5 Delivery Company Teaching Example joins here in the
  // atomic commit that registers its KNOWN_SCHEMAS entry + VALID_MODEL_IDS +
  // buildPayload branch simultaneously (OBS-5 needs all three at once).
  "delivery-teaching-us",
  // SM-3: Super Model joins in the atomic commit that registers it everywhere.
  "super-model",
];

describe("model registration consistency", () => {
  for (const modelId of SOLVABLE) {
    describe(modelId, () => {
      it("has a discoverable manifest (getManifest returns it)", () => {
        expect(getManifest(modelId)).toBeDefined();
      });

      it("is registered as a valid model id (VALID_MODEL_IDS)", () => {
        expect(VALID_MODEL_IDS.has(modelId)).toBe(true);
      });

      it("has a dataset package spec (PACKAGE_SPECS)", () => {
        expect(PACKAGE_SPECS.some((s) => s.modelId === modelId)).toBe(true);
      });

      it("validateInputs does not report 'Unknown model_id' for empty inputs", () => {
        const result = validateInputs(modelId, {});
        // Empty inputs will fail Zod validation (missing required fields),
        // but the failure must NOT be the "Unknown model_id" guard — that
        // would mean the model isn't registered with a schema at all.
        if (!result.success) {
          expect(result.error).not.toMatch(/Unknown model_id/);
        }
      });

      it("readVersion(id) does not throw", () => {
        expect(() => readVersion(modelId)).not.toThrow();
      });
    });
  }
});

// ── Listability (JADE Wave 1, Task 3 → now also SOLVABLE as of T5) ────────────────────────────
// two-echelon-jade-us (Chapter 9) landed its manifest+dataset package (T1/T2) before its solver
// dispatcher/Zod schema/allowlist entries — it was listable-but-not-solvable through Wave 1. T5
// (this commit) registers KNOWN_SCHEMAS + VALID_MODEL_IDS + buildPayload simultaneously, moving it
// into SOLVABLE above. This block keeps asserting the listability half (manifest discovery, GET
// /api/models) independent of the full OBS-5 consistency sweep below.
// See docs/superpowers/plans/2026-09-13-chapter-9-jade-two-echelon.md Tasks 3 and 5.
describe("listability: two-echelon-jade-us (Chapter 9, JADE) is discoverable", () => {
  it("appears in the registry's scanned model list (listModels())", () => {
    const ids = listModels().map((m) => m.id);
    expect(ids).toContain("two-echelon-jade-us");
  });

  it("has a discoverable manifest (getManifest returns it)", () => {
    expect(getManifest("two-echelon-jade-us")).toBeDefined();
  });

  it("is now registered in SOLVABLE/KNOWN_SCHEMAS (T5 — was listable-only through T3)", () => {
    expect(SOLVABLE).toContain("two-echelon-jade-us");
    expect(KNOWN_MODEL_IDS).toContain("two-echelon-jade-us");
  });

  // M-4 (whole-branch review) — title corrected to match the actual
  // `toHaveLength(7)` assertion below (delivery-teaching-us, ch5-del-2,
  // brought the manifest count to 7; the title was never updated).
  it("GET /api/models returns 8 models, including two-echelon-jade-us", async () => {
    const { default: app } = await import("../../app.js");
    const res = await request(app).get("/api/models");
    expect(res.status).toBe(200);
    // C4.4 — count is a model-registry fact (max-coverage-us is the 6th
    // manifest, landed in Wave 1). This is NOT the SOLVABLE fixture — this
    // model's KNOWN_SCHEMAS/SOLVABLE registration is C4.6's atomic commit.
    // Chapter 5 (ch5-del-2) — delivery-teaching-us is the 7th manifest,
    // listable-only (same pattern max-coverage-us went through pre-C4.6).
    // SM-3 — super-model is the 8th.
    expect(res.body).toHaveLength(8);
    const ids = (res.body as Array<{ id: string }>).map((m) => m.id);
    expect(ids).toContain("two-echelon-jade-us");
  });
});

// ── OBS-5: the four registration points agree across their DIFFERENT key spaces ──────────────
// Points 3/4 (KNOWN_SCHEMAS, VALID_MODEL_IDS) key on model-id; point 8 (solve.py) keys on the
// `modelType` WIRE string; point 6 (buildPayload) is the bridge model-id → modelType. A naive
// set-equality is wrong — this test bridges via buildPayload, then checks solve.py handles the
// resulting wire value. MIG-22: the dead "max_coverage"/"p_center"/"set_cover" placeholders that
// used to sit in VALID_MODEL_IDS with no backing schema/payload/solver are removed entirely —
// the "unbacked" set below is now expected to be empty.

// Minimal stub inputs per model so buildPayload can run (it maps, it doesn't validate). The array
// fields it .filter()s over must exist.
const PMEDIAN_STUB = {
  p: 3, capacityMode: "none", distanceBands: [200], gap: 0, timeLimitSec: 60,
  warehouseOverrides: [], customerOverrides: [], addedWarehouses: [], addedCustomers: [], distanceOverrides: [],
};
const STUB_INPUTS: Record<string, unknown> = {
  "p-median-us": PMEDIAN_STUB,
  "p-median-brazil": PMEDIAN_STUB,
  "transport-coal": {
    distanceBands: [200], gap: 0, timeLimitSec: 60,
    addedMines: [], addedStations: [], laneCostOverrides: [],
  },
  "two-echelon-gold-au": {
    bomRatio: 1.5, distanceBands: [200], gap: 0, timeLimitSec: 60,
    refineryOverrides: [], customerOverrides: [], addedRefineries: [], addedCustomers: [], distanceOverrides: [],
  },
  "two-echelon-jade-us": {
    p: 2, distanceBands: [200, 400, 800, 1600], gap: 0, timeLimitSec: 60,
    warehouseOverrides: [], customerOverrides: [], plantProductCapability: [],
    addedPlants: [], addedWarehouses: [], addedCustomers: [], distanceOverrides: [],
  },
  "max-coverage-us": {
    p: 3, highServiceDistMi: 600, maxDistMi: 5000,
    avgServiceDistCapMi: 1000, coverageFloorDemand: 0, gap: 0, timeLimitSec: 60,
    warehouseOverrides: [], customerOverrides: [], addedWarehouses: [], addedCustomers: [], distanceOverrides: [],
  },
  "delivery-teaching-us": {
    p: 3, distanceBands: [400, 800, 1200, 1600], gap: 0, timeLimitSec: 60,
    costAdjustEnabled: false, distanceThreshold: 800, costPerMile: 1, costPerMileOver: 10,
    laneCostOverrides: [],
    // §14 (ch5-edit-2) — buildPayload's delivery-teaching-us branch now
    // .filter()s these; the stub must carry them like every other model's.
    warehouseOverrides: [], customerOverrides: [],
  },
  "super-model": SUPER_DEFAULT_INPUTS,
};

/** model-id → modelType wire string, read straight from buildPayload (the real mapping). */
function modelTypeFor(modelId: string): string {
  const payload = buildPayload(noOverlay({ modelId, inputs: STUB_INPUTS[modelId] } as unknown as SolveInput));
  return (payload.modelType as string) ?? "p_median";
}

/** solve.py dispatcher: explicit `model_type == '<k>'` keys plus the default `p_median` fallthrough. */
function solvePyModelTypes(): Set<string> {
  const solvePy = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../solver/solve.py"), "utf8");
  const keys = new Set<string>(["p_median"]); // the `return solve_pmedian(inp)` default
  for (const m of solvePy.matchAll(/model_type == ['"](\w+)['"]/g)) keys.add(m[1]);
  return keys;
}

describe("OBS-5 registration points agree (model-id ↔ modelType ↔ solve.py)", () => {
  const IMPLEMENTED = [...KNOWN_MODEL_IDS];
  const dispatch = solvePyModelTypes();

  it("every implemented model id is in VALID_MODEL_IDS", () => {
    const missing = IMPLEMENTED.filter((id) => !VALID_MODEL_IDS.has(id));
    expect(missing, `implemented ids missing from VALID_MODEL_IDS (routes/scenarios.ts): ${missing.join(", ")}`).toEqual([]);
  });

  it("every implemented model id has a buildPayload branch producing a modelType", () => {
    for (const id of IMPLEMENTED) {
      const mt = modelTypeFor(id);
      expect(typeof mt, `buildPayload (solver/pmedian.ts) produced no modelType for ${id}`).toBe("string");
    }
  });

  it("every implemented model's modelType is handled by solve.py's dispatcher", () => {
    const unhandled = IMPLEMENTED
      .map((id) => ({ id, mt: modelTypeFor(id) }))
      .filter(({ mt }) => !dispatch.has(mt));
    expect(
      unhandled,
      `modelType(s) not handled in solver/solve.py solve(): ${unhandled.map((u) => `${u.id}->${u.mt}`).join(", ")}; solve.py handles [${[...dispatch].join(", ")}]`,
    ).toEqual([]);
  });

  it("warns (does not fail) on VALID_MODEL_IDS entries with no backing schema (placeholders)", () => {
    const unbacked = [...VALID_MODEL_IDS].filter((id) => !IMPLEMENTED.includes(id));
    for (const id of unbacked) {
      // Product decision (OBS-5): coming-soon placeholders are allowed in the route allowlist.
      console.warn(`[OBS-5] un-backed model id in VALID_MODEL_IDS (no schema/payload/solver): ${id}`);
    }
    // Assertion is only that this set is knowable — never a failure.
    expect(Array.isArray(unbacked)).toBe(true);
  });
});

// ── ch4-mig-4: the ten registration points survive the chens-cosmetics-cn ->
// max-coverage-us rename, and the retired chens/max_coverage/p_center/
// set_cover ids are actually gone (not just relocated). Reads real source
// text (never Function.prototype.toString(), which loses comments) so a
// half-rename fails here first.
// __tests__ -> registry -> src -> api-server -> artifacts -> repo root (5 levels).
const REPO = path.resolve(import.meta.dirname, "../../../../..");
const readSrc = (p: string) => readFileSync(path.join(REPO, p), "utf8");

describe("model registration consistency", () => {
  it("every implemented model is in VALID_MODEL_IDS", () => {
    for (const id of KNOWN_MODEL_IDS) expect(VALID_MODEL_IDS.has(id)).toBe(true);
  });

  it("VALID_MODEL_IDS contains no id without a Zod validator (MIG-22)", () => {
    for (const id of VALID_MODEL_IDS) expect(KNOWN_MODEL_IDS).toContain(id);
  });

  it("every implemented model has a dataset package spec", () => {
    for (const id of KNOWN_MODEL_IDS) expect(MODEL_IDS).toContain(id);
  });

  it("the OpenAPI modelId enum matches the implemented set", () => {
    const yaml = readSrc("lib/api-spec/openapi.yaml");
    for (const id of KNOWN_MODEL_IDS) expect(yaml).toContain(id);
    for (const dead of ["max_coverage", "p_center", "set_cover"]) {
      expect(yaml).not.toContain(`- ${dead}\n`);
    }
  });

  it("buildPayload has a branch for max-coverage-us emitting the declared wire value (MIG-21)", () => {
    const src = readSrc("artifacts/api-server/src/solver/pmedian.ts");
    expect(src).toContain('input.modelId === "max-coverage-us"');
    expect(src).toContain('modelType: "max_coverage_us"');
    expect(src).not.toContain('modelType: "chens"');
  });

  it("solve.py dispatches the declared wire value and no longer knows 'chens'", () => {
    const src = readSrc("artifacts/api-server/src/solver/solve.py");
    expect(src).toContain("if model_type == 'max_coverage_us':");
    expect(src).not.toContain("'chens'");
  });

  it("buildPayload has a branch for delivery-teaching-us emitting the declared wire value (ch5-del-4)", () => {
    const src = readSrc("artifacts/api-server/src/solver/pmedian.ts");
    expect(src).toContain('input.modelId === "delivery-teaching-us"');
    expect(src).toContain('modelType: "delivery"');
  });

  it("solve.py dispatches the delivery-teaching-us wire value", () => {
    const src = readSrc("artifacts/api-server/src/solver/solve.py");
    expect(src).toContain("if model_type == 'delivery':");
  });

  it("buildPayload has a branch for super-model emitting the declared wire value (SM-3)", () => {
    const src = readSrc("artifacts/api-server/src/solver/pmedian.ts");
    expect(src).toContain('input.modelId === "super-model"');
    expect(src).toContain('modelType: "super_model"');
  });

  it("solve.py dispatches the super-model wire value", () => {
    const src = readSrc("artifacts/api-server/src/solver/solve.py");
    expect(src).toContain("if model_type == 'super_model':");
  });

  it("no source file still references the retired model id", () => {
    const src = readSrc("artifacts/api-server/src/registry/modelRegistry.ts");
    expect(src).not.toContain("chens");
  });
});
