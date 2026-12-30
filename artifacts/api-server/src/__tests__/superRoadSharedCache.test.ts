// ROAD-3 (a)-(d), (g) — Super on the shared road cache, real Postgres + the real solve.py. Every cache key a test seeds belongs
// to a call-unique network (fixtures/superRoadNet.ts), is deleted by EXACT key, and the hosted ORS is never called.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool, usersTable, scenariosTable, solveJobsTable, resultCacheTable } from "@workspace/db";
import app from "../app.js";
import { setLockedModelsForTests } from "../middlewares/lockedModel.js";
import { storeRoad } from "../services/roadCache.js";
import { pairKey } from "../services/roadPairKey.js";
import { enumerateRoadPairs } from "../services/distanceMethod.js";
import { resolveSolveInput } from "../services/solveInputResolver.js";
import { validRoadPairs } from "../services/superRoad.js";
import { buildPayload } from "../solver/pmedian.js";
import { computeInputsHash, enqueueScenarioSolve } from "../solver/jobRunner.js";
import { superInputsSchema, type SuperInputs } from "../validation/inputs/superInputs.js";
import { noOverlay } from "./fixtures/noOverlay.js";
import { superNet, legacyBlob, LEGACY_AT, REQUIRED_PAIRS, S1_PAIRS } from "./fixtures/superRoadNet.js";
import { registerUser, deleteRoadKeys } from "./fixtures/roadTest.js";

const MODEL = "super-model";
const users: { id: string; cookie: string }[] = [];
const scenarioIds: number[] = [];
const hashes = new Set<string>();
const keys = new Set<string>();

const own = (v: object) => { const ks = enumerateRoadPairs(MODEL, v).map((p) => pairKey(p.from, p.to)); ks.forEach((k) => keys.add(k)); return ks; };
async function scenario(inputs: Record<string, unknown>, who = 0): Promise<number> {
  own(inputs);
  const [row] = await db.insert(scenariosTable).values({ name: "road-3", userId: users[who]!.id, modelId: MODEL, inputs }).returning();   // direct insert: a legacy blob is pre-change data the routes would drop
  scenarioIds.push(row!.id);
  return row!.id;
}
const rowOf = async (id: number) => (await db.select().from(scenariosTable).where(eq(scenariosTable.id, id)))[0]!;
const resolve = async (inputs: object) => { own(inputs); return resolveSolveInput({ modelId: MODEL, inputs }); };
const ref = (ps: { fromId: string; toId: string }[]) => ps.map((p) => `${p.fromId}|${p.toId}`).sort();
const cacheRows = async (ks: string[]) => (await pool.query("select pair_key, miles, fetched_at from road_distance_cache where pair_key = any($1) order by pair_key", [ks])).rows;
const seedAll = async (v: SuperInputs, miles: (i: number) => number | null) => {
  const rows = enumerateRoadPairs(MODEL, v).map((p, i) => ({ key: pairKey(p.from, p.to), miles: miles(i) }));
  rows.forEach((r) => keys.add(r.key));
  await storeRoad(rows, new Date("2026-12-10T09:00:00Z"));
};
async function untilTerminal(id: number, ms = 90_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    const [r] = await db.select().from(solveJobsTable).where(eq(solveJobsTable.id, id));
    if (r!.status === "succeeded" || r!.status === "failed") { hashes.add(r!.inputsHash); return r!; }
  }
  throw new Error(`job ${id} did not finish`);
}
const objective = async (id: number) => ((await rowOf(id)).result as { objective: number }).objective;

beforeAll(async () => { setLockedModelsForTests([]); for (let i = 0; i < 2; i++) users.push(await registerUser()); });
afterAll(async () => {
  await deleteRoadKeys(keys);
  if (scenarioIds.length) {
    await db.delete(solveJobsTable).where(inArray(solveJobsTable.scenarioId, scenarioIds));
    await db.delete(scenariosTable).where(inArray(scenariosTable.id, scenarioIds));
  }
  if (hashes.size) await db.delete(resultCacheTable).where(inArray(resultCacheTable.inputsHash, [...hashes]));
  await db.delete(usersTable).where(inArray(usersTable.id, users.map((u) => u.id)));
});

describe("ROAD-3 (a) lazy adoption of the legacy blob (D-16)", () => {
  it("an empty cache is filled from the blob with its fetchedAt; the row is untouched; a second resolve inserts nothing", async () => {
    const v = superNet();
    const blob = legacyBlob(v, REQUIRED_PAIRS);
    const id = await scenario({ ...v, roadDistances: blob });
    const before = await rowOf(id);
    expect(await cacheRows(own(v))).toHaveLength(0);

    const first = await resolve(before.inputs as object);
    expect(first.resolved!.method).toBe("road");
    expect(first.resolved!.missing).toEqual([]);
    expect(first.resolved!.pairs.map((p) => [`${p.fromId}|${p.toId}`, p.distance]).sort()).toEqual(blob.pairs.map((p) => [`${p.fromId}|${p.toId}`, p.miles]).sort());
    expect(first.resolved!.roadFetchedAt).toBe(LEGACY_AT);

    const rows = await cacheRows(own(v));
    expect(rows).toHaveLength(8);
    expect(rows.every((r) => r.fetched_at.toISOString() === LEGACY_AT)).toBe(true);

    const after = await rowOf(id);
    expect(JSON.stringify(after.inputs)).toBe(JSON.stringify(before.inputs));         // blob byte-identical
    expect(after.inputsUpdatedAt).toEqual(before.inputsUpdatedAt);                     // adoption writes no scenarios row
    expect(after.updatedAt).toEqual(before.updatedAt);

    const second = await resolve(before.inputs as object);
    expect(second.resolved!.digest).toBe(first.resolved!.digest);
    expect(await cacheRows(own(v))).toEqual(rows);                                    // same rows, same fetched_at: nothing inserted or replaced
  });

  it("pairs whose coordinates moved are NOT adopted", async () => {
    const v = superNet();
    const moved = { ...v, roadDistances: legacyBlob(v, REQUIRED_PAIRS), customers: v.customers.map((c) => (c.id === "C1" ? { ...c, lat: c.lat + 0.3 } : c)) };
    const out = await resolve(moved);
    expect(ref(out.resolved!.missing!)).toEqual(["W1|C1", "W3|C1"]);
    expect(out.resolved!.pairs).toHaveLength(6);
    expect(await cacheRows(own(moved))).toHaveLength(6);                              // the moved point's keys were never written
  });
});

describe("ROAD-3 (b) parity with the old readiness count", () => {
  // The goldens are the OLD missingRequiredRoadPairs(v) output for these exact scenarios, recorded before the function was deleted.
  const s1 = (v = superNet()) => ({ ...v, roadDistances: legacyBlob(v, S1_PAIRS) });
  it("5 of 8 required pairs valid -> 3 missing (old: 3); no blob -> all 8 (old: 8)", async () => {
    expect((await resolve(s1())).resolved!.missing).toHaveLength(3);
    expect((await resolve(superNet())).resolved!.missing).toHaveLength(8);
  });
  it("a Super distanceOverrides entry removes its pair from the requirement (old: 2)", async () => {
    const out = await resolve({ ...s1(), distanceOverrides: [{ fromId: "W1", toId: "C3", miles: 1 }] });
    expect(out.resolved!.missing).toHaveLength(2);
    expect(ref(out.resolved!.missing!)).not.toContain("W1|C3");
  });
  it("a moved customer invalidates its legacy pairs (old: 4)", async () => {
    const v = s1();
    expect((await resolve({ ...v, customers: v.customers.map((c) => (c.id === "C1" ? { ...c, lat: c.lat + 0.3 } : c)) })).resolved!.missing).toHaveLength(4);
  });
  it("adding a plant adds only the new plant-to-warehouse pairs (old: 5 = 3 + 2)", async () => {
    const v = s1();
    const base = await resolve(v);
    const more = await resolve({ ...v, plants: [...v.plants, { id: "P3", lat: 45 + Math.random() / 10, lng: -90 - Math.random() / 10 }] });
    expect(more.resolved!.missing).toHaveLength(5);
    expect(ref(more.resolved!.missing!).filter((r) => !ref(base.resolved!.missing!).includes(r))).toEqual(["P3|W1", "P3|W3"]);
  });
});

describe("ROAD-3 (c) payload and a real solve", () => {
  it("buildPayload sends the resolved pairs as roadPairs (miles) and never the blob", async () => {
    const v = superNet();
    const input = await resolve({ ...v, roadDistances: legacyBlob(v, S1_PAIRS) });
    const payload = buildPayload(input) as Record<string, unknown>;
    expect(payload).not.toHaveProperty("roadDistances");
    expect((payload.roadPairs as { fromId: string; toId: string; miles: number }[]).map((p) => [`${p.fromId}|${p.toId}`, p.miles]))
      .toEqual(input.resolved!.pairs.map((p) => [`${p.fromId}|${p.toId}`, p.distance]));
    expect((payload.roadPairs as unknown[]).length).toBe(5);
  });

  it("resolved: null with method road falls back to validRoadPairs: byte-identical to the pre-change payload", () => {
    const v = superNet();
    const withBlob = { ...v, roadDistances: legacyBlob(v, S1_PAIRS) };
    const { roadDistances: _blob, ...rest } = withBlob;
    const legacy = S1_PAIRS.map((p, i) => ({ fromId: p.split("|")[0], toId: p.split("|")[1], miles: 10 + i }));
    expect(validRoadPairs(withBlob)).toEqual(legacy);
    expect(JSON.stringify(buildPayload(noOverlay({ modelId: MODEL, inputs: withBlob })))).toBe(JSON.stringify({ modelType: "super_model", ...rest, roadPairs: legacy }));
  });

  it("a real solve.py run uses the road numbers: differs from Haversine, equals an explicit-override run", async () => {
    const v = superNet();
    await seedAll(v, (i) => 400 + i * 37);
    const roadId = await scenario(v);
    const havId = await scenario({ ...v, distanceMethod: "haversine" });
    const roadRows = await cacheRows(own(v));
    expect(roadRows).toHaveLength(8);
    const overrides = enumerateRoadPairs(MODEL, v).map((p, i) => ({ fromId: p.from.id, toId: p.to.id, miles: 400 + i * 37 }));
    const ovId = await scenario({ ...v, distanceMethod: "haversine", distanceOverrides: overrides });
    const objectives: number[] = [];
    for (const id of [roadId, havId, ovId]) {
      const out = await enqueueScenarioSolve(id, users[0]!.id);
      expect(out.kind).toBe("queued");
      expect((await untilTerminal((out as { jobId: number }).jobId)).status).toBe("succeeded");
      objectives.push(await objective(id));
    }
    expect(objectives[0]).toBeGreaterThan(0);
    expect(objectives[0]).not.toBe(objectives[1]);
    expect(objectives[0]).toBe(objectives[2]);
  }, 180_000);
});

describe("ROAD-3 (d) precheck, unroutable, and the D-18 write for Super's own shape", () => {
  it("missing blocks with the completeness message; the readiness panel (GET precheck) and the solve error agree", async () => {
    const v = superNet();
    const created = await request(app).post("/api/scenarios").set("Cookie", users[1]!.cookie).send({ name: "road-3-d", modelId: MODEL, inputs: v }).expect(201);
    scenarioIds.push(created.body.id);
    own(v);
    const pre = await request(app).get(`/api/scenarios/${created.body.id}/precheck`).set("Cookie", users[1]!.cookie).expect(200);
    const solve = await request(app).post(`/api/scenarios/${created.body.id}/solve`).set("Cookie", users[1]!.cookie);
    expect(solve.status).toBe(422);
    const msg = "Road distances are missing for 8 pairs. Fetch road distances first.";
    expect(pre.body.errors).toContainEqual({ code: "completeness", road: true, message: msg });
    expect(solve.body.errors).toEqual(pre.body.errors);
  });

  it("an unroutable cached pair blocks; one PATCHed distanceOverrides row {fromId,toId,miles} unblocks it and the solve succeeds", async () => {
    const v = superNet();
    await seedAll(v, (i) => (i === 0 ? null : 300 + i));
    const [first] = enumerateRoadPairs(MODEL, v);
    const target = { fromId: first!.from.id, toId: first!.to.id };
    const created = await request(app).post("/api/scenarios").set("Cookie", users[1]!.cookie).send({ name: "road-3-d2", modelId: MODEL, inputs: v }).expect(201);
    const id = created.body.id as number;
    scenarioIds.push(id);

    const blocked = await request(app).post(`/api/scenarios/${id}/solve`).set("Cookie", users[1]!.cookie);
    expect(blocked.status).toBe(422);
    expect(blocked.body.errors.filter((e: { road?: boolean }) => e.road).map((e: { message: string }) => e.message)).toEqual([
      `No road route exists for 1 pairs (${target.fromId} to ${target.toId}). Enter a distance for each below, or choose another method.`,
    ]);

    const row = { ...target, miles: 12.5 };
    const patch = await request(app).patch(`/api/scenarios/${id}`).set("Cookie", users[1]!.cookie).send({ inputs: { ...created.body.inputs, distanceOverrides: [row] } });
    expect(patch.status, JSON.stringify(patch.body).slice(0, 300)).toBe(200);
    const stored = superInputsSchema.parse((await rowOf(id)).inputs);
    expect(stored.distanceOverrides).toEqual([row]);                                  // validateInputsForModel ran; exactly Super's live shape

    const resolved = await resolveSolveInput({ modelId: MODEL, inputs: stored });
    expect(resolved.resolved!.unroutable).toEqual([]);
    const payload = buildPayload(resolved) as { distanceOverrides: unknown[]; roadPairs: { fromId: string; toId: string }[] };
    expect(payload.distanceOverrides).toEqual([row]);                                 // the override channel carries it
    expect(payload.roadPairs.some((p) => p.fromId === target.fromId && p.toId === target.toId)).toBe(false);

    expect((await request(app).get(`/api/scenarios/${id}/precheck`).set("Cookie", users[1]!.cookie)).body.errors.filter((e: { road?: boolean }) => e.road)).toEqual([]);
    const ok = await request(app).post(`/api/scenarios/${id}/solve`).set("Cookie", users[1]!.cookie);
    expect(ok.status).toBe(202);
    expect((await untilTerminal(ok.body.jobId)).status).toBe("succeeded");
  }, 180_000);

  it("RRT-4: GET precheck returns roadUnroutable for cached-null required pairs (Road only), and drops a pair once overridden", async () => {
    const v = superNet();
    await seedAll(v, (i) => (i === 0 ? null : 300 + i));
    const [first] = enumerateRoadPairs(MODEL, v);
    const target = { fromId: first!.from.id, toId: first!.to.id, ...(first!.leg ? { leg: first!.leg } : {}) };
    const created = await request(app).post("/api/scenarios").set("Cookie", users[1]!.cookie).send({ name: "rrt-4", modelId: MODEL, inputs: v }).expect(201);
    const id = created.body.id as number;
    scenarioIds.push(id);
    const pre = () => request(app).get(`/api/scenarios/${id}/precheck`).set("Cookie", users[1]!.cookie).expect(200);

    expect((await pre()).body.roadUnroutable).toEqual([target]);
    await request(app).get(`/api/scenarios/${id}/precheck`).expect(401);
    await request(app).patch(`/api/scenarios/${id}`).set("Cookie", users[1]!.cookie).send({ inputs: { ...created.body.inputs, distanceOverrides: [{ fromId: target.fromId, toId: target.toId, miles: 12.5 }] } }).expect(200);
    expect((await pre()).body.roadUnroutable).toEqual([]);
    const other = await request(app).get(`/api/scenarios/${id}/precheck`).set("Cookie", users[0]!.cookie);
    expect(other.status).toBe(404);                                                    // not the owner: never 403

    const hav = await request(app).post("/api/scenarios").set("Cookie", users[1]!.cookie).send({ name: "rrt-4-h", modelId: MODEL, inputs: { ...v, distanceMethod: "haversine" } }).expect(201);
    scenarioIds.push(hav.body.id);
    expect((await request(app).get(`/api/scenarios/${hav.body.id}/precheck`).set("Cookie", users[1]!.cookie).expect(200)).body).not.toHaveProperty("roadUnroutable");
  });
});

describe("ROAD-3 (g) results solved before the change", () => {
  it("are not stale (inputs untouched) and their next identical solve hashes differently (overlay digest)", async () => {
    const v = superNet();
    const id = await scenario({ ...v, roadDistances: legacyBlob(v, REQUIRED_PAIRS) });
    await db.update(scenariosTable).set({ result: { status: "optimal", objective: 1 }, solvedAt: new Date(Date.now() + 60_000) }).where(eq(scenariosTable.id, id));
    const got = await request(app).get(`/api/scenarios/${id}`).set("Cookie", users[0]!.cookie).expect(200);
    expect(got.body.stale).toBe(false);
    const inputs = (await rowOf(id)).inputs as object;
    const old = computeInputsHash(noOverlay({ modelId: MODEL, inputs } as never));
    const now = computeInputsHash(await resolve(inputs));
    expect(now).not.toBe(old);
  });
});
