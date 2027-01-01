import { Router, type IRouter } from "express";
import { and, desc, gte, lt } from "drizzle-orm";
import { db, feedbackTable } from "@workspace/db";
import { GetAdminFeedbackResponse, GetAdminWatBotMetricsResponse, GetAdminWatBotFlaggedResponse, GetAdminWatBotQuestionsResponse, GetAdminRoadUsageResponse, GetAdminSettingsResponse, PutAdminSettingBody, GetAdminInstructorRequestsResponse, DecideInstructorRequestBody, DecideInstructorRequestResponse, PutAdminSettingResponse, ResetAdminSettingResponse } from "@workspace/api-zod";
import { isSettingKey, listSettings, putSetting, resetSetting } from "../services/settings.js";
import { listAdminRequests, decideRequest } from "../services/instructorRequests.js";
import { clearProjectCapFlag } from "../watbot/limits.js";
import { logger } from "../lib/logger.js";
import { requireAdmin } from "../middlewares/auth.js";
import { parseAdminRange, chicagoStart, chicagoEnd } from "../services/adminRange.js";
import { getAdminMetrics } from "../services/adminMetrics.js";
import { getAdminFlagged } from "../services/adminFlagged.js";
import { getAdminRoadUsage } from "../services/adminRoadUsage.js";
import { getAdminCellQuestions, CELL_TYPES } from "../services/adminCellQuestions.js";

// Every admin endpoint lives on `admin`, and the ONLY way it is reachable is the
// gated mount below (plan review F4). Never register an admin route on `router`.
const router: IRouter = Router();
const admin: IRouter = Router();
// The trailing handler keeps unknown admin paths/methods on a JSON 404, not Express's HTML.
router.use("/admin", requireAdmin, admin, (_q, r) => { r.status(404).json({ error: "Not found" }); });
export const adminRoutesForTests = admin;

admin.get("/feedback", async (req, res) => {
  const p = parseAdminRange(req.query as Record<string, unknown>, undefined, { allowModel: false });
  if (!p.ok) { res.status(422).json({ error: p.error }); return; }
  try {
    const rows = await db.select({ id: feedbackTable.id, body: feedbackTable.body, createdAt: feedbackTable.createdAt }).from(feedbackTable)
      .where(and(gte(feedbackTable.createdAt, chicagoStart(p.range.from)), lt(feedbackTable.createdAt, chicagoEnd(p.range.to))))
      .orderBy(desc(feedbackTable.createdAt), desc(feedbackTable.id)).limit(501);
    res.json(GetAdminFeedbackResponse.parse({ truncated: rows.length > 500, items: rows.slice(0, 500).map(r => ({ ...r, createdAt: r.createdAt.toISOString() })) }));
  } catch {
    logger.error({ step: "admin-feedback" }, "admin feedback query failed");
    res.status(500).json({ error: "Could not load site feedback." }); }
});

admin.get("/watbot/metrics", async (req, res) => {
  // Never parse admin queries with the generated *QueryParams schemas: zod coerce.boolean turns 'false' into true.
  const p = parseAdminRange(req.query as Record<string, unknown>, undefined);
  if (!p.ok) { res.status(422).json({ error: p.error }); return; }
  try { res.json(GetAdminWatBotMetricsResponse.parse(await getAdminMetrics(p.range))); }
  catch {
    logger.error({ step: "admin-watbot-metrics" }, "admin metrics query failed");
    res.status(500).json({ error: "Could not load WatBot metrics." }); }
});

admin.get("/watbot/flagged", async (req, res) => {
  // Never parse admin queries with the generated *QueryParams schemas: zod coerce.boolean turns 'false' into true.
  const p = parseAdminRange(req.query as Record<string, unknown>, undefined);
  if (!p.ok) { res.status(422).json({ error: p.error }); return; }
  try { res.json(GetAdminWatBotFlaggedResponse.parse(await getAdminFlagged(p.range))); }
  catch {
    logger.error({ step: "admin-watbot-flagged" }, "admin flagged query failed");
    res.status(500).json({ error: "Could not load flagged answers." }); }
});

admin.get("/watbot/questions", async (req, res) => {
  // Never parse admin queries with the generated *QueryParams schemas: zod coerce.boolean turns 'false' into true.
  const p = parseAdminRange(req.query as Record<string, unknown>, undefined);
  if (!p.ok) { res.status(422).json({ error: p.error }); return; }
  const { messageType } = req.query;
  if (!p.range.modelId) { res.status(422).json({ error: "Choose a chapter model." }); return; }
  if (typeof messageType !== "string" || !CELL_TYPES.includes(messageType)) { res.status(422).json({ error: "That message type doesn't exist." }); return; }
  try { res.json(GetAdminWatBotQuestionsResponse.parse(await getAdminCellQuestions(p.range, messageType))); }
  catch {
    logger.error({ step: "admin-watbot-questions" }, "admin cell questions query failed");
    res.status(500).json({ error: "Could not load the questions." }); }
});

admin.get("/road/usage", async (req, res) => {
  // Never parse admin queries with the generated *QueryParams schemas: zod coerce.boolean turns 'false' into true.
  const p = parseAdminRange(req.query as Record<string, unknown>, undefined, { allowModel: false });
  if (!p.ok) { res.status(422).json({ error: p.error }); return; }
  try { res.json(GetAdminRoadUsageResponse.parse(await getAdminRoadUsage(p.range))); }
  catch {
    logger.error({ step: "admin-road-usage" }, "admin road usage query failed");
    res.status(500).json({ error: "Could not load road usage." }); }
});

admin.get("/settings", async (_req, res) => {
  try { res.json(GetAdminSettingsResponse.parse({ items: await listSettings() })); }
  catch {
    logger.error({ step: "admin-settings-list" }, "admin settings list failed");
    res.status(500).json({ error: "Could not load settings." }); }
});

admin.put("/settings/:key", async (req, res) => {
  const key = req.params.key;
  if (!isSettingKey(key)) { res.status(404).json({ error: "Not found" }); return; }
  const body = PutAdminSettingBody.safeParse(req.body);
  if (!body.success) { res.status(422).json({ error: "Send the new value." }); return; }
  try {
    const out = await putSetting(key, body.data.value, req.userId!);
    if (!out.ok) { res.status(422).json({ error: out.error }); return; }
    if (key === "watbot.monthlyCapUsd") clearProjectCapFlag(); // raising the cap re-opens WatBot at once (spec §8)
    res.json(PutAdminSettingResponse.parse(out.entry));
  } catch {
    logger.error({ step: "admin-settings-put" }, "admin settings write failed");
    res.status(500).json({ error: "Could not save the setting." }); }
});

admin.delete("/settings/:key", async (req, res) => {
  const key = req.params.key;
  if (!isSettingKey(key)) { res.status(404).json({ error: "Not found" }); return; }
  try {
    const entry = await resetSetting(key);
    if (key === "watbot.monthlyCapUsd") clearProjectCapFlag();
    res.json(ResetAdminSettingResponse.parse(entry));
  } catch {
    logger.error({ step: "admin-settings-reset" }, "admin settings reset failed");
    res.status(500).json({ error: "Could not reset the setting." }); }
});

admin.get("/instructor-requests", async (_req, res) => {
  try { res.json(GetAdminInstructorRequestsResponse.parse(await listAdminRequests())); }
  catch { logger.error({ step: "admin-instructor-requests" }, "admin instructor requests failed"); res.status(500).json({ error: "Could not load the requests." }); }
});
admin.post("/instructor-requests/:id/decision", async (req, res) => {
  const id = Number(req.params.id);
  const body = DecideInstructorRequestBody.safeParse(req.body);
  if (!body.success) { res.status(422).json({ error: "Choose approve, decline or undo." }); return; }
  if (!Number.isInteger(id) || id < 1 || id > 2147483647) { res.status(404).json({ error: "Not found" }); return; }
  try {
    const out = await decideRequest(id, body.data.decision, req.userId!);
    if (!out.ok) { res.status(out.status).json({ error: out.error }); return; }
    res.json(DecideInstructorRequestResponse.parse(out.row));
  } catch { logger.error({ step: "admin-instructor-decision" }, "instructor decision failed"); res.status(500).json({ error: "Could not save the decision." }); }
});

export default router;
