import fs from "fs";
import path from "path";
import type { ZodType } from "zod";
import { SOLVERS_ROOT, ManifestSchema, type Manifest, type Tutor } from "@workspace/dataset-schema";
import { pMedianInputsSchema } from "../validation/inputs/pMedian.js";
import { transportLpInputsSchema } from "../validation/inputs/transportLp.js";
import { twoEchelonInputsSchema } from "../validation/inputs/twoEchelon.js";
import { jadeInputsSchema } from "../validation/inputs/jadeInputs.js";
import { maxCoverageInputsSchema } from "../validation/inputs/maxCoverage.js";
import { deliveryInputsSchema } from "../validation/inputs/delivery.js";
import { superInputsSchema } from "../validation/inputs/superInputs.js";
import { formatInputIssues, toInputIssues, type InputIssue } from "../validation/formatInputIssues.js";

// Discovery is manifest-driven (scans solvers/*/manifest.json at boot) so a
// new dataset+manifest+solver directory shows up in listModels()/GET
// /api/models with zero code changes. Actually *validating* a model's
// inputs still needs a hand-written Zod schema (inputsSchema in the
// manifest is JSON Schema, descriptive only — Phase 3.5 doesn't generate an
// executable validator from it) — this map is deliberately separate from
// discovery below, so a manifest-only model is listable without being
// solvable.
const KNOWN_SCHEMAS: Record<string, ZodType> = {
  "p-median-us": pMedianInputsSchema,
  "p-median-brazil": pMedianInputsSchema,
  "transport-coal": transportLpInputsSchema,
  "two-echelon-gold-au": twoEchelonInputsSchema,
  // jade-T5: registering here (alongside VALID_MODEL_IDS + buildPayload,
  // same commit) is what flips two-echelon-jade-us from "listable" (T3) to
  // "solvable" — OBS-5 needs all three simultaneously.
  "two-echelon-jade-us": jadeInputsSchema,
  // C4.6: registering here (alongside VALID_MODEL_IDS + buildPayload, same
  // commit) is what flips max-coverage-us from "listable" (C4.2 manifest)
  // to "solvable" — OBS-5's registration-points gate needs all three at once.
  "max-coverage-us": maxCoverageInputsSchema,
  // Chapter 5 (ch5-del-4): registering here (alongside VALID_MODEL_IDS +
  // buildPayload, same commit) is what flips delivery-teaching-us from
  // "listable" (ch5-del-2 manifest) to "solvable" — OBS-5's registration-
  // points gate needs all three at once.
  "delivery-teaching-us": deliveryInputsSchema,
  "super-model": superInputsSchema,
};

// The model ids that are fully implemented (have a Zod input validator here). This is the
// authoritative "implemented" set the OBS-5 registration-points gate cross-checks against
// VALID_MODEL_IDS, buildPayload, and solve.py's dispatcher.
export const KNOWN_MODEL_IDS: readonly string[] = Object.keys(KNOWN_SCHEMAS);

function discoverManifests(): Map<string, Manifest> {
  const map = new Map<string, Manifest>();
  for (const entry of fs.readdirSync(SOLVERS_ROOT, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifestPath = path.join(SOLVERS_ROOT, entry.name, "manifest.json");
    if (!fs.existsSync(manifestPath)) continue;
    // One corrupt/invalid manifest must NOT take down the whole registry —
    // every other model would vanish from GET /api/models alongside it.
    // Wrap each manifest's parse+validate in its own try/catch so a bad
    // manifest is logged and skipped, and the rest still register.
    try {
      const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      map.set(entry.name, ManifestSchema.parse(raw));
    } catch (err) {
      // Use console.error (not the app logger) — discoverManifests runs at
      // module load, before the logger is initialised, and a registry scan
      // failure is an operator-visible boot problem, not request-scoped.
      console.error(
        `[modelRegistry] skipping invalid manifest ${manifestPath}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }
  return map;
}

const MANIFESTS = discoverManifests();

// Public shape for GET /api/models — omits datasetDir (a server-side
// filesystem path, not something the frontend needs).
export interface PublicModelInfo {
  id: string;
  name: string;
  chapter: string;
  countryBounds: Manifest["countryBounds"];
  capabilities: Manifest["capabilities"] & {
    supportsFacilityStatus: boolean;
    // Bundle 2.2 (B2.2-T2) — both already default false at the
    // ManifestSchema/Zod layer (T0), re-asserted explicitly here too,
    // matching the existing supportsFacilityStatus pattern: the public
    // boundary should never trust an upstream default alone.
    supportsReferenceDistances: boolean;
    supportsAddedCustomerExclusion: boolean;
    supportsReferenceCosts: boolean;
    supportsRoadDistances: boolean;
  };
  inputsSchema: Manifest["inputsSchema"];
  // R5 (Workspace UX bundle) — the unit this model's distances/bands are
  // reported in. Optional on the manifest (older manifests predate it), so
  // it's defaulted here at the public boundary rather than left absent.
  distanceUnit: "mi" | "km";
  tutor?: Tutor;
}

function toPublic(manifest: Manifest): PublicModelInfo {
  return {
    id: manifest.id,
    name: manifest.name,
    chapter: manifest.chapter,
    countryBounds: manifest.countryBounds,
    capabilities: {
      ...manifest.capabilities,
      // Bundle 2 (B2-T1) — defaulted here too (ManifestSchema's zod default
      // already guarantees this at parse time), matching the existing
      // distanceUnit pattern just above: the public boundary should never
      // trust an upstream default alone.
      supportsFacilityStatus: manifest.capabilities?.supportsFacilityStatus ?? false,
      supportsReferenceDistances: manifest.capabilities?.supportsReferenceDistances ?? false,
      supportsAddedCustomerExclusion: manifest.capabilities?.supportsAddedCustomerExclusion ?? false,
      supportsReferenceCosts: manifest.capabilities?.supportsReferenceCosts ?? false,
      supportsRoadDistances: manifest.capabilities?.supportsRoadDistances ?? false,
    },
    inputsSchema: manifest.inputsSchema,
    distanceUnit: manifest.distanceUnit ?? "mi",
    ...(manifest.tutor ? { tutor: manifest.tutor } : {}),
  };
}

export function listModels(): PublicModelInfo[] {
  return Array.from(MANIFESTS.values()).map(toPublic);
}

export function getManifest(modelId: string): Manifest | undefined {
  return MANIFESTS.get(modelId);
}

export type ValidateInputsResult =
  | { success: true; data: Record<string, unknown> }
  | { success: false; error: string; issues: InputIssue[] };

export function validateInputs(modelId: string, inputs: unknown): ValidateInputsResult {
  const schema = KNOWN_SCHEMAS[modelId];
  if (!schema) {
    // Already a human sentence, and not a Zod issue list — deliberately NOT
    // routed through formatInputIssues (spec §3.1).
    return { success: false, error: `Unknown model_id: ${modelId}`, issues: [] };
  }
  const result = schema.safeParse(inputs);
  if (!result.success) {
    // Was `result.error.message`, which IS the JSON-stringified issue array —
    // the reason every input-validation 422 in this system carried a raw Zod
    // dump. This is the sole producer of that text, so formatting here fixes
    // create, update, the import/apply path and the bands PATCH at once, with
    // no OpenAPI change and no regenerated client.
    return { success: false, error: formatInputIssues(result.error.issues), issues: toInputIssues(result.error.issues) };
  }
  return { success: true, data: result.data as Record<string, unknown> };
}
