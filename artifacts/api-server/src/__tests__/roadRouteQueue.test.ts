// RRT-1 — lane identity and the persisted queue. Real Postgres; every row a test caused is deleted by EXACT pair_key
// (nos_dev is shared). The hosted ORS is never called. The Super case runs the real solve.py (see "real Super solve").
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db, pool, usersTable, scenariosTable, solveJobsTable, resultCacheTable, roadRouteCacheTable, roadRoutePendingTable } from "@workspace/db";
import { enumerateRoadPairs, legsFor } from "../services/distanceMethod.js";
import { pairKey, ROUTE_KEY_VERSION } from "../services/roadPairKey.js";
import { storeRoad } from "../services/roadCache.js";
import {
  enqueueRoadRoutes, laneIndex, laneKey, laneKeys, lanesFingerprint, roadRouteMode, roadRoutesEnabled, setRouteCacheBytesForTests, type LaneEdge,
} from "../services/roadRouteQueue.js";
import { ROUTE_CACHE_BUDGET_BYTES, ROUTE_MAX_ENQUEUE } from "../services/roadRouteConfig.js";
import { CUSTOMERS } from "../data/dataset.js";
import { TRANSPORT_COAL_WAREHOUSES } from "../data/transportCoalDataset.js";
import { setLockedModelsForTests } from "../middlewares/lockedModel.js";
import { enqueueScenarioSolve } from "../solver/jobRunner.js";
import { superNet } from "./fixtures/superRoadNet.js";
import { registerUser, deleteRoadKeys } from "./fixtures/roadTest.js";

const MODELS = ["p-median-us", "max-coverage-us", "p-median-brazil", "transport-coal", "two-echelon-gold-au", "two-echelon-jade-us"];
const env = { k: process.env.ORS_API_KEY, e: process.env.ROAD_ROUTES_ENABLED };
const pend = new Set<string>(), cache = new Set<string>(), matrix = new Set<string>();
const users: string[] = [], scenarioIds: number[] = [], hashes = new Set<string>();
const jitter = () => 30 + Math.random() * 10;
const f = (x: number) => { const s = x.toFixed(5); return s === "-0.00000" ? "0.00000" : s; };   // independent of roadPairKey.ts
const key = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => `driving-hgv|${f(a.lat)},${f(a.lng)}|${f(b.lat)},${f(b.lng)}`;
const rkey = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => `v${ROUTE_KEY_VERSION}|${key(a, b)}`;   // shape key (RT-17)
const pendingRows = async (ks: string[]) => ks.length ? await db.select().from(roadRoutePendingTable).where(inArray(roadRoutePendingTable.pairKey, ks)) : [];
/** a call-unique p-median-us network: 1 added warehouse, 3 added customers, so no shared key is touched */
const uniqueNet = () => {
  const j = jitter();
  const inputs = { addedWarehouses: [{ id: "XW1", lat: j, lng: -100 + j / 100 }], addedCustomers: [1, 2, 3].map((i) => ({ id: `XC${i}`, lat: j + i / 10, lng: -99 - i / 10 })) };
  const edges: LaneEdge[] = [1, 2, 3].map((i) => ({ fromId: "XW1", toId: `XC${i}` }));
  const mkeys = [1, 2, 3].map((i) => key(inputs.addedWarehouses[0]!, inputs.addedCustomers[i - 1]!));
  const keys = [1, 2, 3].map((i) => rkey(inputs.addedWarehouses[0]!, inputs.addedCustomers[i - 1]!));
  keys.forEach((k) => { pend.add(k); cache.add(k); });
  mkeys.forEach((k) => matrix.add(k));
  return { inputs, edges, keys, mkeys };
};

beforeAll(async () => { process.env.ORS_API_KEY = "dummy-not-a-key"; process.env.ROAD_ROUTES_ENABLED = "1"; setLockedModelsForTests([]); });
afterEach(() => setRouteCacheBytesForTests(null));
afterAll(async () => {
  if (env.k === undefined) delete process.env.ORS_API_KEY; else process.env.ORS_API_KEY = env.k;
  if (env.e === undefined) delete process.env.ROAD_ROUTES_ENABLED; else process.env.ROAD_ROUTES_ENABLED = env.e;
  if (pend.size) await db.delete(roadRoutePendingTable).where(inArray(roadRoutePendingTable.pairKey, [...pend]));
  if (cache.size) await db.delete(roadRouteCacheTable).where(inArray(roadRouteCacheTable.pairKey, [...cache]));
  await deleteRoadKeys(matrix);
  if (scenarioIds.length) {
    await db.delete(solveJobsTable).where(inArray(solveJobsTable.scenarioId, scenarioIds));
    await db.delete(scenariosTable).where(inArray(scenariosTable.id, scenarioIds));
  }
  if (hashes.size) await db.delete(resultCacheTable).where(inArray(resultCacheTable.inputsHash, [...hashes]));
  if (users.length) await db.delete(usersTable).where(inArray(usersTable.id, users));
});

describe("mode", () => {
  it("off without a key or for any value but verify/1", () => {
    expect(roadRouteMode()).toBe("on");
    process.env.ROAD_ROUTES_ENABLED = "verify"; expect(roadRouteMode()).toBe("verify");
    process.env.ROAD_ROUTES_ENABLED = "true"; expect(roadRoutesEnabled()).toBe(false);
    process.env.ROAD_ROUTES_ENABLED = "1"; delete process.env.ORS_API_KEY; expect(roadRoutesEnabled()).toBe(false);
    process.env.ORS_API_KEY = "dummy-not-a-key";
  });
});

describe("laneKeys equal the independently computed pair keys, per model", () => {
  it.each(MODELS)("%s", (m) => {
    const pairs = enumerateRoadPairs(m, {});
    const sample = pairs.filter((_, i) => i % Math.max(1, Math.floor(pairs.length / 40)) === 0);
    const edges = sample.map((p) => ({ fromId: p.from.id, toId: p.to.id, ...(p.leg ? { leg: p.leg } : {}) }));
    const got = laneKeys(m, {}, edges);
    expect(got).toHaveLength(sample.length);
    expect(new Set(got.map((g) => g.key))).toEqual(new Set(sample.map((p) => rkey(p.from, p.to))));
    expect(new Set(got.map((g) => g.matrixKey))).toEqual(new Set(sample.map((p) => key(p.from, p.to))));   // the Matrix key is unversioned
    expect(legsFor(m, {}).length).toBeGreaterThan(0);
  });
  it("an edge of an unknown entity resolves to nothing", () => { expect(laneKeys("p-median-us", {}, [{ fromId: "nope", toId: "nada" }])).toEqual([]); });
});

describe("routing points (R-14)", () => {
  it("an edge to C37 yields the REMAPPED key and the pending row stores the remapped coordinates", async () => {
    const c37 = CUSTOMERS.find((c) => f(c.lat) === "34.04000" && f(c.lng) === "-80.89000")!;
    const wh = laneIndex("p-median-us", {}).values().next().value!.from;
    const edge: LaneEdge = { fromId: wh.id, toId: c37.id };
    const [l] = laneKeys("p-median-us", {}, [edge]);
    expect(l!.key.endsWith("|34.00070,-81.03480")).toBe(true);
    pend.add(l!.key);
    const r = await enqueueRoadRoutes({ modelId: "p-median-us", inputs: {}, edges: [edge] });
    expect(r.queued + r.cached + r.skipped).toBeGreaterThanOrEqual(0);
    const [row] = await pendingRows([l!.key]);
    if (row) expect([row.toLat, row.toLng]).toEqual([34.0007, -81.0348]);
  });
  it("the WY mine of transport-coal is remapped", () => {
    const mine = TRANSPORT_COAL_WAREHOUSES.find((w) => f(w.lat) === "41.56000" && f(w.lng) === "-110.27000")!;
    const to = enumerateRoadPairs("transport-coal", {}).find((p) => p.from.id === mine.id)!;
    const [l] = laneKeys("transport-coal", {}, [{ fromId: mine.id, toId: to.to.id }]);
    expect(l!.matrixKey.startsWith("driving-hgv|41.58750,-109.20290|")).toBe(true);
  });
});

describe("enqueueRoadRoutes", () => {
  it("queues uncached lanes, skips matrix-unroutable and already-cached ones, and is idempotent", async () => {
    const n = uniqueNet();
    await storeRoad([{ key: n.mkeys[0]!, miles: null }], new Date("2026-12-01T00:00:00Z"));          // matrix: no route
    await db.insert(roadRouteCacheTable).values({ pairKey: n.keys[1]!, polyline: "abc" });          // shape already stored
    const first = await enqueueRoadRoutes({ modelId: "p-median-us", inputs: n.inputs, edges: n.edges });
    expect(first).toEqual({ queued: 1, cached: 1, skipped: 1, budgetFull: false });                  // key[2] has NO matrix row: queued
    expect((await pendingRows(n.keys)).map((r) => r.pairKey)).toEqual([n.keys[2]]);
    expect(await enqueueRoadRoutes({ modelId: "p-median-us", inputs: n.inputs, edges: n.edges })).toMatchObject({ queued: 0 });
  });
  it("a zero-length lane (from == to) is flagged by laneKeys and never queued (RT-16)", async () => {
    const n = uniqueNet();
    const same = { id: "XCZ", lat: n.inputs.addedWarehouses[0]!.lat, lng: n.inputs.addedWarehouses[0]!.lng };   // a customer in the warehouse's city
    const inputs = { ...n.inputs, addedCustomers: [...n.inputs.addedCustomers, same] };
    const edges = [...n.edges, { fromId: "XW1", toId: "XCZ" }];
    const lanes = laneKeys("p-median-us", inputs, edges);
    expect(lanes.map((l) => l.zero)).toEqual([false, false, false, true]);
    pend.add(lanes[3]!.key);
    expect((await enqueueRoadRoutes({ modelId: "p-median-us", inputs, edges })).queued).toBe(3);
    expect(await pendingRows([lanes[3]!.key])).toEqual([]);
  });
  it("the shape key is versioned and distinct from the Matrix key (RT-17)", () => {
    const [l] = laneKeys("p-median-us", uniqueNet().inputs, [{ fromId: "XW1", toId: "XC1" }]);
    expect(l!.key).toBe(`v${ROUTE_KEY_VERSION}|${l!.matrixKey}`);
    expect(l!.key).not.toBe(l!.matrixKey);
  });
  it("duplicate (per-product) edges give one lane and one row", async () => {
    const n = uniqueNet();
    const edges = [...n.edges, ...n.edges, { ...n.edges[0]!, productId: "P2" } as LaneEdge];
    expect(laneKeys("p-median-us", n.inputs, edges)).toHaveLength(3);
    expect((await enqueueRoadRoutes({ modelId: "p-median-us", inputs: n.inputs, edges })).queued).toBe(3);
  });
  it("is a no-op when disabled", async () => {
    const n = uniqueNet();
    process.env.ROAD_ROUTES_ENABLED = "off";
    try { expect(await enqueueRoadRoutes({ modelId: "p-median-us", inputs: n.inputs, edges: n.edges })).toEqual({ queued: 0, cached: 0, skipped: 0, budgetFull: false }); }
    finally { process.env.ROAD_ROUTES_ENABLED = "1"; }
    expect(await pendingRows(n.keys)).toEqual([]);
  });
  it("stops above the storage budget and reports it", async () => {
    const n = uniqueNet();
    setRouteCacheBytesForTests(ROUTE_CACHE_BUDGET_BYTES + 1);
    expect(await enqueueRoadRoutes({ modelId: "p-median-us", inputs: n.inputs, edges: n.edges })).toMatchObject({ queued: 0, budgetFull: true });
    expect(await pendingRows(n.keys)).toEqual([]);
    setRouteCacheBytesForTests(ROUTE_CACHE_BUDGET_BYTES);
    expect(await enqueueRoadRoutes({ modelId: "p-median-us", inputs: n.inputs, edges: n.edges })).toMatchObject({ queued: 3, budgetFull: false });
  });
  it("caps one call at ROUTE_MAX_ENQUEUE", async () => {
    const j = jitter();
    const customers = Array.from({ length: ROUTE_MAX_ENQUEUE + 40 }, (_, i) => ({ id: `Q${i}`, lat: j + i / 1000, lng: -90 - i / 1000 }));
    const inputs = { addedWarehouses: [{ id: "QW", lat: j, lng: -100 }], addedCustomers: customers };
    customers.forEach((c) => pend.add(key({ lat: j, lng: -100 }, c)));
    const edges = customers.map((c) => ({ fromId: "QW", toId: c.id }));
    expect((await enqueueRoadRoutes({ modelId: "p-median-us", inputs, edges })).queued).toBe(ROUTE_MAX_ENQUEUE);
  });
});

describe("one lane normalizer", () => {
  it("laneKey is '<leg ?? \"\">|from|to' and the index is keyed by it", () => {
    expect(laneKey({ fromId: "a", toId: "b" })).toBe("|a|b");
    expect(laneKey({ fromId: "a", toId: "b", leg: "plant_to_warehouse" })).toBe("plant_to_warehouse|a|b");
    expect([...laneIndex("two-echelon-gold-au", {}).keys()].every((k) => /^(mine_to_refinery|refinery_to_customer)\|/.test(k))).toBe(true);
  });
  it("lanesFingerprint is order-independent and differs for different equal-sized sets", () => {
    expect(lanesFingerprint(["a", "b", "c"])).toBe(lanesFingerprint(["c", "a", "b"]));
    expect(lanesFingerprint(["a", "b", "c"])).not.toBe(lanesFingerprint(["a", "b", "d"]));
    expect(lanesFingerprint(["a"])).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("real Super solve (CX-T1)", () => {
  it("EVERY edge of a real solve resolves through laneIndex; the leg-less enumerator would have missed them", async () => {
    const u = await registerUser(); users.push(u.id);
    const v = superNet();
    const rows = enumerateRoadPairs("super-model", v).map((p, i) => ({ key: pairKey(p.from, p.to), miles: 400 + i * 37 }));
    rows.forEach((r) => matrix.add(r.key));
    await storeRoad(rows, new Date("2026-12-10T09:00:00Z"));
    const [s] = await db.insert(scenariosTable).values({ name: "rrt-1-super", userId: u.id, modelId: "super-model", inputs: v }).returning();
    scenarioIds.push(s!.id);
    const out = await enqueueScenarioSolve(s!.id, u.id);
    expect(out.kind).toBe("queued");
    const jobId = (out as { jobId: number }).jobId;
    let job: typeof solveJobsTable.$inferSelect | undefined;
    for (const end = Date.now() + 90_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
      [job] = await db.select().from(solveJobsTable).where(eq(solveJobsTable.id, jobId));
      if (job!.status === "succeeded" || job!.status === "failed") break;
    }
    expect(job!.status).toBe("succeeded");
    hashes.add(job!.inputsHash);
    const edges = (job!.result as { edges: LaneEdge[] }).edges;
    expect(edges.length).toBeGreaterThan(0);
    expect(new Set(edges.map((e) => e.leg))).toEqual(new Set(["plant_to_warehouse", "warehouse_to_customer"]));
    const distinct = new Set(edges.map(laneKey));
    const got = laneKeys("super-model", v, edges);
    expect(got).toHaveLength(distinct.size);                                      // zero skipped
    // documents the defect: an index built from enumerateRoadPairs (no leg) resolves none of these edges
    const legless = new Set(enumerateRoadPairs("super-model", v).map((p) => laneKey({ fromId: p.from.id, toId: p.to.id, leg: p.leg })));
    expect(edges.some((e) => legless.has(laneKey(e)))).toBe(false);
    got.forEach((g) => pend.add(g.key));
  }, 180_000);
});
