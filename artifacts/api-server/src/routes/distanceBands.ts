import { Router } from "express";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db, scenariosTable } from "@workspace/db";
import { requireAuth } from "../middlewares/auth.js";
import { lockedFor, respondLocked } from "../middlewares/lockedModel.js";
import { validateInputsForModel } from "../validation/inputs/index.js";
import { presentResultForRead } from "./scenarios.js";

const router = Router();

router.use(requireAuth);

// Chen-bands-units bundle, Part G / T9 — field-scoped update of a scenario's
// `inputs.distanceBands` only. This is deliberately NOT a general
// PATCH /scenarios/:id shortcut: it exists specifically so a bands-only edit
// (a reporting-lens change, never a model-geometric one) can be persisted
// WITHOUT a select-merge-write of the whole `inputs` blob — a read-modify-
// write would still race a concurrent update to any other input field
// (spec decision 1f, fifth-review #3).
const distanceBandsBodySchema = z.object({
  distanceBands: z.array(z.number().positive()).min(1),
});

router.patch("/scenarios/:scenarioId/distance-bands", async (req, res) => {
  const id = Number(req.params.scenarioId);

  const parsedBody = distanceBandsBodySchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({ error: "Invalid distanceBands" });
    return;
  }

  // Ownership-scoped, 404 never 403 (hard rule #5) — an ID must not leak
  // whether a scenario exists at all to a non-owning caller.
  const [scenario] = await db.select().from(scenariosTable)
    .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!)));
  if (!scenario) { res.status(404).json({ error: "Not found" }); return; }
  // ch4-lock — before any write, on a row proven to be the caller's own.
  if (await lockedFor(req, scenario.modelId)) { respondLocked(res); return; }

  // Per-model validation delegated to the existing registry/validator, so
  // each model keeps its own rules — the same single source of truth every
  // other write path already uses. Invalid -> 400, before any write.
  //
  // Every model now shares one shape: at least one boundary, positive,
  // strictly ascending. JADE's old fixed-cardinality-4 rule is GONE — it was
  // relaxed to `.min(1)` in `1134004` (and its manifest to `minItems: 1` in
  // `5bfdf27`), because the unit toggle converts e.g. 500 km to 310.6856 mi,
  // which the old integer-and-exactly-four rule rejected outright. Do not
  // "restore" a 4-band rule for JADE from this comment: doing so would
  // invalidate every existing JADE scenario.
  const candidateInputs = { ...(scenario.inputs as Record<string, unknown>), distanceBands: parsedBody.data.distanceBands };
  const revalidated = validateInputsForModel(scenario.modelId, candidateInputs);
  if (!revalidated.success) {
    res.status(400).json({ error: "Invalid distanceBands for this model" });
    return;
  }

  // Atomic, field-scoped write: a single jsonb_set, never a select-merge-
  // write of the whole `inputs` object — so a concurrent update to any OTHER
  // key in `inputs` (e.g. a warehouse-status edit landing between our SELECT
  // above and this UPDATE) cannot be lost. Deliberately does NOT bump
  // inputsUpdatedAt — a bands-only change is a reporting lens, not a
  // model-geometric one, so `Scenario.stale` must not flip.
  const [row] = await db.update(scenariosTable)
    .set({
      inputs: sql`jsonb_set(${scenariosTable.inputs}, '{distanceBands}', ${JSON.stringify(parsedBody.data.distanceBands)}::jsonb)`,
      // Generic "row touched" bookkeeping, same as every other mutating
      // scenario route (routes/scenarios.ts's PATCH handler). NOT
      // inputsUpdatedAt — that field is what isStale() compares against
      // solvedAt, and a bands-only change must not flip `stale`.
      updatedAt: sql`now()`,
    })
    .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!)))
    .returning();

  res.json(toApiScenario(row));
});

// DU-4.1 — field-scoped update of inputs.inboundDistanceBands only. Same
// contract as the distance-bands route above: one atomic jsonb statement
// (never a read-modify-write of inputs), no inputsUpdatedAt bump (a reporting
// lens, spec Q3), 404 for a scenario the caller does not own, validated by
// the model's own schema so JADE keeps its ascending rule.
const inboundBandsBodySchema = z.object({
  // null = clear the key (Q4): inbound lanes fall back to distanceBands.
  inboundDistanceBands: z.array(z.number().positive()).min(1).nullable(),
});

router.patch("/scenarios/:scenarioId/inbound-distance-bands", async (req, res) => {
  const id = Number(req.params.scenarioId);

  // Ownership first (404, hard rule #5), then the lock, then the body — so a
  // malformed body never tells a non-owner anything (PR4-3).
  const [scenario] = await db.select().from(scenariosTable)
    .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!)));
  if (!scenario) { res.status(404).json({ error: "Not found" }); return; }
  if (await lockedFor(req, scenario.modelId)) { respondLocked(res); return; }

  const parsedBody = inboundBandsBodySchema.safeParse(req.body);
  if (!parsedBody.success) { res.status(400).json({ error: "Invalid inboundDistanceBands" }); return; }

  const next = parsedBody.data.inboundDistanceBands;
  if (next !== null) {
    const candidateInputs = { ...(scenario.inputs as Record<string, unknown>), inboundDistanceBands: next };
    const revalidated = validateInputsForModel(scenario.modelId, candidateInputs);
    if (!revalidated.success) {
      // The formatter's sentence names the real failing field (the whole row is
      // revalidated, so it may be unrelated to the bands).
      res.status(400).json({ error: revalidated.error });
      return;
    }
    if (!("inboundDistanceBands" in revalidated.data)) {
      // A model whose schema strips the key (every single-echelon model):
      // writing it would persist a value nothing reads.
      res.status(400).json({ error: "Invalid inboundDistanceBands for this model" });
      return;
    }
  }

  const [row] = await db.update(scenariosTable)
    .set({
      inputs: next === null
        ? sql`${scenariosTable.inputs} - 'inboundDistanceBands'`
        : sql`jsonb_set(${scenariosTable.inputs}, '{inboundDistanceBands}', ${JSON.stringify(next)}::jsonb)`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!)))
    .returning();

  res.json(toApiScenario(row));
});

// Deliberately duplicated from scenarios.ts's own toApiScenario rather than
// importing the whole projector — scenarios.ts is this bundle's sole-writer
// file for a DIFFERENT reason (the export/solve route logic), and importing
// a private helper across route files would couple two otherwise-independent
// routers for a five-line projector. Kept in exact sync by hand; if this
// drifts, both places already have full route-level test coverage of the
// returned Scenario shape. B6 whole-branch review Finding #3 — `result` DOES
// now import scenarios.ts's `presentResultForRead` (rather than hand-
// duplicating that guard too) so a legacy result returned via this
// bands-only PATCH gets the same `solutionStatus: null` stamp as every other
// read path — the "one unambiguous signal" contract (see that function's own
// header comment) must hold on every response shape, not just GET/PATCH
// /scenarios/:id.
function isStale(row: typeof scenariosTable.$inferSelect): boolean {
  return row.result != null && row.inputsUpdatedAt > row.solvedAt!;
}

function toApiScenario(row: typeof scenariosTable.$inferSelect) {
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
    resultRunId: row.resultRunId ?? null,
  };
}

export default router;
