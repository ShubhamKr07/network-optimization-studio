import { Router, type IRouter } from "express";
import { desc, eq } from "drizzle-orm";
import { db, cohortsTable } from "@workspace/db";
import {
  CreateCohortBody, UpdateCohortBody, DeleteCohortBody, ListCohortsResponse, GetCohortResponse, UpdateCohortResponse,
} from "@workspace/api-zod";
import { requireInstructor } from "../middlewares/auth.js";
import { logger } from "../lib/logger.js";
import { DOMAIN, cohortJson, createCohortFor, deleteCohortTx, joinedCount, loadOwnedCohort, withTouch } from "../services/cohorts.js";

// Every instructor endpoint lives on `instructor`, reachable ONLY through the gated mount below (same shape as routes/admin.ts).
// A cohort-scoped handler calls loadOwnedCohort FIRST (instructorOwnership.test.ts scans for it).
const router: IRouter = Router();
const instructor: IRouter = Router();
router.use("/instructor", requireInstructor, instructor, (_q, r) => { r.status(404).json({ error: "Not found" }); });
export const instructorRoutesForTests = instructor;

const NAME_SENTENCE = "Name the cohort.";
const LONG_SENTENCE = "A cohort name is at most 120 characters.";
const DOMAIN_SENTENCE = "The student email domain looks like example.edu.";
const clean = (v: string | null | undefined) => { const t = v?.trim(); return t ? t : null; };

function fieldError(d: { name?: string; term?: string | null; studentDomain?: string | null }): string | null {
  if (d.name !== undefined) { const n = d.name.trim(); if (!n) return NAME_SENTENCE; if (n.length > 120) return LONG_SENTENCE; }
  if (d.term != null && d.term.trim().length > 60) return "A term is at most 60 characters.";
  if (d.studentDomain != null && d.studentDomain.trim() !== "" && !DOMAIN.test(d.studentDomain.trim().toLowerCase())) return DOMAIN_SENTENCE;
  return null;
}

instructor.get("/cohorts", async (req, res) => {
  try {
    const rows = await db.select().from(cohortsTable).where(eq(cohortsTable.instructorId, req.userId!)).orderBy(desc(cohortsTable.createdAt), desc(cohortsTable.id));
    const items = await Promise.all(rows.map(async (c) => cohortJson(c, await joinedCount(c.id))));
    res.json(ListCohortsResponse.parse({ items }));
  } catch { logger.error({ step: "cohort-list" }, "cohort list failed"); res.status(500).json({ error: "Could not load your cohorts." }); }
});

instructor.post("/cohorts", async (req, res) => {
  const body = CreateCohortBody.safeParse(req.body);
  if (!body.success) { res.status(422).json({ error: NAME_SENTENCE }); return; }
  const bad = fieldError(body.data);
  if (bad) { res.status(422).json({ error: bad }); return; }
  try {
    const row = await createCohortFor(req.userId!, { name: body.data.name.trim(), term: clean(body.data.term), studentDomain: clean(body.data.studentDomain)?.toLowerCase() ?? null });
    if (!row) { res.status(404).json({ error: "Not found" }); return; }   // demoted between the gate and the insert: same answer as the gate
    res.status(201).json(GetCohortResponse.parse(cohortJson(row, 0)));
  } catch { logger.error({ step: "cohort-create" }, "cohort create failed"); res.status(500).json({ error: "Could not create the cohort." }); }
});

instructor.get("/cohorts/:id", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res);
  if (!cohort) return;
  try { res.json(GetCohortResponse.parse(cohortJson(cohort, await joinedCount(cohort.id)))); }
  catch { logger.error({ step: "cohort-get" }, "cohort get failed"); res.status(500).json({ error: "Could not load the cohort." }); }
});

instructor.patch("/cohorts/:id", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res);
  if (!cohort) return;
  const body = UpdateCohortBody.safeParse(req.body);
  if (!body.success) { res.status(422).json({ error: "Check the cohort details." }); return; }
  const bad = fieldError(body.data);
  if (bad) { res.status(422).json({ error: bad }); return; }
  const d = body.data;
  try {
    const row = await withTouch(cohort.id, async (tx) => {
      const [r] = await tx.update(cohortsTable).set({
        ...(d.name !== undefined && { name: d.name.trim() }),
        ...(d.term !== undefined && { term: clean(d.term) }),
        ...(d.studentDomain !== undefined && { studentDomain: clean(d.studentDomain)?.toLowerCase() ?? null }),
      }).where(eq(cohortsTable.id, cohort.id)).returning();
      return r!;
    });
    res.json(UpdateCohortResponse.parse(cohortJson(row, await joinedCount(row.id))));
  } catch { logger.error({ step: "cohort-update" }, "cohort update failed"); res.status(500).json({ error: "Could not save the cohort." }); }
});

instructor.delete("/cohorts/:id", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res);
  if (!cohort) return;
  const body = DeleteCohortBody.safeParse(req.body);
  if (!body.success || body.data.confirmName.trim() !== cohort.name) { res.status(422).json({ error: "Type the cohort name exactly to delete it." }); return; }
  try {
    await db.transaction((tx) => deleteCohortTx(tx, cohort.id));
    res.status(204).send();
  } catch { logger.error({ step: "cohort-delete" }, "cohort delete failed"); res.status(500).json({ error: "Could not delete the cohort." }); }
});

export default router;
