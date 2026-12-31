// RRT-1 — the post-publish hook through the REAL enqueueScenarioSolve/runJob path and the real solve.py on a call-unique
// Super network. Pending/matrix rows are deleted by exact key; the hosted ORS is never called.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db, usersTable, scenariosTable, solveJobsTable, resultCacheTable, roadRoutePendingTable } from "@workspace/db";
import { setLockedModelsForTests } from "../middlewares/lockedModel.js";
import { enqueueScenarioSolve, enqueueRoutesForPublished } from "../solver/jobRunner.js";
import * as queue from "../services/roadRouteQueue.js";
import { enumerateRoadPairs } from "../services/distanceMethod.js";
import { pairKey, routeKey } from "../services/roadPairKey.js";
import { storeRoad } from "../services/roadCache.js";
import { superNet } from "./fixtures/superRoadNet.js";
import { registerUser, deleteRoadKeys } from "./fixtures/roadTest.js";

const MODEL = "super-model";
const env = { k: process.env.ORS_API_KEY, e: process.env.ROAD_ROUTES_ENABLED };
const users: string[] = [], scenarioIds: number[] = [], hashes = new Set<string>(), matrix = new Set<string>(), lanes = new Set<string>();
let uid = "";
const pending = async (ks: string[]) => (await db.select().from(roadRoutePendingTable).where(inArray(roadRoutePendingTable.pairKey, ks))).map((r) => r.pairKey).sort();
async function net(over: Record<string, unknown> = {}) {
  const v = superNet(over);
  const rows = enumerateRoadPairs(MODEL, v).map((p, i) => ({ key: pairKey(p.from, p.to), miles: 400 + i * 37 }));
  rows.forEach((r) => matrix.add(r.key));
  const keys = enumerateRoadPairs(MODEL, v).map((p) => routeKey(p.from, p.to));
  keys.forEach((k) => lanes.add(k));
  await storeRoad(rows, new Date("2026-12-10T09:00:00Z"));
  return { v, keys: keys.sort() };
}
async function scenario(inputs: object) {
  const [s] = await db.insert(scenariosTable).values({ name: "rrt-1-hook", userId: uid, modelId: MODEL, inputs: inputs as Record<string, unknown> }).returning();
  scenarioIds.push(s!.id);
  return s!.id;
}
async function solve(id: number, between?: () => Promise<void>) {
  const out = await enqueueScenarioSolve(id, uid);
  expect(out.kind).toBe("queued");
  const jobId = (out as { jobId: number }).jobId;
  await between?.();
  for (const end = Date.now() + 90_000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
    const [j] = await db.select().from(solveJobsTable).where(eq(solveJobsTable.id, jobId));
    if (j!.status === "succeeded" || j!.status === "failed") { hashes.add(j!.inputsHash); return j!; }
  }
  throw new Error("job did not finish");
}

beforeAll(async () => {
  process.env.ORS_API_KEY = "dummy-not-a-key"; process.env.ROAD_ROUTES_ENABLED = "1";
  setLockedModelsForTests([]); uid = (await registerUser()).id; users.push(uid);
});
afterAll(async () => {
  if (env.k === undefined) delete process.env.ORS_API_KEY; else process.env.ORS_API_KEY = env.k;
  if (env.e === undefined) delete process.env.ROAD_ROUTES_ENABLED; else process.env.ROAD_ROUTES_ENABLED = env.e;
  if (lanes.size) await db.delete(roadRoutePendingTable).where(inArray(roadRoutePendingTable.pairKey, [...lanes]));
  await deleteRoadKeys(matrix);
  if (scenarioIds.length) {
    await db.delete(solveJobsTable).where(inArray(solveJobsTable.scenarioId, scenarioIds));
    await db.delete(scenariosTable).where(inArray(scenariosTable.id, scenarioIds));
  }
  if (hashes.size) await db.delete(resultCacheTable).where(inArray(resultCacheTable.inputsHash, [...hashes]));
  if (users.length) await db.delete(usersTable).where(inArray(usersTable.id, users));
});

describe("post-publish enqueue", () => {
  it("a Road solve that publishes leaves pending rows for its lanes; a cache-hit republish still enqueues", async () => {
    const { v, keys } = await net();
    const j = await solve(await scenario(v));
    expect(j.status).toBe("succeeded");
    const lanesOfResult = queue.laneKeys(MODEL, v, (j.result as { edges: queue.LaneEdge[] }).edges).map((l) => l.key);
    expect(lanesOfResult.length).toBeGreaterThan(0);
    expect(await pending(keys)).toEqual([...new Set(lanesOfResult)].sort());
    await db.delete(roadRoutePendingTable).where(inArray(roadRoutePendingTable.pairKey, keys));
    const again = await solve(await scenario(v));                         // same inputs hash: the result cache answers
    expect(again.status).toBe("succeeded");
    expect(await pending(keys)).toEqual([...new Set(lanesOfResult)].sort());
  }, 180_000);

  it("a Road result with no plan enqueues nothing; one with a plan does (RRT-6b)", async () => {
    const spy = vi.spyOn(queue, "enqueueRoadRoutes").mockResolvedValue({ queued: 0, cached: 0, skipped: 0, budgetFull: false });
    const input = { resolved: { method: "road" }, modelId: MODEL, inputs: {} } as never;
    try {
      for (const r of [{ solutionStatus: "no_solution" }, { solutionStatus: "infeasible" }, { solutionStatus: null, status: "error" }])
        await enqueueRoutesForPublished(input, { edges: [], status: "infeasible", ...r } as never);
      expect(spy).not.toHaveBeenCalled();
      await enqueueRoutesForPublished(input, { edges: [], status: "optimal", solutionStatus: "optimal" } as never);   // non-vacuous
      expect(spy).toHaveBeenCalledTimes(1);
    } finally { spy.mockRestore(); }
  });

  it("a non-Road solve leaves none", async () => {
    const { v, keys } = await net();
    await solve(await scenario({ ...v, distanceMethod: "haversine" }));
    expect(await pending(keys)).toEqual([]);
  }, 180_000);

  it("with the switch unset nothing is enqueued", async () => {
    const { v, keys } = await net();
    delete process.env.ROAD_ROUTES_ENABLED;
    try { await solve(await scenario(v)); } finally { process.env.ROAD_ROUTES_ENABLED = "1"; }
    expect(await pending(keys)).toEqual([]);
  }, 180_000);

  it("a superseded publish enqueues nothing", async () => {
    const { v, keys } = await net();
    const id = await scenario(v);
    const j = await solve(id, async () => { await db.update(scenariosTable).set({ latestSolveJobId: null }).where(eq(scenariosTable.id, id)); });
    expect(j.status).toBe("succeeded");
    expect(await pending(keys)).toEqual([]);
  }, 180_000);

  it("an enqueue that rejects does not fail the job", async () => {
    const { v, keys } = await net();
    const spy = vi.spyOn(queue, "enqueueRoadRoutes").mockRejectedValue(new Error("boom with params"));
    try {
      const id = await scenario(v);
      const j = await solve(id);
      expect(spy).toHaveBeenCalled();
      expect(j.status).toBe("succeeded");
      expect(((await db.select().from(scenariosTable).where(eq(scenariosTable.id, id)))[0]!.result as { status: string }).status).toBeTruthy();
    } finally { spy.mockRestore(); }
    expect(await pending(keys)).toEqual([]);
  }, 180_000);
});
