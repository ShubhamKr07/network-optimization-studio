// ROAD-2 (d) — Road through the production solve path on real Postgres and a real solve.py. The scenarios are
// `isolatedInputs` (two-echelon-gold-au, base facilities closed, added entities at call-unique coordinates), so every cache key
// a test seeds or deletes is its own: nos_dev is shared, and the cache is immutable.
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { eq, inArray, sql } from "drizzle-orm";
import { db, pool, usersTable, scenariosTable, solveJobsTable, resultCacheTable } from "@workspace/db";
import app from "../app.js";
import { setLockedModelsForTests } from "../middlewares/lockedModel.js";
import { storeRoad } from "../services/roadCache.js";
import { pairKey } from "../services/roadPairKey.js";
import { resolveSolveInput } from "../services/solveInputResolver.js";
import { enumerateRoadPairs } from "../services/distanceMethod.js";
import { computeInputsHash } from "../solver/jobRunner.js";
import { isolatedInputs, requiredRows } from "./fixtures/roadIsolated.js";
import { registerUser, deleteRoadKeys } from "./fixtures/roadTest.js";

// gold, not brazil: the brazil solver applies no base facility status, so its base network cannot be closed for isolation.
const MODEL = "two-echelon-gold-au";
const loc = { city: "Testville", state: "TS" };
const users: { id: string; cookie: string }[] = [];
const scenarioIds: number[] = [];
const hashes = new Set<string>();
const keys = new Set<string>();
const AT = new Date("2026-12-10T09:00:00Z");

const seed = async (rows: { key: string; miles: number | null }[], at = AT) => { rows.forEach((r) => keys.add(r.key)); await deleteRoadKeys(rows.map((r) => r.key)); await storeRoad(rows, at); };
const seedRequired = async (inputs: object, miles?: (i: number) => number | null) => seed(requiredRows(MODEL, inputs, miles));
async function scenario(inputs: Record<string, unknown>, who = 0): Promise<number> {
  const [row] = await db.insert(scenariosTable).values({ name: "road-2", userId: users[who]!.id, modelId: MODEL, inputs }).returning();
  scenarioIds.push(row!.id);
  return row!.id;
}
const jobRow = async (id: number) => (await db.select().from(solveJobsTable).where(eq(solveJobsTable.id, id)))[0]!;
async function untilTerminal(id: number, ms = 60_000) {
  const end = Date.now() + ms;
  for (;;) {
    const r = await jobRow(id);
    if (r.status === "succeeded" || r.status === "failed") { hashes.add(r.inputsHash); return r; }
    if (Date.now() > end) throw new Error(`job ${id} did not finish (status ${r.status})`);
    await new Promise((r2) => setTimeout(r2, 100));
  }
}
const result = async (id: number) => (await db.select().from(scenariosTable).where(eq(scenariosTable.id, id)))[0]!.result as { objective: number; reused?: boolean; details: Record<string, unknown> };

// A brand-new "process": fresh module graph, same database, its own spies on the resolver and the cache lookup.
async function freshProcess() {
  vi.resetModules();
  vi.doMock("../services/distanceMethod.js", async () => {
    const m = await vi.importActual<typeof import("../services/distanceMethod.js")>("../services/distanceMethod.js");
    return { ...m, resolveOverlay: vi.fn(m.resolveOverlay) };
  });
  vi.doMock("../services/roadCache.js", async () => {
    const m = await vi.importActual<typeof import("../services/roadCache.js")>("../services/roadCache.js");
    return { ...m, lookupRoad: vi.fn(m.lookupRoad), lookupRoadPairs: vi.fn(m.lookupRoadPairs) };
  });
  vi.doMock("../solver/pmedian.js", async () => {
    const m = await vi.importActual<typeof import("../solver/pmedian.js")>("../solver/pmedian.js");
    return { ...m, buildPayload: vi.fn(m.buildPayload) };
  });
  const jr = await import("../solver/jobRunner.js");
  const dm = await import("../services/distanceMethod.js");
  const rc = await import("../services/roadCache.js");
  const pm = await import("../solver/pmedian.js");
  const resolver = await import("../services/solveInputResolver.js");
  return { jr, resolveOverlay: vi.mocked(dm.resolveOverlay), lookup: vi.mocked(rc.lookupRoadPairs), buildPayload: vi.mocked(pm.buildPayload), resolver };
}
// Another session's dispatcher can claim a queued row on the shared nos_dev (root CLAUDE.md gotcha): retry the recovery test only.
const CROSS_SESSION_DISPATCHER_RETRY = 3;

beforeAll(async () => { setLockedModelsForTests([]); for (let i = 0; i < 3; i++) users.push(await registerUser()); });
afterAll(async () => {
  vi.doUnmock("../services/distanceMethod.js"); vi.doUnmock("../services/roadCache.js"); vi.doUnmock("../solver/pmedian.js");
  await deleteRoadKeys(keys);
  if (scenarioIds.length) {
    await db.delete(solveJobsTable).where(inArray(solveJobsTable.scenarioId, scenarioIds));
    await db.delete(scenariosTable).where(inArray(scenariosTable.id, scenarioIds));
  }
  if (hashes.size) await db.delete(resultCacheTable).where(inArray(resultCacheTable.inputsHash, [...hashes]));
  await db.delete(usersTable).where(inArray(usersTable.id, users.map((u) => u.id)));
});

// The scenario shared by the first three tests: required = kalgoorlie>xref and xref>xcust; XR2 is an INACTIVE added refinery whose pairs are
// not required, so the cache can grow underneath without touching the solve.
const withClosedRefinery = () => {
  const inputs = isolatedInputs(MODEL);
  const xref = (inputs.addedRefineries as { id: string; lat: number; lng: number }[])[0]!;
  return isolatedInputs(MODEL, { addedRefineries: [xref, { id: "XR2", ...loc, lat: xref.lat + 0.3, lng: xref.lng + 0.3, status: "inactive" }], timeLimitSec: inputs.timeLimitSec });
};
const shared: { inputs: Record<string, unknown>; firstHash: string; objective: number } = { inputs: {}, firstHash: "", objective: 0 };
const closedRows = (inputs: Record<string, unknown>, miles: number | null) =>
  enumerateRoadPairs(MODEL, inputs).filter((p) => p.from.id === "XR2" || p.to.id === "XR2").map((p) => ({ key: pairKey(p.from, p.to), miles }));

describe("ROAD-2 (d) enqueue, run, stamp, cache hit", () => {
  it("enqueue resolves once and stores the overlay in full; the run resolves nothing and stamps road + roadFetchedAt", async () => {
    const P = await freshProcess();
    shared.inputs = withClosedRefinery();
    await seedRequired(shared.inputs, () => 321.5);
    const sid = await scenario(shared.inputs);
    const out = await P.jr.enqueueScenarioSolve(sid, users[0]!.id);
    expect(out.kind).toBe("queued");
    const jobId = (out as { jobId: number }).jobId;
    expect(P.resolveOverlay).toHaveBeenCalledTimes(1);
    expect(P.lookup).toHaveBeenCalledTimes(1);

    const queued = await jobRow(jobId);
    const snap = queued.inputSnapshot as { inputs: object; resolved: { method: string; pairs: { distance: number }[]; digest: string; roadFetchedAt: string } };
    expect(snap.resolved.method).toBe("road");
    expect(snap.resolved.pairs.map((p) => p.distance)).toEqual([321.5, 321.5]);
    expect(snap.resolved.roadFetchedAt).toBe(AT.toISOString());
    shared.firstHash = queued.inputsHash;
    expect(P.jr.computeInputsHash({ modelId: MODEL, inputs: snap.inputs, resolved: snap.resolved } as never)).toBe(shared.firstHash);
    expect(P.jr.computeInputsHash({ modelId: MODEL, inputs: snap.inputs, resolved: { ...snap.resolved, digest: "0".repeat(64) } } as never)).not.toBe(shared.firstHash);

    const done = await untilTerminal(jobId);
    expect(done.status).toBe("succeeded");
    expect(P.resolveOverlay).toHaveBeenCalledTimes(1);
    expect(P.lookup).toHaveBeenCalledTimes(1);
    const r = await result(sid);
    expect(r.details.distanceMethod).toBe("road");
    expect(r.details.roadFetchedAt).toBe(AT.toISOString());
    shared.objective = r.objective;
    expect(r.objective).toBeGreaterThan(0);   // non-vacuous: the equality checks below compare a real number
  }, 120_000);

  it("(c iv) rows added for the closed refinery after the solve change neither digest nor key, so the second identical solve is a cache hit with zero resolver or cache calls inside the run", async () => {
    const P = await freshProcess();
    const sid = await scenario(shared.inputs, 1);                       // another user, equal inputs
    await seed(closedRows(shared.inputs, 55));                            // the cache grows with the closed facility's pairs
    P.jr.setDraining(true);
    const out = await P.jr.enqueueScenarioSolve(sid, users[1]!.id);
    expect(out.kind).toBe("queued");
    const jobId = (out as { jobId: number }).jobId;
    const queued = await jobRow(jobId);
    expect(queued.inputsHash).toBe(shared.firstHash);                     // two users, equal inputs: one key
    const snap = queued.inputSnapshot as { resolved: { pairs: unknown[] } };
    expect(snap.resolved.pairs).toHaveLength(2);                          // the closed refinery's pairs are not in the overlay
    // and a LATER growth, while the job is queued, changes nothing the run reads
    await seed([{ key: pairKey({ lat: 1.5, lng: 2.5 }, { lat: 3.5, lng: 4.5 }), miles: 9 }]);
    P.resolveOverlay.mockClear(); P.lookup.mockClear();
    P.jr.setDraining(false);
    await P.jr.runDispatcherTickOnce();
    const done = await untilTerminal(jobId);
    expect(done.status).toBe("succeeded");
    expect(P.resolveOverlay).not.toHaveBeenCalled();
    expect(P.lookup).not.toHaveBeenCalled();
    const r = await result(sid);
    expect(r.reused).toBe(true);
    expect(r.details.distanceMethod).toBe("road");
    expect(r.objective).toBe(shared.objective);
    const { rows } = await pool.query("select count(*)::int c from result_cache where inputs_hash = $1", [shared.firstHash]);
    expect(rows[0].c).toBe(1);
  }, 120_000);

  it("(c i) a closed refinery cached as unroutable does not block, and the objective equals the solve without it", async () => {
    await seed(closedRows(shared.inputs, null));
    const route = await request(app).post("/api/scenarios").set("Cookie", users[2]!.cookie).send({ name: "road-2-closed", modelId: MODEL, inputs: shared.inputs }).expect(201);
    scenarioIds.push(route.body.id);
    const solve = await request(app).post(`/api/scenarios/${route.body.id}/solve`).set("Cookie", users[2]!.cookie);
    expect(solve.status).toBe(202);
    expect((await untilTerminal(solve.body.jobId)).status).toBe("succeeded");
    expect((await result(route.body.id)).objective).toBe(shared.objective);
  }, 120_000);
});

describe("ROAD-2 (d) recovery, hashing, equivalence, staleness", () => {
  it("recovery in a fresh module graph builds the identical payload with the cache changed underneath", async () => {
    const inputs = isolatedInputs(MODEL);
    await seedRequired(inputs, () => 140);
    const sid = await scenario(inputs);
    const A = await freshProcess();
    const B = await freshProcess();
    const live = JSON.parse(JSON.stringify(A.buildPayload(await A.resolver.resolveSolveInput({ modelId: MODEL, inputs }))));
    A.jr.setDraining(true);
    const out = await A.jr.enqueueScenarioSolve(sid, users[0]!.id);
    expect(out.kind).toBe("queued");
    const jobId = (out as { jobId: number }).jobId;
    await db.update(solveJobsTable).set({ queuedAt: sql`now() - interval '2 days'` }).where(eq(solveJobsTable.id, jobId));
    hashes.add((await jobRow(jobId)).inputsHash);
    await seedRequired(inputs, () => 999);                                // non-vacuous: a re-resolution would now differ
    expect((await B.resolver.resolveSolveInput({ modelId: MODEL, inputs })).resolved!.digest).not.toBe(((await jobRow(jobId)).inputSnapshot as { resolved: { digest: string } }).resolved.digest);
    B.resolveOverlay.mockClear(); B.lookup.mockClear();
    await B.jr.runDispatcherTickOnce();
    const done = await untilTerminal(jobId);
    expect(done.status).toBe("succeeded");
    const mine = B.buildPayload.mock.calls.findIndex(([i]) => i.modelId === MODEL && (i.inputs as { timeLimitSec: number }).timeLimitSec === inputs.timeLimitSec);
    expect(mine).toBeGreaterThanOrEqual(0);
    expect(JSON.parse(JSON.stringify(B.buildPayload.mock.results[mine]!.value))).toEqual(live);
    expect(B.resolveOverlay).not.toHaveBeenCalled();
    expect(B.lookup).not.toHaveBeenCalled();
  }, { timeout: 120_000, retry: CROSS_SESSION_DISPATCHER_RETRY });

  it("Road and Haversine on identical inputs hash differently; the Road objective equals a solve fed the same numbers as explicit overrides", async () => {
    const inputs = isolatedInputs(MODEL);
    await seedRequired(inputs, () => 777.25);
    const road = await resolveSolveInput({ modelId: MODEL, inputs });
    const hav = await resolveSolveInput({ modelId: MODEL, inputs: { ...inputs, distanceMethod: "haversine" } });
    expect(computeInputsHash(road)).not.toBe(computeInputsHash({ ...hav, inputs: road.inputs } as never));

    const viaRoad = await scenario(inputs);
    const viaOverride = await scenario({ ...inputs, distanceMethod: "textbook", distanceOverrides: requiredRows(MODEL, inputs).map((r) => ({ fromId: r.from, toId: r.to, distance: 777.25 })) });
    for (const sid of [viaRoad, viaOverride]) {
      const out = await (await import("../solver/jobRunner.js")).enqueueScenarioSolve(sid, users[0]!.id);
      expect(out.kind).toBe("queued");
      expect((await untilTerminal((out as { jobId: number }).jobId)).status).toBe("succeeded");
    }
    const a = await result(viaRoad), b = await result(viaOverride);
    expect(a.objective).toBe(b.objective);
    expect(a.objective).toBeGreaterThan(0);
    expect(a.details.distanceMethod).toBe("road");
    expect(b.details.distanceMethod).toBe("textbook");
  }, 120_000);

  it("precheck GET and a solve enqueue report the same Road message; PATCHing road makes a solved scenario stale and later cache rows never change `stale`", async () => {
    const u = users[0]!;
    const inputs = isolatedInputs(MODEL, { distanceMethod: "textbook" });
    const created = await request(app).post("/api/scenarios").set("Cookie", u.cookie).send({ name: "road-2-stale", modelId: MODEL, inputs }).expect(201);
    const id = created.body.id as number;
    scenarioIds.push(id);
    const solve = await request(app).post(`/api/scenarios/${id}/solve`).set("Cookie", u.cookie);
    expect(solve.status).toBe(202);
    await untilTerminal(solve.body.jobId);
    expect((await request(app).get(`/api/scenarios/${id}`).set("Cookie", u.cookie)).body.stale).toBe(false);

    const patch = await request(app).patch(`/api/scenarios/${id}`).set("Cookie", u.cookie).send({ inputs: { ...created.body.inputs, distanceMethod: "road" } });
    expect(patch.status).toBe(200);
    expect(patch.body.stale).toBe(true);
    // required pairs are not cached yet: the precheck GET and the solve 422 say the same thing
    const get = await request(app).get(`/api/scenarios/${id}/precheck`).set("Cookie", u.cookie);
    const blocked = await request(app).post(`/api/scenarios/${id}/solve`).set("Cookie", u.cookie);
    expect(blocked.status).toBe(422);
    // the model's own completeness also names the added pairs the overlay can no longer fill; the Road error is the one the studio resolves
    expect(get.body.errors.filter((e: { road?: boolean }) => e.road)).toEqual([{ code: "completeness", road: true, message: "Road distances are missing for 2 pairs. Fetch road distances first." }]);
    expect(blocked.body.errors).toEqual(get.body.errors);

    await seedRequired(patch.body.inputs);                                // the fetch lands: inputs unchanged, so `stale` is unchanged
    expect((await request(app).get(`/api/scenarios/${id}`).set("Cookie", u.cookie)).body.stale).toBe(true);
    expect((await request(app).get(`/api/scenarios/${id}/precheck`).set("Cookie", u.cookie)).body).toEqual({ ok: true, errors: [] });
    const again = await request(app).post(`/api/scenarios/${id}/solve`).set("Cookie", u.cookie);
    expect(again.status).toBe(202);
    await untilTerminal(again.body.jobId);
    expect((await request(app).get(`/api/scenarios/${id}`).set("Cookie", u.cookie)).body.stale).toBe(false);
    await seed(requiredRows(MODEL, patch.body.inputs).map((r) => ({ key: r.key, miles: 1 })));   // immutable: DO NOTHING is the cache's rule, the delete+insert is the TEST's own keys
    expect((await request(app).get(`/api/scenarios/${id}`).set("Cookie", u.cookie)).body.stale).toBe(false);
  }, 120_000);
});
