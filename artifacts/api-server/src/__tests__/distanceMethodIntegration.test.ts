// MUX-9 (CX-1, e/f/g/h/j) — the distance method through the PRODUCTION paths on a
// real Postgres and a real solve.py (p-median-brazil: 25 x 25, a second or two).
//
// "One resolved object": the enqueue authority resolves ONCE; the stored snapshot,
// the hash, the payload, the cache hit and recovery all consume that object. Each
// "process" below is a fresh module graph (vi.resetModules) against the same DB, so
// recovery really starts with no in-memory hint, and the dataset can be changed
// "underneath" a queued job to prove nothing re-resolves.
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { eq, inArray, sql } from "drizzle-orm";
import { db, usersTable, scenariosTable, solveJobsTable, resultCacheTable } from "@workspace/db";
import { GetScenarioDistanceTableResponse, GetReferenceDistancesResponse } from "@workspace/api-zod";
import app from "../app.js";
import { setLockedModelsForTests } from "../middlewares/lockedModel.js";
import { summarizeScenario } from "../routes/watbot.js";
import { distanceModelInputs } from "./fixtures/distanceMethodInputs.js";
import { registerAccount } from "./fixtures/registerAccount.js";

const MODEL = "p-median-brazil";
const USER = `mux9-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const scenarioIds: number[] = [];
const hashes: string[] = [];
// Unique per run so a previous run's result_cache row can never serve this one.
const TIME_LIMIT = 100 + (Date.now() % 150);
const inputsFor = (extra: Record<string, unknown> = {}) =>
  distanceModelInputs(MODEL, { capacityMode: "uniform", uniformCapacity: 40_000_000, p: 5, timeLimitSec: TIME_LIMIT, distanceMethod: "haversine", ...extra });

async function makeScenario(inputs: Record<string, unknown>): Promise<number> {
  const [row] = await db.insert(scenariosTable).values({ name: "mux9", userId: USER, modelId: MODEL, inputs }).returning();
  scenarioIds.push(row!.id);
  return row!.id;
}
const jobRow = async (id: number) => (await db.select().from(solveJobsTable).where(eq(solveJobsTable.id, id)))[0]!;
async function untilTerminal(id: number, ms = 60_000) {
  const end = Date.now() + ms;
  for (;;) {
    const r = await jobRow(id);
    if (r.status === "succeeded" || r.status === "failed") return r;
    if (Date.now() > end) throw new Error(`job ${id} did not finish (status ${r.status})`);
    await new Promise((r2) => setTimeout(r2, 100));
  }
}

// A brand-new "process": fresh module graph, same database.
async function freshProcess() {
  vi.resetModules();
  // doMock (not vi.mock): each "process" gets its own spies wrapping its OWN actual modules,
  // so a dataset edit in this graph is what this graph's resolver sees.
  vi.doMock("../services/distanceMethod.js", async () => {
    const m = await vi.importActual<typeof import("../services/distanceMethod.js")>("../services/distanceMethod.js");
    return { ...m, resolveOverlay: vi.fn(m.resolveOverlay) };
  });
  vi.doMock("../solver/pmedian.js", async () => {
    const m = await vi.importActual<typeof import("../solver/pmedian.js")>("../solver/pmedian.js");
    return { ...m, buildPayload: vi.fn(m.buildPayload) };
  });
  const jr = await import("../solver/jobRunner.js");
  const dm = await import("../services/distanceMethod.js");
  const pm = await import("../solver/pmedian.js");
  const resolver = await import("../services/solveInputResolver.js");
  const ds = await import("../data/dataset.js");
  return { jr, dm, resolveOverlay: vi.mocked(dm.resolveOverlay), buildPayload: vi.mocked(pm.buildPayload), resolver, ds };
}
const moveFirstWarehouse = (ds: { BRAZIL_WAREHOUSES: { lat: number }[] }) => { ds.BRAZIL_WAREHOUSES[0]!.lat += 3; return () => { ds.BRAZIL_WAREHOUSES[0]!.lat -= 3; }; };

beforeAll(async () => {
  setLockedModelsForTests([]);
  await db.insert(usersTable).values({ id: USER, email: `${USER}@example.test` });
});
afterAll(async () => {
  await db.delete(solveJobsTable).where(inArray(solveJobsTable.scenarioId, scenarioIds));
  await db.delete(scenariosTable).where(inArray(scenariosTable.id, scenarioIds));
  if (hashes.length) await db.delete(resultCacheTable).where(inArray(resultCacheTable.inputsHash, hashes));
  await db.delete(usersTable).where(eq(usersTable.id, USER));
});

// Retry is kept ONLY on the two recovery tests below. They need a row that stays `queued` until THIS
// process's dispatcher claims it (that is what recovery means), and every session on this machine shares
// one nos_dev, so another session's dispatcher can claim it first (root CLAUDE.md gotcha). The job still
// succeeds, but this process never built its payload: the observation is lost, not wrong. Each retry uses
// a fresh scenario, job and time limit. No other test here is retried, so a real failure cannot be retried away.
const CROSS_SESSION_DISPATCHER_RETRY = 3;
let firstHash = "";
const sharedScenario = { id: 0 };

describe("(e-i) enqueue: the stored snapshot holds the resolved overlay and the hash covers its digest", () => {
  it("resolves once at enqueue, runs without resolving, and stamps the result (f)", async () => {
    const P = await freshProcess();
    sharedScenario.id = await makeScenario(inputsFor());
    const out = await P.jr.enqueueScenarioSolve(sharedScenario.id, USER);
    expect(out.kind).toBe("queued");
    const jobId = (out as { jobId: number }).jobId;
    expect(P.resolveOverlay).toHaveBeenCalledTimes(1);

    const queued = await jobRow(jobId);
    const snap = queued.inputSnapshot as { inputs: Record<string, unknown>; resolved: { method: string; pairs: unknown[]; digest: string } };
    expect(snap.resolved.method).toBe("haversine");
    expect(snap.resolved.pairs).toHaveLength(26 * 26); // 25 base + 1 added, each side
    firstHash = queued.inputsHash;
    hashes.push(firstHash);
    // the job's hash is exactly the hash of the stored object, digest included
    const stored = { modelId: MODEL, inputs: snap.inputs, resolved: snap.resolved } as never;
    expect(P.jr.computeInputsHash(stored)).toBe(firstHash);
    expect(P.jr.computeInputsHash({ ...(stored as object), resolved: { ...snap.resolved, digest: "0".repeat(64) } } as never)).not.toBe(firstHash);

    const done = await untilTerminal(jobId);
    expect(done.status).toBe("succeeded");
    expect(P.resolveOverlay).toHaveBeenCalledTimes(1); // the run resolved nothing
    expect(P.buildPayload).toHaveBeenCalledTimes(1);
    const [sc] = await db.select().from(scenariosTable).where(eq(scenariosTable.id, sharedScenario.id));
    expect((sc!.result as { details: { distanceMethod: string } }).details.distanceMethod).toBe("haversine"); // (f)
  }, 120_000);
});

describe("(e-ii) cache hit: zero resolver calls inside runJob, and changed data underneath changes neither hash nor payload", () => {
  it("serves the identical solve from result_cache", async () => {
    const P = await freshProcess();
    P.jr.setDraining(true); // enqueue now, run later
    const out = await P.jr.enqueueScenarioSolve(sharedScenario.id, USER);
    expect(out.kind).toBe("queued");
    const jobId = (out as { jobId: number }).jobId;
    expect(P.resolveOverlay).toHaveBeenCalledTimes(1);

    // Change the data underneath the queued job. Non-vacuous: a re-resolution would now differ.
    const restore = moveFirstWarehouse(P.ds);
    try {
      const before = (await jobRow(jobId)).inputSnapshot as { resolved: { digest: string } };
      expect(P.dm.resolveOverlay(MODEL, inputsFor()).digest).not.toBe(before.resolved.digest);
      P.resolveOverlay.mockClear();

      P.jr.setDraining(false);
      await P.jr.runDispatcherTickOnce(); // re-pumps the queued id
      const done = await untilTerminal(jobId);
      expect(done.status).toBe("succeeded");
      expect(done.inputsHash).toBe(firstHash); // same key: nothing recomputed from the changed data
      expect(P.resolveOverlay).not.toHaveBeenCalled(); // ZERO resolver calls inside the run
      expect(P.buildPayload.mock.calls.filter(([i]) => i.modelId === MODEL && (i.inputs as { timeLimitSec: number }).timeLimitSec === TIME_LIMIT)).toHaveLength(0); // no solve: a cache hit
      const [sc] = await db.select().from(scenariosTable).where(eq(scenariosTable.id, sharedScenario.id));
      const result = sc!.result as { reused?: boolean; details: { distanceMethod: string } };
      expect(result.reused).toBe(true);
      expect(result.details.distanceMethod).toBe("haversine"); // the cache hit carries the stamp of the run it reuses
    } finally { restore(); }
  }, 120_000);
});

// A solve limit no earlier attempt used, so the cache can never answer a recovery test.
const uniqueTl = () => 100 + Math.floor(Math.random() * 190);

describe("(e-iii) recovery: a fresh runner builds the payload a live run would, from the snapshot alone", () => {
  it("does not re-resolve even though the data underneath changed", async () => {
    const tl = uniqueTl();
    const inputs = inputsFor({ timeLimitSec: tl });
    const sid = await makeScenario(inputs);
    // Both "processes" are built BEFORE the row is queued: the queued window must stay short (see CROSS_SESSION_DISPATCHER_RETRY).
    const A = await freshProcess();
    const B = await freshProcess(); // never saw this enqueue: no pendingJobs hint
    // what a live run sends: the payload of the object the enqueue authority resolves from these inputs
    const live = JSON.parse(JSON.stringify(A.buildPayload(await A.resolver.resolveSolveInput({ modelId: MODEL, inputs }))));

    A.jr.setDraining(true);
    const out = await A.jr.enqueueScenarioSolve(sid, USER);
    expect(out.kind).toBe("queued");
    const jobId = (out as { jobId: number }).jobId;
    // oldest-first, so a shared dev DB's other queued rows cannot starve this one
    await db.update(solveJobsTable).set({ queuedAt: sql`now() - interval '2 days'` }).where(eq(solveJobsTable.id, jobId));
    hashes.push((await jobRow(jobId)).inputsHash);

    const restore = moveFirstWarehouse(B.ds);
    try {
      // Non-vacuous: after the move, a fresh resolution differs from what the job stored.
      const moved = B.dm.baseHaversinePairs(MODEL).find((p) => p.fromId === B.ds.BRAZIL_WAREHOUSES[0]!.id)!;
      const was = live.distanceOverrides.find((o: { fromId: string; toId: string }) => o.fromId === moved.fromId && o.toId === moved.toId);
      expect(moved.distance).not.toBe(was.distance);
      await B.jr.runDispatcherTickOnce();
      const done = await untilTerminal(jobId);
      expect(done.status).toBe("succeeded");
      const mine = B.buildPayload.mock.calls.findIndex(([i]) => i.modelId === MODEL && (i.inputs as { timeLimitSec: number }).timeLimitSec === tl);
      expect(mine).toBeGreaterThanOrEqual(0);
      expect(JSON.parse(JSON.stringify(B.buildPayload.mock.results[mine]!.value))).toEqual(live);
      expect(B.resolveOverlay).not.toHaveBeenCalled();
    } finally { restore(); }
  }, { timeout: 120_000, retry: CROSS_SESSION_DISPATCHER_RETRY });

  it("a pre-MUX-9 snapshot with no `resolved` is read as Textbook", async () => {
    const tl = uniqueTl();
    const inputs = distanceModelInputs(MODEL, { capacityMode: "uniform", uniformCapacity: 40_000_000, p: 5, timeLimitSec: tl });
    const sid = await makeScenario(inputs);
    const B = await freshProcess();
    hashes.push(B.jr.computeInputsHash({ modelId: MODEL, inputs, resolved: null } as never)); // the cache row this run will write
    const [row] = await db.insert(solveJobsTable).values({
      scenarioId: sid, userId: USER, status: "queued", inputsHash: `mux9-legacy-${Math.random()}`, modelId: MODEL,
      inputSnapshot: { modelId: MODEL, inputs }, // exactly the pre-change shape: no `resolved` key
      queuedAt: sql`now() - interval '2 days'`,
    }).returning();
    await B.jr.runDispatcherTickOnce();
    const done = await untilTerminal(row!.id);
    expect(done.status).toBe("succeeded");
    const call = B.buildPayload.mock.calls.find(([i]) => i.modelId === MODEL && (i.inputs as { timeLimitSec: number }).timeLimitSec === tl)!;
    expect(call[0].resolved).toBeNull();
  }, { timeout: 120_000, retry: CROSS_SESSION_DISPATCHER_RETRY });
});

describe("(g,h,j) through the real routes", () => {
  let cookie = "";
  let other = "";
  async function register(tag: string) {
    const r = await registerAccount({ email: `mux9-${tag}-${Date.now()}@example.test`, password: "correct horse battery", acceptTerms: true });
    expect(r.status).toBe(201);
    return { id: r.body.user.id as string, cookie: (r.headers["set-cookie"] as unknown as string[])[0]!.split(";")[0]! };
  }
  const users: string[] = [];
  beforeAll(async () => {
    const a = await register("a"); const b = await register("b");
    cookie = a.cookie; other = b.cookie; users.push(a.id, b.id);
  });
  afterAll(async () => {
    const owned = await db.select({ id: scenariosTable.id }).from(scenariosTable).where(inArray(scenariosTable.userId, users));
    const ids = owned.map((r) => r.id);
    if (ids.length) {
      await db.delete(solveJobsTable).where(inArray(solveJobsTable.scenarioId, ids));
      await db.delete(scenariosTable).where(inArray(scenariosTable.id, ids));
    }
    await db.delete(usersTable).where(inArray(usersTable.id, users));
  });

  async function create(modelId: string, inputs: Record<string, unknown>) {
    const r = await request(app).post("/api/scenarios").set("Cookie", cookie).send({ name: "mux9-route", modelId, inputs });
    expect(r.status).toBe(201);
    scenarioIds.push(r.body.id);
    return r.body.id as number;
  }

  it("(h) distance-table: owner 200 matching the generated schema with a populated row; non-owner 404; unsupported 422", async () => {
    const id = await create(MODEL, inputsFor({ distanceMethod: undefined }));
    const ok = await request(app).get(`/api/scenarios/${id}/distance-table`).query({ method: "haversine" }).set("Cookie", cookie);
    expect(ok.status).toBe(200);
    const parsed = GetScenarioDistanceTableResponse.parse(ok.body);
    expect(parsed.pairs.length).toBe(26 * 26);
    expect(parsed.pairs[0]).toMatchObject({ source: "haversine" });
    expect(parsed.pairs.some((p) => p.distance !== null && p.distance > 0)).toBe(true);
    expect(parsed.missing).toBe(0);

    expect((await request(app).get(`/api/scenarios/${id}/distance-table`).set("Cookie", other)).status).toBe(404); // never 403
    expect((await request(app).get(`/api/scenarios/${id}/distance-table`).query({ method: "road" }).set("Cookie", cookie)).status).toBe(200); // ROAD-2: the six accept road
    const delivery = await create("delivery-teaching-us", { p: 3, distanceBands: [400, 800, 1200, 1600], gap: 0, timeLimitSec: 120, costAdjustEnabled: false, distanceThreshold: 800, costPerMile: 1, costPerMileOver: 10, laneCostOverrides: [], warehouseOverrides: [], customerOverrides: [] });
    expect((await request(app).get(`/api/scenarios/${delivery}/distance-table`).set("Cookie", cookie)).status).toBe(422);
    expect((await request(app).get(`/api/scenarios/${delivery}/distance-table`).query({ method: "road" }).set("Cookie", cookie)).status).toBe(422); // no supportsRoadDistances
  });

  it("reference-distances?method= : default is today's body; haversine is the same pair set; an unsupported method is 422", async () => {
    const base = await request(app).get(`/api/models/${MODEL}/reference-distances`);
    const hav = await request(app).get(`/api/models/${MODEL}/reference-distances`).query({ method: "haversine" });
    expect(base.status).toBe(200);
    expect(hav.status).toBe(200);
    const b = GetReferenceDistancesResponse.parse(base.body);
    const h = GetReferenceDistancesResponse.parse(hav.body);
    expect(h.pairs.map((p) => p.fromId + p.toId).sort()).toEqual(b.pairs.map((p) => p.fromId + p.toId).sort());
    expect(h.pairs.map((p) => p.distance)).not.toEqual(b.pairs.map((p) => p.distance));
    expect(base.headers.etag).not.toBe(hav.headers.etag);
    expect((await request(app).get(`/api/models/${MODEL}/reference-distances`).query({ method: "road" })).status).toBe(422);
    expect((await request(app).get(`/api/models/delivery-teaching-us/reference-distances`).query({ method: "haversine" })).status).toBe(422);
    const gold = await request(app).get(`/api/models/two-echelon-gold-au/reference-distances`);
    expect(GetReferenceDistancesResponse.parse(gold.body).pairs.map((p) => p.leg).sort()).toContain("mine_to_refinery");
  });

  it("MUX-R1 H1: GET precheck judges the Haversine overlay (max-coverage maxDistMi 500 is not blocked)", async () => {
    const id = await create("max-coverage-us", distanceModelInputs("max-coverage-us", { distanceMethod: "haversine", maxDistMi: 500, addedWarehouses: [], addedCustomers: [] }));
    const r = await request(app).get(`/api/scenarios/${id}/precheck`).set("Cookie", cookie);
    expect(r.status).toBe(200);
    expect(r.body.errors.filter((e: { code: string }) => e.code === "no_feasible_route")).toEqual([]);
  });

  it("MUX-R1 L1: a model without distance methods is not stamped", async () => {
    const inputs = { p: 3, distanceBands: [400, 800, 1200, 1600], gap: 0, timeLimitSec: TIME_LIMIT + 7, costAdjustEnabled: false, distanceThreshold: 800, costPerMile: 1, costPerMileOver: 10, laneCostOverrides: [], warehouseOverrides: [], customerOverrides: [] };
    const id = await create("delivery-teaching-us", inputs);
    const solve = await request(app).post(`/api/scenarios/${id}/solve`).set("Cookie", cookie);
    expect(solve.status).toBe(202);
    await untilTerminal(solve.body.jobId);
    hashes.push((await jobRow(solve.body.jobId)).inputsHash);
    const solved = (await request(app).get(`/api/scenarios/${id}`).set("Cookie", cookie)).body;
    expect(solved.result.details).not.toHaveProperty("distanceMethod");
  }, 120_000);

  it("(g, f) a real solve stamps the method, and changing the method alone makes the result stale; (j) WatBot names it", async () => {
    const id = await create(MODEL, inputsFor({ timeLimitSec: TIME_LIMIT + 3 }));
    const solve = await request(app).post(`/api/scenarios/${id}/solve`).set("Cookie", cookie);
    expect(solve.status).toBe(202);
    await untilTerminal(solve.body.jobId);
    const solved = (await request(app).get(`/api/scenarios/${id}`).set("Cookie", cookie)).body;
    expect(solved.stale).toBe(false);
    expect(solved.result.details.distanceMethod).toBe("haversine");
    hashes.push((await jobRow(solve.body.jobId)).inputsHash);

    const [row] = await db.select().from(scenariosTable).where(eq(scenariosTable.id, id));
    expect(summarizeScenario(row!).summary).toContain("distances: Haversine");

    const { distanceMethod: _drop, ...textbookInputs } = solved.inputs;
    const patch = await request(app).patch(`/api/scenarios/${id}`).set("Cookie", cookie).send({ inputs: textbookInputs });
    expect(patch.status).toBe(200);
    expect(patch.body.stale).toBe(true);
    const [after] = await db.select().from(scenariosTable).where(eq(scenariosTable.id, id));
    expect(summarizeScenario(after!).summary).not.toContain("distances:"); // Textbook: nothing to name
  }, 120_000);
});
