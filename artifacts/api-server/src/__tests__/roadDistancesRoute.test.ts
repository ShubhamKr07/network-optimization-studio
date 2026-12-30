// ROAD-1 (c, d, g2) — POST /scenarios/:id/road-distances, real Postgres, injected ORS (the hosted service is never called).
// Fixture model: two-echelon-gold-au (22 base pairs). Every cache row a test caused is deleted by EXACT key.
import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool, usersTable, scenariosTable, roadFetchLogTable, roadFetchAttemptTable } from "@workspace/db";
import { FetchRoadDistancesResponse, ListModelsResponse, RoadDistancesErrorCode } from "@workspace/api-zod";
import app from "../app.js";
import { setRoadFetchLockKeyForTests } from "../services/roadFetchGuard.js";
import { setLockedModelsForTests } from "../middlewares/lockedModel.js";
import { setOrsFetchForTests, ROAD_MAX_PAIRS_PER_FETCH } from "../services/orsClient.js";
import { storeRoad, lookupRoad } from "../services/roadCache.js";
import * as roadCacheModule from "../services/roadCache.js";
import { pairKey } from "../services/roadPairKey.js";
import { requiredRoadPairs, savedOverrideKeys } from "../services/activeNetwork.js";
import { enumerateRoadPairs } from "../services/distanceMethod.js";
import { fetchRoadForScenario } from "../services/roadFetch.js";
import { withRoadFetchLock } from "../services/roadFetchGuard.js";
import { GOLD_MINES, GOLD_REFINERIES, GOLD_CUSTOMERS } from "../data/twoEchelonDataset.js";
import { distanceModelInputs } from "./fixtures/distanceMethodInputs.js";
import { registerUser, orsStub, deleteRoadKeys, countRoadKeys } from "./fixtures/roadTest.js";

const GOLD = "two-echelon-gold-au";
const KEY_ENV = "TEST-ORS-KEY-DO-NOT-LEAK";
const touched = new Set<string>();
const userIds: string[] = [];
const scenarioIds: number[] = [];
const logIds: number[] = [];
let cookie = "", uid = "", other = "";

const gold = (extra: Record<string, unknown> = {}) => distanceModelInputs(GOLD, extra);
const keyOf = (p: { from: { lat: number; lng: number }; to: { lat: number; lng: number } }) => pairKey(p.from, p.to);
const reqd = (inputs: object) => { const c = savedOverrideKeys(inputs); return requiredRoadPairs(GOLD, inputs).filter((p) => !c.has(p.from.id + "|" + p.to.id)); };
const distinct = (ks: string[]) => [...new Set(ks)];
const seed = async (pairs: { from: { lat: number; lng: number }; to: { lat: number; lng: number } }[], miles: number | null = 7.5) => {
  const ks = distinct(pairs.map(keyOf)); ks.forEach((k) => touched.add(k));
  await storeRoad(ks.map((key) => ({ key, miles })));
};
async function create(inputs: object, c = cookie, modelId = GOLD): Promise<number> {
  const r = await request(app).post("/api/scenarios").set("Cookie", c).send({ name: "road-1", modelId, inputs }).expect(201);
  scenarioIds.push(r.body.id);
  return r.body.id;
}
const fetchRoad = (id: number, c = cookie) => request(app).post(`/api/scenarios/${id}/road-distances`).set("Cookie", c);
const logs = async (u = uid) => db.select().from(roadFetchLogTable).where(eq(roadFetchLogTable.userId, u));
const stubs: ReturnType<typeof orsStub>[] = [];   // every pair a stub served is deleted by exact key after the test
const track = (s: ReturnType<typeof orsStub>) => { stubs.push(s); return s; };
const useOrs = (stub: ReturnType<typeof orsStub>) => { track(stub); process.env.ORS_API_KEY = KEY_ENV; setOrsFetchForTests(stub.fn); };
const attemptsCleared = (u = uid) => db.delete(roadFetchAttemptTable).where(eq(roadFetchAttemptTable.userId, u));

beforeAll(() => { setLockedModelsForTests([]); setRoadFetchLockKeyForTests(7_204_202); });   // own route lock key: parallel files must not 409 each other
beforeEach(async () => { const a = await registerUser(), b = await registerUser(); ({ cookie, id: uid } = a); other = b.cookie; userIds.push(a.id, b.id); });
afterEach(async () => {
  setOrsFetchForTests(null); delete process.env.ORS_API_KEY; setLockedModelsForTests([]); vi.restoreAllMocks();
  for (const st of stubs.splice(0)) st.served.forEach((k) => touched.add(k));
  await deleteRoadKeys(touched); touched.clear();
});
afterAll(async () => {
  setRoadFetchLockKeyForTests(null);
  const rows = userIds.length ? await db.select({ id: roadFetchLogTable.id }).from(roadFetchLogTable).where(inArray(roadFetchLogTable.userId, userIds)) : [];
  const ids = [...rows.map((r) => r.id), ...logIds];
  if (ids.length) await pool.query("delete from road_fetch_log where id = any($1)", [ids]);
  if (scenarioIds.length) await db.delete(scenariosTable).where(inArray(scenariosTable.id, scenarioIds));
  await db.delete(usersTable).where(inArray(usersTable.id, userIds));
  setLockedModelsForTests(null as never);
});

describe("access", () => {
  it("401 without a session; another user's scenario and an unknown id are 404 (never 403)", async () => {
    const id = await create(gold());
    expect((await request(app).post(`/api/scenarios/${id}/road-distances`)).status).toBe(401);
    expect((await fetchRoad(id, other)).status).toBe(404);
    expect((await fetchRoad(2_000_000_000)).status).toBe(404);
  });
  it("a locked model is 403 and a model without road support (delivery-teaching-us) is 422", async () => {
    const id = await create(gold());
    setLockedModelsForTests([GOLD]);
    expect((await fetchRoad(id)).status).toBe(403);
    setLockedModelsForTests([]);
    const [d] = await db.insert(scenariosTable).values({ name: "road-1 delivery", userId: uid, modelId: "delivery-teaching-us", inputs: {} }).returning();
    scenarioIds.push(d!.id);
    const r = await fetchRoad(d!.id);
    expect(r.status).toBe(422);
    expect(r.body.error).toContain("does not support road distances");
  });
});

describe("what needs fetching", () => {
  it("every required pair cached => 200 zero counts WITHOUT a key, the lock, the cooldown or a log row", async () => {
    const inputs = gold(), id = await create(inputs);
    await seed(reqd(inputs));
    const f = track(orsStub()); setOrsFetchForTests(f.fn);   // no ORS_API_KEY
    const r = await fetchRoad(id);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ fetched: 0, alreadyCached: reqd(inputs).length, unroutable: 0, remaining: 0, unroutablePairs: [] });
    expect(f.fn).not.toHaveBeenCalled();
    expect(await logs()).toHaveLength(0);
    expect(await db.select().from(roadFetchAttemptTable).where(eq(roadFetchAttemptTable.userId, uid))).toHaveLength(0);
  });
  it("a closed refinery's pairs are not required: with only the ACTIVE pairs cached nothing is fetched", async () => {
    const inputs = gold({ refineryOverrides: [{ id: GOLD_REFINERIES[0]!.id, status: "inactive" }] }), id = await create(inputs);
    await seed(reqd(inputs));
    expect(reqd(inputs).length).toBeLessThan(enumerateRoadPairs(GOLD, inputs).length);
    const f = orsStub(); useOrs(f);
    const r = await fetchRoad(id);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ fetched: 0, remaining: 0 });
    expect(f.fn).not.toHaveBeenCalled();
    expect(await logs()).toHaveLength(0);
  });
  it("pairs covered by a saved non-estimated override are not fetched", async () => {
    const m = GOLD_MINES[0]!, r0 = GOLD_REFINERIES[0]!;
    const inputs = gold({ distanceOverrides: [{ fromId: m.id, toId: r0.id, distance: 123 }] }), id = await create(inputs);
    const covered = enumerateRoadPairs(GOLD, inputs).find((p) => p.from.id === m.id && p.to.id === r0.id)!;
    const f = orsStub(); useOrs(f);
    const r = await fetchRoad(id).expect(200);
    expect(f.served.has(keyOf(covered))).toBe(false);
    expect(await countRoadKeys([keyOf(covered)])).toBe(0);
    expect(r.body.remaining).toBe(0);
  });
});

describe("fetching", () => {
  it("no ORS key and pairs to fetch => 503 road_distances_unavailable, no cache rows, no log row, no cooldown spent", async () => {
    const inputs = gold(), id = await create(inputs);
    const r = await fetchRoad(id);
    expect(r.status).toBe(503);
    expect(r.body.error).toBe("road_distances_unavailable");
    expect(await countRoadKeys(distinct(enumerateRoadPairs(GOLD, inputs).map(keyOf)))).toBe(0);
    expect(await logs()).toHaveLength(0);
    expect(await db.select().from(roadFetchAttemptTable).where(eq(roadFetchAttemptTable.userId, uid))).toHaveLength(0);
  });
  it("stores the pairs, answers the four counts plus unroutablePairs, validates against the generated Zod, logs one ok row, never leaks the key", async () => {
    const inputs = gold(), id = await create(inputs);
    const all = distinct(enumerateRoadPairs(GOLD, inputs).map(keyOf));
    const f = orsStub(); useOrs(f); f.served.forEach((k) => touched.add(k));
    const res = await fetchRoad(id);
    all.forEach((k) => touched.add(k));
    expect(res.status).toBe(200);
    expect(FetchRoadDistancesResponse.parse(res.body)).toEqual({ fetched: all.length, alreadyCached: 0, unroutable: 0, remaining: 0, unroutablePairs: [] });
    expect(JSON.stringify(res.body)).not.toContain(KEY_ENV);
    expect(await countRoadKeys(all)).toBe(all.length);
    const [row] = await logs();
    expect(row).toMatchObject({ requests: f.calls.length, pairs: all.length, unroutable: 0, outcome: "ok" });
    expect(f.fn).toHaveBeenCalledTimes(f.calls.length);
    expect((vi.mocked(f.fn).mock.calls[0]![1]!.headers as Record<string, string>).Authorization).toBe(KEY_ENV);
  });
  it("a null pair is stored with miles null, counted unroutable and listed; a later call lists it again with zero counts and no ORS call", async () => {
    const inputs = gold(), id = await create(inputs);
    const target = reqd(inputs)[0]!, tk = keyOf(target);
    const f = orsStub({ answer: (a, b) => (pairKey(a, b) === tk ? null : 10) }); useOrs(f);
    const res = await fetchRoad(id).expect(200);
    distinct(enumerateRoadPairs(GOLD, inputs).map(keyOf)).forEach((k) => touched.add(k));
    expect(res.body.unroutable).toBe(1);
    expect(res.body.unroutablePairs).toEqual([{ fromId: target.from.id, toId: target.to.id, ...(target.leg ? { leg: target.leg } : {}) }]);
    expect((await lookupRoad([tk])).get(tk)?.miles).toBeNull();
    const [row] = await logs();
    expect(row).toMatchObject({ unroutable: 1, outcome: "ok" });
    expect(row!.pairs).toBe(res.body.fetched);
    await attemptsCleared();
    vi.mocked(f.fn).mockClear();
    const again = await fetchRoad(id).expect(200);
    expect(again.body).toMatchObject({ fetched: 0, unroutable: 0, remaining: 0, alreadyCached: reqd(inputs).length });
    expect(again.body.unroutablePairs).toHaveLength(1);
    expect(await logs()).toHaveLength(1);   // the nothing-to-fetch call wrote no row
  });
  it("unroutablePairs omits a pair covered by an entered override and a pair of a closed facility (R-9)", async () => {
    const m = GOLD_MINES[0]!, r0 = GOLD_REFINERIES[0]!, r1 = GOLD_REFINERIES[1]!;
    const inputs = gold({ refineryOverrides: [{ id: r1.id, status: "inactive" }], distanceOverrides: [{ fromId: m.id, toId: r0.id, distance: 50 }] });
    const id = await create(inputs);
    const all = enumerateRoadPairs(GOLD, inputs);
    const nullKeys = [all.find((p) => p.from.id === m.id && p.to.id === r0.id)!, all.find((p) => p.from.id === m.id && p.to.id === r1.id)!];
    await seed(reqd(inputs));
    await seed(nullKeys, null);   // r0 pair cached null but overridden; r1 pair null but closed
    const res = await fetchRoad(id).expect(200);
    expect(res.body.unroutablePairs).toEqual([]);
  });
  it("blocking pairs are fetched FIRST, then the rest of the matrix (a closed refinery's pairs), and all of it ends up cached", async () => {
    const r0 = GOLD_REFINERIES[0]!.id;
    const inputs = gold({ refineryOverrides: [{ id: r0, status: "inactive" }] }), id = await create(inputs);
    const all = enumerateRoadPairs(GOLD, inputs);
    const blockingPairs = reqd(inputs).filter((p) => p.to.id === "xcust");
    await seed(reqd(inputs).filter((p) => p.to.id !== "xcust"));   // only xcust's pairs are blocking
    const f = orsStub(); useOrs(f);
    const res = await fetchRoad(id).expect(200);
    distinct(all.map(keyOf)).forEach((k) => touched.add(k));
    expect(f.calls.length).toBeGreaterThan(1);
    const r0Pt = all.find((p) => p.from.id === r0)!.from;
    const involvesR0 = (b: (typeof f.calls)[number]) => b.locations.some(([lng, lat]) => lng === r0Pt.lng && lat === r0Pt.lat);
    expect(involvesR0(f.calls[0]!)).toBe(false);                    // the first request is the blocking batch
    expect(f.calls[0]!.destinations).toHaveLength(1);
    expect(f.calls.slice(1).some(involvesR0)).toBe(true);           // closed-facility pairs follow
    expect(res.body.remaining).toBe(0);
    expect(res.body.alreadyCached).toBe(reqd(inputs).length - blockingPairs.length);
    expect(await countRoadKeys(distinct(all.map(keyOf)))).toBe(distinct(all.map(keyOf)).length);
  });
  it("a default p-median-brazil fetch stores all 625 base pairs", async () => {
    const inputs = distanceModelInputs("p-median-brazil", { addedWarehouses: [], addedCustomers: [] });
    const id = await create(inputs, cookie, "p-median-brazil");
    const f = orsStub(); useOrs(f);
    const res = await fetchRoad(id).expect(200);
    f.served.forEach((k) => touched.add(k));
    expect(res.body).toMatchObject({ fetched: 625, remaining: 0, unroutable: 0, alreadyCached: 0 });
    expect(await countRoadKeys([...f.served])).toBe(625);
    expect(f.calls).toHaveLength(1);   // 25 x 25 is one batch
  });
});

describe("guards and failures", () => {
  it("a second call by the same user within 30 s that needs a fetch is 429 with Retry-After, 'Wait N seconds', and a cooldown log row", async () => {
    const a = gold(), b = gold({ addedCustomers: [{ id: "xcust2", city: "T", state: "TS", lat: -26.1, lng: 152.1, demand: 5 }] });
    const idA = await create(a), idB = await create(b);
    const f = orsStub(); useOrs(f);
    await fetchRoad(idA).expect(200);
    distinct(enumerateRoadPairs(GOLD, b).map(keyOf)).forEach((k) => touched.add(k));
    const calls = f.calls.length;
    const r = await fetchRoad(idB);
    expect(r.status).toBe(429);
    expect(r.body.error).toBe("road_distances_quota");
    expect(r.body.message).toMatch(/Wait \d+ seconds?/);
    const wait = Number(r.headers["retry-after"]);
    expect(wait).toBeGreaterThanOrEqual(1);
    expect(wait).toBeLessThanOrEqual(30);
    expect(f.calls.length).toBe(calls);
    const rows = await logs();
    expect(rows.map((x) => x.outcome).sort()).toEqual(["cooldown", "ok"]);
    expect(rows.find((x) => x.outcome === "cooldown")).toMatchObject({ requests: 0, pairs: 0, unroutable: 0 });
  });
  it("ORS failing on the FIRST batch answers the typed error and stores nothing; 429 and 403 map to quota; each logs one row", async () => {
    const inputs = gold(), id = await create(inputs), all = distinct(enumerateRoadPairs(GOLD, inputs).map(keyOf));
    const cases: [number, number, string, string][] = [[500, 502, "road_distances_failed", "failed"], [429, 429, "road_distances_quota", "quota"], [403, 429, "road_distances_quota", "quota"]];
    for (const [orsStatus, http, code, outcome] of cases) {
      await attemptsCleared();
      const f = orsStub({ status: orsStatus }); useOrs(f);
      const r = await fetchRoad(id);
      expect([r.status, r.body.error]).toEqual([http, code]);
      expect(JSON.stringify(r.body)).not.toContain(KEY_ENV);
      expect(await countRoadKeys(all)).toBe(0);
      const rows = await logs();
      expect(rows.at(-1)).toMatchObject({ outcome, requests: 1, pairs: 0, unroutable: 0 });
    }
    expect(await logs()).toHaveLength(3);
  });
  it("a failing log insert does not change the response", async () => {
    const inputs = gold(), id = await create(inputs);
    const f = orsStub(); useOrs(f);
    const real = db.insert.bind(db);
    vi.spyOn(db, "insert").mockImplementation(((t: unknown) => { if (t === roadFetchLogTable) throw new Error("log table dropped"); return real(t as never); }) as never);
    const r = await fetchRoad(id);
    distinct(enumerateRoadPairs(GOLD, inputs).map(keyOf)).forEach((k) => touched.add(k));
    expect(r.status).toBe(200);
    expect(r.body.remaining).toBe(0);
    vi.restoreAllMocks();
    expect(await logs()).toHaveLength(0);
  });
  it("deleting the user sets the log row's user_id to NULL and keeps the row", async () => {
    const inputs = gold(), id = await create(inputs);
    const f = orsStub(); useOrs(f);
    await fetchRoad(id).expect(200);
    distinct(enumerateRoadPairs(GOLD, inputs).map(keyOf)).forEach((k) => touched.add(k));
    const [row] = await logs();
    logIds.push(row!.id);
    await db.delete(scenariosTable).where(eq(scenariosTable.id, id));
    await db.delete(usersTable).where(eq(usersTable.id, uid));
    const [kept] = await db.select().from(roadFetchLogTable).where(eq(roadFetchLogTable.id, row!.id));
    expect(kept).toMatchObject({ userId: null, outcome: "ok" });
  });
});

describe("work cap, deadline and busy (service level; the production lock key is never taken)", () => {
  const LOCK = 7_400_000 + Math.floor(Math.random() * 90_000);
  beforeEach(() => setRoadFetchLockKeyForTests(LOCK));   // the service reads the module key; the file-level key comes back after each test
  afterEach(() => setRoadFetchLockKeyForTests(7_204_202));
  it("exactly the cap is fetched, blocking first; remaining counts the blocking pairs left; the log says partial", async () => {
    const inputs = gold();
    const f = orsStub(); useOrs(f);
    const res = await fetchRoadForScenario({ userId: uid, modelId: GOLD, inputs, maxPairs: 10 });
    f.served.forEach((k) => touched.add(k));
    const need = distinct(reqd(inputs).map(keyOf)).length;
    expect(res).toMatchObject({ fetched: 10, remaining: need - 10, unroutable: 0, alreadyCached: 0 });
    expect(f.served.size).toBe(10);
    expect(await logs()).toMatchObject([{ outcome: "partial", pairs: 10 }]);
    expect(ROAD_MAX_PAIRS_PER_FETCH).toBe(6000);
  });
  it("a deadline mid-way answers with remaining > 0 and keeps what was stored (partial); nothing stored is the typed error", async () => {
    const inputs = gold();
    const f = orsStub({ hang: (n) => n === 2 }); useOrs(f);
    const res = await fetchRoadForScenario({ userId: uid, modelId: GOLD, inputs, deadlineMs: 150 });
    f.served.forEach((k) => touched.add(k));
    expect(res.fetched).toBeGreaterThan(0);
    expect(res.remaining).toBeGreaterThan(0);
    expect(f.calls).toHaveLength(2);
    expect(await countRoadKeys([...f.served])).toBe(f.served.size);
    expect(await logs()).toMatchObject([{ outcome: "partial", requests: 2 }]);
    await attemptsCleared();
    const g = orsStub({ hang: () => true }); useOrs(g);
    await expect(fetchRoadForScenario({ userId: uid, modelId: GOLD, inputs: gold({ addedCustomers: [{ id: "q", city: "T", state: "TS", lat: -26, lng: 150, demand: 1 }] }), deadlineMs: 100 }))
      .rejects.toMatchObject({ code: "road_distances_failed" });
  });
  it("a concurrent fetch while another session holds the lock is road_distances_busy (409) and logs a busy row", async () => {
    const inputs = gold();
    const f = orsStub(); useOrs(f);
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    let entered!: () => void;
    const inside = new Promise<void>((r) => { entered = r; });
    const holder = withRoadFetchLock(async () => { entered(); await held; }, LOCK);
    await inside;
    await expect(fetchRoadForScenario({ userId: uid, modelId: GOLD, inputs })).rejects.toMatchObject({ code: "road_distances_busy" });
    release(); await holder;
    expect(f.fn).not.toHaveBeenCalled();
    expect(await logs()).toMatchObject([{ outcome: "busy", requests: 0 }]);
    expect(GOLD_CUSTOMERS.length).toBeGreaterThan(0);
  });
  it("L1: an unexpected (non-RoadDistancesError) failure after ORS was called still writes a failed log row with the requests sent", async () => {
    const f = orsStub(); useOrs(f);
    const boom = vi.spyOn(roadCacheModule, "storeRoad").mockRejectedValueOnce(new Error("db down"));
    await expect(fetchRoadForScenario({ userId: uid, modelId: GOLD, inputs: gold() })).rejects.toThrow("db down");
    boom.mockRestore();
    f.served.forEach((k) => touched.add(k));
    expect(await logs()).toMatchObject([{ outcome: "failed", requests: 1 }]);
  });
});

describe("L3: a non-integer scenario id is 404", () => {
  it("POST /scenarios/abc/road-distances and /1.5/ are 404", async () => {
    for (const id of ["abc", "1.5"]) expect((await fetchRoad(id as unknown as number)).status).toBe(404);
  });
});

describe("contract", () => {
  it("supportsRoadDistances is true on exactly the seven models and false on delivery-teaching-us", async () => {
    const r = await request(app).get("/api/models").set("Cookie", cookie).expect(200);
    const models = ListModelsResponse.parse(r.body);
    const on = models.filter((m) => m.capabilities.supportsRoadDistances).map((m) => m.id).sort();
    expect(on).toEqual(["max-coverage-us", "p-median-brazil", "p-median-us", "super-model", "transport-coal", "two-echelon-gold-au", "two-echelon-jade-us"]);
    expect(models.find((m) => m.id === "delivery-teaching-us")!.capabilities.supportsRoadDistances).toBeFalsy();
    for (const m of models) expect(m.capabilities.distanceMethods ?? []).not.toContain("road");   // RS-8: distanceMethods is never widened
  });
  it("the closed RoadDistancesErrorCode set still has exactly its five values", () => {
    expect(Object.values(RoadDistancesErrorCode).sort()).toEqual(["road_distances_busy", "road_distances_failed", "road_distances_quota", "road_distances_unavailable", "road_distances_unroutable"]);
  });
});
