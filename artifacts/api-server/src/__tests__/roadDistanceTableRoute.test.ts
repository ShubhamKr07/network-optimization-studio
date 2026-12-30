// ROAD-2 (e), (f) — GET /scenarios/:id/distance-table?method=road: the contract, ownership, the capability gate; the data
// compatibility rules (distanceMethod never required, Road is not in distanceMethods) and the WatBot line.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, usersTable, scenariosTable } from "@workspace/db";
import { GetScenarioDistanceTableResponse } from "@workspace/api-zod";
import app from "../app.js";
import { setLockedModelsForTests } from "../middlewares/lockedModel.js";
import { storeRoad } from "../services/roadCache.js";
import { summarizeScenario } from "../routes/watbot.js";
import { listModels } from "../registry/modelRegistry.js";
import { validateInputsForModel } from "../validation/inputs/index.js";
import { resolveSolveInput } from "../services/solveInputResolver.js";
import { enumerateRoadPairs } from "../services/distanceMethod.js";
import { DISTANCE_MODEL_IDS, distanceModelInputs } from "./fixtures/distanceMethodInputs.js";
import { isolatedInputs, requiredRows } from "./fixtures/roadIsolated.js";
import { registerUser, deleteRoadKeys } from "./fixtures/roadTest.js";

const MODEL = "two-echelon-gold-au";
const users: { id: string; cookie: string }[] = [];
const scenarioIds: number[] = [];
const keys = new Set<string>();
const create = async (who: number, modelId: string, inputs: Record<string, unknown>) => {
  const r = await request(app).post("/api/scenarios").set("Cookie", users[who]!.cookie).send({ name: "road-2-e", modelId, inputs }).expect(201);
  scenarioIds.push(r.body.id);
  return r.body as { id: number; inputs: Record<string, unknown> };
};
const table = (who: number, id: number, method = "road") => request(app).get(`/api/scenarios/${id}/distance-table`).query({ method }).set("Cookie", users[who]!.cookie);

beforeAll(async () => { setLockedModelsForTests([]); for (let i = 0; i < 2; i++) users.push(await registerUser()); });
afterAll(async () => {
  await deleteRoadKeys(keys);
  if (scenarioIds.length) await db.delete(scenariosTable).where(inArray(scenariosTable.id, scenarioIds));
  await db.delete(usersTable).where(inArray(usersTable.id, users.map((u) => u.id)));
});

describe("ROAD-2 (e) distance-table?method=road", () => {
  it("rows carry road / override / entered sources, null + missing for uncached pairs, unroutable for null pairs; validated against the generated Zod", async () => {
    const inputs = isolatedInputs(MODEL);
    const [first, second] = requiredRows(MODEL, inputs);            // kalgoorlie>xref, xref>xcust
    const sc = await create(0, MODEL, inputs);

    const empty = GetScenarioDistanceTableResponse.parse((await table(0, sc.id).expect(200)).body);
    expect(empty.missing).toBe(2);                                   // both required pairs uncached; the closed base pairs are not counted
    expect(empty.unroutable).toEqual([]);
    expect(empty.pairs.find((p) => p.fromId === first!.from && p.toId === first!.to)).toMatchObject({ source: "road", distance: null });

    const rows = [{ key: first!.key, miles: 51.5 }, { key: second!.key, miles: null }];
    rows.forEach((r) => keys.add(r.key));
    await deleteRoadKeys(rows.map((r) => r.key));
    await storeRoad(rows);
    const closedBase = enumerateRoadPairs(MODEL, inputs).find((p) => p.from.id !== first!.from && p.to.id !== first!.to && !p.to.id.startsWith("x") && !p.from.id.startsWith("x"))!;
    const patched = { ...sc.inputs, distanceOverrides: [...(sc.inputs.distanceOverrides as { fromId: string; toId: string }[]).filter((r) => !(r.fromId === closedBase.from.id && r.toId === closedBase.to.id)), { fromId: closedBase.from.id, toId: closedBase.to.id, distance: 8.5 }] };
    await request(app).patch(`/api/scenarios/${sc.id}`).set("Cookie", users[0]!.cookie).send({ inputs: patched }).expect(200);

    const t = GetScenarioDistanceTableResponse.parse((await table(0, sc.id).expect(200)).body);
    const at = (f: string, to: string) => t.pairs.find((p) => p.fromId === f && p.toId === to);
    expect(at(first!.from, first!.to)).toMatchObject({ source: "road", distance: 51.5 });
    expect(t.unroutable).toEqual([{ fromId: second!.from, toId: second!.to, leg: "refinery_to_customer" }]);
    expect(at(second!.from, second!.to)).toMatchObject({ source: "road", distance: null });
    expect(at(closedBase.from.id, closedBase.to.id)).toMatchObject({ source: "override", distance: 8.5 });
    expect(t.missing).toBe(0);

    // an override on the unroutable pair reads "entered" (RS-6), and the list empties
    const entered = { ...patched, distanceOverrides: [...(patched.distanceOverrides as { fromId: string; toId: string }[]).filter((r) => !(r.fromId === second!.from && r.toId === second!.to)), { fromId: second!.from, toId: second!.to, distance: 99 }] };
    await request(app).patch(`/api/scenarios/${sc.id}`).set("Cookie", users[0]!.cookie).send({ inputs: entered }).expect(200);
    const t2 = GetScenarioDistanceTableResponse.parse((await table(0, sc.id).expect(200)).body);
    expect(t2.pairs.find((p) => p.fromId === second!.from && p.toId === second!.to)).toMatchObject({ source: "entered", distance: 99 });
    expect(t2.unroutable).toEqual([]);
    // the other methods carry no `unroutable`
    expect(GetScenarioDistanceTableResponse.parse((await table(0, sc.id, "haversine").expect(200)).body)).not.toHaveProperty("unroutable");
  });

  it("another user's scenario is 404 (never 403); a model without supportsRoadDistances, and super-model, answer 422", async () => {
    const sc = await create(0, MODEL, isolatedInputs(MODEL));
    expect((await table(1, sc.id)).status).toBe(404);
    const delivery = await create(0, "delivery-teaching-us", { p: 3, distanceBands: [400, 800, 1200, 1600], gap: 0, timeLimitSec: 120, costAdjustEnabled: false, distanceThreshold: 800, costPerMile: 1, costPerMileOver: 10, laneCostOverrides: [], warehouseOverrides: [], customerOverrides: [] });
    expect((await table(0, delivery.id)).status).toBe(422);
    expect(listModels().find((m) => m.id === "super-model")!.capabilities.supportsRoadDistances).toBe(true);
  });
});

describe("ROAD-2 (f) data compatibility", () => {
  it("distanceMethod is in no manifest required[]; the six accept road in the property enum while capabilities.distanceMethods is NOT widened (RS-8)", () => {
    for (const m of listModels()) {
      const schema = m.inputsSchema as { required?: string[]; properties?: Record<string, { enum?: string[] }> };
      if (m.id !== "super-model") expect(schema.required ?? []).not.toContain("distanceMethod");   // super's own distanceMethod is a different, required field
    }
    for (const id of DISTANCE_MODEL_IDS) {
      const m = listModels().find((x) => x.id === id)!;
      expect((m.inputsSchema as { properties: Record<string, { enum: string[] }> }).properties.distanceMethod!.enum).toContain("road");
      expect(m.capabilities.distanceMethods).toEqual(["textbook", "haversine"]);
      expect(m.capabilities.supportsRoadDistances).toBe(true);
    }
  });

  it("a scenario without the key validates and resolves Textbook; road validates; an unknown method is rejected", async () => {
    for (const id of DISTANCE_MODEL_IDS) {
      expect((await resolveSolveInput({ modelId: id, inputs: distanceModelInputs(id) })).resolved).toBeNull();
      expect(validateInputsForModel(id, { ...distanceModelInputs(id), distanceMethod: "road" }).success).toBe(true);
      expect(validateInputsForModel(id, { ...distanceModelInputs(id), distanceMethod: "teleport" }).success).toBe(false);
    }
  });

  it("super-model's own road method resolves through the shared cache since ROAD-3 (its other methods stay unresolved)", async () => {
    const inputs = { distanceMethod: "road", p: 1, plants: [], warehouses: [], customers: [] };
    expect((await resolveSolveInput({ modelId: "super-model", inputs })).resolved).toMatchObject({ method: "road", pairs: [], missing: [], unroutable: [] });
    expect((await resolveSolveInput({ modelId: "super-model", inputs: { ...inputs, distanceMethod: "circuity" } })).resolved).toBeNull();
  });

  it("WatBot names Road only when the method is road and the model offers methods", async () => {
    const [row] = await db.insert(scenariosTable).values({ name: "road-2-w", userId: users[0]!.id, modelId: MODEL, inputs: isolatedInputs(MODEL) }).returning();
    scenarioIds.push(row!.id);
    expect(summarizeScenario(row!).summary).toContain("distances: Road");
    expect(summarizeScenario({ ...row!, inputs: { ...isolatedInputs(MODEL), distanceMethod: "textbook" } }).summary).not.toContain("distances:");
    expect(summarizeScenario({ ...row!, modelId: "super-model", inputs: { distanceMethod: "road", p: 1 } }).summary).not.toContain("distances: Road");
  });
});
