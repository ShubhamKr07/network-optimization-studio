// MPR-4c — a result served from result_cache is flagged `reused: true` on the
// published scenario result, with runTimeSec still the ORIGINAL solve's time.
// REAL, unmocked integration (same convention as solveExportIntegration.test.ts):
// real app, real Postgres, real solve.py. Solve #1 is fresh and writes the
// cache; solve #2 (a second scenario, byte-identical inputs => same cache key)
// is the real cache-hit path.
import { describe, it, expect, afterAll } from "vitest";
import request from "supertest";
import { eq } from "drizzle-orm";
import { GetScenarioResponse } from "@workspace/api-zod";
import { db, usersTable, scenariosTable, solveJobsTable } from "@workspace/db";
import { composePublishedResult, ResultCacheEntryV2Schema } from "../solver/resultEnvelope.js";
import app from "../app.js";
import { registerAccount } from "./fixtures/registerAccount.js";

const registeredUserIds: string[] = [];
const scenarioIds: number[] = [];

afterAll(async () => {
  for (const id of scenarioIds) await db.delete(solveJobsTable).where(eq(solveJobsTable.scenarioId, id));
  for (const id of scenarioIds) await db.delete(scenariosTable).where(eq(scenariosTable.id, id));
  for (const id of registeredUserIds) await db.delete(usersTable).where(eq(usersTable.id, id));
});

async function registerAndGetCookie(): Promise<string> {
  const email = `mpr-4c-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`;
  const res = await registerAccount({ email, password: "correct horse battery", acceptTerms: true });
  expect(res.status).toBe(201);
  registeredUserIds.push(res.body.user.id);
  return (res.headers["set-cookie"] as unknown as string[])[0]!.split(";")[0]!;
}

// Uniqueness comes from the first band edge, which is part of the hashed
// inputs, so a stale cache row from an earlier run cannot turn solve #1
// into a hit.
function inputs(band0: number) {
  return {
    p: 3, distanceBands: [band0, 4000, 8000, 16000], capacityMode: "none", uniformCapacity: null,
    warehouseOverrides: [], customerOverrides: [], gap: 0, timeLimitSec: 30,
    addedWarehouses: [], addedCustomers: [], distanceOverrides: [],
  };
}

async function solveAndFetch(cookie: string, name: string, band0: number) {
  const created = await request(app).post("/api/scenarios").set("Cookie", cookie)
    .send({ name, modelId: "p-median-us", inputs: inputs(band0) });
  expect(created.status).toBe(201);
  const scenarioId = created.body.id as number;
  scenarioIds.push(scenarioId);
  const solveRes = await request(app).post(`/api/scenarios/${scenarioId}/solve`).set("Cookie", cookie);
  expect(solveRes.status).toBe(202);
  const jobId = solveRes.body.jobId as number;
  const deadline = Date.now() + 60000;
  for (;;) {
    const r = await request(app).get(`/api/scenarios/${scenarioId}/solve-jobs/${jobId}`).set("Cookie", cookie);
    if (r.body.status === "succeeded") break;
    expect(r.body.status).not.toBe("failed");
    if (Date.now() > deadline) throw new Error("solve did not finish");
    await new Promise((r2) => setTimeout(r2, 200));
  }
  const got = await request(app).get(`/api/scenarios/${scenarioId}`).set("Cookie", cookie);
  expect(got.status).toBe(200);
  return GetScenarioResponse.parse(got.body);
}

describe("MPR-4c — reused flag on cache-served results (real Postgres + real solve)", () => {
  it("fresh solve is not reused; an identical second solve is reused with the ORIGINAL runTimeSec", async () => {
    const cookie = await registerAndGetCookie();
    const tl = 200 + Math.floor(Math.random() * 3000); // unique cache key per run
    const fresh = await solveAndFetch(cookie, "MPR-4c fresh", tl);
    expect(fresh.result).not.toBeNull();
    expect(fresh.result!.reused).toBeUndefined();

    const hit = await solveAndFetch(cookie, "MPR-4c hit", tl);
    expect(hit.result!.reused).toBe(true);
    expect(hit.result!.runTimeSec).toBe(fresh.result!.runTimeSec);
  }, 120000);
});

describe("MPR-4c — composePublishedResult (v2 publish shape)", () => {
  const entry = ResultCacheEntryV2Schema.parse({
    status: "optimal", solutionStatus: "optimal", terminationReason: "optimality_proven",
    achievedGap: 0, solverIncumbentObjective: 5, solverBestBound: 5, objective: 5, runTimeSec: 7.1,
    quality: "Optimal", edges: [], metrics: { weightedAvgDistance: 1 } as never, details: {},
    solverUsed: "cbc", infeasibilityReason: null,
  });
  const limits = { requestedGap: null, requestedGapSource: null, requestedTimeLimitSec: 30, requestedTimeLimitSource: "request" as const };

  it("omits reused on a fresh publish and sets it (original runTimeSec kept) on a reuse", () => {
    expect(composePublishedResult(entry, limits).reused).toBeUndefined();
    const r = composePublishedResult(entry, limits, true);
    expect(r.reused).toBe(true);
    expect(r.runTimeSec).toBe(7.1);
  });
});
