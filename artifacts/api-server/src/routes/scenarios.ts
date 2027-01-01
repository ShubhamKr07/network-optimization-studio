import express, { Router, type Request, type Response, type NextFunction } from "express";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, scenariosTable, solveJobsTable } from "@workspace/db";
import { posthog } from "../lib/posthog.js";
import { enqueueScenarioSolve, getQueueDepth, QUEUE_DEPTH_LIMIT, derivePublicFailure } from "../solver/jobRunner.js";
import { requireAuth } from "../middlewares/auth.js";
import { lockedFor, modelsOffFor, isLockedWith, respondLocked } from "../middlewares/lockedModel.js";
import { ResultEnvelopeSchema, StoredScenarioResultSchema, normalizeStoredResult } from "../solver/resultEnvelope.js";
import type { ResultEnvelope } from "../solver/resultEnvelope.js";
import { validateInputsForModel } from "../validation/inputs/index.js";
import { getManifest } from "../registry/modelRegistry.js";
import { buildDistanceTable, enumerateRoadPairs, type DistanceMethod } from "../services/distanceMethod.js";
import { lookupRoadPairs } from "../services/roadCache.js";
import { buildRoadRoutes } from "../services/roadRoutesView.js";
import { reserveName } from "../services/uniqueScenarioName.js";
import { RoadCooldownError, fetchRoadForScenario } from "../services/roadFetch.js";
import { ROAD_ERROR_STATUS, RoadDistancesError } from "../services/orsClient.js";
import type { CanonicalUnit } from "@workspace/units";
import { GetRoadRoutesQueryParams } from "@workspace/api-zod";
import {
  TEMPLATE_VERSION,
  OUTPUT_TEMPLATE_VERSION,
  JADE_EXPORT_TEMPLATE_VERSION,
  COST_SUMMARY_TEMPLATE_VERSION,
  SERVICE_STATS_TEMPLATE_VERSION,
  DISTANCE_TEMPLATE_VERSION,
  buildEffectiveFacilityCityLookup,
  applyWarehouseOverrides,
  applyCustomerOverrides,
  applyMineOverrides,
  applyStationOverrides,
  applyRefineryOverrides,
  applyGoldCustomerOverrides,
  applyBrazilWarehouseOverrides,
  applyBrazilCustomerOverrides,
  applyDistanceOverrides,
  applyLaneCostOverrides,
  applyJadeWarehouseOverrides,
  applyJadeCustomerOverrides,
  applyMaxCoverageWarehouseOverrides,
  applyMaxCoverageCustomerOverrides,
  applyDeliveryWarehouseOverrides,
  applyDeliveryCustomerOverrides,
  applyPlantOverrides,
  applyPlantCapabilityOverrides,
  buildDistanceStubRows,
  buildLaneCostStubRows,
  buildLegDistanceStubRows,
  buildJadeLegDistanceStubRows,
  buildAssignmentRows,
  buildOpenWarehouseRows,
  buildCostSummaryRows,
  buildServiceStatsRows,
  buildFlowRows,
  flowRowsToCsv,
  // JADE Ch.9 workspace bundle, task A4 (spec §5c) — two-echelon-jade-us's
  // own assignments/flows export builders, branched on scenario.modelId
  // below (see the OUTPUT_ENTITIES block in the export route). Every other
  // model keeps using buildAssignmentRows/buildFlowRows above, unchanged.
  buildJadeAssignmentRows,
  buildJadeFlowRows,
  jadeAssignmentRowsToCsv,
  jadeFlowRowsToCsv,
  warehouseRowsToCsv,
  customerRowsToCsv,
  mineRowsToCsv,
  stationRowsToCsv,
  refineryRowsToCsv,
  plantRowsToCsv,
  plantCapabilityRowsToCsv,
  distanceRowsToCsv,
  laneCostRowsToCsv,
  applyDeliveryCostOverrides,
  deliveryCostRowsToCsv,
  assignmentRowsToCsv,
  openWarehouseRowsToCsv,
  costSummaryRowsToCsv,
  serviceStatsRowsToCsv,
  // T9 — v2/v3 JSON row projectors (spec Part E): the envelope carries
  // `unit` once; individual JSON rows never duplicate it (CSV rows still
  // carry it as a column via the *RowsToCsv writers above, unchanged).
  toDistanceJsonRow,
  toAssignmentJsonRow,
  toCostSummaryJsonRow,
  toServiceStatsJsonRow,
  toFlowJsonRow,
  toJadeAssignmentJsonRow,
  toJadeFlowJsonRow,
} from "../services/templates.js";
import type { AssignmentTemplateRow, OpenWarehouseTemplateRow, CostSummaryTemplateRow, ServiceStatsTemplateRow, FlowTemplateRow, JadeAssignmentTemplateRow, JadeFlowTemplateRow } from "../services/templates.js";
import { MAX_IMPORT_BYTES } from "@workspace/import-schema";
import { previewImport, readImportRequest } from "../services/import.js";
import type { ImportEntity, ImportRowChange } from "../services/import.js";
import { resolveSolveInput } from "../services/solveInputResolver.js";
import { runNetworkEditsPrecheckForModel, buildJadeIdSpaces, BRAZIL_DATASET, MAX_COVERAGE_DATASET } from "../services/precheck.js";
import type { PrecheckResult } from "../services/precheck.js";
import { normalizeAddedEntityDistances } from "../services/autoDistance.js";
import { applyScenarioInputWrite, deriveServerOwnedInputs, dropClientOwnedInputs } from "../services/scenarioInputWrite.js";

const router = Router();

router.use(requireAuth);

export const VALID_MODEL_IDS = new Set([
  "p-median-us",
  "transport-coal",
  "p-median-brazil",
  "two-echelon-gold-au",
  // jade-T5: first writer of this shared file for two-echelon-jade-us
  // (Chapter 9, JADE) — see model-integration-precheck.md Gate 1.4, the
  // most-missed registration point (a hardcoded Set entirely separate from
  // the manifest registry).
  "two-echelon-jade-us",
  // C4.6: Chapter 4 Al's Athletics — Max Coverage — registered here alongside
  // KNOWN_SCHEMAS + buildPayload (same atomic commit) per OBS-5 Gate 1.4.
  // MIG-22: the dead "max_coverage", "p_center", "set_cover" placeholders
  // (never had a manifest, schema, or dispatcher branch) are removed.
  "max-coverage-us",
  // Chapter 5 (ch5-del-4) — delivery-teaching-us — registered here alongside
  // KNOWN_SCHEMAS + buildPayload (same atomic commit) per OBS-5 Gate 1.4.
  "delivery-teaching-us",
  "super-model",
]);

// Derived, never stored — true when inputs changed after the last solve.
// Unsolved scenarios (result === null) are never "stale"; that's a distinct
// state. `solvedAt` is always set alongside `result` by the solve route, so
// result !== null implies solvedAt !== null.
function isStale(row: typeof scenariosTable.$inferSelect): boolean {
  return row.result != null && row.inputsUpdatedAt > row.solvedAt!;
}

// B3 — lightweight legacy-unverified read guard (not the full
// envelopeVersion/5-schema apparatus — that's Option A). A stored `result`
// that predates B2 has no `solutionStatus` key at all (JSON.parse simply
// omits it, so `"solutionStatus" in result` is false, not `=== null`). Such
// a row's `status` field is still whatever B2-era solve.py hardcoded
// ("optimal" for every non-infeasible/non-error solve, truthful or not) —
// left untouched here since the plan is explicit ("leave status as-stored")
// — but the response must not let a reader treat that as a proven claim.
// Explicitly stamping `solutionStatus: null` (rather than leaving the key
// absent, which JSON.stringify would drop anyway) gives the frontend one
// unambiguous signal to check: a present-but-null solutionStatus means
// "this scenario has never been re-solved since the truthful-status
// migration — do not show Proven Optimal." Old rows self-heal to truthful
// the moment they're re-solved (no backfill needed, per the plan).
// B6 whole-branch review Finding #3 — exported so distanceBands.ts's own
// (necessarily hand-duplicated toApiScenario, see its header comment) can
// apply the SAME legacy-unverified read guard, instead of a bands-only PATCH
// silently skipping it.
export function presentResultForRead(result: Record<string, unknown> | null): Record<string, unknown> | null {
  if (result == null) return result;
  if ("solutionStatus" in result) return result;
  return { ...result, solutionStatus: null, terminationReason: result.terminationReason ?? null };
}

// A8 (SCND Correctness, §2.7.1) — output-entity export legacy/unverified
// gate. Reuses A4's own StoredScenarioResultSchema/normalizeStoredResult
// discriminator (resultEnvelope.ts) rather than re-deriving legacy detection
// here: a raw stored value that parses as PublishedSolveResultV2 (real
// envelopeVersion:2) is verified (legacyUnverified:false); anything else —
// historical-unversioned OR B's truthful-but-unversioned rows (§2.14's
// representations #1/#2, both share the same raw ResultEnvelopeSchema shape
// with no envelopeVersion key) — normalizes to legacy v1
// (legacyUnverified:true). A value that fails to parse as EITHER shape is
// treated conservatively as legacy-unverified too — never assume proven
// when the stored shape can't even be classified. Exported so a future A9
// frontend test (or another export-adjacent route) can reuse this exact
// classification rather than re-deriving it.
export function isLegacyUnverifiedResult(raw: Record<string, unknown> | null): boolean {
  const parsed = StoredScenarioResultSchema.safeParse(raw);
  if (!parsed.success) return true;
  return normalizeStoredResult(parsed.data).legacyUnverified;
}

export function toApiScenario(row: typeof scenariosTable.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    modelId: row.modelId,
    inputs: row.inputs,
    result: presentResultForRead(row.result ?? null),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    solvedAt: row.solvedAt ? row.solvedAt.toISOString() : null,
    stale: isStale(row),
    // T9 — real gap found while wiring Part F: the OpenAPI contract has
    // required Scenario.resultRunId since T5, but this projector never
    // exposed the column T2 added / T6 writes. Null for a pre-migration row
    // (or a never-solved one) — the run-id lifecycle's own explicit
    // "non-exportable, never a wrong export" contract (decision 1g).
    resultRunId: row.resultRunId ?? null,
  };
}

router.get("/scenarios", async (req, res) => {
  const modelId = req.query.modelId as string | undefined;
  // ch4-lock — the param guard cannot cover this route (no single scenario to
  // resolve). An explicit ?modelId= for a locked model is refused outright;
  // an unscoped list silently drops locked rows rather than 403-ing the whole
  // request, since a student with a Chapter 3 scenario and an old Chapter 4
  // one must still get their Chapter 3 list.
  if (modelId && await lockedFor(req, modelId)) { respondLocked(res); return; }
  const where = modelId
    ? and(eq(scenariosTable.userId, req.userId!), eq(scenariosTable.modelId, modelId))
    : eq(scenariosTable.userId, req.userId!);
  const rows = await db.select().from(scenariosTable)
    .where(where)
    .orderBy(scenariosTable.createdAt);
  const off = await modelsOffFor(req);
  const visibleRows = rows.filter(row => !isLockedWith(off, row.modelId));

  res.json(visibleRows.map(row => toApiScenario(row)));
});

router.post("/scenarios", async (req, res) => {
  const body = req.body;
  if (!VALID_MODEL_IDS.has(body.modelId)) {
    res.status(422).json({ error: "modelId is required and must be a valid model" });
    return;
  }
  // ch4-lock — no new scenarios in a locked chapter. Checked after the
  // validity check so an unknown id still reads as 422 (malformed), not 403
  // (exists but withheld).
  if (await lockedFor(req, body.modelId)) { respondLocked(res); return; }
  const validation = validateInputsForModel(body.modelId, body.inputs && typeof body.inputs === "object" ? dropClientOwnedInputs(body.modelId, body.inputs) : body.inputs);
  if (!validation.success) {
    res.status(422).json({ error: validation.error });
    return;
  }
  const [row] = await db.transaction(async (tx) => tx.insert(scenariosTable).values({
    name: typeof body.name === "string" ? await reserveName(tx, req.userId!, body.modelId, body.name) : body.name,
    userId: req.userId!,
    modelId: body.modelId,
    inputs: deriveServerOwnedInputs(
      body.modelId,
      normalizeAddedEntityDistances(body.modelId, validation.data) as Record<string, unknown>,
    ),
    result: null,
  }).returning());

  posthog?.capture({
    distinctId: req.userId!,
    event: "scenario created",
    properties: {
      scenario_id: row.id,
      model_id: row.modelId,
      scenario_name: row.name,
    },
  });

  res.status(201).json(toApiScenario(row));
});

router.get("/scenarios/:scenarioId", async (req, res) => {
  const id = Number(req.params.scenarioId);
  const [row] = await db.select().from(scenariosTable)
    .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!)));
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  if (await lockedFor(req, row.modelId)) { respondLocked(res); return; }

  res.json(toApiScenario(row));
});

router.patch("/scenarios/:scenarioId", async (req, res) => {
  const id = Number(req.params.scenarioId);
  const body = req.body;

  if ("modelId" in body) {
    res.status(422).json({ error: "modelId is fixed at creation and cannot be changed" });
    return;
  }
  // A-fix (F2) — `result` is solver-owned: it is ONLY ever written by
  // jobRunner.ts's markSucceeded/markFailed, never by a client PATCH. Before
  // this fix, `body.result` was read and written verbatim (see the removed
  // `if (body.result !== undefined) updateObj.result = body.result;` line
  // below) with no schema constraining it at all — OpenAPI's own
  // ScenarioUpdate contract has never documented a `result` field — letting
  // an owner PATCH an arbitrary `{envelopeVersion:2, legacyUnverified:false,
  // solutionStatus:"optimal", ...}` body to self-certify a fabricated
  // "verified" result and pass the output-export legacy-unverified gate
  // (routes/scenarios.ts's isLegacyUnverifiedResult) with no real solve
  // having run. Confirmed no legitimate caller in this repo ever PATCHes
  // `result` (grepped artifacts/studio's every updateScenario.mutate call
  // site — all send only `{name}` and/or `{inputs}`), so this is a straight
  // rejection (422), matching the existing modelId precedent above, not a
  // silent strip.
  if ("result" in body) {
    res.status(422).json({ error: "result is solver-owned and cannot be set via PATCH" });
    return;
  }

  // CH4-26 — an inputs PATCH runs inside ONE transaction so the locked read,
  // the diff, the epoch decision, the write and any rename are atomic.
  // Before this change the handler did a bare SELECT and an unrelated
  // UPDATE, which cannot carry a FOR UPDATE lock across the two.
  if (body.inputs !== undefined) {
    // ch4-lock — a plain (non-transactional) SELECT, checked and returned on
    // BEFORE any write. `modelId` is immutable once a scenario is created
    // (the `"modelId" in body` 422 above), so resolving it outside the
    // write transaction below cannot race with a concurrent modelId change —
    // there is no such change to race. Kept outside that transaction on
    // purpose: this file's own lockedModelGuards.test.ts reads route SOURCE
    // TEXT and requires the first lockedFor call to precede the first
    // write call textually, and it counts opening a transaction as a write
    // (everything inside one presumptively is) — nesting this check inside
    // the callback below would satisfy the RUNTIME guard-before-write
    // property but fail that textual scan, including against this very
    // comment: naming the transaction-opening call literally here would
    // itself read as an earlier "write token" than the real check three
    // lines down. So this comment deliberately never spells that call out
    // with its trailing open-paren.
    const [existing] = await db.select({ modelId: scenariosTable.modelId }).from(scenariosTable)
      .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!)));
    if (!existing) { res.status(404).json({ error: "Not found" }); return; }
    if (await lockedFor(req, existing.modelId)) { respondLocked(res); return; }

    const outcome = await db.transaction(async (tx) => {
      // MUX-14 — the name lock goes BEFORE the row lock inside applyScenarioInputWrite (one order everywhere).
      const name = typeof body.name === "string" ? await reserveName(tx, req.userId!, existing.modelId, body.name, id) : undefined;
      const written = await applyScenarioInputWrite(tx, {
        scenarioId: id,
        userId: req.userId!,
        nextInputs: body.inputs as Record<string, unknown>,
      });
      if (written.kind !== "ok") return written;

      // R8 — a combined `{ name, inputs }` PATCH must be atomic: both writes
      // live in this same transaction, and the transaction returns the
      // final row (no post-commit re-SELECT, which could also observe a
      // concurrent write).
      if (body.name !== undefined) {
        const [renamed] = await tx.update(scenariosTable)
          .set({ name: name ?? body.name, updatedAt: sql`now()` })
          .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!)))
          .returning();
        return { kind: "ok", row: renamed } as const;
      }
      return written;
    });

    // "locked" is not a possible `outcome.kind` here — the lock check above
    // already returned before the transaction ever opened.
    if (outcome.kind === "not_found") { res.status(404).json({ error: "Not found" }); return; }
    if (outcome.kind === "invalid") { res.status(422).json({ error: outcome.error }); return; }

    posthog?.capture({
      distinctId: req.userId!,
      event: "scenario updated",
      properties: {
        scenario_id: outcome.row.id,
        model_id: outcome.row.modelId,
        updated_fields: body.name !== undefined ? ["name", "inputs"] : ["inputs"],
      },
    });

    res.json(toApiScenario(outcome.row));
    return;
  }

  // Name-only (or empty) PATCH — unchanged non-transactional shape; there is
  // no inputs write here for applyScenarioInputWrite to guard.
  const updateObj: Partial<typeof scenariosTable.$inferInsert> = {};
  if (body.name !== undefined) updateObj.name = body.name;

  // ch4-lock — a name-only PATCH never enters the inputs branch above, so it
  // would otherwise slip past unchecked.
  const [existing] = await db.select({ modelId: scenariosTable.modelId }).from(scenariosTable)
    .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!)));
  if (existing && await lockedFor(req, existing.modelId)) { respondLocked(res); return; }

  const [row] = await db.transaction(async (tx) => {
    if (existing && typeof body.name === "string") updateObj.name = await reserveName(tx, req.userId!, existing.modelId, body.name, id);
    return tx.update(scenariosTable)
      .set({ ...updateObj, updatedAt: sql`now()` })
      .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!)))
      .returning();
  });
  if (!row) { res.status(404).json({ error: "Not found" }); return; }

  posthog?.capture({
    distinctId: req.userId!,
    event: "scenario updated",
    properties: {
      scenario_id: row.id,
      model_id: row.modelId,
      updated_fields: Object.keys(updateObj),
    },
  });

  res.json(toApiScenario(row));
});

router.delete("/scenarios/:scenarioId", async (req, res) => {
  const id = Number(req.params.scenarioId);
  // ch4-lock — resolved BEFORE the write. Ownership-scoped, so a row the
  // caller does not own simply isn't found here and falls through to the
  // handler's own 404 — a locked row must never answer 403 to a non-owner
  // (that would confirm another user's id exists; hard rule #5).
  {
    const [locked] = await db.select({ modelId: scenariosTable.modelId }).from(scenariosTable)
      .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!)));
    if (locked && await lockedFor(req, locked.modelId)) { respondLocked(res); return; }
  }
  // IPD1.3 -- a deleted scenario's solves keep their metadata only (spec §4.5): this user's queued and running jobs are
  // deleted (nothing may execute for a scenario that no longer exists), every other job loses its input snapshot,
  // result and summary, and the scenario delete then sets scenario_id NULL through the FK. One transaction; every
  // statement is scoped by userId, so another user's row is never touched and a non-owner still gets the 404 below.
  const row = await db.transaction(async (tx) => {
    // Lock order job -> scenario, the same as solve publication (jobRunner.ts), or the two deadlock (40P01). So the active jobs
    // are deleted BEFORE the scenario lock, and again after it: enqueueScenarioSolve locks the scenario FOR UPDATE before
    // inserting, so once we hold that lock no new job can appear; the second delete catches one committed in between.
    const mine = and(eq(solveJobsTable.scenarioId, id), eq(solveJobsTable.userId, req.userId!));
    const dropActive = () => tx.delete(solveJobsTable).where(and(mine, inArray(solveJobsTable.status, ["queued", "running"])));
    await dropActive();
    const [owned] = await tx.select({ id: scenariosTable.id }).from(scenariosTable)
      .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!))).for("update");
    if (!owned) return undefined;
    await dropActive();
    await tx.update(solveJobsTable).set({ inputSnapshot: null, result: null, resultSummary: null }).where(mine);
    const [gone] = await tx.delete(scenariosTable)
      .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!)))
      .returning();
    return gone;
  });
  if (!row) { res.status(404).json({ error: "Not found" }); return; }

  posthog?.capture({
    distinctId: req.userId!,
    event: "scenario deleted",
    properties: {
      scenario_id: row.id,
      model_id: row.modelId,
    },
  });

  res.status(204).send();
});

// Fixed conservative estimate for the Retry-After header (seconds) when the
// solve queue is at capacity. Not derived from live queue depth / average
// solve time — this pilot has no measured average solve time yet (P1.1), and
// a fixed value is simple and won't under-promise if load is heavier than
// expected. 30s is roughly one solve's worth of wall-clock time for this
// dataset size; callers should treat it as a hint to back off, not a precise
// ETA.
const SOLVE_RETRY_AFTER_SECONDS = 30;

// SCN v0.3 Phase B, task B2.1 — semantic precheck of a scenario's
// network-edit fields (addedWarehouses/addedCustomers/distanceOverrides,
// B1.1), beyond what Zod's shape validation (validateInputsForModel) can
// express: completeness, ID collision, reference integrity.
//
// B6.3: p-median-brazil fast-follows p-median-us here — it shares the exact
// same PMedianInputs shape/schema (pMedianInputsSchema), so no new checking
// logic is needed, only a different base `dataset` argument
// (precheck.ts's BRAZIL_DATASET instead of the implicit p-median-us
// default). B6.1: transport-coal gets its OWN check function
// (precheckTransportInputs) — its TransportLpInputs shape has no
// warehouseOverrides/customerOverrides status arrays at all, so it isn't a
// drop-in call to precheckPMedianInputs. B6.2: two-echelon-gold-au gets its
// OWN check function too (precheckTwoEchelonInputs) — a THIRD entity type
// (mine/refinery/customer) and two legs sharing one distanceOverrides array,
// structurally different from both the above. `inputs` here is always
// already-validated (validateInputsForModel's `.data`), so the casts are
// safe exactly where they're used, same pattern as this file's existing
// `as SolveInput` cast below.
//
// CH4-2s-2 — the auto-estimate normalizer this comment block used to
// introduce (`normalizeAddedEntityDistances`) now lives in
// services/autoDistance.ts, imported above, so
// services/scenarioInputWrite.ts (the single write authority for
// `scenarios.inputs`) can call it too without a circular import. See that
// module's own header comment for the dispatch table.

// A1 (SCND Correctness) — the per-model precheck dispatch logic that used to
// live here moved verbatim to services/precheck.ts's
// `runNetworkEditsPrecheckForModel` (byte-identical behavior), so
// jobRunner.ts's atomic `enqueueScenarioSolve` can share it too without a
// circular import. This is now a thin local alias so every existing call
// site below is untouched.
const runNetworkEditsPrecheck = runNetworkEditsPrecheckForModel;

router.post("/scenarios/:scenarioId/solve", async (req, res) => {
  // Backpressure check first (before any DB work) so an overloaded server
  // sheds load as cheaply as possible — same ordering as auth.ts's login
  // rate limiter, which checks before querying the DB.
  if (getQueueDepth() >= QUEUE_DEPTH_LIMIT) {
    // No model_id: the scenario row isn't loaded yet (this check is
    // fail-fast, before the db.select below), so it isn't known here.
    posthog?.capture({
      distinctId: req.userId!,
      event: "scenario solve rejected",
      properties: {
        scenario_id: Number(req.params.scenarioId),
        queue_depth: getQueueDepth(),
      },
    });
    res.status(429)
      .set("Retry-After", String(SOLVE_RETRY_AFTER_SECONDS))
      .json({ error: "Solver is at capacity, try again shortly" });
    return;
  }

  const id = Number(req.params.scenarioId);
  const [scenario] = await db.select().from(scenariosTable)
    .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!)));
  if (!scenario) { res.status(404).json({ error: "Not found" }); return; }
  if (await lockedFor(req, scenario.modelId)) { respondLocked(res); return; }

  // A1 (SCND Correctness) — the enqueue AUTHORITY transaction. Locks the
  // scenario row, re-runs shape validation + the semantic precheck against
  // the FRESHLY LOCKED row (never a pre-lock belief about the inputs), and
  // atomically inserts the job — closing the race where an edit could land
  // between an earlier read and the enqueue. See jobRunner.ts's own header
  // comment on enqueueScenarioSolve for the full rationale. Error mapping:
  // a revalidation failure on the locked row returns the exact same
  // synchronous 422/no-job response the pre-lock path always gave.
  const outcome = await enqueueScenarioSolve(id, req.userId!);

  if (outcome.kind === "not_found") { res.status(404).json({ error: "Not found" }); return; }
  if (outcome.kind === "invalid") { res.status(422).json({ error: outcome.error }); return; }
  if (outcome.kind === "precheck_failed") {
    res.status(422).json({ error: "Network-edit precheck failed", errors: outcome.errors });
    return;
  }
  if (outcome.kind === "conflict") {
    res.status(409).json({
      error: "A solve is already running for this scenario",
      jobId: outcome.jobId,
    });
    return;
  }
  if (outcome.kind === "user_busy") {
    res.status(429)
      .set("Retry-After", String(SOLVE_RETRY_AFTER_SECONDS))
      .json({ error: "You already have a solve in progress. Wait for it to finish, then try again." });
    return;
  }

  posthog?.capture({
    distinctId: req.userId!,
    event: "scenario solve enqueued",
    properties: {
      scenario_id: id,
      model_id: outcome.modelId,
      job_id: outcome.jobId,
    },
  });

  res.status(202).json({ jobId: outcome.jobId });
});

router.get("/scenarios/:scenarioId/solve-jobs/:jobId", async (req, res) => {
  const scenarioId = Number(req.params.scenarioId);
  const jobId = Number(req.params.jobId);

  const [job] = await db.select().from(solveJobsTable)
    .where(and(
      eq(solveJobsTable.id, jobId),
      eq(solveJobsTable.scenarioId, scenarioId),
      eq(solveJobsTable.userId, req.userId!),
    ));
  if (!job) { res.status(404).json({ error: "Not found" }); return; }

  // ch4-lock — a solve_jobs row carries no modelId, so resolve the parent
  // scenario (ownership-scoped, same anti-enumeration reasoning as above).
  // Polling is read-only, but it returns the solved result summary — leaving
  // it open would hand back exactly what the lock withholds.
  {
    const [parent] = await db.select({ modelId: scenariosTable.modelId }).from(scenariosTable)
      .where(and(eq(scenariosTable.id, scenarioId), eq(scenariosTable.userId, req.userId!)));
    if (parent && await lockedFor(req, parent.modelId)) { respondLocked(res); return; }
  }

  // A5 — the permanent public failure shape. `failure` is derived ONLY from
  // the typed columns (errorCode/failureReason/failureStage) via
  // jobRunner's derivePublicFailure(); the raw stored `job.error`
  // diagnostic (and errorDetail/failureReason/failureStage themselves) are
  // NEVER read here and never appear in this response. The transitional
  // `error` field is kept as a SAFE ALIAS of `errorMessage` (never
  // `job.error`) for the current compatibility window (removed at A11
  // cleanup, per §2.13) — `errorCode`/`errorMessage` are the permanent pair.
  const failure = derivePublicFailure(job);

  res.json({
    id: job.id,
    status: job.status,
    error: failure?.errorMessage ?? null,
    errorCode: failure?.errorCode ?? null,
    errorMessage: failure?.errorMessage ?? null,
    resultSummary: job.resultSummary ?? null,
    queuedAt: job.queuedAt.toISOString(),
    startedAt: job.startedAt ? job.startedAt.toISOString() : null,
    finishedAt: job.finishedAt ? job.finishedAt.toISOString() : null,
  });
});

// B2.1 — standalone precheck endpoint so the frontend (B5.2, a later task)
// can show inline network-edit warnings without triggering a solve
// attempt. Same underlying check as the solve route above; read-only, no
// DB writes. Ownership/404-not-403 idiom matches every other
// GET /scenarios/:scenarioId/... handler in this file.
router.get("/scenarios/:scenarioId/precheck", async (req, res) => {
  const id = Number(req.params.scenarioId);
  const [scenario] = await db.select().from(scenariosTable)
    .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!)));
  if (!scenario) { res.status(404).json({ error: "Not found" }); return; }
  if (await lockedFor(req, scenario.modelId)) { respondLocked(res); return; }

  const validation = validateInputsForModel(scenario.modelId, scenario.inputs);
  if (!validation.success) {
    // Stored inputs that fail shape validation are a distinct, pre-existing
    // failure mode this endpoint's PrecheckResult contract has no room to
    // express (its error codes are semantic, not "your stored data is
    // malformed") — the solve route already surfaces that as its own 422
    // via this same validateInputsForModel call. Report no precheck
    // findings here rather than inventing a mismatched shape.
    res.json({ ok: true, errors: [] });
    return;
  }

  // MUX-R1 (H1): judge the same overlay a solve would send (read-only; the
  // solve path resolves once on its own in enqueueScenarioSolve).
  const { resolved } = await resolveSolveInput({ modelId: scenario.modelId, inputs: validation.data });
  const result = runNetworkEditsPrecheck(scenario.modelId, validation.data as Record<string, unknown>, resolved);
  // RRT-4 (T-9): Super's unroutable pairs survive a reload (the six models read them from distance-table).
  res.json(scenario.modelId === "super-model" && resolved?.method === "road" ? { ...result, roadUnroutable: resolved.unroutable ?? [] } : result);
});

// MUX-9 — the numbers a distance method gives each pair of THIS scenario
// (base plus added entities; saved non-estimated overrides win). Read-only;
// ownership/404-not-403 like every GET /scenarios/:scenarioId/... handler.
router.get("/scenarios/:scenarioId/distance-table", async (req, res) => {
  const id = Number(req.params.scenarioId);
  const [scenario] = await db.select().from(scenariosTable)
    .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!)));
  if (!scenario) { res.status(404).json({ error: "Not found" }); return; }
  if (await lockedFor(req, scenario.modelId)) { respondLocked(res); return; }

  const caps = getManifest(scenario.modelId)?.capabilities;
  const method = (req.query.method as string | undefined)
    ?? (scenario.inputs as { distanceMethod?: string }).distanceMethod ?? "textbook";
  // Road is gated on supportsRoadDistances, never on distanceMethods (RS-8).
  const isRoad = method === "road" && !!caps?.supportsRoadDistances && scenario.modelId !== "super-model";
  if (!isRoad && !((caps?.distanceMethods ?? []) as string[]).includes(method)) {
    res.status(422).json({ error: `Model ${scenario.modelId} does not support distance method ${method}` });
    return;
  }
  const road = isRoad ? await lookupRoadPairs(enumerateRoadPairs(scenario.modelId, scenario.inputs as object)) : undefined;
  res.json(buildDistanceTable(scenario.modelId, scenario.inputs as object, method as DistanceMethod, road));
});

// ROAD-1 — fetch the scenario's missing REQUIRED road pairs into the shared server cache. No ORS call happens anywhere
// else (a solve only reads the cache). Ownership is the first gate: another user's scenario is 404, never 403.
router.post("/scenarios/:scenarioId/road-distances", async (req, res) => {
  const id = Number(req.params.scenarioId);
  if (!Number.isInteger(id)) { res.status(404).json({ error: "Not found" }); return; }
  const [scenario] = await db.select().from(scenariosTable)
    .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!)));
  if (!scenario) { res.status(404).json({ error: "Not found" }); return; }
  if (await lockedFor(req, scenario.modelId)) { respondLocked(res); return; }
  if (!getManifest(scenario.modelId)?.capabilities.supportsRoadDistances) {
    res.status(422).json({ error: `Model ${scenario.modelId} does not support road distances` });
    return;
  }
  const validation = validateInputsForModel(scenario.modelId, scenario.inputs);
  if (!validation.success) { res.status(422).json({ error: validation.error, issues: validation.issues }); return; }
  try {
    res.json(await fetchRoadForScenario({ userId: req.userId!, modelId: scenario.modelId, inputs: validation.data }));
  } catch (e) {
    if (!(e instanceof RoadDistancesError)) throw e;
    if (e instanceof RoadCooldownError) res.setHeader("Retry-After", String(e.waitSec));
    res.status(ROAD_ERROR_STATUS[e.code]).json({ error: e.code, message: e.message });
  }
});

// RRT-2 — road-shaped lanes for the displayed result. Ownership first (scenario and jobId; 404, never 403); no ORS call here,
// the only write is the self-heal enqueue inside buildRoadRoutes.
router.get("/scenarios/:scenarioId/road-routes", async (req, res) => {
  const id = Number(req.params.scenarioId);
  if (!Number.isInteger(id)) { res.status(404).json({ error: "Not found" }); return; }
  const [scenario] = await db.select().from(scenariosTable)
    .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!)));
  if (!scenario) { res.status(404).json({ error: "Not found" }); return; }
  if (await lockedFor(req, scenario.modelId)) { respondLocked(res); return; }
  const q = GetRoadRoutesQueryParams.safeParse(req.query);
  // The generated Zod owns the jobId range and the fingerprint pattern; it coerces, so an array and a fraction need these two checks.
  if (!q.success || (req.query.fingerprint !== undefined && typeof req.query.fingerprint !== "string") || (q.data.jobId !== undefined && !Number.isInteger(q.data.jobId)) || (q.data.cached !== undefined && !Number.isInteger(q.data.cached))) {
    res.status(422).json({ error: "Invalid query" });
    return;
  }
  const view = await buildRoadRoutes(scenario, q.data);
  if (!view) { res.status(404).json({ error: "Not found" }); return; }
  res.json(view);
});

router.get("/scenarios/:scenarioId/export", async (req, res) => {
  const id = Number(req.params.scenarioId);
  const entity = req.query.entity as string | undefined;
  const format = req.query.format as string | undefined;
  // B4.3 — entity=distances/laneCosts only. Id of a warehouse/mine or
  // customer/station (base or added) to generate a blank fill-in-the-blanks
  // distance/cost template for, instead of exporting the scenario's existing
  // distanceOverrides/laneCostOverrides. See services/templates.ts's header
  // comment on buildDistanceStubRows/buildLaneCostStubRows for why this
  // lives on the same endpoint rather than a new route.
  const stubFor = req.query.stubFor as string | undefined;

  // Phase C, Task 2 — output-entity export (assignments/openWarehouses/
  // costSummary/serviceStats/flows), derived from the scenario's stored
  // result rather than its inputs. Availability per model is driven by
  // each model's manifest.json capabilities.outputGrids (C6.1) — checked
  // below, not hardcoded to one model.
  const FIXED_SERVICE_BANDS = [200, 400, 800, 1600];
  const OUTPUT_ENTITIES = ["assignments", "openWarehouses", "costSummary", "serviceStats", "flows"] as const;
  type OutputEntity = typeof OUTPUT_ENTITIES[number];

  if (entity !== "warehouses" && entity !== "customers" && entity !== "mines" && entity !== "stations" && entity !== "refineries" && entity !== "plants" && entity !== "plantCapabilities" && entity !== "distances" && entity !== "laneCosts" && entity !== "legDistances" && entity !== "deliveryCosts" && !OUTPUT_ENTITIES.includes(entity as OutputEntity)) {
    res.status(422).json({ error: "entity must be 'warehouses', 'customers', 'mines', 'stations', 'refineries', 'plants', 'plantCapabilities', 'deliveryCosts', 'distances', 'laneCosts', 'legDistances', 'assignments', 'openWarehouses', 'costSummary', 'serviceStats', or 'flows'" });
    return;
  }
  if (format !== "csv" && format !== "json") {
    res.status(422).json({ error: "format must be 'csv' or 'json'" });
    return;
  }
  if (stubFor && entity !== "distances" && entity !== "laneCosts" && entity !== "legDistances") {
    res.status(422).json({ error: "stubFor is only supported for entity=distances, entity=laneCosts, or entity=legDistances" });
    return;
  }

  // Chen-bands-units bundle, Part E / T9 — validated BEFORE any entity
  // dispatch, so an unknown value is 400 for EVERY entity, distance-bearing
  // or not (spec decision, test 14b). `unit` is simply IGNORED (never read)
  // by the non-distance-entity branches below, which is what makes their
  // output byte-identical whether or not a valid unit= was supplied.
  // Omitted -> undefined -> each branch below falls back to that model's own
  // manifest-declared canonical unit.
  const unitParam = req.query.unit as string | undefined;
  if (unitParam !== undefined && unitParam !== "km" && unitParam !== "mi") {
    res.status(400).json({ error: "unit must be 'km' or 'mi'" });
    return;
  }
  const requestedUnitOverride = unitParam as CanonicalUnit | undefined;

  // Part F — runId addresses a specific solve_jobs row (a persisted run's
  // FULL result envelope) instead of the scenario's current latest result.
  // Syntax validated here, before ownership/entity dispatch, so a
  // syntactically-bad value never depends on DB state; the actual
  // ownership+scenario-scoped lookup happens inside the OUTPUT_ENTITIES
  // branch below (runId is only meaningful for a result-derived export —
  // input entities have no "run" to address).
  const runIdParam = req.query.runId as string | undefined;
  let runId: number | undefined;
  if (runIdParam !== undefined) {
    const parsedRunId = Number(runIdParam);
    if (!Number.isFinite(parsedRunId) || !Number.isInteger(parsedRunId) || parsedRunId <= 0) {
      res.status(400).json({ error: "runId must be a positive integer" });
      return;
    }
    runId = parsedRunId;
  }

  const [scenario] = await db.select().from(scenariosTable)
    .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!)));
  if (!scenario) { res.status(404).json({ error: "Not found" }); return; }
  if (await lockedFor(req, scenario.modelId)) { respondLocked(res); return; }

  if (OUTPUT_ENTITIES.includes(entity as OutputEntity)) {
    // C6.1 — generalized from a hardcoded p-median-us-only check to reading
    // each model's own manifest-declared capabilities.outputGrids, so a new
    // model's grid availability is data (the manifest), not a code change
    // here.
    const manifest = getManifest(scenario.modelId);
    if (!manifest || !manifest.capabilities.outputGrids.includes(entity as OutputEntity)) {
      res.status(422).json({ error: `${entity} export is not supported for this model` });
      return;
    }
    if (stubFor) {
      res.status(422).json({ error: "stubFor is not supported for output entities" });
      return;
    }

    // Part F — run-addressed export. An explicit runId reads a specific
    // solve_jobs row's persisted FULL envelope instead of the scenario's
    // current latest result. The stale-gate applies ONLY to the latest path
    // below (an explicitly addressed historical run is by definition a
    // frozen past result, not stale — decision 1e).
    let result: ResultEnvelope;
    if (runId !== undefined) {
      const [job] = await db.select().from(solveJobsTable)
        .where(and(
          eq(solveJobsTable.id, runId),
          eq(solveJobsTable.userId, req.userId!),
          eq(solveJobsTable.scenarioId, id),
        ));
      // Ownership AND scenario scoping both fold into the same 404 — never
      // 403 (hard rule #5), and a cross-scenario runId (owned by this user
      // but belonging to a DIFFERENT scenario of theirs) is indistinguishable
      // from a non-owned one from the caller's point of view.
      if (!job) { res.status(404).json({ error: "Not found" }); return; }
      if (job.result == null) {
        res.status(422).json({ error: "That solve's full result was not retained" });
        return;
      }
      const parsedJob = ResultEnvelopeSchema.safeParse(job.result);
      if (!parsedJob.success) {
        res.status(422).json({ error: "Stored result is not a valid result envelope" });
        return;
      }
      // A8 (§2.7.1) — never export output data of unknowable proof state.
      // Checked against the RAW stored value (job.result), not `parsedJob.data`
      // — ResultEnvelopeSchema itself has no envelopeVersion key, so parsing
      // through it would silently strip the one field this check needs.
      if (isLegacyUnverifiedResult(job.result)) {
        res.status(409).json({
          error: "That solve's result predates verified solve tracking and cannot be exported as output data — re-solve to produce a verified result.",
          code: "LEGACY_RESULT_REQUIRES_RESOLVE",
        });
        return;
      }
      result = parsedJob.data;
    } else {
      if (scenario.result == null || isStale(scenario)) {
        res.status(422).json({ error: "Scenario must be solved and not stale to export output data" });
        return;
      }
      const parsed = ResultEnvelopeSchema.safeParse(scenario.result);
      if (!parsed.success) {
        res.status(422).json({ error: "Stored result is not a valid result envelope" });
        return;
      }
      // A8 (§2.7.1) — same legacy/unverified gate as the runId branch above,
      // checked against the RAW scenario.result for the same reason.
      if (isLegacyUnverifiedResult(scenario.result)) {
        res.status(409).json({
          error: "This scenario's result predates verified solve tracking and cannot be exported as output data — re-solve to produce a verified result.",
          code: "LEGACY_RESULT_REQUIRES_RESOLVE",
        });
        return;
      }
      result = parsed.data;
    }

    posthog?.capture({
      distinctId: req.userId!,
      event: "scenario data exported",
      properties: { scenario_id: id, model_id: scenario.modelId, entity, format },
    });

    // C4.9 / D20/D24/D25 — the three unit-aware output exports carry the
    // model's manifest distanceUnit (every model is "mi" as of CH4O-8, but it
    // is read from the manifest, never assumed); manifest is
    // non-null here (the outputGrids gate above already returned on a missing
    // manifest). D29 — the effective facility id→city lookup (base dataset ∪
    // this scenario's added facilities) so a forced-open zero-flow facility
    // exports with its real city.
    //
    // T9 — `unit=` conversion: `canonicalUnit` is this model's own storage
    // unit (unchanged meaning); `requestedUnit` is what the caller asked for
    // via `unit=`, defaulting to canonical when omitted (spec decision 5b).
    const canonicalUnit = manifest.distanceUnit ?? "mi";
    const requestedUnit: CanonicalUnit = requestedUnitOverride ?? canonicalUnit;
    const cityById = buildEffectiveFacilityCityLookup(
      scenario.modelId,
      scenario.inputs as { addedWarehouses?: Array<{ id: string; city: string }>; addedRefineries?: Array<{ id: string; city: string }> },
    );
    // Part A — every band-bearing export recomputes `band` server-side from
    // the scenario's CURRENT SAVED distanceBands lens, never the solver's
    // solve-time snapshot. `runId`-addressed exports still use the SAVED
    // (current) lens, not a lens snapshot from that run (Part F: "the run
    // supplies the result/edges; the lens is always the scenario's
    // currently-saved distanceBands").
    const inputsLens = scenario.inputs as { distanceBands?: number[]; inboundDistanceBands?: number[] };
    // super-model carries no distanceBands input (its solver and result tabs use
    // a fixed [200,400,800,1600] mi set), so default it here or every band-keyed
    // export row set comes back empty.
    const savedBands = inputsLens.distanceBands ?? (scenario.modelId === "super-model" ? FIXED_SERVICE_BANDS : []);
    // DU-4.1 — two-echelon inbound legs classify against inboundDistanceBands
    // when saved; every outbound-only builder keeps reading savedBands.
    const savedLens = { distanceBands: savedBands, inboundDistanceBands: inputsLens.inboundDistanceBands };

    // JADE Ch.9 workspace bundle, task A4 (spec §5c) — two-echelon-jade-us's
    // `assignments`/`flows` export branches to its own model-specific
    // builders (see services/templates.ts's header comment on why the
    // generic buildAssignmentRows/buildFlowRows below are wrong for this
    // model: JADE's edges are already aggregated/product-split in ways that
    // don't match the on-screen product-level Customer Assignments and
    // per-(plant,warehouse) Flows contracts). Every other model — INCLUDING
    // JADE's own openWarehouses/costSummary/serviceStats entities — falls
    // through to the generic path below, byte-identical to before.
    // super-model shares them: it too has per-product details.assignments and
    // per-product inbound edges (MPR-8b).
    if ((scenario.modelId === "two-echelon-jade-us" || scenario.modelId === "super-model") && (entity === "assignments" || entity === "flows")) {
      // distance_band is derived from the CURRENT SAVED
      // scenario.inputs.distanceBands (spec §5c / review R3-4) — under
      // Option C there is no persisted solved-band snapshot (a bands-only
      // save overwrites inputs.distanceBands without a new result), so this
      // is the only server-side band source available; the export reflects
      // the last SAVED bands, diverging only from unsaved UI edits. Falls
      // back to solve.py's own default (solve.py:936) for a
      // legacy/malformed row with no distanceBands at all.
      const bands = inputsLens.distanceBands ?? FIXED_SERVICE_BANDS;
      const jadeRows: JadeAssignmentTemplateRow[] | JadeFlowTemplateRow[] =
        entity === "assignments"
          ? buildJadeAssignmentRows(result, canonicalUnit, bands, requestedUnit)
          : buildJadeFlowRows(result, { distanceBands: bands, inboundDistanceBands: inputsLens.inboundDistanceBands }, canonicalUnit, requestedUnit);

      if (format === "csv") {
        const csv = entity === "assignments"
          ? jadeAssignmentRowsToCsv(jadeRows as JadeAssignmentTemplateRow[])
          : jadeFlowRowsToCsv(jadeRows as JadeFlowTemplateRow[]);
        res.type("text/csv").send(csv);
        return;
      }
      // T9 — `unit` lives on the JSON envelope only; the row projector
      // strips templateVersion/distanceUnit from each row (CSV rows above
      // keep both as columns, unchanged).
      const jadeJsonRows = entity === "assignments"
        ? (jadeRows as JadeAssignmentTemplateRow[]).map(toJadeAssignmentJsonRow)
        : (jadeRows as JadeFlowTemplateRow[]).map(toJadeFlowJsonRow);
      res.json({ templateVersion: JADE_EXPORT_TEMPLATE_VERSION, entity, unit: requestedUnit, rows: jadeJsonRows });
      return;
    }

    const rows: AssignmentTemplateRow[] | OpenWarehouseTemplateRow[] | CostSummaryTemplateRow[] | ServiceStatsTemplateRow[] | FlowTemplateRow[] =
      entity === "assignments" ? buildAssignmentRows(result, canonicalUnit, requestedUnit, savedBands)
      : entity === "openWarehouses" ? buildOpenWarehouseRows(result, cityById)
      : entity === "costSummary" ? buildCostSummaryRows(result, canonicalUnit, requestedUnit, scenario.modelId)
      : entity === "serviceStats" ? buildServiceStatsRows(result, canonicalUnit, requestedUnit, savedLens, scenario.modelId)
      : buildFlowRows(result, canonicalUnit, requestedUnit, savedLens);

    if (format === "csv") {
      const csv = entity === "assignments" ? assignmentRowsToCsv(rows as AssignmentTemplateRow[])
        : entity === "openWarehouses" ? openWarehouseRowsToCsv(rows as OpenWarehouseTemplateRow[])
        : entity === "costSummary" ? costSummaryRowsToCsv(rows as CostSummaryTemplateRow[])
        : entity === "serviceStats" ? serviceStatsRowsToCsv(rows as ServiceStatsTemplateRow[])
        : flowRowsToCsv(rows as FlowTemplateRow[]);
      res.type("text/csv").send(csv);
      return;
    }
    // D28 — assignments/costSummary/serviceStats bump to OUTPUT_TEMPLATE_VERSION
    // at the JSON wrapper too (== each row's templateVersion); openWarehouses
    // stays v1 (non-distance entity, `unit=` ignored, byte-identical).
    // Chen-bands-units bundle, Part E — generic `flows` moves OFF
    // TEMPLATE_VERSION onto OUTPUT_TEMPLATE_VERSION too (v1 -> v3, skipping
    // v2 — it never had one; buildFlowRows already stamps this on each row,
    // so the wrapper must match or the envelope self-contradicts).
    // Task 11 (CH4O) — costSummary moved OFF OUTPUT_TEMPLATE_VERSION onto its
    // own COST_SUMMARY_TEMPLATE_VERSION (buildCostSummaryRows now stamps
    // rows with that constant, not OUTPUT_TEMPLATE_VERSION) — the wrapper
    // must follow, same "wrapper == each row's templateVersion" rule the
    // comment above already states, or the JSON envelope would declare v3
    // while a CSV export of the identical data declares v4 per row.
    const wrapperVersion =
      entity === "costSummary" ? COST_SUMMARY_TEMPLATE_VERSION
      : entity === "serviceStats" ? SERVICE_STATS_TEMPLATE_VERSION
      : entity === "assignments" || entity === "flows"
        ? OUTPUT_TEMPLATE_VERSION : TEMPLATE_VERSION;
    // T9 — `unit` is added to the envelope ONLY for the four v3 (unit-
    // bearing) entities; openWarehouses (v1, non-distance) gets no `unit`
    // property at all (ExportEnvelopeV1 has none), and its rows are left
    // exactly as buildOpenWarehouseRows returns them (opaque v1 shape, no
    // JSON projector — nothing to strip).
    const jsonRows =
      entity === "assignments" ? (rows as AssignmentTemplateRow[]).map(toAssignmentJsonRow)
      : entity === "openWarehouses" ? rows
      : entity === "costSummary" ? (rows as CostSummaryTemplateRow[]).map(toCostSummaryJsonRow)
      : entity === "serviceStats" ? (rows as ServiceStatsTemplateRow[]).map(toServiceStatsJsonRow)
      : (rows as FlowTemplateRow[]).map(toFlowJsonRow);
    const envelope: { templateVersion: number; entity: string | undefined; unit?: CanonicalUnit; rows: unknown } =
      entity === "openWarehouses"
        ? { templateVersion: wrapperVersion, entity, rows: jsonRows }
        : { templateVersion: wrapperVersion, entity, unit: requestedUnit, rows: jsonRows };
    res.json(envelope);
    return;
  }

  // Each model is scoped to its own entity pair: p-median-us/p-median-brazil
  // (T9 — Brazil shares p-median-us's exact entity set) export
  // warehouses/customers/distances, transport-coal exports
  // mines/stations/laneCosts, two-echelon-gold-au exports
  // refineries/customers/legDistances (B6.2 stage 4), two-echelon-jade-us
  // (jade-T7) exports warehouses/customers/plants/plantCapabilities/
  // legDistances. Any mismatch 422s — same anti-cross-model-confusion
  // boundary the original D4.1 gate had, widened per new model (distances is
  // p-median-us/p-median-brazil only, same boundary as import — B4.1/T9;
  // laneCosts is transport-coal only, Task 30; legDistances is shared by
  // two-echelon-gold-au (B6.2) AND two-echelon-jade-us (jade-T7) — the
  // entity string/CSV shape is identical, only the id-space resolution
  // differs, see import.ts's own modelId-gated dispatch).
  const entityIsPMedian = entity === "warehouses" || entity === "customers" || entity === "distances";
  const entityIsCoal = entity === "mines" || entity === "stations" || entity === "laneCosts";
  const entityIsTwoEchelon = entity === "refineries" || entity === "customers" || entity === "legDistances";
  const entityIsJade = entity === "warehouses" || entity === "customers" || entity === "plants" || entity === "plantCapabilities" || entity === "legDistances";
  // C4.4 — max-coverage-us shares p-median-us's exact entity set
  // (warehouses/customers/distances) but its OWN base dataset, so it needs its
  // own guard + export branch (below), never the p-median fallback's dataset.
  const entityIsMaxCoverage = entity === "warehouses" || entity === "customers" || entity === "distances";
  // ch5-edit-11 — delivery-teaching-us is INPUT-ENTITY-scoped to
  // warehouses/customers only (no distances export/import in this pass —
  // this model's distance-bearing entity is laneCostOverrides, which is
  // out of scope; its own output-entity exports already work independently
  // of this guard, see the OUTPUT_ENTITIES branch above).
  const entityIsDelivery = entity === "warehouses" || entity === "customers" || entity === "deliveryCosts";
  if ((scenario.modelId === "p-median-us" || scenario.modelId === "p-median-brazil") && !entityIsPMedian) {
    res.status(422).json({ error: "p-median-us/p-median-brazil scenarios only support warehouses/customers/distances export" });
    return;
  }
  if (scenario.modelId === "transport-coal" && !entityIsCoal) {
    res.status(422).json({ error: "transport-coal scenarios only support mines/stations/laneCosts export" });
    return;
  }
  if (scenario.modelId === "two-echelon-gold-au" && !entityIsTwoEchelon) {
    res.status(422).json({ error: "two-echelon-gold-au scenarios only support refineries/customers/legDistances export" });
    return;
  }
  if (scenario.modelId === "two-echelon-jade-us" && !entityIsJade) {
    res.status(422).json({ error: "two-echelon-jade-us scenarios only support warehouses/customers/plants/plantCapabilities/legDistances export" });
    return;
  }
  if (scenario.modelId === "max-coverage-us" && !entityIsMaxCoverage) {
    res.status(422).json({ error: "max-coverage-us scenarios only support warehouses/customers/distances export" });
    return;
  }
  if (scenario.modelId === "delivery-teaching-us" && !entityIsDelivery) {
    res.status(422).json({ error: "delivery-teaching-us scenarios only support warehouses/customers/deliveryCosts export" });
    return;
  }
  if (scenario.modelId !== "p-median-us" && scenario.modelId !== "p-median-brazil" && scenario.modelId !== "transport-coal" && scenario.modelId !== "two-echelon-gold-au" && scenario.modelId !== "two-echelon-jade-us" && scenario.modelId !== "max-coverage-us" && scenario.modelId !== "delivery-teaching-us") {
    res.status(422).json({ error: "Export is not supported for this model" });
    return;
  }

  if (scenario.modelId === "transport-coal") {
    // Mines/stations persist as sparse dicts (mineCapacities/stationDemands);
    // convert to the array shape the apply* functions expect, same direction
    // Studio's tables convert when loading. Task 30 — addedMines/
    // addedStations/laneCostOverrides join the shape read here.
    const inputs = scenario.inputs as {
      mineCapacities?: Record<string, number>;
      stationDemands?: Record<string, number>;
      addedMines?: Parameters<typeof applyMineOverrides>[1];
      addedStations?: Parameters<typeof applyStationOverrides>[1];
      laneCostOverrides?: Parameters<typeof applyLaneCostOverrides>[0];
    };

    // Task 30 — laneCosts is a wholly different shape (composite-keyed, no
    // fixed baseline to enumerate) from mines/stations below, mirroring
    // p-median-us's distances branch (below) exactly.
    if (entity === "laneCosts") {
      // T9 — thread this model's real manifest-declared canonical unit
      // (transport-coal is "mi", so this is a no-op today, but avoids yet
      // another hardcoded-"mi" default per this file's known bug class).
      const canonicalUnit = getManifest(scenario.modelId)?.distanceUnit ?? "mi";
      const requestedUnit: CanonicalUnit = requestedUnitOverride ?? canonicalUnit;
      if (stubFor) {
        const stubRows = buildLaneCostStubRows(stubFor, inputs as Parameters<typeof buildLaneCostStubRows>[1], undefined, requestedUnit);
        if (stubRows === null) {
          res.status(422).json({ error: `stubFor "${stubFor}" does not reference a known mine or station (base dataset or this scenario's added entities)` });
          return;
        }
        posthog?.capture({
          distinctId: req.userId!,
          event: "scenario data exported",
          properties: { scenario_id: id, model_id: scenario.modelId, entity, format, stub_for: stubFor },
        });
        if (format === "csv") {
          res.type("text/csv").send(laneCostRowsToCsv(stubRows));
          return;
        }
        res.json({ templateVersion: DISTANCE_TEMPLATE_VERSION, entity, unit: requestedUnit, rows: stubRows.map(toDistanceJsonRow) });
        return;
      }

      const laneCostRows = applyLaneCostOverrides(inputs.laneCostOverrides ?? [], canonicalUnit, requestedUnit);
      posthog?.capture({
        distinctId: req.userId!,
        event: "scenario data exported",
        properties: { scenario_id: id, model_id: scenario.modelId, entity, format },
      });
      if (format === "csv") {
        res.type("text/csv").send(laneCostRowsToCsv(laneCostRows));
        return;
      }
      res.json({ templateVersion: DISTANCE_TEMPLATE_VERSION, entity, unit: requestedUnit, rows: laneCostRows.map(toDistanceJsonRow) });
      return;
    }

    posthog?.capture({
      distinctId: req.userId!,
      event: "scenario data exported",
      properties: { scenario_id: id, model_id: scenario.modelId, entity, format },
    });
    if (format === "csv") {
      const csv = entity === "mines"
        ? mineRowsToCsv(applyMineOverrides(Object.entries(inputs.mineCapacities ?? {}).map(([mineId, capacity]) => ({ id: mineId, capacity })), inputs.addedMines ?? []))
        : stationRowsToCsv(applyStationOverrides(Object.entries(inputs.stationDemands ?? {}).map(([stationId, demand]) => ({ id: stationId, demand })), inputs.addedStations ?? []));
      res.type("text/csv").send(csv);
      return;
    }
    const rows = entity === "mines"
      ? applyMineOverrides(Object.entries(inputs.mineCapacities ?? {}).map(([mineId, capacity]) => ({ id: mineId, capacity })), inputs.addedMines ?? [])
      : applyStationOverrides(Object.entries(inputs.stationDemands ?? {}).map(([stationId, demand]) => ({ id: stationId, demand })), inputs.addedStations ?? []);
    res.json({ templateVersion: TEMPLATE_VERSION, entity, rows });
    return;
  }

  if (scenario.modelId === "two-echelon-gold-au") {
    const inputs = scenario.inputs as {
      refineryOverrides?: Parameters<typeof buildLegDistanceStubRows>[1]["refineryOverrides"];
      customerOverrides?: Parameters<typeof buildLegDistanceStubRows>[1]["customerOverrides"];
      distanceOverrides?: Parameters<typeof applyDistanceOverrides>[0];
      // T11 (multi-model expansion) — widened from
      // buildLegDistanceStubRows's own narrower stub-generator shape (which
      // only needs `id` for reference-integrity, not the full row) to
      // applyRefineryOverrides/applyGoldCustomerOverrides' own added-entity
      // param types, needed for the CSV/JSON export merge just below.
      addedRefineries?: Parameters<typeof applyRefineryOverrides>[1];
      addedCustomers?: Parameters<typeof applyGoldCustomerOverrides>[1];
    };

    // B6.2 stage 4 — legDistances is a wholly different shape (composite-
    // keyed, no fixed baseline to enumerate) from refineries/customers
    // below, mirroring p-median-us's distances branch / transport-coal's
    // laneCosts branch exactly. Reuses applyDistanceOverrides/
    // distanceRowsToCsv AS-IS (services/templates.ts's own header comment
    // on this reuse) — only the stub generator (buildLegDistanceStubRows)
    // is genuinely new for this model.
    if (entity === "legDistances") {
      // T9 — thread this model's real manifest-declared canonical unit
      // (two-echelon-gold-au is "mi", so this is a no-op today, but avoids
      // yet another hardcoded-"mi" default per this file's known bug class).
      const canonicalUnit = getManifest(scenario.modelId)?.distanceUnit ?? "mi";
      const requestedUnit: CanonicalUnit = requestedUnitOverride ?? canonicalUnit;
      if (stubFor) {
        const stubRows = buildLegDistanceStubRows(stubFor, inputs, undefined, requestedUnit);
        if (stubRows === null) {
          res.status(422).json({ error: `stubFor "${stubFor}" does not reference a known mine, refinery, or customer (base dataset or this scenario's added entities)` });
          return;
        }
        posthog?.capture({
          distinctId: req.userId!,
          event: "scenario data exported",
          properties: { scenario_id: id, model_id: scenario.modelId, entity, format, stub_for: stubFor },
        });
        if (format === "csv") {
          res.type("text/csv").send(distanceRowsToCsv(stubRows));
          return;
        }
        res.json({ templateVersion: DISTANCE_TEMPLATE_VERSION, entity, unit: requestedUnit, rows: stubRows.map(toDistanceJsonRow) });
        return;
      }

      const legDistanceRows = applyDistanceOverrides(inputs.distanceOverrides ?? [], canonicalUnit, requestedUnit);
      posthog?.capture({
        distinctId: req.userId!,
        event: "scenario data exported",
        properties: { scenario_id: id, model_id: scenario.modelId, entity, format },
      });
      if (format === "csv") {
        res.type("text/csv").send(distanceRowsToCsv(legDistanceRows));
        return;
      }
      res.json({ templateVersion: DISTANCE_TEMPLATE_VERSION, entity, unit: requestedUnit, rows: legDistanceRows.map(toDistanceJsonRow) });
      return;
    }

    posthog?.capture({
      distinctId: req.userId!,
      event: "scenario data exported",
      properties: { scenario_id: id, model_id: scenario.modelId, entity, format },
    });
    // T11 (multi-model expansion) — both now take a second addedX param
    // (mirroring applyWarehouseOverrides/applyCustomerOverrides), since
    // add-mode is enabled for both entities here now.
    if (format === "csv") {
      const csv = entity === "refineries"
        ? refineryRowsToCsv(applyRefineryOverrides((inputs.refineryOverrides ?? []) as Parameters<typeof applyRefineryOverrides>[0], inputs.addedRefineries ?? []))
        : customerRowsToCsv(applyGoldCustomerOverrides((inputs.customerOverrides ?? []) as Parameters<typeof applyGoldCustomerOverrides>[0], inputs.addedCustomers ?? []));
      res.type("text/csv").send(csv);
      return;
    }
    const rows = entity === "refineries"
      ? applyRefineryOverrides((inputs.refineryOverrides ?? []) as Parameters<typeof applyRefineryOverrides>[0], inputs.addedRefineries ?? [])
      : applyGoldCustomerOverrides((inputs.customerOverrides ?? []) as Parameters<typeof applyGoldCustomerOverrides>[0], inputs.addedCustomers ?? []);
    res.json({ templateVersion: TEMPLATE_VERSION, entity, rows });
    return;
  }

  // jade-T7 — two-echelon-jade-us (Chapter 9, JADE) exports
  // warehouses/customers/plants/plantCapabilities/legDistances. warehouses/
  // customers reuse WarehouseTemplateRow/CustomerTemplateRow via
  // applyJadeWarehouseOverrides/applyJadeCustomerOverrides (this model's own
  // schema shapes — no capacity concept, no scalar customer demand — see
  // templates.ts's header comment on that section); plants/plantCapabilities
  // are genuinely new entities.
  if (scenario.modelId === "two-echelon-jade-us") {
    const inputs = scenario.inputs as {
      warehouseOverrides?: Parameters<typeof applyJadeWarehouseOverrides>[0];
      customerOverrides?: Parameters<typeof applyJadeCustomerOverrides>[0];
      addedWarehouses?: Parameters<typeof applyJadeWarehouseOverrides>[1];
      addedCustomers?: Parameters<typeof applyJadeCustomerOverrides>[1];
      addedPlants?: Parameters<typeof applyPlantOverrides>[0];
      plantProductCapability?: Parameters<typeof applyPlantCapabilityOverrides>[0];
      distanceOverrides?: Parameters<typeof applyDistanceOverrides>[0];
    };

    // legDistances is a wholly different shape (composite-keyed, no fixed
    // baseline to enumerate) from warehouses/customers/plants below,
    // mirroring two-echelon-gold-au's own legDistances branch exactly (reuses
    // applyDistanceOverrides/distanceRowsToCsv AS-IS — only the stub
    // generator, buildJadeLegDistanceStubRows, is genuinely new for this
    // model's plant/warehouse/customer roles).
    if (entity === "legDistances") {
      // T9 — thread this model's real manifest-declared canonical unit
      // (two-echelon-jade-us is "mi", so this is a no-op today, but avoids
      // yet another hardcoded-"mi" default per this file's known bug class).
      const canonicalUnit = getManifest(scenario.modelId)?.distanceUnit ?? "mi";
      const requestedUnit: CanonicalUnit = requestedUnitOverride ?? canonicalUnit;
      if (stubFor) {
        const stubRows = buildJadeLegDistanceStubRows(stubFor, inputs, undefined, requestedUnit);
        if (stubRows === null) {
          res.status(422).json({ error: `stubFor "${stubFor}" does not reference a known plant, warehouse, or customer (base dataset or this scenario's added entities)` });
          return;
        }
        posthog?.capture({
          distinctId: req.userId!,
          event: "scenario data exported",
          properties: { scenario_id: id, model_id: scenario.modelId, entity, format, stub_for: stubFor },
        });
        if (format === "csv") {
          res.type("text/csv").send(distanceRowsToCsv(stubRows));
          return;
        }
        res.json({ templateVersion: DISTANCE_TEMPLATE_VERSION, entity, unit: requestedUnit, rows: stubRows.map(toDistanceJsonRow) });
        return;
      }

      const legDistanceRows = applyDistanceOverrides(inputs.distanceOverrides ?? [], canonicalUnit, requestedUnit);
      posthog?.capture({
        distinctId: req.userId!,
        event: "scenario data exported",
        properties: { scenario_id: id, model_id: scenario.modelId, entity, format },
      });
      if (format === "csv") {
        res.type("text/csv").send(distanceRowsToCsv(legDistanceRows));
        return;
      }
      res.json({ templateVersion: DISTANCE_TEMPLATE_VERSION, entity, unit: requestedUnit, rows: legDistanceRows.map(toDistanceJsonRow) });
      return;
    }

    if (entity === "plants") {
      const rows = applyPlantOverrides(inputs.addedPlants ?? []);
      posthog?.capture({
        distinctId: req.userId!,
        event: "scenario data exported",
        properties: { scenario_id: id, model_id: scenario.modelId, entity, format },
      });
      if (format === "csv") {
        res.type("text/csv").send(plantRowsToCsv(rows));
        return;
      }
      res.json({ templateVersion: TEMPLATE_VERSION, entity, rows });
      return;
    }

    if (entity === "plantCapabilities") {
      const rows = applyPlantCapabilityOverrides(inputs.plantProductCapability ?? [], inputs.addedPlants ?? []);
      posthog?.capture({
        distinctId: req.userId!,
        event: "scenario data exported",
        properties: { scenario_id: id, model_id: scenario.modelId, entity, format },
      });
      if (format === "csv") {
        res.type("text/csv").send(plantCapabilityRowsToCsv(rows));
        return;
      }
      res.json({ templateVersion: TEMPLATE_VERSION, entity, rows });
      return;
    }

    posthog?.capture({
      distinctId: req.userId!,
      event: "scenario data exported",
      properties: { scenario_id: id, model_id: scenario.modelId, entity, format },
    });
    const rows = entity === "warehouses"
      ? applyJadeWarehouseOverrides(inputs.warehouseOverrides ?? [], inputs.addedWarehouses ?? [])
      : applyJadeCustomerOverrides(inputs.customerOverrides ?? [], inputs.addedCustomers ?? []);
    if (format === "csv") {
      const csv = entity === "warehouses"
        ? warehouseRowsToCsv(rows as Parameters<typeof warehouseRowsToCsv>[0])
        : customerRowsToCsv(rows as Parameters<typeof customerRowsToCsv>[0]);
      res.type("text/csv").send(csv);
      return;
    }
    res.json({ templateVersion: TEMPLATE_VERSION, entity, rows });
    return;
  }

  // C4.4 — max-coverage-us: same warehouses/customers/distances entity set
  // as p-median-us, but its OWN US dataset (MAX_COVERAGE_WAREHOUSES/
  // MAX_COVERAGE_CUSTOMERS via applyMaxCoverage* / MAX_COVERAGE_DATASET for
  // stubs) — must NOT fall through to the p-median fallback below, which
  // would export p-median-us rows. This model's warehouses have no capacity
  // (status only); distances reuse applyDistanceOverrides/buildDistanceStubRows
  // exactly like p-median.
  if (scenario.modelId === "max-coverage-us") {
    const inputs = scenario.inputs as {
      warehouseOverrides?: Parameters<typeof applyMaxCoverageWarehouseOverrides>[0];
      customerOverrides?: Parameters<typeof applyMaxCoverageCustomerOverrides>[0];
      addedWarehouses?: Parameters<typeof applyMaxCoverageWarehouseOverrides>[1];
      addedCustomers?: Parameters<typeof applyMaxCoverageCustomerOverrides>[1];
      distanceOverrides?: Parameters<typeof applyDistanceOverrides>[0];
    };

    if (entity === "distances") {
      // T9 — thread this model's real manifest-declared canonical unit.
      // Historically max-coverage-us was "km" and this branch called
      // applyDistanceOverrides with NO unit argument at all, silently
      // defaulting to "mi" and mislabeling (pre-T9, never converting) a real
      // km-canonical export — the exact bug T7 and T8 surfaced. CH4O-8 makes
      // this model "mi" too, so the manifest read is no longer load-bearing
      // for THIS model; it stays because threading the declared unit rather
      // than a hardcoded default is the rule, not an accident of one model.
      const canonicalUnit = getManifest(scenario.modelId)?.distanceUnit ?? "mi";
      const requestedUnit: CanonicalUnit = requestedUnitOverride ?? canonicalUnit;
      if (stubFor) {
        const stubRows = buildDistanceStubRows(stubFor, inputs as Parameters<typeof buildDistanceStubRows>[1], MAX_COVERAGE_DATASET, requestedUnit);
        if (stubRows === null) {
          res.status(422).json({ error: `stubFor "${stubFor}" does not reference a known warehouse or customer (base dataset or this scenario's added entities)` });
          return;
        }
        posthog?.capture({
          distinctId: req.userId!,
          event: "scenario data exported",
          properties: { scenario_id: id, model_id: scenario.modelId, entity, format, stub_for: stubFor },
        });
        if (format === "csv") {
          res.type("text/csv").send(distanceRowsToCsv(stubRows));
          return;
        }
        res.json({ templateVersion: DISTANCE_TEMPLATE_VERSION, entity, unit: requestedUnit, rows: stubRows.map(toDistanceJsonRow) });
        return;
      }

      const distanceRows = applyDistanceOverrides(inputs.distanceOverrides ?? [], canonicalUnit, requestedUnit);
      posthog?.capture({
        distinctId: req.userId!,
        event: "scenario data exported",
        properties: { scenario_id: id, model_id: scenario.modelId, entity, format },
      });
      if (format === "csv") {
        res.type("text/csv").send(distanceRowsToCsv(distanceRows));
        return;
      }
      res.json({ templateVersion: DISTANCE_TEMPLATE_VERSION, entity, unit: requestedUnit, rows: distanceRows.map(toDistanceJsonRow) });
      return;
    }

    const rows = entity === "warehouses"
      ? applyMaxCoverageWarehouseOverrides(inputs.warehouseOverrides ?? [], inputs.addedWarehouses ?? [])
      : applyMaxCoverageCustomerOverrides(inputs.customerOverrides ?? [], inputs.addedCustomers ?? []);
    posthog?.capture({
      distinctId: req.userId!,
      event: "scenario data exported",
      properties: { scenario_id: id, model_id: scenario.modelId, entity, format },
    });
    if (format === "csv") {
      const csv = entity === "warehouses"
        ? warehouseRowsToCsv(rows as Parameters<typeof warehouseRowsToCsv>[0])
        : customerRowsToCsv(rows as Parameters<typeof customerRowsToCsv>[0]);
      res.type("text/csv").send(csv);
      return;
    }
    res.json({ templateVersion: TEMPLATE_VERSION, entity, rows });
    return;
  }

  // ch5-edit-11 — delivery-teaching-us (Chapter 5, modified): warehouses/
  // customers only (the entityIsDelivery guard above already excludes
  // distances/laneCosts — this model's distance-bearing entity is
  // laneCostOverrides, out of scope for this pass). Its OWN 33-warehouse/
  // 313-customer dataset, resolved via applyDeliveryWarehouseOverrides/
  // applyDeliveryCustomerOverrides — must NOT fall through to the p-median
  // fallback below, which would export p-median-us rows. UNLIKE every other
  // model on this branch, this model's schema has no addedWarehouses/
  // addedCustomers concept at all (see templates.ts's applyDelivery*
  // Overrides header comment), so neither apply* call takes a second
  // added-entity argument.
  if (scenario.modelId === "delivery-teaching-us") {
    const inputs = scenario.inputs as {
      warehouseOverrides?: Parameters<typeof applyDeliveryWarehouseOverrides>[0];
      customerOverrides?: Parameters<typeof applyDeliveryCustomerOverrides>[0];
      laneCostOverrides?: Parameters<typeof applyDeliveryCostOverrides>[0];
    };

    if (entity === "deliveryCosts") {
      const costRows = applyDeliveryCostOverrides(inputs.laneCostOverrides ?? []);
      posthog?.capture({
        distinctId: req.userId!,
        event: "scenario data exported",
        properties: { scenario_id: id, model_id: scenario.modelId, entity, format },
      });
      if (format === "csv") {
        res.type("text/csv").send(deliveryCostRowsToCsv(costRows));
        return;
      }
      res.json({ templateVersion: TEMPLATE_VERSION, entity, rows: costRows });
      return;
    }

    const rows = entity === "warehouses"
      ? applyDeliveryWarehouseOverrides(inputs.warehouseOverrides ?? [])
      : applyDeliveryCustomerOverrides(inputs.customerOverrides ?? []);
    posthog?.capture({
      distinctId: req.userId!,
      event: "scenario data exported",
      properties: { scenario_id: id, model_id: scenario.modelId, entity, format },
    });
    if (format === "csv") {
      const csv = entity === "warehouses"
        ? warehouseRowsToCsv(rows as Parameters<typeof warehouseRowsToCsv>[0])
        : customerRowsToCsv(rows as Parameters<typeof customerRowsToCsv>[0]);
      res.type("text/csv").send(csv);
      return;
    }
    res.json({ templateVersion: TEMPLATE_VERSION, entity, rows });
    return;
  }

  // p-median-us/p-median-brazil: export reads each model's own warehouse/
  // customer dataset directly (via services/templates.ts). T9 — Brazil
  // shares p-median-us's exact inputs shape/entity set (B6.3/B2-T1), only
  // the base dataset (and therefore which apply*/stub-dataset functions run)
  // differs.
  const isBrazil = scenario.modelId === "p-median-brazil";
  const inputs = scenario.inputs as {
    warehouseOverrides?: unknown[];
    customerOverrides?: unknown[];
    addedWarehouses?: Parameters<typeof applyWarehouseOverrides>[1];
    addedCustomers?: Parameters<typeof applyCustomerOverrides>[1];
    distanceOverrides?: Parameters<typeof applyDistanceOverrides>[0];
  };

  // B4.3 — distances is a wholly different shape (composite-keyed, no fixed
  // baseline to enumerate) from warehouses/customers below, so it's handled
  // as its own branch before the shared warehouses/customers code.
  if (entity === "distances") {
    // T9 — thread this model's real manifest-declared canonical unit
    // (p-median-us/p-median-brazil are both "mi", so this is a no-op today,
    // but avoids yet another hardcoded-"mi" default per this file's known
    // bug class).
    const canonicalUnit = getManifest(scenario.modelId)?.distanceUnit ?? "mi";
    const requestedUnit: CanonicalUnit = requestedUnitOverride ?? canonicalUnit;
    if (stubFor) {
      const stubRows = buildDistanceStubRows(stubFor, inputs as Parameters<typeof buildDistanceStubRows>[1], isBrazil ? BRAZIL_DATASET : undefined, requestedUnit);
      if (stubRows === null) {
        res.status(422).json({ error: `stubFor "${stubFor}" does not reference a known warehouse or customer (base dataset or this scenario's added entities)` });
        return;
      }
      posthog?.capture({
        distinctId: req.userId!,
        event: "scenario data exported",
        properties: { scenario_id: id, model_id: scenario.modelId, entity, format, stub_for: stubFor },
      });
      if (format === "csv") {
        res.type("text/csv").send(distanceRowsToCsv(stubRows));
        return;
      }
      res.json({ templateVersion: DISTANCE_TEMPLATE_VERSION, entity, unit: requestedUnit, rows: stubRows.map(toDistanceJsonRow) });
      return;
    }

    const distanceRows = applyDistanceOverrides(inputs.distanceOverrides ?? [], canonicalUnit, requestedUnit);
    posthog?.capture({
      distinctId: req.userId!,
      event: "scenario data exported",
      properties: { scenario_id: id, model_id: scenario.modelId, entity, format },
    });
    if (format === "csv") {
      res.type("text/csv").send(distanceRowsToCsv(distanceRows));
      return;
    }
    res.json({ templateVersion: DISTANCE_TEMPLATE_VERSION, entity, unit: requestedUnit, rows: distanceRows.map(toDistanceJsonRow) });
    return;
  }

  const rows = entity === "warehouses"
    ? (isBrazil ? applyBrazilWarehouseOverrides : applyWarehouseOverrides)((inputs.warehouseOverrides ?? []) as Parameters<typeof applyWarehouseOverrides>[0], inputs.addedWarehouses ?? [])
    : (isBrazil ? applyBrazilCustomerOverrides : applyCustomerOverrides)((inputs.customerOverrides ?? []) as Parameters<typeof applyCustomerOverrides>[0], inputs.addedCustomers ?? []);

  posthog?.capture({
    distinctId: req.userId!,
    event: "scenario data exported",
    properties: { scenario_id: id, model_id: scenario.modelId, entity, format },
  });

  if (format === "csv") {
    const csv = entity === "warehouses"
      ? warehouseRowsToCsv(rows as Parameters<typeof warehouseRowsToCsv>[0])
      : customerRowsToCsv(rows as Parameters<typeof customerRowsToCsv>[0]);
    res.type("text/csv").send(csv);
    return;
  }

  res.json({ templateVersion: TEMPLATE_VERSION, entity, rows });
});

// Applies validated row changes onto a scenario's existing sparse overrides
// array — same "active/null is the no-op default, omit the entry" rule
// applied everywhere else this shape is edited (Studio's tables, D1.1's
// solve.py translation).
function mergeChangesIntoOverrides(
  entity: "warehouses" | "customers" | "refineries",
  currentOverrides: Array<{ id: string; status: string; capacity?: number | null; demand?: number | null }>,
  changes: ImportRowChange[],
): Array<Record<string, unknown>> {
  // Refineries have no value column at all (no capacity/demand concept) —
  // their override entries are status-only.
  const valueField = entity === "warehouses" ? "capacity" : entity === "customers" ? "demand" : null;
  const rest = currentOverrides.filter(o => !changes.some(c => c.id === o.id));
  const applied = changes
    .map(c => (valueField ? { id: c.id, status: c.after.status, [valueField]: c.after.value } : { id: c.id, status: c.after.status }))
    .filter(o => !(o.status === "active" && (valueField ? (o as Record<string, unknown>)[valueField] == null : true)));
  return [...rest, ...applied];
}

// B4.2 — appends newly-added warehouses/customers (unrecognized id + valid
// coordinates; services/import.ts's changeType:"add" rows) onto the
// scenario's addedWarehouses/addedCustomers arrays. Unlike
// mergeChangesIntoOverrides, there's no existing entry to diff/replace by id
// — every add-change is a brand-new row, so this always appends.
// parseAndValidateImport's id_collision check (against both the base
// dataset and this scenario's existing addedWarehouses/addedCustomers)
// already rejects any CSV row whose id would collide, so a naive append
// here can't create a duplicate id. Builds exactly the fields B1.1's
// addedWarehouseSchema/addedCustomerSchema expect. Task 26 —
// addedCustomerSchema gained a `state` field (matching
// addedWarehouseSchema's), so a customer add-change's `state` is now
// carried through here too, same as warehouses; addedCustomerSchema still
// has no `status` field at all (v1 has no add-and-exclude, see precheck.ts's
// header comment) — its `status` was already validated "active"-only in
// services/import.ts before it could become a change, and is not persisted.
// Task 30 (B6.1 stage 4) — mines/stations join this function's entity set,
// writing into addedMines/addedStations. Builds exactly the fields
// transportLp.ts's addedMineSchema/addedStationSchema expect: addedMines has
// no status field either (mines have no status concept at all, matching
// templates.ts's own MineOverride) — c.after.status is simply never read for
// it, mirroring how addedCustomers never reads it today.
// T11 — warehouses/customers/refineries/mines/stations all carry
// `c.displayCode` now (services/import.ts's uid identity model — see its
// own header comment), matching pMedian.ts's addedWarehouseSchema/
// addedCustomerSchema, twoEchelon.ts's addedRefinerySchema/
// addedCustomerSchema, and transportLp.ts's addedMineSchema/
// addedStationSchema's optional `displayCode` field (Step A).
function mergeAddChangesIntoAdded(
  entity: "warehouses" | "customers" | "mines" | "stations" | "refineries" | "plants",
  currentAdded: Array<Record<string, unknown>>,
  addChanges: ImportRowChange[],
): Array<Record<string, unknown>> {
  const newEntities = addChanges.map(c => (
    entity === "warehouses"
      ? { id: c.id, displayCode: c.displayCode, city: c.city, state: c.state, lat: c.lat, lng: c.lng, capacity: c.after.value, status: c.after.status }
      : entity === "customers"
      ? { id: c.id, displayCode: c.displayCode, city: c.city, state: c.state, lat: c.lat, lng: c.lng, demand: c.after.value }
      // Refineries — no capacity field at all (twoEchelon.ts's
      // addedRefinerySchema has none, see its own header comment).
      : entity === "refineries"
      ? { id: c.id, displayCode: c.displayCode, city: c.city, state: c.state, lat: c.lat, lng: c.lng, status: c.after.status }
      : entity === "mines"
      ? { id: c.id, displayCode: c.displayCode, city: c.city, state: c.state, lat: c.lat, lng: c.lng, capacity: c.after.value }
      // jade-T7 — plants: no value/status field at all (see
      // templates.ts's applyPlantOverrides header comment); c.after.value/
      // status are simply never read for it, same precedent as
      // addedCustomers never reading status.
      : entity === "plants"
      ? { id: c.id, displayCode: c.displayCode, city: c.city, state: c.state, lat: c.lat, lng: c.lng }
      // stations — same demand-only shape as mines, displayCode included.
      : { id: c.id, displayCode: c.displayCode, city: c.city, state: c.state, lat: c.lat, lng: c.lng, demand: c.after.value }
  ));
  return [...currentAdded, ...newEntities];
}

// T11 — merges CSV update_added changes (services/import.ts's
// `changeType: "update_added"`, an id matching an already-added entity's
// stable uid) directly into addedWarehouses/addedCustomers/addedRefineries/
// addedMines/addedStations, replacing that entity's capacity/status (or
// demand) in place. Deliberately never touches city/state/lat/lng/
// displayCode — see import.ts's own comment on isUpdateAdded for the full
// reasoning (moving/renaming an added entity stays the map's Move/Edit
// dialogs' job).
function mergeUpdateAddedChanges(
  entity: "warehouses" | "customers" | "refineries" | "mines" | "stations",
  currentAdded: Array<Record<string, unknown>>,
  updateAddedChanges: ImportRowChange[],
): Array<Record<string, unknown>> {
  const changeById = new Map(updateAddedChanges.map(c => [c.id, c]));
  return currentAdded.map(row => {
    const change = changeById.get(row.id as string);
    if (!change) return row;
    return entity === "warehouses"
      ? { ...row, capacity: change.after.value, status: change.after.status }
      : entity === "customers" || entity === "stations"
      ? { ...row, demand: change.after.value }
      // Mines — capacity only, no status field at all (matches
      // mergeAddChangesIntoAdded above).
      : entity === "mines"
      ? { ...row, capacity: change.after.value }
      // Refineries — status only, mirroring mergeAddChangesIntoAdded above.
      : { ...row, status: change.after.status };
  });
}

// Transport-coal's mines/stations persist overrides as sparse dicts
// (mineCapacities/stationDemands), not arrays. Same "null value = no
// override, omit the entry" semantics as the array merge above, just keyed
// by id into a dict — matching the wire shape transportLp.ts validates and
// solve.py reads (mine_caps.get(m, ...)).
function mergeChangesIntoDict(
  current: Record<string, number>,
  changes: ImportRowChange[],
): Record<string, number> {
  const changedIds = new Set(changes.map(c => c.id));
  const result: Record<string, number> = {};
  // Preserve current overrides this import didn't touch (the export is a
  // full dump, but a partial/short CSV must not silently drop untouched rows).
  for (const [id, val] of Object.entries(current)) {
    if (!changedIds.has(id) && val != null) {
      result[id] = val;
    }
  }
  // Apply imported changes — a null value clears the override (omit entry).
  for (const c of changes) {
    if (c.after.value != null) {
      result[c.id] = c.after.value;
    }
  }
  return result;
}

// B4.1 — distances persists overrides as an array keyed by the composite
// (fromId, toId) pair, not a single `id` like every other entity's override
// array. Reads `c.fromId`/`c.toId` (populated only for distances rows by
// services/import.ts's parseDistancesRows) rather than parsing `c.id`'s
// composite display string back apart. Unlike mergeChangesIntoOverrides,
// there is no "active/null is the no-op default" case to filter out here —
// every distances change already carries a validated positive distance
// (parseDistancesRows never emits a change with a null value), so every
// change is a real override to keep.
function mergeDistanceChangesIntoOverrides(
  currentOverrides: Array<{ fromId: string; toId: string; distance: number }>,
  changes: ImportRowChange[],
): Array<{ fromId: string; toId: string; distance: number }> {
  const changedKeys = new Set(changes.map(c => `${c.fromId}|${c.toId}`));
  const rest = currentOverrides.filter(o => !changedKeys.has(`${o.fromId}|${o.toId}`));
  const applied = changes.map(c => ({ fromId: c.fromId!, toId: c.toId!, distance: c.after.value! }));
  return [...rest, ...applied];
}

// Task 30 (B6.1 stage 4) — laneCostOverrides persists overrides as an array
// keyed by the composite (fromId, toId) pair, the exact transport-coal
// analogue of mergeDistanceChangesIntoOverrides above (field name aside —
// `cost` instead of `distance`). Also serves deliveryCosts (SCU-2.P2.3): a
// reset-to-base change (after.status "base", set by the parser on override
// PRESENCE) removes the override, keeping laneCostOverrides sparse.
function mergeLaneCostChangesIntoOverrides(
  currentOverrides: Array<{ fromId: string; toId: string; cost: number }>,
  changes: ImportRowChange[],
): Array<{ fromId: string; toId: string; cost: number }> {
  const changedKeys = new Set(changes.map(c => `${c.fromId}|${c.toId}`));
  const rest = currentOverrides.filter(o => !changedKeys.has(`${o.fromId}|${o.toId}`));
  const applied = changes
    .filter(c => c.after.status !== "base")
    .map(c => ({ fromId: c.fromId!, toId: c.toId!, cost: c.after.value! }));
  return [...rest, ...applied];
}

// jade-T7 — two-echelon-jade-us' distanceOverrides analogue of
// mergeDistanceChangesIntoOverrides above, but jadeInputsSchema's
// distanceOverrideSchema (unlike every other model's) declares `leg` as a
// REQUIRED field (jadeInputs.ts's own file header comment: "confirmed
// against merge_inputs.py's build_merged_jade_dataset, which validates the
// declared `leg` against the ACTUAL id-space membership... defense in
// depth"). Reusing the generic mergeDistanceChangesIntoOverrides here would
// silently persist overrides MISSING that required field — harmless at
// write time (this composite-key branch skips revalidation, same precedent
// as distances/laneCosts/legDistances below), but the NEXT
// validateInputsForModel call (POST solve, PATCH) would then reject the
// whole scenario's stored inputs. Resolves `leg` the same way import.ts's
// parseLegDistanceRows already determined it implicitly (id-space
// membership: plant->warehouse vs warehouse->customer) — never trusted from
// the client, always recomputed from the current scenario's own id spaces.
function mergeJadeDistanceChangesIntoOverrides(
  currentOverrides: Array<{ leg: string; fromId: string; toId: string; distance: number }>,
  changes: ImportRowChange[],
  plantIdSpace: Set<string>,
  warehouseIdSpace: Set<string>,
): Array<{ leg: string; fromId: string; toId: string; distance: number }> {
  const changedKeys = new Set(changes.map(c => `${c.fromId}|${c.toId}`));
  const rest = currentOverrides.filter(o => !changedKeys.has(`${o.fromId}|${o.toId}`));
  const applied = changes.map(c => ({
    leg: plantIdSpace.has(c.fromId!) && warehouseIdSpace.has(c.toId!) ? "plant_to_warehouse" : "warehouse_to_customer",
    fromId: c.fromId!,
    toId: c.toId!,
    distance: c.after.value!,
  }));
  return [...rest, ...applied];
}

// jade-T7 — plantProductCapability persists overrides as an array keyed by
// the composite (plantId, productId) pair, the same shape/reasoning as
// mergeDistanceChangesIntoOverrides/mergeLaneCostChangesIntoOverrides above
// — only the value is a boolean (`enabled`), reconstructed from
// parsePlantCapabilityRows' `after.value` 1/0 encoding (see import.ts's own
// header comment on parsePlantCapabilityRows for why it's encoded that way
// rather than widening ImportRowChange's shape).
function mergeCapabilityChangesIntoOverrides(
  currentOverrides: Array<{ plantId: string; productId: string; enabled: boolean }>,
  changes: ImportRowChange[],
): Array<{ plantId: string; productId: string; enabled: boolean }> {
  const changedKeys = new Set(changes.map(c => `${c.fromId}|${c.toId}`));
  const rest = currentOverrides.filter(o => !changedKeys.has(`${o.plantId}|${o.productId}`));
  const applied = changes.map(c => ({ plantId: c.fromId!, productId: c.toId!, enabled: c.after.value === 1 }));
  return [...rest, ...applied];
}

// SCU-2.P2.2 (B2.6; review #1) — the two import routes read their body AFTER
// auth (router-wide requireAuth) and AFTER this ownership lookup, so a
// non-owned scenario is 404 whatever the body (never 400/413) and the 2 MiB
// limit cannot be used to probe ids. app.ts's global express.json() skips
// exactly these two paths; every other route keeps it unchanged.
async function loadOwnedImportScenario(req: Request, res: Response, next: NextFunction): Promise<void> {
  const [scenario] = await db.select().from(scenariosTable)
    .where(and(eq(scenariosTable.id, Number(req.params.scenarioId)), eq(scenariosTable.userId, req.userId!)));
  if (!scenario) { res.status(404).json({ error: "Not found" }); return; }
  res.locals.importScenario = scenario;
  next();
}

const importJsonBody = express.json({ limit: MAX_IMPORT_BYTES });

// Answers body-parser failures for the import routes only (type strings:
// raw-body@3.0.2/index.js:167, body-parser@2.2.2/lib/read.js:166).
function importBodyErrors(err: unknown, _req: Request, res: Response, next: NextFunction): void {
  const type = (err as { type?: unknown } | null)?.type;
  if (type === "entity.too.large") { res.status(413).json({ error: "payload_too_large" }); return; }
  if (type === "entity.parse.failed") { res.status(400).json({ error: "Request body is not valid JSON.", errorClass: "malformed" }); return; }
  next(err);
}
router.post("/scenarios/:scenarioId/import", loadOwnedImportScenario, importJsonBody, importBodyErrors, async (req: Request, res: Response) => {
  const scenario = res.locals.importScenario as typeof scenariosTable.$inferSelect;
  // Kept in the handler: lockedModelGuards.test.ts scans each :scenarioId handler's own text.
  if (await lockedFor(req, scenario.modelId)) { respondLocked(res); return; }
  // SCU-2.P2.2 (B2.6) — strict request contract (import-schema entity list, format default csv).
  const parsedRequest = readImportRequest(req.body, "preview");
  if (!parsedRequest.ok) { res.status(parsedRequest.status).json(parsedRequest.body); return; }
  const { entity, payload } = parsedRequest;

  // Same model↔entity pairing the export route enforces: p-median-us/
  // p-median-brazil (T9 — Brazil shares p-median-us's exact entity set)
  // import warehouses/customers/distances, transport-coal imports
  // mines/stations/laneCosts, two-echelon-gold-au imports
  // refineries/customers/legDistances (B6.2 stage 4), two-echelon-jade-us
  // (jade-T7) imports warehouses/customers/plants/plantCapabilities/
  // legDistances. distances (B4.1) is p-median-us/p-median-brazil only —
  // it's the scenario-local network-edits pilot model (B1.1-B3.1,
  // fast-followed to Brazil by T9); laneCosts (Task 30) is transport-coal
  // only; legDistances (B6.2) is shared by two-echelon-gold-au AND
  // two-echelon-jade-us (jade-T7) — same entity string/CSV shape, id-space
  // resolution disambiguated by modelId inside parseAndValidateImport.
  const entityIsPMedian = entity === "warehouses" || entity === "customers" || entity === "distances";
  const entityIsCoal = entity === "mines" || entity === "stations" || entity === "laneCosts";
  const entityIsTwoEchelon = entity === "refineries" || entity === "customers" || entity === "legDistances";
  const entityIsJade = entity === "warehouses" || entity === "customers" || entity === "plants" || entity === "plantCapabilities" || entity === "legDistances";
  const entityIsMaxCoverage = entity === "warehouses" || entity === "customers" || entity === "distances";
  // ch5-edit-11 — delivery-teaching-us is warehouses/customers-only for
  // import too (same scope as export — see that route's own comment on
  // entityIsDelivery).
  const entityIsDelivery = entity === "warehouses" || entity === "customers" || entity === "deliveryCosts";
  if ((scenario.modelId === "p-median-us" || scenario.modelId === "p-median-brazil") && !entityIsPMedian) {
    res.status(422).json({ error: "p-median-us/p-median-brazil scenarios only support warehouses/customers/distances import" });
    return;
  }
  if (scenario.modelId === "transport-coal" && !entityIsCoal) {
    res.status(422).json({ error: "transport-coal scenarios only support mines/stations/laneCosts import" });
    return;
  }
  if (scenario.modelId === "two-echelon-gold-au" && !entityIsTwoEchelon) {
    res.status(422).json({ error: "two-echelon-gold-au scenarios only support refineries/customers/legDistances import" });
    return;
  }
  if (scenario.modelId === "two-echelon-jade-us" && !entityIsJade) {
    res.status(422).json({ error: "two-echelon-jade-us scenarios only support warehouses/customers/plants/plantCapabilities/legDistances import" });
    return;
  }
  if (scenario.modelId === "max-coverage-us" && !entityIsMaxCoverage) {
    res.status(422).json({ error: "max-coverage-us scenarios only support warehouses/customers/distances import" });
    return;
  }
  if (scenario.modelId === "delivery-teaching-us" && !entityIsDelivery) {
    res.status(422).json({ error: "delivery-teaching-us scenarios only support warehouses/customers/deliveryCosts import" });
    return;
  }
  if (scenario.modelId !== "p-median-us" && scenario.modelId !== "p-median-brazil" && scenario.modelId !== "transport-coal" && scenario.modelId !== "two-echelon-gold-au" && scenario.modelId !== "two-echelon-jade-us" && scenario.modelId !== "max-coverage-us" && scenario.modelId !== "delivery-teaching-us") {
    res.status(422).json({ error: "Import is not supported for this model" });
    return;
  }

  // inputs carries warehouseOverrides/customerOverrides/distanceOverrides/
  // addedWarehouses/addedCustomers (p-median), mineCapacities/stationDemands/
  // addedMines/addedStations/laneCostOverrides (transport-coal),
  // refineryOverrides/customerOverrides/distanceOverrides/addedRefineries/
  // addedCustomers (two-echelon-gold-au), or warehouseOverrides/
  // customerOverrides/distanceOverrides/addedWarehouses/addedCustomers/
  // addedPlants/plantProductCapability (two-echelon-jade-us);
  // parseAndValidateImport reads whichever matches `entity`, disambiguating
  // the shared "customers" entity name by modelId. p is p-median-only — pass
  // 0 otherwise (its p-driven warning branch never fires for other entities).
  const inputs = scenario.inputs as { p?: number; warehouseOverrides?: unknown[]; customerOverrides?: unknown[]; mineCapacities?: Record<string, number>; stationDemands?: Record<string, number>; refineryOverrides?: unknown[]; distanceOverrides?: unknown[]; laneCostOverrides?: unknown[]; addedWarehouses?: unknown[]; addedCustomers?: unknown[]; addedMines?: unknown[]; addedStations?: unknown[]; addedRefineries?: unknown[]; addedPlants?: unknown[]; plantProductCapability?: unknown[] };
  const preview = previewImport(entity, payload, inputs as Parameters<typeof previewImport>[2], inputs.p ?? 0, scenario.modelId);
  res.json(preview);
});

router.post("/scenarios/:scenarioId/import/apply", loadOwnedImportScenario, importJsonBody, importBodyErrors, async (req: Request, res: Response) => {
  const id = Number(req.params.scenarioId);
  const scenario = res.locals.importScenario as typeof scenariosTable.$inferSelect;
  // Kept in the handler: lockedModelGuards.test.ts scans each :scenarioId handler's own text.
  if (await lockedFor(req, scenario.modelId)) { respondLocked(res); return; }
  // SCU-2.P2.2 (B2.6) — strict request contract (import-schema entity list, format default csv).
  const parsedRequest = readImportRequest(req.body, "apply");
  if (!parsedRequest.ok) { res.status(parsedRequest.status).json(parsedRequest.body); return; }
  const { entity, payload } = parsedRequest;
  const applyMode = parsedRequest.mode;

  // distances/laneCosts/legDistances (B4.1/Task 30/B6.2) are
  // p-median-us-and-p-median-brazil-only (T9)/transport-coal-only/
  // two-echelon-gold-au-and-two-echelon-jade-us respectively — see the
  // /import route's comment.
  const entityIsPMedian = entity === "warehouses" || entity === "customers" || entity === "distances";
  const entityIsCoal = entity === "mines" || entity === "stations" || entity === "laneCosts";
  const entityIsTwoEchelon = entity === "refineries" || entity === "customers" || entity === "legDistances";
  const entityIsJade = entity === "warehouses" || entity === "customers" || entity === "plants" || entity === "plantCapabilities" || entity === "legDistances";
  const entityIsMaxCoverage = entity === "warehouses" || entity === "customers" || entity === "distances";
  // ch5-edit-11 — delivery-teaching-us is warehouses/customers-only for
  // import too (same scope as export — see that route's own comment on
  // entityIsDelivery).
  const entityIsDelivery = entity === "warehouses" || entity === "customers" || entity === "deliveryCosts";
  if ((scenario.modelId === "p-median-us" || scenario.modelId === "p-median-brazil") && !entityIsPMedian) {
    res.status(422).json({ error: "p-median-us/p-median-brazil scenarios only support warehouses/customers/distances import" });
    return;
  }
  if (scenario.modelId === "transport-coal" && !entityIsCoal) {
    res.status(422).json({ error: "transport-coal scenarios only support mines/stations/laneCosts import" });
    return;
  }
  if (scenario.modelId === "two-echelon-gold-au" && !entityIsTwoEchelon) {
    res.status(422).json({ error: "two-echelon-gold-au scenarios only support refineries/customers/legDistances import" });
    return;
  }
  if (scenario.modelId === "two-echelon-jade-us" && !entityIsJade) {
    res.status(422).json({ error: "two-echelon-jade-us scenarios only support warehouses/customers/plants/plantCapabilities/legDistances import" });
    return;
  }
  if (scenario.modelId === "max-coverage-us" && !entityIsMaxCoverage) {
    res.status(422).json({ error: "max-coverage-us scenarios only support warehouses/customers/distances import" });
    return;
  }
  if (scenario.modelId === "delivery-teaching-us" && !entityIsDelivery) {
    res.status(422).json({ error: "delivery-teaching-us scenarios only support warehouses/customers/deliveryCosts import" });
    return;
  }
  if (scenario.modelId !== "p-median-us" && scenario.modelId !== "p-median-brazil" && scenario.modelId !== "transport-coal" && scenario.modelId !== "two-echelon-gold-au" && scenario.modelId !== "two-echelon-jade-us" && scenario.modelId !== "max-coverage-us" && scenario.modelId !== "delivery-teaching-us") {
    res.status(422).json({ error: "Import is not supported for this model" });
    return;
  }

  // Always re-validate against the live scenario state — never trust a
  // client-held preview, which may be stale by the time apply is called.
  const inputs = scenario.inputs as { p?: number; warehouseOverrides?: Array<{ id: string; status: string; capacity?: number | null; demand?: number | null }>; customerOverrides?: Array<{ id: string; status: string; capacity?: number | null; demand?: number | null }>; mineCapacities?: Record<string, number>; stationDemands?: Record<string, number>; refineryOverrides?: Array<{ id: string; status: string }>; distanceOverrides?: Array<{ fromId: string; toId: string; distance: number }>; laneCostOverrides?: Array<{ fromId: string; toId: string; cost: number }>; addedWarehouses?: Array<{ id: string }>; addedCustomers?: Array<{ id: string }>; addedMines?: Array<{ id: string }>; addedStations?: Array<{ id: string }>; addedRefineries?: Array<{ id: string }>; addedPlants?: Array<{ id: string }>; plantProductCapability?: Array<{ plantId: string; productId: string; enabled: boolean }> };
  const preview = previewImport(entity, payload, inputs as Parameters<typeof previewImport>[2], inputs.p ?? 0, scenario.modelId);

  if (applyMode === "all_or_nothing" && preview.errors.length > 0) {
    res.status(422).json({ error: "Import has errors; nothing was applied (all-or-nothing mode)", preview });
    return;
  }

  let nextInputs: Record<string, unknown>;
  if (entity === "mines" || entity === "stations") {
    // Task 30 (B6.1 stage 4) — ADD-classified changes (services/import.ts's
    // changeType:"add") write into addedMines/addedStations instead of the
    // mineCapacities/stationDemands sparse dict; ordinary UPDATE changes keep
    // going through the pre-existing dict merge. Same split
    // warehouses/customers already do below, generalized to the dict-backed
    // pair. T11 (Step A) — a third group, update_added (an id matching an
    // already-added mine/station's uid), also writes into
    // addedMines/addedStations — by replacing that entity's own record in
    // place (mergeUpdateAddedChanges), never through the mineCapacities/
    // stationDemands dict (which is base-id-keyed only; an added entity's
    // own record is authoritative for its fields, matching templates.ts's
    // applyMineOverrides/applyStationOverrides).
    const updateChanges = preview.changes.filter(c => c.changeType !== "add" && c.changeType !== "update_added");
    const addChanges = preview.changes.filter(c => c.changeType === "add");
    const updateAddedChanges = preview.changes.filter(c => c.changeType === "update_added");

    const overrideKey = entity === "mines" ? "mineCapacities" : "stationDemands";
    const currentDict = inputs[overrideKey] ?? {};
    const nextDict = mergeChangesIntoDict(currentDict, updateChanges);

    const addedKey = entity === "mines" ? "addedMines" : "addedStations";
    const currentAdded = (inputs[addedKey] ?? []) as Array<Record<string, unknown>>;
    const addedAfterAppend = mergeAddChangesIntoAdded(entity, currentAdded, addChanges);
    const nextAdded = mergeUpdateAddedChanges(entity, addedAfterAppend, updateAddedChanges);

    nextInputs = { ...inputs, [overrideKey]: nextDict, [addedKey]: nextAdded };

    // Re-validate the merged shape against Task 30's Zod schema before
    // persisting — never trust a stale preview, same convention
    // warehouses/customers already follow below.
    const revalidated = validateInputsForModel(scenario.modelId, nextInputs);
    if (!revalidated.success) {
      res.status(422).json({ error: revalidated.error });
      return;
    }
    nextInputs = revalidated.data;
  } else if (entity === "distances") {
    const currentDistanceOverrides = inputs.distanceOverrides ?? [];
    const nextDistanceOverrides = mergeDistanceChangesIntoOverrides(currentDistanceOverrides, preview.changes);
    nextInputs = { ...inputs, distanceOverrides: nextDistanceOverrides };
  } else if (entity === "laneCosts") {
    const currentLaneCostOverrides = inputs.laneCostOverrides ?? [];
    const nextLaneCostOverrides = mergeLaneCostChangesIntoOverrides(currentLaneCostOverrides, preview.changes);
    nextInputs = { ...inputs, laneCostOverrides: nextLaneCostOverrides };
  } else if (entity === "deliveryCosts") {
    nextInputs = { ...inputs, laneCostOverrides: mergeLaneCostChangesIntoOverrides(inputs.laneCostOverrides ?? [], preview.changes) };
  } else if (entity === "warehouses" || entity === "customers") {
    // B4.2 — ADD-classified changes (services/import.ts's changeType:"add",
    // blank id + valid new-entity data — T11 changed the trigger from
    // "unrecognized non-blank id") write into addedWarehouses/
    // addedCustomers instead of warehouseOverrides/customerOverrides;
    // ordinary UPDATE changes keep going through the pre-existing override
    // merge. T11 adds a third group — update_added changes (an id matching
    // an already-added entity's stable uid) — which also write into
    // addedWarehouses/addedCustomers, but by replacing that entity's own
    // record in place (mergeUpdateAddedChanges), never through
    // warehouseOverrides/customerOverrides. Three different write targets
    // from one `preview.changes` array, split by changeType.
    const updateChanges = preview.changes.filter(c => c.changeType !== "add" && c.changeType !== "update_added");
    const addChanges = preview.changes.filter(c => c.changeType === "add");
    const updateAddedChanges = preview.changes.filter(c => c.changeType === "update_added");

    const overrideKey = entity === "warehouses" ? "warehouseOverrides" : "customerOverrides";
    const currentOverrides = (inputs[overrideKey] ?? []) as Array<{ id: string; status: string; capacity?: number | null; demand?: number | null }>;
    const nextOverrides = mergeChangesIntoOverrides(entity, currentOverrides, updateChanges);

    const addedKey = entity === "warehouses" ? "addedWarehouses" : "addedCustomers";
    const currentAdded = (inputs[addedKey] ?? []) as Array<Record<string, unknown>>;
    const addedAfterAppend = mergeAddChangesIntoAdded(entity, currentAdded, addChanges);
    const nextAdded = mergeUpdateAddedChanges(entity, addedAfterAppend, updateAddedChanges);

    nextInputs = { ...inputs, [overrideKey]: nextOverrides, [addedKey]: nextAdded };

    // Re-validate the merged shape against B1.1's Zod schema before
    // persisting — never trust a stale preview, same convention as every
    // other write path in this file (POST/PATCH /scenarios both call
    // validateInputsForModel before their own db.insert/update). ADD rows
    // are already shape-checked by parseAndValidateImport above, but this
    // is the final gate before the DB write.
    const revalidated = validateInputsForModel(scenario.modelId, nextInputs);
    if (!revalidated.success) {
      res.status(422).json({ error: revalidated.error });
      return;
    }
    nextInputs = revalidated.data;
  } else if (entity === "legDistances") {
    // B6.2 stage 4 — legDistances persists into the SAME `distanceOverrides`
    // field p-median-us's distances entity writes (a deliberate B6.2 stage 1
    // naming choice), so mergeDistanceChangesIntoOverrides is reused as-is —
    // no new merge function needed, only a different persistence key check
    // (this branch, not the earlier `entity === "distances"` one, since the
    // two entity STRINGS still route through different reference-integrity
    // rules in parseAndValidateImport above). jade-T7 — two-echelon-jade-us
    // ALSO reuses the "legDistances" entity string, but its
    // distanceOverrideSchema REQUIRES an explicit `leg` field (unlike every
    // other model's) — the generic merge above has no `leg` to attach, so
    // this forks to mergeJadeDistanceChangesIntoOverrides, which resolves
    // `leg` from the current scenario's own plant/warehouse id spaces (never
    // trusted from the client) before persisting. No revalidation here
    // (composite-key branches skip it, same as distances/laneCosts above) —
    // this fork is exactly what keeps that safe for JADE specifically.
    const currentDistanceOverrides = inputs.distanceOverrides ?? [];
    if (scenario.modelId === "two-echelon-jade-us") {
      const { plantIdSpace, warehouseIdSpace } = buildJadeIdSpaces(inputs as Parameters<typeof buildJadeIdSpaces>[0]);
      const nextJadeDistanceOverrides = mergeJadeDistanceChangesIntoOverrides(
        currentDistanceOverrides as Array<{ leg: string; fromId: string; toId: string; distance: number }>,
        preview.changes,
        plantIdSpace,
        warehouseIdSpace,
      );
      nextInputs = { ...inputs, distanceOverrides: nextJadeDistanceOverrides };
    } else {
      const nextDistanceOverrides = mergeDistanceChangesIntoOverrides(currentDistanceOverrides, preview.changes);
      nextInputs = { ...inputs, distanceOverrides: nextDistanceOverrides };
    }
  } else if (entity === "plants") {
    // jade-T7 — plants have zero override-able fields on a base row (no
    // status/capacity concept at all, see templates.ts's applyPlantOverrides
    // header comment) — a base-plant UPDATE row never produces a change
    // (import.ts: entityHasValue/entityHasStatus are both false for this
    // entity), and neither does update_added (same reason), so only ADD
    // changes are ever possible here.
    const addChanges = preview.changes.filter(c => c.changeType === "add");
    const currentAdded = (inputs.addedPlants ?? []) as Array<Record<string, unknown>>;
    const nextAdded = mergeAddChangesIntoAdded("plants", currentAdded, addChanges);
    nextInputs = { ...inputs, addedPlants: nextAdded };

    const revalidated = validateInputsForModel(scenario.modelId, nextInputs);
    if (!revalidated.success) {
      res.status(422).json({ error: revalidated.error });
      return;
    }
    nextInputs = revalidated.data;
  } else if (entity === "plantCapabilities") {
    // jade-T7 — a full-matrix composite-keyed entity (see templates.ts's
    // applyPlantCapabilityOverrides header comment) — same "no revalidation"
    // precedent as distances/laneCosts/legDistances above (this merge can
    // never introduce a duplicate (plantId,productId) pair, the only shape
    // rule plantProductCapabilitySchema enforces beyond field types).
    const currentCapabilityOverrides = inputs.plantProductCapability ?? [];
    const nextCapabilityOverrides = mergeCapabilityChangesIntoOverrides(currentCapabilityOverrides, preview.changes);
    nextInputs = { ...inputs, plantProductCapability: nextCapabilityOverrides };
  } else {
    // entity === "refineries" (the only entity that reaches this final
    // else). T11 — refineries joins warehouses/customers' 3-way changeType
    // split (see that branch's own comment): WarehousesTab.tsx already
    // mints a uid+displayCode for added refineries (reused per B6.2), so
    // ADD/update_added need the same addedRefineries write target.
    const updateChanges = preview.changes.filter(c => c.changeType !== "add" && c.changeType !== "update_added");
    const addChanges = preview.changes.filter(c => c.changeType === "add");
    const updateAddedChanges = preview.changes.filter(c => c.changeType === "update_added");

    const currentOverrides = (inputs.refineryOverrides ?? []) as Array<{ id: string; status: string; capacity?: number | null; demand?: number | null }>;
    const nextOverrides = mergeChangesIntoOverrides("refineries", currentOverrides, updateChanges);

    const currentAdded = (inputs.addedRefineries ?? []) as Array<Record<string, unknown>>;
    const addedAfterAppend = mergeAddChangesIntoAdded("refineries", currentAdded, addChanges);
    const nextAdded = mergeUpdateAddedChanges("refineries", addedAfterAppend, updateAddedChanges);

    nextInputs = { ...inputs, refineryOverrides: nextOverrides, addedRefineries: nextAdded };

    // Re-validate the merged shape against twoEchelon.ts's Zod schema before
    // persisting — same convention warehouses/customers/mines/stations
    // already follow above.
    const revalidated = validateInputsForModel(scenario.modelId, nextInputs);
    if (!revalidated.success) {
      res.status(422).json({ error: revalidated.error });
      return;
    }
    nextInputs = revalidated.data;
  }

  // CH4-26 — import/apply is an UPDATE-side `scenarios.inputs` writer, so it
  // persists through `applyScenarioInputWrite` rather than composing its own
  // `.set({ inputs, … })`. That routine owns everything this route used to do
  // by hand: the ownership-scoped `SELECT … FOR UPDATE` (hard rule #5 — a row
  // this user does not own comes back `not_found`, answered as 404, never
  // 403), re-validation against the model's Zod schema, the added-entity
  // distance normalizer, the derivation of server-owned inputs, and the
  // epoch bump (`inputsUpdatedAt` + `solve_input_revision`, both DB-clock) so
  // a student cannot import a new customer set and keep reading results
  // computed from the old one. The bump is conditional in form — skipped when
  // `distanceBands` is the only changed key — but unconditional in effect
  // here, because distanceBands is never an imported entity.
  // CH4O-P1 — this comment previously explained the route in terms of
  // `stepEpoch` and "the precise failure CH4-7 exists to prevent"; the
  // Chapter 4 overhaul deleted both branch-wide.
  // No-op imports are detected inside applyScenarioInputWrite (key-order-
  // insensitive diff), so they do not bump the revision.
  const writeOutcome = await db.transaction(async (tx) =>
    applyScenarioInputWrite(tx, {
      scenarioId: id,
      userId: req.userId!,
      nextInputs: nextInputs as Record<string, unknown>,
    }),
  );
  if (writeOutcome.kind === "not_found") { res.status(404).json({ error: "Not found" }); return; }
  if (writeOutcome.kind === "invalid") { res.status(422).json({ error: writeOutcome.error }); return; }
  const updated = writeOutcome.row;

  posthog?.capture({
    distinctId: req.userId!,
    event: "scenario data imported",
    properties: {
      scenario_id: id,
      model_id: scenario.modelId,
      entity,
      applied_count: preview.changes.length,
      error_count: preview.errors.length,
      mode: applyMode,
    },
  });

  res.json({ scenario: toApiScenario(updated), applied: preview.changes.length, errors: preview.errors });
});

router.post("/scenarios/:scenarioId/clone", async (req, res) => {
  const id = Number(req.params.scenarioId);
  const [scenario] = await db.select().from(scenariosTable)
    .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!)));
  if (!scenario) { res.status(404).json({ error: "Not found" }); return; }
  if (await lockedFor(req, scenario.modelId)) { respondLocked(res); return; }

  // Clone is the fourth write path and was the only unvalidated one, so a
  // kilometre-era row could be duplicated into a fresh row that can never be
  // saved or solved. Placed AFTER the ownership lookup on purpose: a 422 here
  // must only be reachable once the caller is known to own the row, or it
  // would leak existence (hard rule #5 — 404, never 403).
  const validation = validateInputsForModel(scenario.modelId, scenario.inputs);
  if (!validation.success) {
    res.status(422).json({ error: validation.error });
    return;
  }

  const [clone] = await db.transaction(async (tx) => tx.insert(scenariosTable).values({
    name: await reserveName(tx, req.userId!, scenario.modelId, scenario.name),
    userId: req.userId!,
    modelId: scenario.modelId,
    // CH4-26 — a clone copies the student's parameters but NOT any
    // server-owned workflow metadata.
    inputs: deriveServerOwnedInputs(scenario.modelId, scenario.inputs as Record<string, unknown>),
    result: null,
  }).returning());

  posthog?.capture({
    distinctId: req.userId!,
    event: "scenario cloned",
    properties: {
      source_scenario_id: id,
      clone_scenario_id: clone.id,
      model_id: clone.modelId,
    },
  });

  res.status(201).json(toApiScenario(clone));
});

export default router;
