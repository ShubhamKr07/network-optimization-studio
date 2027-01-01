import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, pool, cohortsTable, cohortMembersTable } from "@workspace/db";
vi.mock("../lib/email.js", () => ({ sendEmail: vi.fn().mockResolvedValue(undefined) }));
import app from "../app.js";
import { acct, cohortFor, open, cleanup } from "./fixtures/cohortFixtures.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { setLockedModelsForTests, modelsOffFor, lockedFor, isLockedWith } from "../middlewares/lockedModel.js";
import { MODEL_DEFAULT_INPUTS } from "../services/changedInputs.js";

const PM = { ...MODEL_DEFAULT_INPUTS["p-median-us"]!, addedWarehouses: [], addedCustomers: [], distanceOverrides: [] };
const TC = MODEL_DEFAULT_INPUTS["transport-coal"]!;
beforeEach(() => { resetLoginRateLimiterForTests(); setLockedModelsForTests([]); });
afterAll(async () => { setLockedModelsForTests(null); await cleanup(); });
const setOff = (i: { cookie: string }, id: number, modelsOff: string[]) => request(app).patch(`/api/instructor/cohorts/${id}/models`).set("Cookie", i.cookie).send({ modelsOff });
const mk = (s: { cookie: string }, modelId: string, inputs: object) => request(app).post("/api/scenarios").set("Cookie", s.cookie).send({ name: "ipd111", modelId, inputs });

describe("a class's turned-off labs lock for its members only", () => {
  it("create, read, list and WatBot are 403 'This chapter is locked.' for a member; other labs and non-members are unaffected", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const member = await acct(); const outsider = await acct();
    await request(app).post(`/api/join/${c.code}`).set("Cookie", member.cookie).send().expect(200);
    const before = await mk(member, "p-median-us", PM); expect(before.status).toBe(201);
    expect((await setOff(i, c.id, ["p-median-us"])).status).toBe(200);
    const locked = await mk(member, "p-median-us", PM);
    expect(locked.status).toBe(403); expect(locked.body).toEqual({ error: "This chapter is locked." });
    expect((await request(app).get(`/api/scenarios/${before.body.id}`).set("Cookie", member.cookie)).status).toBe(403);
    expect((await request(app).get("/api/scenarios").set("Cookie", member.cookie)).body.map((s: { id: number }) => s.id)).not.toContain(before.body.id);
    expect((await request(app).post("/api/watbot/conversations").set("Cookie", member.cookie).send({ modelId: "p-median-us" })).status).toBe(403);
    expect((await mk(member, "transport-coal", TC)).status).toBe(201);          // another lab is on
    expect((await mk(outsider, "p-median-us", PM)).status).toBe(201);            // not a member: unaffected
    expect((await request(app).get("/api/scenarios").set("Cookie", i.cookie)).status).toBe(200); // the instructor is never locked by their own class
  });
  it("ownership comes first: a member with the lab off asking for ANOTHER user's scenario still gets 404, never 403", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const member = await acct(); const other = await acct();
    await request(app).post(`/api/join/${c.code}`).set("Cookie", member.cookie).send().expect(200);
    const theirs = await mk(other, "p-median-us", PM);
    await setOff(i, c.id, ["p-median-us"]);
    for (const [m, p] of [["get", `/api/scenarios/${theirs.body.id}`], ["delete", `/api/scenarios/${theirs.body.id}`]] as const) {
      const res = await (request(app) as unknown as Record<string, (u: string) => request.Test>)[m]!(p).set("Cookie", member.cookie);
      expect(res.status, `${m}`).toBe(404);
    }
  });
  it("leaving the class lifts the lock, and moving to a class with the lab on changes the answer (one membership at a time)", async () => {
    const i = await acct("instructor"); const a = await cohortFor(i, { name: "A" }); const b = await cohortFor(i, { name: "B" }); const s = await acct();
    await setOff(i, a.id, ["p-median-us"]);
    await request(app).post(`/api/join/${a.code}`).set("Cookie", s.cookie).send().expect(200);
    expect((await mk(s, "p-median-us", PM)).status).toBe(403);
    await request(app).post(`/api/join/${b.code}`).set("Cookie", s.cookie).send().expect(200);
    expect((await open(s.id)).map((r) => r.cohort_id)).toEqual([b.id]);
    expect((await mk(s, "p-median-us", PM)).status).toBe(201);
  });
  it("the manifest lock still wins for everyone (the existing seam)", async () => {
    setLockedModelsForTests(["transport-coal"]);
    const s = await acct();
    expect((await mk(s, "transport-coal", TC)).status).toBe(403);
  });
});

describe("modelsOffFor memoises on the request: one query per request", () => {
  it("a second call with the same req object does not query again", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct();
    await request(app).post(`/api/join/${c.code}`).set("Cookie", s.cookie).send().expect(200);
    await setOff(i, c.id, ["max-coverage-us"]);
    const req = { userId: s.id } as never;
    const spy = vi.spyOn(db, "select");
    expect(await modelsOffFor(req)).toEqual(["max-coverage-us"]);
    expect(await lockedFor(req, "max-coverage-us")).toBe(true);
    expect(await lockedFor(req, "p-median-us")).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    expect(isLockedWith(["a"], "a")).toBe(true);
    expect(isLockedWith(["a"], "b")).toBe(false);
    expect(isLockedWith([], undefined)).toBe(false);
  });
});

describe("PATCH /instructor/cohorts/:id/models", () => {
  it("validates every id against the loaded manifests (422 on an unknown id, nothing saved), persists, and touches the cohort", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const bad = await setOff(i, c.id, ["p-median-us", "no-such-model"]);
    expect(bad.status).toBe(422);
    expect(bad.body).toEqual({ error: "Unknown lab: no-such-model." });
    expect((await db.select().from(cohortsTable).where(eq(cohortsTable.id, c.id)))[0]!.modelsOff).toEqual([]);
    await db.update(cohortsTable).set({ touchedAt: new Date(Date.now() - 80 * 86_400_000) }).where(eq(cohortsTable.id, c.id));
    const ok = await setOff(i, c.id, ["p-median-us", "p-median-us", "transport-coal"]);
    expect(ok.status).toBe(200);
    expect(ok.body.modelsOff).toEqual(["p-median-us", "transport-coal"]); // de-duplicated, order kept
    expect(Math.abs((await db.select().from(cohortsTable).where(eq(cohortsTable.id, c.id)))[0]!.touchedAt.getTime() - Date.now())).toBeLessThan(60_000);
  });
});

describe("the auth payload tells the studio which labs are off (spec §4.4)", () => {
  it("GET /auth/user, login and confirm carry labsOff and cohort; a student with no class, an instructor and an admin get [] and null", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i, { name: "Class Z" }); const s = await acct(); const lone = await acct(); const admin = await acct("admin");
    await request(app).post(`/api/join/${c.code}`).set("Cookie", s.cookie).send().expect(200);
    await setOff(i, c.id, ["p-median-us"]);
    const me = await request(app).get("/api/auth/user").set("Cookie", s.cookie);
    expect(me.body.user).toMatchObject({ labsOff: ["p-median-us"], cohort: { id: c.id, name: "Class Z" } });
    const login = await request(app).post("/api/auth/login").send({ email: s.email, password: "correct horse battery" });
    expect(login.body.user).toMatchObject({ labsOff: ["p-median-us"], cohort: { id: c.id, name: "Class Z" } });
    for (const u of [lone, i, admin]) {
      expect((await request(app).get("/api/auth/user").set("Cookie", u.cookie)).body.user).toMatchObject({ labsOff: [], cohort: null });
    }
    expect((await request(app).get("/api/auth/user")).body).toEqual({ user: null });
  });
});
