// ROAD-2 (h) — the D-18 write round trip, per LIVE override shape (CX-R1), through the real routes on real Postgres:
// an unroutable pair blocks the solve; one override written in the model's own shape through PATCH (so
// validateInputsForModel runs) unblocks it, travels in the right payload channel, and reads back as "entered".
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, usersTable, scenariosTable, solveJobsTable, resultCacheTable } from "@workspace/db";
import app from "../app.js";
import { setLockedModelsForTests } from "../middlewares/lockedModel.js";
import { storeRoad } from "../services/roadCache.js";
import { pairKey } from "../services/roadPairKey.js";
import { requiredRoadPairs, savedOverrideKeys } from "../services/activeNetwork.js";
import { resolveSolveInput } from "../services/solveInputResolver.js";
import { buildPayload } from "../solver/pmedian.js";
import { validateInputsForModel } from "../validation/inputs/index.js";
import { GetScenarioDistanceTableResponse } from "@workspace/api-zod";
import { isolatedInputs } from "./fixtures/roadIsolated.js";
import { registerUser, deleteRoadKeys } from "./fixtures/roadTest.js";

const user = { id: "", cookie: "" };
const scenarioIds: number[] = [];
const keys = new Set<string>();
const hashes = new Set<string>();
const AT = new Date("2026-12-10T09:00:00Z");

beforeAll(async () => { setLockedModelsForTests([]); Object.assign(user, await registerUser()); });
afterAll(async () => {
  await deleteRoadKeys(keys);
  if (scenarioIds.length) {
    await db.delete(solveJobsTable).where(inArray(solveJobsTable.scenarioId, scenarioIds));
    await db.delete(scenariosTable).where(inArray(scenariosTable.id, scenarioIds));
  }
  if (hashes.size) await db.delete(resultCacheTable).where(inArray(resultCacheTable.inputsHash, [...hashes]));
  await db.delete(usersTable).where(eq(usersTable.id, user.id));
});

async function untilTerminal(id: number) {
  for (const end = Date.now() + 60_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    const [r] = await db.select().from(solveJobsTable).where(eq(solveJobsTable.id, id));
    if (r!.status === "succeeded" || r!.status === "failed") { hashes.add(r!.inputsHash); return r!; }
  }
  throw new Error(`job ${id} did not finish`);
}

// model, channel, how the student's override row looks in that model's live shape
const SHAPES = [
  { model: "two-echelon-jade-us", channel: "distanceOverrides", value: "distance", leg: true },
  { model: "two-echelon-gold-au", channel: "distanceOverrides", value: "distance", leg: false },
  { model: "p-median-brazil", channel: "distanceOverrides", value: "distance", leg: false },
  { model: "transport-coal", channel: "laneCostOverrides", value: "cost", leg: false },
] as const;

describe.each(SHAPES)("ROAD-2 (h) D-18 round trip: $model", ({ model, channel, value, leg }) => {
  it("blocked on the unroutable pair, then solvable after one override in the model's shape", async () => {
    const inputs = isolatedInputs(model);
    const covered = savedOverrideKeys(inputs);
    const required = requiredRoadPairs(model, inputs).filter((p) => !covered.has(p.from.id + "|" + p.to.id));
    const target = required[0]!;
    const rows = required.map((p, i) => ({ key: pairKey(p.from, p.to), miles: p === target ? null : 100 + i }));
    rows.forEach((r) => keys.add(r.key));
    await deleteRoadKeys(rows.map((r) => r.key));
    await storeRoad(rows, AT);

    if (model === "two-echelon-gold-au") {   // the shape matters: gold has NO `leg`
      const withLeg = validateInputsForModel(model, { ...inputs, distanceOverrides: [{ fromId: target.from.id, toId: target.to.id, distance: 12.5, leg: "mine_to_refinery" }] });
      const kept = withLeg.success ? (withLeg.data as { distanceOverrides: object[] }).distanceOverrides : [];
      expect(!withLeg.success || kept.every((r) => !("leg" in r))).toBe(true);
    }

    const created = await request(app).post("/api/scenarios").set("Cookie", user.cookie).send({ name: "road-2-h", modelId: model, inputs }).expect(201);
    const id = created.body.id as number;
    scenarioIds.push(id);
    const blocked = await request(app).post(`/api/scenarios/${id}/solve`).set("Cookie", user.cookie);
    expect(blocked.status).toBe(422);
    expect(blocked.body.errors.filter((e: { road?: boolean }) => e.road).map((e: { message: string }) => e.message)).toEqual([
      `No road route exists for 1 pairs (${target.from.id} to ${target.to.id}). Enter a distance for each below, or choose another method.`,
    ]);

    const before = await request(app).get(`/api/scenarios/${id}/distance-table`).query({ method: "road" }).set("Cookie", user.cookie).expect(200);
    const t0 = GetScenarioDistanceTableResponse.parse(before.body);
    expect(t0.unroutable).toEqual([{ fromId: target.from.id, toId: target.to.id, ...(target.leg ? { leg: target.leg } : {}) }]);
    expect(t0.pairs.find((p) => p.fromId === target.from.id && p.toId === target.to.id)).toMatchObject({ source: "road", distance: null });

    const row = { fromId: target.from.id, toId: target.to.id, [value]: 12.5, ...(leg ? { leg: target.leg } : {}) };
    // An added entity's pairs already carry an ESTIMATED stand-in row; the write must REPLACE it (an appended duplicate
    // (from, to) is a 422), which is what the studio's form (ROAD-4) has to do.
    const stored = ((created.body.inputs as Record<string, { fromId: string; toId: string }[]>)[channel] ?? []);
    const patch = await request(app).patch(`/api/scenarios/${id}`).set("Cookie", user.cookie).send({ inputs: { ...created.body.inputs, [channel]: [...stored.filter((r) => !(r.fromId === target.from.id && r.toId === target.to.id)), row] } });
    expect(patch.status, JSON.stringify(patch.body).slice(0, 400)).toBe(200);
    const [db1] = await db.select().from(scenariosTable).where(eq(scenariosTable.id, id));
    const saved = ((db1!.inputs as Record<string, { fromId: string; toId: string }[]>)[channel] ?? []).filter((r) => r.fromId === target.from.id && r.toId === target.to.id);
    expect(saved).toEqual([row]);                                          // exactly the live shape, nothing else added

    const resolved = await resolveSolveInput({ modelId: model, inputs: db1!.inputs });
    const carried = (buildPayload(resolved)[channel] as { fromId: string; toId: string }[]).filter((r) => r.fromId === target.from.id && r.toId === target.to.id);
    expect(carried).toHaveLength(1);
    expect(carried[0]).toMatchObject({ [value]: 12.5 });
    expect(resolved.resolved!.unroutable).toEqual([]);

    const pre = await request(app).get(`/api/scenarios/${id}/precheck`).set("Cookie", user.cookie);
    expect(pre.body.errors.filter((e: { road?: boolean }) => e.road)).toEqual([]);
    const ok = await request(app).post(`/api/scenarios/${id}/solve`).set("Cookie", user.cookie);
    expect(ok.status).toBe(202);
    await untilTerminal(ok.body.jobId);

    const after = GetScenarioDistanceTableResponse.parse((await request(app).get(`/api/scenarios/${id}/distance-table`).query({ method: "road" }).set("Cookie", user.cookie).expect(200)).body);
    expect(after.pairs.find((p) => p.fromId === target.from.id && p.toId === target.to.id)).toMatchObject({ source: "entered", distance: 12.5 });
    expect(after.unroutable).toEqual([]);
    expect(after.missing).toBe(0);
  }, 120_000);
});
