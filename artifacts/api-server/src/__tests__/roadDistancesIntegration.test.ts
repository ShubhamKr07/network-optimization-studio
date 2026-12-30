// ROAD-1 (e) — the cache is shared across users AND models, on real Postgres with an injected ORS. p-median-us and
// max-coverage-us use the same 26 x 200 coordinates (measured: all 5,200 keys shared), so ONE fetch serves both.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";
import { inArray } from "drizzle-orm";
import { db, pool, usersTable, scenariosTable, roadFetchLogTable } from "@workspace/db";
import app from "../app.js";
import { setRoadFetchLockKeyForTests } from "../services/roadFetchGuard.js";
import { setLockedModelsForTests } from "../middlewares/lockedModel.js";
import { setOrsFetchForTests } from "../services/orsClient.js";
import { distanceModelInputs } from "./fixtures/distanceMethodInputs.js";
import { registerUser, orsStub, deleteRoadKeys, countRoadKeys } from "./fixtures/roadTest.js";

const users: { id: string; cookie: string }[] = [];
const scenarioIds: number[] = [];
const served = new Set<string>();
const stubs: ReturnType<typeof orsStub>[] = [];
const base = { addedWarehouses: [], addedCustomers: [] };
const newScenario = async (u: { cookie: string }, modelId: string, extra: Record<string, unknown> = {}) => {
  const r = await request(app).post("/api/scenarios").set("Cookie", u.cookie).send({ name: "road-1-int", modelId, inputs: distanceModelInputs(modelId, { ...base, ...extra }) }).expect(201);
  scenarioIds.push(r.body.id);
  return r.body.id as number;
};
const run = (u: { cookie: string }, id: number) => request(app).post(`/api/scenarios/${id}/road-distances`).set("Cookie", u.cookie);
const useOrs = () => { const s = orsStub(); stubs.push(s); process.env.ORS_API_KEY = "TEST-KEY"; setOrsFetchForTests(s.fn); return s; };

beforeAll(async () => { setLockedModelsForTests([]); setRoadFetchLockKeyForTests(7_204_201);   // own route lock key: parallel files must not 409 each other
  for (let i = 0; i < 3; i++) users.push(await registerUser()); });
afterAll(async () => {
  setRoadFetchLockKeyForTests(null);
  setOrsFetchForTests(null); delete process.env.ORS_API_KEY;
  for (const s of stubs) s.served.forEach((k) => served.add(k));
  await deleteRoadKeys(served);
  const ids = users.map((u) => u.id);
  await pool.query("delete from road_fetch_log where user_id = any($1)", [ids]);
  await db.delete(scenariosTable).where(inArray(scenariosTable.id, scenarioIds));
  await db.delete(usersTable).where(inArray(usersTable.id, ids));
});

describe("shared cache across users and models", () => {
  it("one fetch for a p-median-us scenario stores its 5,200 base pairs in two requests (the largest is 26 x 134 = 3,484 routes)", async () => {
    const f = useOrs();
    const res = await run(users[0]!, await newScenario(users[0]!, "p-median-us")).expect(200);
    f.served.forEach((k) => served.add(k));
    expect(res.body).toMatchObject({ fetched: 5200, alreadyCached: 0, remaining: 0, unroutable: 0 });
    expect(f.calls.map((c) => c.sources.length * c.destinations.length)).toEqual([3484, 1716]);
    expect(await countRoadKeys([...f.served])).toBe(5200);
  });
  it("a max-coverage-us scenario of ANOTHER user on the same coordinates needs no fetch, and one added customer costs only its own pairs", async () => {
    const f = useOrs();
    const same = await run(users[1]!, await newScenario(users[1]!, "max-coverage-us")).expect(200);
    expect(same.body).toMatchObject({ fetched: 0, alreadyCached: 5200, remaining: 0 });
    expect(f.fn).not.toHaveBeenCalled();
    const idPlus = await newScenario(users[1]!, "max-coverage-us", { addedCustomers: [{ id: "XC1", city: "Testville", state: "TS", lat: 36.2, lng: -94.1, demand: 1000 }] });
    const plus = await run(users[1]!, idPlus).expect(200);
    f.served.forEach((k) => served.add(k));
    expect(plus.body).toMatchObject({ fetched: 26, alreadyCached: 5200, remaining: 0 });
    expect(f.calls).toHaveLength(1);
    expect([f.calls[0]!.sources.length, f.calls[0]!.destinations.length]).toEqual([26, 1]);
  });
  it("two users on one model share all rows", async () => {
    const f = useOrs();
    const res = await run(users[2]!, await newScenario(users[2]!, "p-median-us")).expect(200);
    expect(res.body).toMatchObject({ fetched: 0, alreadyCached: 5200, remaining: 0 });
    expect(f.fn).not.toHaveBeenCalled();
    expect(vi.isMockFunction(f.fn)).toBe(true);
  });
  it("only the user who fetched has a log row (the shared-cache hits cost no quota and write none)", async () => {
    const rows = await db.select().from(roadFetchLogTable).where(inArray(roadFetchLogTable.userId, users.map((u) => u.id)));
    expect(rows.map((r) => [r.userId, r.outcome])).toEqual(expect.arrayContaining([[users[0]!.id, "ok"], [users[1]!.id, "ok"]]));
    expect(rows.filter((r) => r.userId === users[2]!.id)).toHaveLength(0);
  });
});
