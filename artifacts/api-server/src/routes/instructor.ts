import { Router, type IRouter } from "express";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db, cohortsTable, cohortMembersTable } from "@workspace/db";
import {
  CreateCohortBody, UpdateCohortBody, DeleteCohortBody, ListCohortsResponse, GetCohortResponse, UpdateCohortResponse,
  SetCohortLinkBody, SetCohortLinkResponse, SetCohortModelsBody, SetCohortModelsResponse, ReplaceCohortLinkResponse, ListCohortMembersResponse, AddCohortInvitesBody, AddCohortInvitesResponse, GetCohortActivityResponse, KeepCohortResponse,
} from "@workspace/api-zod";
import { KNOWN_MODEL_IDS } from "../registry/modelRegistry.js";
import { requireInstructor } from "../middlewares/auth.js";
import { logger } from "../lib/logger.js";
import { cohortActivity } from "../services/cohortActivity.js";
import { addInvites, memberStatus, sendInvite } from "../services/cohortJoin.js";
import { DOMAIN } from "../services/settings.js";
import { cohortJson, cohortView, cohortViews, generateLinkCode, createCohortFor, deleteCohortTx, loadOwnedCohort, withTouch } from "../services/cohorts.js";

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

/** One cohort write in withTouch. null = the cohort was deleted after loadOwnedCohort: the caller answers 404. */
const updateCohort = (id: number, set: Partial<typeof cohortsTable.$inferInsert>) =>
  withTouch(id, async (tx) => (await tx.update(cohortsTable).set(set).where(eq(cohortsTable.id, id)).returning())[0] ?? null);

instructor.get("/cohorts", async (req, res) => {
  try {
    const rows = await db.select().from(cohortsTable).where(eq(cohortsTable.instructorId, req.userId!)).orderBy(desc(cohortsTable.createdAt), desc(cohortsTable.id));
    const items = await cohortViews(rows);
    res.json(ListCohortsResponse.parse({ items }));
  } catch { logger.error({ step: "cohort-list" }, "cohort list failed"); res.status(500).json({ error: "Could not load your cohorts." }); }
});

instructor.post("/cohorts", async (req, res) => {
  const body = CreateCohortBody.safeParse(req.body);
  if (!body.success) { res.status(422).json({ error: typeof req.body?.name === "string" && req.body.name.trim() ? "Check the cohort details." : NAME_SENTENCE }); return; }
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
  try { res.json(GetCohortResponse.parse(await cohortView(cohort))); }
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
    const row = await updateCohort(cohort.id, {
      ...(d.name !== undefined && { name: d.name.trim() }),
      ...(d.term !== undefined && { term: clean(d.term) }),
      ...(d.studentDomain !== undefined && { studentDomain: clean(d.studentDomain)?.toLowerCase() ?? null }),
    });
    if (!row) { res.status(404).json({ error: "Not found" }); return; }
    res.json(UpdateCohortResponse.parse(await cohortView(row)));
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

instructor.patch("/cohorts/:id/link", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  const body = SetCohortLinkBody.safeParse(req.body);
  if (!body.success) { res.status(422).json({ error: "Choose on or off." }); return; }
  try {
    const row = await updateCohort(cohort.id, { linkOn: body.data.on });
    if (!row) { res.status(404).json({ error: "Not found" }); return; }
    res.json(SetCohortLinkResponse.parse(await cohortView(row)));
  } catch { logger.error({ step: "cohort-link-set" }, "link change failed"); res.status(500).json({ error: "Could not save the link." }); }
});

instructor.patch("/cohorts/:id/models", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  const body = SetCohortModelsBody.safeParse(req.body);
  if (!body.success) { res.status(422).json({ error: "Send the list of labs to turn off." }); return; }
  const unknown = body.data.modelsOff.find((id) => !KNOWN_MODEL_IDS.includes(id));
  if (unknown !== undefined) { res.status(422).json({ error: `Unknown lab: ${unknown}.` }); return; }
  const modelsOff = [...new Set(body.data.modelsOff)];
  try {
    const row = await updateCohort(cohort.id, { modelsOff });
    if (!row) { res.status(404).json({ error: "Not found" }); return; }
    res.json(SetCohortModelsResponse.parse(await cohortView(row)));
  } catch { logger.error({ step: "cohort-models" }, "models update failed"); res.status(500).json({ error: "Could not save the labs." }); }
});

instructor.post("/cohorts/:id/keep", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  try {
    // withTouch sets touched_at = now(); clearing expiry_warned_at in the same transaction is exactly spec §4.6's Keep.
    const row = await updateCohort(cohort.id, { expiryWarnedAt: null });
    if (!row) { res.status(404).json({ error: "Not found" }); return; }
    res.json(KeepCohortResponse.parse(await cohortView(row)));
  } catch { logger.error({ step: "cohort-keep" }, "keep failed"); res.status(500).json({ error: "Could not keep the cohort." }); }
});

instructor.post("/cohorts/:id/link/replace", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  try {
    const row = await updateCohort(cohort.id, { linkCode: generateLinkCode() });
    if (!row) { res.status(404).json({ error: "Not found" }); return; }
    res.json(ReplaceCohortLinkResponse.parse(await cohortView(row)));
  } catch { logger.error({ step: "cohort-link-replace" }, "link replace failed"); res.status(500).json({ error: "Could not replace the link." }); }
});

// The roster: email, derived status and dates only. The invite token hash is never selected into the response.
instructor.get("/cohorts/:id/members", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  try {
    const rows = await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.cohortId, cohort.id)).orderBy(asc(cohortMembersTable.email));
    const now = new Date();
    const items = rows.map((m) => ({
      id: m.id, email: m.email, status: memberStatus(m, now), inviteSentAt: m.inviteSentAt?.toISOString() ?? null,
      inviteEndsAt: m.inviteEndsAt?.toISOString() ?? null, joinedAt: m.joinedAt?.toISOString() ?? null, leftAt: m.leftAt?.toISOString() ?? null,
    }));
    const counts = { not_sent: 0, invited: 0, link_ended: 0, joined: 0, left: 0 };
    for (const it of items) counts[it.status] += 1;
    res.json(ListCohortMembersResponse.parse({ items, counts }));
  } catch { logger.error({ step: "cohort-members" }, "member list failed"); res.status(500).json({ error: "Could not load the students." }); }
});

instructor.post("/cohorts/:id/invites", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  const body = AddCohortInvitesBody.safeParse(req.body);
  if (!body.success || body.data.emails.length === 0) { res.status(422).json({ error: "Enter at least one email address." }); return; }
  if (body.data.emails.length > 200) { res.status(422).json({ error: "At most 200 addresses at a time." }); return; }
  try { res.json(AddCohortInvitesResponse.parse(await addInvites(cohort, body.data.emails, req.userId!))); }
  catch { logger.error({ step: "cohort-invites" }, "adding invites failed"); res.status(500).json({ error: "Could not add the invitations." }); }
});

// A member is ALWAYS selected WHERE id = $memberId AND cohort_id = cohort.id, never by id alone.
instructor.post("/cohorts/:id/members/:memberId/send", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  const memberId = Number(req.params.memberId);
  try {
    const out = Number.isInteger(memberId) && memberId > 0 ? await sendInvite(cohort, memberId, req.userId!) : "not_found";
    if (out === "not_found") { res.status(404).json({ error: "Not found" }); return; }
    if (out === "joined") { res.status(409).json({ error: "This student has already joined." }); return; }
    if (out === "limited") { res.status(429).json({ error: "Daily invitation limit reached. Try again tomorrow." }); return; }
    res.json({ status: out });
  } catch { logger.error({ step: "cohort-invite-send" }, "invite send failed"); res.status(500).json({ error: "Could not send the invitation." }); }
});

instructor.post("/cohorts/:id/members/:memberId/cancel", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  const memberId = Number(req.params.memberId);
  if (!Number.isInteger(memberId) || memberId < 1) { res.status(404).json({ error: "Not found" }); return; }
  try {
    const out = await withTouch(cohort.id, async (tx) => {
      const [row] = await tx.select().from(cohortMembersTable).where(and(eq(cohortMembersTable.id, memberId), eq(cohortMembersTable.cohortId, cohort.id)));
      if (!row) return "not_found" as const;
      if (row.joinedAt) return "joined" as const;
      await tx.delete(cohortMembersTable).where(and(eq(cohortMembersTable.id, memberId), eq(cohortMembersTable.cohortId, cohort.id)));
      return "ok" as const;
    });
    if (out === "not_found") { res.status(404).json({ error: "Not found" }); return; }
    if (out === "joined") { res.status(409).json({ error: "This student has joined. Remove them instead." }); return; }
    res.json({ status: "cancelled" });
  } catch { logger.error({ step: "cohort-member-cancel" }, "member cancel failed"); res.status(500).json({ error: "Could not cancel the invitation." }); }
});

instructor.post("/cohorts/:id/members/:memberId/remove", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  const memberId = Number(req.params.memberId);
  if (!Number.isInteger(memberId) || memberId < 1) { res.status(404).json({ error: "Not found" }); return; }
  try {
    const out = await withTouch(cohort.id, async (tx) => {
      const [row] = await tx.select().from(cohortMembersTable).where(and(eq(cohortMembersTable.id, memberId), eq(cohortMembersTable.cohortId, cohort.id)));
      if (!row) return "not_found" as const;
      if (!row.joinedAt || row.leftAt) return "not_joined" as const;
      await tx.update(cohortMembersTable).set({ leftAt: sql`now()` }).where(and(eq(cohortMembersTable.id, memberId), eq(cohortMembersTable.cohortId, cohort.id)));
      return "ok" as const;
    });
    if (out === "not_found") { res.status(404).json({ error: "Not found" }); return; }
    if (out === "not_joined") { res.status(409).json({ error: "This student is not in the class." }); return; }
    res.json({ status: "removed" });
  } catch { logger.error({ step: "cohort-member-remove" }, "member remove failed"); res.status(500).json({ error: "Could not remove the student." }); }
});

instructor.get("/cohorts/:id/activity", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  try { res.json(GetCohortActivityResponse.parse(await cohortActivity(cohort.id, cohort.modelsOff))); }
  catch { logger.error({ step: "cohort-activity" }, "cohort activity failed"); res.status(500).json({ error: "Could not load the activity." }); }
});

export default router;
