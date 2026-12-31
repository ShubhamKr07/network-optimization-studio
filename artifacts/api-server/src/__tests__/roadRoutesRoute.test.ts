// RRT-2 — GET /scenarios/:id/road-routes. Real Postgres, real cache and queue rows, deleted by EXACT pair_key (nos_dev is
// shared). The hosted ORS is never called: the injected fetch throws if anything reaches it.
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, roadRouteStateTable, usersTable, scenariosTable, solveJobsTable, roadRouteCacheTable, roadRoutePendingTable } from "@workspace/db";
import { GetRoadRoutesResponse } from "@workspace/api-zod";
import app from "../app.js";
import { setLockedModelsForTests } from "../middlewares/lockedModel.js";
import { setOrsFetchForTests } from "../services/orsClient.js";
import { storeRoad } from "../services/roadCache.js";
import { laneIndex, setRouteCacheBytesForTests } from "../services/roadRouteQueue.js";
import { ROUTE_CACHE_BUDGET_BYTES } from "../services/roadRouteConfig.js";
import { getRouteState } from "../services/roadRouteState.js";
import { pairKey, routeKey } from "../services/roadPairKey.js";
import { superNet } from "./fixtures/superRoadNet.js";
import { registerUser, deleteRoadKeys, lockRoadRouteState } from "./fixtures/roadTest.js";

const env = { k: process.env.ORS_API_KEY, e: process.env.ROAD_ROUTES_ENABLED };
const users: { id: string; cookie: string }[] = [];
const scenarioIds: number[] = [], matrix = new Set<string>(), shapes = new Set<string>(), queued = new Set<string>();
const orsCalls = vi.fn(async () => { throw new Error("ORS must never be called from the road-routes endpoint"); });
const jitter = () => 30 + Math.random() * 10;
const get = (who: number, id: number, q: Record<string, string | number> = {}) =>
  request(app).get(`/api/scenarios/${id}/road-routes`).query(q).set("Cookie", users[who]!.cookie);

/** A call-unique p-median-us network: XW1 -> XC1..XC3, keys known up front. */
function net() {
  const j = jitter();
  const wh = { id: "XW1", lat: j, lng: -100 + j / 100 };
  const cu = [1, 2, 3].map((i) => ({ id: `XC${i}`, lat: j + i / 10, lng: -99 - i / 10 }));
  const keys = cu.map((c) => routeKey(wh, c));                 // shape/pending keys (RT-17)
  const mkeys = cu.map((c) => pairKey(wh, c));                 // Matrix keys
  keys.forEach((k) => { shapes.add(k); queued.add(k); });
  mkeys.forEach((k) => matrix.add(k));
  return { inputs: { addedWarehouses: [wh], addedCustomers: cu }, keys, mkeys, edges: cu.map((c) => ({ fromId: "XW1", toId: c.id, distance: 10 })) };
}
async function scenario(who: number, modelId: string, inputs: object, result: object | null, resultRunId?: number) {
  const [s] = await db.insert(scenariosTable).values({ name: "rrt-2", userId: users[who]!.id, modelId, inputs: inputs as Record<string, unknown>, result: result as never, resultRunId }).returning();
  scenarioIds.push(s!.id);
  return s!.id;
}
async function job(who: number, scenarioId: number, over: { result?: object; inputSnapshot?: object } = {}) {
  const [j] = await db.insert(solveJobsTable).values({ scenarioId, userId: users[who]!.id, status: "succeeded", inputsHash: `rrt2-${Math.random()}`, ...over } as never).returning();
  return j!.id;
}
const road = (edges: object[]) => ({ edges, details: { distanceMethod: "road" } });
const shape = (k: string, polyline: string | null) => db.insert(roadRouteCacheTable).values({ pairKey: k, polyline });

let releaseState: () => Promise<void>;
beforeAll(async () => {
  releaseState = await lockRoadRouteState();
  process.env.ORS_API_KEY = "dummy-not-a-key"; process.env.ROAD_ROUTES_ENABLED = "1"; setLockedModelsForTests([]);
  setOrsFetchForTests(orsCalls as unknown as typeof fetch);
  for (let i = 0; i < 2; i++) users.push(await registerUser());
});
afterEach(() => setRouteCacheBytesForTests(null));
afterAll(async () => {
  await releaseState?.();
  setOrsFetchForTests(null);
  if (env.k === undefined) delete process.env.ORS_API_KEY; else process.env.ORS_API_KEY = env.k;
  if (env.e === undefined) delete process.env.ROAD_ROUTES_ENABLED; else process.env.ROAD_ROUTES_ENABLED = env.e;
  if (queued.size) await db.delete(roadRoutePendingTable).where(inArray(roadRoutePendingTable.pairKey, [...queued]));
  if (shapes.size) await db.delete(roadRouteCacheTable).where(inArray(roadRouteCacheTable.pairKey, [...shapes]));
  await deleteRoadKeys(matrix);
  if (scenarioIds.length) {
    await db.update(scenariosTable).set({ resultRunId: null }).where(inArray(scenariosTable.id, scenarioIds));
    await db.delete(solveJobsTable).where(inArray(solveJobsTable.scenarioId, scenarioIds));
    await db.delete(scenariosTable).where(inArray(scenariosTable.id, scenarioIds));
  }
  await db.delete(usersTable).where(inArray(usersTable.id, users.map((u) => u.id)));
  expect(orsCalls).not.toHaveBeenCalled();
});

const pendingKeys = async (ks: string[]) => (await db.select().from(roadRoutePendingTable).where(inArray(roadRoutePendingTable.pairKey, ks))).map((r) => r.pairKey).sort();

describe("ownership", () => {
  it("404 (never 403) for another user's scenario, a non-integer id, and a jobId that is not this scenario's", async () => {
    const n = net();
    const id = await scenario(0, "p-median-us", n.inputs, road(n.edges));
    const other = await scenario(0, "p-median-us", n.inputs, road(n.edges));
    const foreignJob = await job(0, other, { result: road(n.edges) });
    expect((await get(1, id)).status).toBe(404);
    expect((await get(0, id, { jobId: foreignJob })).status).toBe(404);
    expect((await get(0, id, { jobId: 999999999 })).status).toBe(404);
    expect((await request(app).get("/api/scenarios/abc/road-routes").set("Cookie", users[0]!.cookie)).status).toBe(404);
    const mine = await job(0, id, { result: road(n.edges) });
    expect((await get(1, id, { jobId: mine })).status).toBe(404);
    expect((await get(0, id, { jobId: mine })).status).toBe(200);
    expect((await get(0, id, { fingerprint: "nothex" })).status).toBe(422);
    // L5: the generated Zod bounds jobId (an out-of-range value is 422, not a 500 from the int4 column); an array is not a fingerprint
    for (const q of ["jobId=2147483648", "jobId=0", "jobId=1.5", "fingerprint=0123456789abcdef&fingerprint=0123456789abcdef"])
      expect((await request(app).get(`/api/scenarios/${id}/road-routes?${q}`).set("Cookie", users[0]!.cookie)).status, q).toBe(422);
  });
});

describe("applicability and counts", () => {
  it("a Textbook result is not applicable and queues nothing", async () => {
    const n = net();
    const id = await scenario(0, "p-median-us", n.inputs, { edges: n.edges, details: { distanceMethod: "textbook" } });
    const r = GetRoadRoutesResponse.parse((await get(0, id).expect(200)).body);
    expect(r).toMatchObject({ applicable: false, pending: 0, straight: 0 });
    expect(await pendingKeys(n.keys)).toEqual([]);
  });

  it("1 cached, 1 matrix-unroutable, 1 uncached: counts, the heal queued the uncached lane, and the validator round-trip (CX-T3)", async () => {
    const n = net();
    await storeRoad([{ key: n.mkeys[1]!, miles: null }], new Date("2026-12-01T00:00:00Z"));
    await shape(n.keys[0]!, "_p~iF~ps|U_ulLnnqC_mqNvxq`@");
    const id = await scenario(0, "p-median-us", n.inputs, road(n.edges));
    const first = GetRoadRoutesResponse.parse((await get(0, id).expect(200)).body);
    expect(first).toMatchObject({ applicable: true, enabled: true, disabledReason: null, cached: 1, straight: 1, pending: 1 });
    expect(first.routes).toEqual([{ fromId: "XW1", toId: "XC1", polyline: "_p~iF~ps|U_ulLnnqC_mqNvxq`@" }]);
    expect(await pendingKeys(n.keys)).toEqual([n.keys[2]]);                       // the heal

    const same = GetRoadRoutesResponse.parse((await get(0, id, { fingerprint: first.fingerprint, cached: first.cached }).expect(200)).body);
    expect(same.routes).toBeNull();
    expect(same).toMatchObject({ cached: 1, pending: 1, straight: 1 });

    // another history entry with a DIFFERENT lane set and an EQUAL cached count: a different fingerprint, so routes come back
    const hist = await job(0, id, { result: road(n.edges.slice(0, 2)) });
    const other = GetRoadRoutesResponse.parse((await get(0, id, { jobId: hist, fingerprint: first.fingerprint, cached: first.cached }).expect(200)).body);
    expect(other.cached).toBe(first.cached);
    expect(other.fingerprint).not.toBe(first.fingerprint);
    expect(other.routes).toHaveLength(1);
  });

  it("a result with no plan is not applicable and is not healed (RRT-6b)", async () => {
    const n = net();
    for (const r of [{ solutionStatus: "no_solution" }, { solutionStatus: "infeasible" }, { status: "infeasible" }]) {
      const id = await scenario(0, "p-median-us", n.inputs, { ...road(n.edges), ...r });
      expect(GetRoadRoutesResponse.parse((await get(0, id).expect(200)).body)).toMatchObject({ applicable: false, pending: 0, straight: 0 });
    }
    expect(await pendingKeys(n.keys)).toEqual([]);
    const ok = await scenario(0, "p-median-us", n.inputs, { ...road(n.edges), solutionStatus: "feasible" });   // non-vacuous: a plan IS healed
    expect(GetRoadRoutesResponse.parse((await get(0, ok).expect(200)).body)).toMatchObject({ applicable: true, pending: 3 });
  });

  it("a parked row (attempts = 5) counts as straight and is not re-queued", async () => {
    const n = net();
    await db.insert(roadRoutePendingTable).values({ pairKey: n.keys[0]!, fromLat: 1, fromLng: 1, toLat: 2, toLng: 2, attempts: 5 });
    const id = await scenario(0, "p-median-us", n.inputs, road(n.edges.slice(0, 1)));
    expect(GetRoadRoutesResponse.parse((await get(0, id).expect(200)).body)).toMatchObject({ cached: 0, pending: 0, straight: 1 });
  });

  it("a zero-length lane is neither pending nor straight and is never queued (RT-16)", async () => {
    const n = net();
    const wh = n.inputs.addedWarehouses[0]!;
    const inputs = { ...n.inputs, addedCustomers: [...n.inputs.addedCustomers, { id: "XCZ", lat: wh.lat, lng: wh.lng }] };
    const id = await scenario(0, "p-median-us", inputs, road([...n.edges, { fromId: "XW1", toId: "XCZ", distance: 0 }]));
    expect(GetRoadRoutesResponse.parse((await get(0, id).expect(200)).body)).toMatchObject({ cached: 0, pending: 3, straight: 0 });
    expect(await pendingKeys([...n.keys, routeKey(wh, wh)])).toEqual([...n.keys].sort());
  });

  it("a lane of a vanished entity counts as straight", async () => {
    const n = net();
    const id = await scenario(0, "p-median-us", n.inputs, road([...n.edges.slice(0, 1), { fromId: "XW1", toId: "GONE", distance: 1 }]));
    expect(GetRoadRoutesResponse.parse((await get(0, id).expect(200)).body)).toMatchObject({ pending: 1, straight: 1 });
  });
});

describe("Super (CX-T1, lead decision 1): never stamped, decided from the job's resolved method", () => {
  async function superCase(method: "road" | "textbook") {
    const v = superNet();
    const idx = [...laneIndex("super-model", v).entries()];
    idx.forEach(([, p]) => { matrix.add(pairKey(p.from, p.to)); shapes.add(routeKey(p.from, p.to)); queued.add(routeKey(p.from, p.to)); });
    const edges = idx.map(([, p]) => ({ fromId: p.from.id, toId: p.to.id, leg: p.leg, distance: 5 }));
    const id = await scenario(0, "super-model", v, { edges, details: {} });
    const jobId = await job(0, id, { inputSnapshot: { modelId: "super-model", inputs: v, resolved: { method } } });
    await db.update(scenariosTable).set({ resultRunId: jobId }).where(inArray(scenariosTable.id, [id]));
    const [first] = idx;
    await shape(routeKey(first![1].from, first![1].to), "_p~iF~ps|U");
    return { id, count: edges.length };
  }
  it("resolved road: lanes of both legs resolve, are counted and healed", async () => {
    const { id, count } = await superCase("road");
    const r = GetRoadRoutesResponse.parse((await get(0, id).expect(200)).body);
    expect(r).toMatchObject({ applicable: true, cached: 1, pending: count - 1, straight: 0 });
    expect(r.routes![0]).toMatchObject({ leg: "plant_to_warehouse", polyline: "_p~iF~ps|U" });
  });
  it("resolved textbook: not applicable", async () => {
    const { id } = await superCase("textbook");
    expect((await get(0, id).expect(200)).body).toMatchObject({ applicable: false });
  });
});

describe("switches", () => {
  it("off: enabled false, nothing queued, uncached lanes are straight, cached shapes still answer", async () => {
    const n = net();
    await shape(n.keys[0]!, "_p~iF~ps|U");
    const id = await scenario(0, "p-median-us", n.inputs, road(n.edges));
    process.env.ROAD_ROUTES_ENABLED = "off";
    try {
      const r = GetRoadRoutesResponse.parse((await get(0, id).expect(200)).body);
      expect(r).toMatchObject({ applicable: true, enabled: false, disabledReason: "off", cached: 1, pending: 0, straight: 2 });
      expect(r.routes).toHaveLength(1);
    } finally { process.env.ROAD_ROUTES_ENABLED = "1"; }
    expect(await pendingKeys(n.keys)).toEqual([]);
  });
  it("storage budget full: enabled false and nothing queued", async () => {
    const n = net();
    const id = await scenario(0, "p-median-us", n.inputs, road(n.edges));
    setRouteCacheBytesForTests(ROUTE_CACHE_BUDGET_BYTES + 1);
    expect(GetRoadRoutesResponse.parse((await get(0, id).expect(200)).body)).toMatchObject({ enabled: false, disabledReason: "budget", pending: 0, straight: 3 });
    expect(await pendingKeys(n.keys)).toEqual([]);
  });
});

describe("worker state (RRT-2b)", () => {
  const setState = async (p: { haltReason: string | null; nextAttemptAt: Date | null }) => { await getRouteState(); await db.update(roadRouteStateTable).set(p).where(eq(roadRouteStateTable.id, 1)); };
  async function withPendingLane() {
    const n = net();
    await db.insert(roadRoutePendingTable).values({ pairKey: n.keys[0]!, fromLat: 1, fromLng: 1, toLat: 2, toLng: 2 });
    return scenario(0, "p-median-us", n.inputs, road(n.edges.slice(0, 1)));
  }
  // road_route_state is one shared row; restore it whatever a test did.
  afterEach(() => setState({ haltReason: null, nextAttemptAt: null }));

  it("an auth halt in the future: enabled false, nothing pending (the lane is straight), so the studio stops polling", async () => {
    const id = await withPendingLane();
    await setState({ haltReason: "auth", nextAttemptAt: new Date(Date.now() + 3_600_000) });
    expect(GetRoadRoutesResponse.parse((await get(0, id).expect(200)).body)).toMatchObject({ applicable: true, enabled: false, disabledReason: "auth", pending: 0, straight: 1 });
  });
  it("an expired auth halt is not a halt (the worker probes again): enabled, lane pending", async () => {
    const id = await withPendingLane();
    await setState({ haltReason: "auth", nextAttemptAt: new Date(Date.now() - 1000) });
    expect(GetRoadRoutesResponse.parse((await get(0, id).expect(200)).body)).toMatchObject({ enabled: true, pending: 1, straight: 0 });
  });
  it("a quota pause stays enabled: the lane is still pending and resumes", async () => {
    const id = await withPendingLane();
    await setState({ haltReason: null, nextAttemptAt: new Date(Date.now() + 900_000) });
    expect(GetRoadRoutesResponse.parse((await get(0, id).expect(200)).body)).toMatchObject({ enabled: true, pending: 1, straight: 0 });
  });
});
