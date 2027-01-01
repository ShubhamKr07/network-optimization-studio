import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, pool, cohortsTable, scenariosTable, solveJobsTable, watbotConversationsTable, watbotMessagesTable } from "@workspace/db";
vi.mock("../lib/email.js", () => ({ sendEmail: vi.fn().mockResolvedValue(undefined) }));
import app from "../app.js";
import { acct, cohortFor, cleanup, created, type Acct } from "./fixtures/cohortFixtures.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { setLockedModelsForTests } from "../middlewares/lockedModel.js";
import { cohortActivity } from "../services/cohortActivity.js";
import { MODEL_DEFAULT_INPUTS } from "../services/changedInputs.js";

beforeEach(() => { resetLoginRateLimiterForTests(); setLockedModelsForTests([]); });
afterAll(async () => {
  setLockedModelsForTests(null);
  await pool.query("delete from solve_jobs where user_id = any($1)", [created]);
  await pool.query("delete from watbot_conversations where user_id = any($1)", [created]);
  await cleanup();
});
const DAY = 86_400_000;
const ago = (d: number) => new Date(Date.now() - d * DAY);
const joinNow = (code: string, s: Acct) => request(app).post(`/api/join/${code}`).set("Cookie", s.cookie).send().expect(200);
// A student who joined 9 days ago, so events 1-8 days old fall inside the membership window (plan deviation: the plan joined "now", which put them before joining).
const joinBack = async (code: string, s: Acct, cohortId: number) => {
  await joinNow(code, s);
  await pool.query("update cohort_members set joined_at = $1 where user_id = $2 and cohort_id = $3", [ago(9), s.id, cohortId]);
};
const job = (userId: string, modelId: string, status: string, queuedAt: Date, scenarioId: number | null = null) =>
  db.insert(solveJobsTable).values({ userId, scenarioId, modelId, status, inputsHash: "h", queuedAt });
async function say(userId: string, modelId: string, createdAt: Date, messageType: string | null = "concept_question") {
  const [conv] = await db.insert(watbotConversationsTable).values({ userId, modelId, title: "t" }).returning();
  await db.insert(watbotMessagesTable).values({ conversationId: conv!.id, userId, role: "student", blocks: [], messageType: messageType as never, createdAt });
}
const lab = (r: Awaited<ReturnType<typeof cohortActivity>>, id: string) => r.labs.find((l) => l.modelId === id)!;

describe("cohortActivity: distinct members per lab over the last 7 days", () => {
  it("counts active, solved and stuck once per member, ignores events outside the window, and lists the labs that are on (zeros included)", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const [s1, s2, s3] = [await acct(), await acct(), await acct()];
    for (const s of [s1, s2, s3]) await joinBack(c.code, s, c.id);
    await job(s1.id, "p-median-us", "succeeded", ago(1)); await job(s1.id, "p-median-us", "succeeded", ago(2)); // one member, twice
    await job(s2.id, "p-median-us", "failed", ago(1));
    await say(s2.id, "p-median-us", ago(1), "stuck_or_wants_answer");
    await say(s3.id, "transport-coal", ago(10));                      // outside the 7 days
    await job(s3.id, "p-median-us", "succeeded", ago(8));            // outside the 7 days
    const r = await cohortActivity(c.id, []);
    expect(r.windowDays).toBe(7);
    expect(r.joined).toBe(3);
    expect(lab(r, "p-median-us")).toEqual({ modelId: "p-median-us", active: 2, solved: 1, stuck: 1 });
    expect(lab(r, "transport-coal")).toEqual({ modelId: "transport-coal", active: 0, solved: 0, stuck: 0 });
    expect(r.labs.map((l) => l.modelId)).toContain("max-coverage-us");
  });

  it("attributes by membership window: events before joining or after leaving do not count for this cohort", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const other = await cohortFor(i, { name: "Other" });
    const s = await acct();
    await job(s.id, "p-median-us", "succeeded", ago(4));                      // before joining: not counted
    await say(s.id, "p-median-us", ago(4), "stuck_or_wants_answer");          // a message before joining: not counted
    await joinNow(c.code, s);
    await pool.query("update cohort_members set joined_at = $1 where user_id = $2 and cohort_id = $3", [ago(3), s.id, c.id]);
    await job(s.id, "p-median-us", "succeeded", ago(2));                      // inside the membership window: counted
    await joinNow(other.code, s);                                            // joining another class closes this row
    await pool.query("update cohort_members set left_at = $1 where user_id = $2 and cohort_id = $3", [ago(1.5), s.id, c.id]);
    await job(s.id, "transport-coal", "succeeded", ago(1));                   // after leaving this class: not counted
    await say(s.id, "p-median-us", ago(1), "stuck_or_wants_answer");          // a message after leaving: not counted
    const r = await cohortActivity(c.id, []);
    expect(lab(r, "p-median-us")).toEqual({ modelId: "p-median-us", active: 1, solved: 1, stuck: 0 });
    expect(lab(r, "transport-coal").active).toBe(0);
    expect(r.joined).toBe(0); // the student is a former member now
  });

  it("a deleted scenario's solves still count (the lab comes from solve_jobs.model_id, never a scenarios join)", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct();
    await joinNow(c.code, s);
    const [sc] = await db.insert(scenariosTable).values({ name: "gone", userId: s.id, modelId: "p-median-us", inputs: MODEL_DEFAULT_INPUTS["p-median-us"]! }).returning();
    await job(s.id, "p-median-us", "succeeded", new Date(), sc!.id);
    await request(app).delete(`/api/scenarios/${sc!.id}`).set("Cookie", s.cookie).expect(204);
    expect((await db.select().from(solveJobsTable).where(eq(solveJobsTable.userId, s.id)))[0]!.scenarioId).toBeNull();
    expect(lab(await cohortActivity(c.id, []), "p-median-us")).toMatchObject({ active: 1, solved: 1 });
  });

  it("labs the class turned off, and labs the site locked, are not listed", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    expect((await cohortActivity(c.id, ["p-median-us"])).labs.map((l) => l.modelId)).not.toContain("p-median-us");
    setLockedModelsForTests(["transport-coal"]);
    expect((await cohortActivity(c.id, [])).labs.map((l) => l.modelId)).not.toContain("transport-coal");
  });
});

describe("GET /instructor/cohorts/:id/activity", () => {
  it("answers counts only (no email, no user id), uses the cohort's own models_off, and a read never touches the cohort", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct();
    await joinBack(c.code, s, c.id);
    await job(s.id, "p-median-us", "succeeded", ago(1));
    await request(app).patch(`/api/instructor/cohorts/${c.id}/models`).set("Cookie", i.cookie).send({ modelsOff: ["transport-coal"] }).expect(200);
    const old = new Date(Date.now() - 80 * DAY);
    await db.update(cohortsTable).set({ touchedAt: old }).where(eq(cohortsTable.id, c.id));
    const res = await request(app).get(`/api/instructor/cohorts/${c.id}/activity`).set("Cookie", i.cookie);
    expect(res.status).toBe(200);
    expect(res.body.labs.find((l: { modelId: string }) => l.modelId === "p-median-us")).toEqual({ modelId: "p-median-us", active: 1, solved: 1, stuck: 0 });
    expect(res.body.labs.map((l: { modelId: string }) => l.modelId)).not.toContain("transport-coal");
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(s.email); expect(text).not.toContain(s.id);
    expect((await db.select().from(cohortsTable).where(eq(cohortsTable.id, c.id)))[0]!.touchedAt.getTime()).toBe(old.getTime());
  });

  it("another instructor's cohort, and a missing one, answer 404 (never 403)", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const other = await acct("instructor");
    expect((await request(app).get(`/api/instructor/cohorts/${c.id}/activity`).set("Cookie", other.cookie)).status).toBe(404);
    expect((await request(app).get(`/api/instructor/cohorts/2147483646/activity`).set("Cookie", i.cookie)).status).toBe(404);
  });
});
