// ROAD-3 (e) — the Super-only POST /network/road-distances is gone, and Super fetches through the generic
// POST /scenarios/:id/road-distances (ownership 404, capability gate, the shared cache). The hosted ORS is never called.
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import request from "supertest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { eq, inArray } from "drizzle-orm";
import { db, usersTable, scenariosTable, roadFetchLogTable, roadFetchAttemptTable } from "@workspace/db";
import { RoadDistancesErrorCode } from "@workspace/api-zod";
import app from "../app.js";
import { setLockedModelsForTests } from "../middlewares/lockedModel.js";
import { setOrsFetchForTests } from "../services/orsClient.js";
import { setRoadFetchLockKeyForTests } from "../services/roadFetchGuard.js";
import { enumerateRoadPairs } from "../services/distanceMethod.js";
import { pairKey } from "../services/roadPairKey.js";
import { superNet, legacyBlob, REQUIRED_PAIRS } from "./fixtures/superRoadNet.js";
import { registerUser, orsStub, deleteRoadKeys, countRoadKeys } from "./fixtures/roadTest.js";

const users: { id: string; cookie: string }[] = [];
const scenarioIds: number[] = [];
const touched = new Set<string>();
const stubs: ReturnType<typeof orsStub>[] = [];

beforeAll(async () => {
  setLockedModelsForTests([]); setRoadFetchLockKeyForTests(7_204_303);   // own route lock key: parallel files must not 409 each other
  for (let i = 0; i < 2; i++) users.push(await registerUser());
});
afterEach(async () => {
  setOrsFetchForTests(null); delete process.env.ORS_API_KEY;
  for (const s of stubs.splice(0)) s.served.forEach((k) => touched.add(k));
  await deleteRoadKeys(touched); touched.clear();
});
afterAll(async () => {
  setRoadFetchLockKeyForTests(null);
  const ids = users.map((u) => u.id);
  await db.delete(roadFetchLogTable).where(inArray(roadFetchLogTable.userId, ids));
  await db.delete(roadFetchAttemptTable).where(inArray(roadFetchAttemptTable.userId, ids));
  if (scenarioIds.length) await db.delete(scenariosTable).where(inArray(scenariosTable.id, scenarioIds));
  await db.delete(usersTable).where(inArray(usersTable.id, ids));
});

async function create(inputs: object, who = 0, modelId = "super-model"): Promise<number> {
  const r = await request(app).post("/api/scenarios").set("Cookie", users[who]!.cookie).send({ name: "road-3-route", modelId, inputs }).expect(201);
  scenarioIds.push(r.body.id);
  return r.body.id;
}
const keysOf = (v: object) => enumerateRoadPairs("super-model", v).map((p) => pairKey(p.from, p.to));
const stored = async (id: number) => (await db.select().from(scenariosTable).where(eq(scenariosTable.id, id)))[0]!;

describe("the Super-only endpoint is removed", () => {
  it("POST /scenarios/:id/network/road-distances is 404 for the owner, with and without a key", async () => {
    const id = await create(superNet());
    process.env.ORS_API_KEY = "KEY";
    expect((await request(app).post(`/api/scenarios/${id}/network/road-distances`).set("Cookie", users[0]!.cookie)).status).toBe(404);
  });
  it("no studio file imports useFetchScenarioRoadDistances and no api-server file imports runIfIdle/planBatches/fetchRoadPairs/missingRequiredRoadPairs", () => {
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return f === "node_modules" || f === "generated" || f === "dist" ? [] : statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
    });
    const root = new URL("../../..", import.meta.url).pathname;
    const here = new URL(import.meta.url).pathname;
    const hits = (dir: string, re: RegExp) => walk(join(root, dir)).filter((p) => p !== here && re.test(readFileSync(p, "utf8")));
    expect(hits("studio/src", /import[^;]*\buseFetchScenarioRoadDistances\b[^;]*;/)).toEqual([]);
    expect(hits("api-server/src", /import[^;]*\b(runIfIdle|planBatches|fetchRoadPairs|missingRequiredRoadPairs)\b[^;]*;/)).toEqual([]);
  });
  it("the OpenAPI document has no fetchScenarioRoadDistances and RoadDistancesErrorCode still lists the five codes", () => {
    const yaml = readFileSync(new URL("../../../../lib/api-spec/openapi.yaml", import.meta.url), "utf8");
    expect(yaml).not.toContain("fetchScenarioRoadDistances");
    expect(yaml).not.toContain("/network/road-distances");
    expect(Object.values(RoadDistancesErrorCode).sort()).toEqual(
      ["road_distances_busy", "road_distances_failed", "road_distances_quota", "road_distances_unavailable", "road_distances_unroutable"]);
  });
});

describe("Super through the generic fetch endpoint", () => {
  const fetchRoad = (id: number, who = 0) => request(app).post(`/api/scenarios/${id}/road-distances`).set("Cookie", users[who]!.cookie);
  it("another user's super scenario is 404", async () => {
    expect((await fetchRoad(await create(superNet()), 1)).status).toBe(404);
  });
  it("without a key: 503 road_distances_unavailable; the scenario row is untouched", async () => {
    const id = await create(superNet());
    const before = await stored(id);
    const res = await fetchRoad(id);
    expect([res.status, res.body.error]).toEqual([503, "road_distances_unavailable"]);
    expect(JSON.stringify((await stored(id)).inputs)).toBe(JSON.stringify(before.inputs));
  });
  it("with a key: fills the shared cache for its required pairs, writes no blob and no scenarios row, and readiness clears", async () => {
    const v = superNet();
    const id = await create(v);
    keysOf(v).forEach((k) => touched.add(k));
    const before = await stored(id);
    const stub = orsStub({ answer: () => 42.5 }); stubs.push(stub);
    process.env.ORS_API_KEY = "TEST-KEY"; setOrsFetchForTests(stub.fn);
    const res = await fetchRoad(id).expect(200);
    expect(res.body).toMatchObject({ fetched: 8, remaining: 0, unroutablePairs: [] });
    expect(await countRoadKeys(keysOf(v))).toBe(8);
    const after = await stored(id);
    expect(after.inputs).not.toHaveProperty("roadDistances");
    expect(after.inputsUpdatedAt).toEqual(before.inputsUpdatedAt);
    expect((await request(app).get(`/api/scenarios/${id}/precheck`).set("Cookie", users[0]!.cookie)).body.errors.filter((e: { road?: boolean }) => e.road)).toEqual([]);
  });
  it("L2: a legacy blob covering every required pair is adopted by the fetch itself: 0 ORS calls, no prior precheck", async () => {
    const v = superNet();
    keysOf(v).forEach((k) => touched.add(k));
    const [row] = await db.insert(scenariosTable).values({ name: "road-r1", userId: users[0]!.id, modelId: "super-model", inputs: { ...v, roadDistances: legacyBlob(v, REQUIRED_PAIRS) } }).returning();
    scenarioIds.push(row!.id);
    const stub = orsStub(); stubs.push(stub);
    process.env.ORS_API_KEY = "TEST-KEY"; setOrsFetchForTests(stub.fn);
    const res = await fetchRoad(row!.id).expect(200);
    expect(res.body).toMatchObject({ fetched: 0, remaining: 0, alreadyCached: 8 });
    expect(stub.fn).not.toHaveBeenCalled();
  });
});
