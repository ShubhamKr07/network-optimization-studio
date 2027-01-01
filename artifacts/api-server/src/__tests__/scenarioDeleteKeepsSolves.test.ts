// IPD1.3 -- real Postgres, real writers (enqueueScenarioSolve, the DELETE route, claimAndRun). Requires DATABASE_URL.
import { describe, it, expect, afterAll, beforeEach, afterEach } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, usersTable, scenariosTable, solveJobsTable } from "@workspace/db";
import app from "../app.js";
import { registerAccount } from "./fixtures/registerAccount.js";
import { enqueueScenarioSolve, setDraining, claimAndRunForTests } from "../solver/jobRunner.js";
import { MODEL_DEFAULT_INPUTS } from "../services/changedInputs.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { setLockedModelsForTests } from "../middlewares/lockedModel.js";

const userIds: string[] = [];
const scenarioIds: number[] = [];
const PM = { ...MODEL_DEFAULT_INPUTS["p-median-us"]!, addedWarehouses: [], addedCustomers: [], distanceOverrides: [] };

async function newUser(tag: string) {
  const res = await registerAccount({ email: `ipd13-${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`, password: "correct horse battery", acceptTerms: true });
  expect(res.status).toBe(201);
  userIds.push(res.body.user.id);
  return { id: res.body.user.id as string, cookie: (res.headers["set-cookie"] as unknown as string[])[0]!.split(";")[0]! };
}
async function newScenario(userId: string, inputs: Record<string, unknown> = PM) {
  const [row] = await db.insert(scenariosTable).values({ name: "ipd13", userId, modelId: "p-median-us", inputs }).returning();
  scenarioIds.push(row!.id);
  return row!;
}
beforeEach(() => { resetLoginRateLimiterForTests(); setLockedModelsForTests([]); setDraining(true); });
afterEach(() => { setLockedModelsForTests(null); setDraining(false); });
afterAll(async () => {
  if (userIds.length) {
    await db.delete(solveJobsTable).where(inArray(solveJobsTable.userId, userIds));
    await db.delete(scenariosTable).where(inArray(scenariosTable.userId, userIds));
    await db.delete(usersTable).where(inArray(usersTable.id, userIds));
  }
});

describe("the writer records which inputs the student changed", () => {
  it("enqueueScenarioSolve stores changed_inputs against the model defaults", async () => {
    const u = await newUser("w");
    const s = await newScenario(u.id, { ...PM, p: 5, capacityMode: "uniform", uniformCapacity: 100 });
    const out = await enqueueScenarioSolve(s.id, u.id);
    expect(out.kind).toBe("queued");
    const [job] = await db.select().from(solveJobsTable).where(eq(solveJobsTable.scenarioId, s.id));
    expect(job!.changedInputs).toEqual(["capacityMode", "p", "uniformCapacity"]);
  });
  it("a row written without changed_inputs (every row from before this change) reads NULL", async () => {
    const u = await newUser("n");
    const s = await newScenario(u.id);
    const [job] = await db.insert(solveJobsTable).values({ userId: u.id, scenarioId: s.id, modelId: "p-median-us", inputsHash: "h", status: "failed" }).returning();
    expect(job!.changedInputs).toBeNull();
  });
});

describe("deleting a scenario keeps its solves' metadata only", () => {
  it("nulls snapshot, result and summary, keeps the rest, deletes queued and running jobs, sets scenario_id NULL", async () => {
    const u = await newUser("d");
    const s = await newScenario(u.id);
    const base = { userId: u.id, modelId: "p-median-us", inputsHash: "h", changedInputs: ["p"] };
    const [done] = await db.insert(solveJobsTable).values({ ...base, scenarioId: s.id, status: "succeeded", inputSnapshot: { x: 1 }, result: { r: 1 }, resultSummary: { objective: 1 }, finishedAt: new Date() }).returning();
    const [queued] = await db.insert(solveJobsTable).values({ ...base, scenarioId: s.id, status: "queued", inputSnapshot: { x: 1 } }).returning();
    const [running] = await db.insert(solveJobsTable).values({ ...base, scenarioId: s.id, status: "running", inputSnapshot: { x: 1 } }).returning();

    const res = await request(app).delete(`/api/scenarios/${s.id}`).set("Cookie", u.cookie);
    expect(res.status).toBe(204);

    const after = await db.select().from(solveJobsTable).where(inArray(solveJobsTable.id, [done!.id, queued!.id, running!.id]));
    expect(after.map((r) => r.id)).toEqual([done!.id]); // active jobs are gone
    expect(after[0]).toMatchObject({
      scenarioId: null, status: "succeeded", userId: u.id, modelId: "p-median-us", changedInputs: ["p"],
      inputSnapshot: null, result: null, resultSummary: null,
    });
    expect(after[0]!.queuedAt).toBeInstanceOf(Date);
    expect(after[0]!.finishedAt).toBeInstanceOf(Date);
    expect((await db.select().from(scenariosTable).where(eq(scenariosTable.id, s.id))).length).toBe(0);
  });

  it("another user's delete is a 404 and changes nothing", async () => {
    const owner = await newUser("o");
    const other = await newUser("x");
    const s = await newScenario(owner.id);
    const [job] = await db.insert(solveJobsTable).values({ userId: owner.id, scenarioId: s.id, modelId: "p-median-us", inputsHash: "h", status: "succeeded", inputSnapshot: { x: 1 }, result: { r: 1 }, resultSummary: { o: 1 } }).returning();
    const res = await request(app).delete(`/api/scenarios/${s.id}`).set("Cookie", other.cookie);
    expect(res.status).toBe(404);
    const [kept] = await db.select().from(solveJobsTable).where(eq(solveJobsTable.id, job!.id));
    expect(kept).toMatchObject({ scenarioId: s.id, inputSnapshot: { x: 1 }, result: { r: 1 } });
  });

  it("orphaned solves drop out of the student's own solve history and landing summary", async () => {
    const u = await newUser("h");
    const s = await newScenario(u.id);
    await db.insert(solveJobsTable).values({ userId: u.id, scenarioId: s.id, modelId: "p-median-us", inputsHash: "h", status: "succeeded", finishedAt: new Date() });
    const before = await request(app).get("/api/solve-history").set("Cookie", u.cookie);
    expect(before.body.length).toBe(1); // non-vacuity: the row is visible while the scenario exists
    await request(app).delete(`/api/scenarios/${s.id}`).set("Cookie", u.cookie).expect(204);
    expect((await request(app).get("/api/solve-history").set("Cookie", u.cookie)).body).toEqual([]);
    const landing = await request(app).get("/api/landing-summary").set("Cookie", u.cookie);
    expect(landing.body.totals).toEqual({ scenarios: 0, solvedScenarios: 0 });
  });
});

describe("a claimed job with no scenario fails closed", () => {
  it("is marked failed (stage dispatch), never run", async () => {
    const u = await newUser("c");
    const [job] = await db.insert(solveJobsTable).values({
      userId: u.id, scenarioId: null, modelId: "p-median-us", inputsHash: "h", status: "queued",
      inputSnapshot: { modelId: "p-median-us", inputs: PM }, recoveryContractIdentity: null,
    }).returning();
    setDraining(false);
    await claimAndRunForTests(job!.id, null);
    const [row] = await db.select().from(solveJobsTable).where(eq(solveJobsTable.id, job!.id));
    expect(row).toMatchObject({ status: "failed", failureReason: "internal_error", failureStage: "dispatch", errorCode: "SOLVE_FAILED", result: null });
  });
});

describe("a claimed job with no scenario fails closed on the dispatcher's hint path too", () => {
  it("is marked failed (stage dispatch) and the hint's input is never run", async () => {
    const u = await newUser("hp");
    const [job] = await db.insert(solveJobsTable).values({
      userId: u.id, scenarioId: null, modelId: "p-median-us", inputsHash: "h", status: "queued",
      inputSnapshot: { modelId: "p-median-us", inputs: PM }, recoveryContractIdentity: null,
    }).returning();
    setDraining(false);
    const hint = { scenarioId: 1, userId: u.id, input: { modelId: "p-median-us", inputs: PM } };
    await claimAndRunForTests(job!.id, hint as never);
    const [row] = await db.select().from(solveJobsTable).where(eq(solveJobsTable.id, job!.id));
    expect(row).toMatchObject({ status: "failed", failureReason: "internal_error", failureStage: "dispatch", errorCode: "SOLVE_FAILED", result: null });
  });
});

describe("the schema allows what the delete does (no CHECK reads the nulled columns)", () => {
  it("scenario_id is nullable and the FK is ON DELETE SET NULL in the live catalog", async () => {
    const { rows } = await pool.query(
      `select c.is_nullable, (select confdeltype from pg_constraint where conrelid = 'solve_jobs'::regclass and contype = 'f' and conkey = array[(select attnum from pg_attribute where attrelid = 'solve_jobs'::regclass and attname = 'scenario_id')]) as del
         from information_schema.columns c where c.table_name = 'solve_jobs' and c.column_name = 'scenario_id'`);
    expect(rows[0]).toEqual({ is_nullable: "YES", del: "n" }); // 'n' = SET NULL
  });
});

describe("delete vs solve publication lock order (job row, then scenario row)", () => {
  it("a delete racing a publication that holds the job row and then updates the scenario neither deadlocks nor errors", async () => {
    const u = await newUser("lk");
    const s = await newScenario(u.id);
    const [job] = await db.insert(solveJobsTable).values({ userId: u.id, scenarioId: s.id, modelId: "p-median-us", inputsHash: "h", status: "running", inputSnapshot: { x: 1 } }).returning();
    const b = await pool.connect();
    try {
      await b.query("begin");
      await b.query("set local lock_timeout = '8s'"); // a regression fails fast instead of hanging
      await b.query("update solve_jobs set status = 'running' where id = $1", [job!.id]); // publication: job row first
      const del = request(app).delete(`/api/scenarios/${s.id}`).set("Cookie", u.cookie).then((r) => r);
      await new Promise((r) => setTimeout(r, 500)); // the delete is now waiting on a row lock
      await b.query("update scenarios set name = 'published' where id = $1", [s.id]); // ...then the scenario row
      await b.query("commit");
      const res = await del;
      expect(res.status).toBe(204);
    } catch (e) { await b.query("rollback").catch(() => {}); throw e; } finally { b.release(); }
    expect((await db.select().from(scenariosTable).where(eq(scenariosTable.id, s.id))).length).toBe(0);
    expect((await db.select().from(solveJobsTable).where(eq(solveJobsTable.id, job!.id))).length).toBe(0);
  }, 30_000);
});
