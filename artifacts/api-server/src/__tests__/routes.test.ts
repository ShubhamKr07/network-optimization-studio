import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  selectDistinctOn: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  // Some production code paths (e.g. jobRunner's claim-generation sequence)
  // read via a raw db.execute rather than the query builder. Defaulted to
  // zero rows below so any such path flowing through this mocked app
  // resolves safely instead of throwing on an unmocked method.
  execute: vi.fn(),
  transaction: vi.fn(async (cb: (tx: typeof mockDb) => Promise<unknown>) => cb(mockDb)),
}));

const mockEnqueueScenarioSolve = vi.hoisted(() => vi.fn());
const mockGetQueueDepth = vi.hoisted(() => vi.fn(() => 0));
const mockPool = vi.hoisted(() => ({ query: vi.fn(async () => ({ rows: [{ "?column?": 1 }] })) }));
// POSTHOG-2 — posthog is null in this test process (no POSTHOG_API_KEY), so
// `posthog?.capture(...)` in scenarios.ts is normally a silent no-op. Mock a
// minimal stand-in so the 429 capture assertion has something to spy on.
// `withContext`/`options` are only present so app.ts's real
// `setupExpressRequestContext`/`setupExpressErrorHandler` (gated on
// `if (posthog)`, unconditionally registered as middleware for the whole
// test file) don't throw when they wrap every request — no test in this
// file triggers the error-handler path, so `capture`/`withContext` are the
// only members that actually matter.
const mockPosthogCapture = vi.hoisted(() => vi.fn());
const mockPosthogAddPending = vi.hoisted(() => vi.fn());
vi.mock("../lib/posthog.js", () => ({
  posthog: {
    capture: mockPosthogCapture,
    withContext: (_ctx: unknown, fn: () => unknown) => fn(),
    options: {},
    // SM-16 — the members posthog-node's real error handler touches, so a
    // 413 can be shown NOT to reach it.
    addPendingPromise: mockPosthogAddPending,
    getErrorPropertiesBuilder: mockPosthogAddPending,
  },
}));

vi.mock("@workspace/db", () => ({
  db: mockDb,
  WATBOT_MESSAGE_TYPES: [], coursePassagesTable: {}, // routes/index.ts now loads the WatBot router, which reads these at import
  pool: mockPool,
  scenariosTable: { id: "scenarios.id", name: "name", userId: "scenarios.user_id", modelId: "scenarios.model_id", createdAt: "created_at", updatedAt: "updated_at" },
  solveJobsTable: { id: "solve_jobs.id", scenarioId: "solve_jobs.scenario_id", userId: "solve_jobs.user_id", status: "solve_jobs.status", finishedAt: "solve_jobs.finished_at", queuedAt: "solve_jobs.queued_at", resultSummary: "solve_jobs.result_summary", result: "solve_jobs.result", errorCode: "solve_jobs.error_code", failureReason: "solve_jobs.failure_reason", failureStage: "solve_jobs.failure_stage" },
  usersTable: { id: "id", email: "email" },
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((_col: unknown, val: unknown) => ({ col: _col, val })),
  and: vi.fn((...conds: unknown[]) => ({ and: conds })),
  desc: vi.fn((_col: unknown) => ({ desc: _col })),
  inArray: vi.fn((_col: unknown, vals: unknown) => ({ inArray: _col, vals })),
  max: vi.fn((_col: unknown) => ({ max: _col })),
  count: vi.fn(() => ({ count: true })),
  countDistinct: vi.fn((_col: unknown) => ({ countDistinct: _col })),
  // T9 — routes/distanceBands.ts's atomic jsonb_set update. The value is
  // never inspected by these mocks (mockDb.update's `.set` chain just
  // records call args), so a plain tagged-template stand-in is enough to
  // stop this module-level import from being undefined at call time.
  sql: vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => ({ strings, values })),
}));

// IPD1.11 — the real lockedFor adds one cohort-membership SELECT per request, which would consume this file's ordered
// mockReturnValueOnce select queue. The class lock is proven against real Postgres in lockedFor.test.ts; here the caller is
// a student with no class, so lockedFor is exactly the manifest lock (isModelLocked, still controlled by setLockedModelsForTests).
vi.mock("../middlewares/lockedModel.js", async () => {
  const actual = await vi.importActual<typeof import("../middlewares/lockedModel.js")>("../middlewares/lockedModel.js");
  return {
    ...actual,
    modelsOffFor: async () => [] as readonly string[],
    lockedFor: async (_req: unknown, modelId: string | null | undefined) => actual.isModelLocked(modelId),
  };
});

// IPD1.15-fix-api: login builds the auth payload (authUserPayload -> openCohortFor) before it sets the cookie, and the mocked db.select
// queue has no row for that query, so the real lookup answered 500 on every loginAs. The caller here is a student with no class.
vi.mock("../services/cohorts.js", async () => {
  const actual = await vi.importActual<typeof import("../services/cohorts.js")>("../services/cohorts.js");
  return { ...actual, openCohortFor: async () => null };
});

// A5 — derivePublicFailure is a PURE function (no DB/process access) that
// routes/scenarios.ts and routes/solveHistory.ts both call directly; pull
// the REAL implementation through so these routes' error-shape tests
// exercise actual behavior instead of a hand-duplicated stand-in that could
// silently drift from it.
vi.mock("../solver/jobRunner.js", async () => {
  const actual = await vi.importActual<typeof import("../solver/jobRunner.js")>("../solver/jobRunner.js");
  return {
    enqueueScenarioSolve: mockEnqueueScenarioSolve,
    getQueueDepth: mockGetQueueDepth,
    QUEUE_DEPTH_LIMIT: 30,
    derivePublicFailure: actual.derivePublicFailure,
    parsePositiveIntEnv: actual.parsePositiveIntEnv, // watbot/limits.ts reads it at import
  };
});

// SEC-2 — requireAuth's per-request users lookup. Returning the hash loginAs logged
// in with keeps the real password-tag check in play without queueing a users row
// ahead of every mocked db.select below.
vi.mock("../lib/sessionUser.js", async () => {
  const { CURRENT_TERMS_VERSION } = await import("../lib/terms.js");
  return {
    findUserById: async (id: string) => ({ id, email: `${id}@example.com`, role: "student", passwordHash: testPasswordHash, termsVersion: CURRENT_TERMS_VERSION }),
  };
});

import app from "../app.js";
import { CURRENT_TERMS_VERSION } from "../lib/terms.js";
import { WAREHOUSES, CUSTOMERS, BRAZIL_WAREHOUSES, BRAZIL_REGIONS } from "../data/dataset.js";
import { TRANSPORT_COAL_WAREHOUSES, TRANSPORT_COAL_CUSTOMERS } from "../data/transportCoalDataset.js";
import { GOLD_REFINERIES, GOLD_CUSTOMERS } from "../data/twoEchelonDataset.js";
import { JADE_WAREHOUSES, JADE_CUSTOMERS } from "../data/jadeDataset.js";
import { MAX_COVERAGE_CUSTOMERS } from "../data/maxCoverageDataset.js";
import { COST_SUMMARY_TEMPLATE_VERSION, OUTPUT_TEMPLATE_VERSION, JADE_EXPORT_TEMPLATE_VERSION, SERVICE_STATS_TEMPLATE_VERSION } from "../services/templates.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { getManifest } from "../registry/modelRegistry.js";
import { isModelLocked, lockedModelIds, setLockedModelsForTests } from "../middlewares/lockedModel.js";
// Import the (mocked) table symbols so the DELETE regression test can assert
// which table each db.delete call targeted.
import { scenariosTable, solveJobsTable } from "@workspace/db";

// ---------------------------------------------------------------------------
// Chainable drizzle mock
// ---------------------------------------------------------------------------
function makeChain(returnValue: unknown) {
  const chain: Record<string, unknown> = {};
  ["select","from","where","orderBy","insert","values",
   // CH4-2s-2 — "for" (drizzle's `.for("update")` row lock) added so
   // services/scenarioInputWrite.ts's locked SELECT, now called directly
   // from the (real, unmocked) PATCH/import-apply route handlers, resolves
   // through this same mocked chain instead of throwing "chain.for is not a
   // function".
   "returning","update","set","delete","innerJoin","limit","groupBy","as","for"].forEach(m => {
    chain[m] = vi.fn(() => chain);
  });
  (chain as { then: unknown }).then = (resolve: (v: unknown) => void) =>
    Promise.resolve(returnValue).then(resolve);
  return chain;
}

// solve-history's route issues TWO queries: an inner `selectDistinctOn(...).as("latest")`
// subquery, then an outer `select().from(latest)...limit()`. This wires both in one call
// and returns the outer chain so a test can assert `.limit`/`.orderBy` on it.
function configureSolveHistoryMocks(rows: unknown[]) {
  const inner = makeChain([]);
  const sub = { __sub: "latest", queuedAt: "latest.queued_at", id: "latest.id" };
  (inner.as as ReturnType<typeof vi.fn>).mockReturnValue(sub);
  mockDb.selectDistinctOn.mockReturnValueOnce(inner);
  const outer = makeChain(rows);
  mockDb.select.mockReturnValueOnce(outer);
  return { inner, outer, sub };
}

// ---------------------------------------------------------------------------
// Auth helper — logs in as a given user via the real /auth/login route (so the
// session cookie is genuinely signed by the app's own cookie-parser secret)
// and returns the Cookie header value to attach to subsequent requests.
// ---------------------------------------------------------------------------
let testPasswordHash: string;
beforeAll(async () => {
  testPasswordHash = await argon2.hash("test-password");
});

async function loginAs(userId: string): Promise<string> {
  mockDb.select.mockReturnValueOnce(
    makeChain([{ id: userId, email: `${userId}@example.com`, role: "student", passwordHash: testPasswordHash, termsVersion: CURRENT_TERMS_VERSION }]),
  );
  const res = await request(app)
    .post("/api/auth/login")
    .send({ email: `${userId}@example.com`, password: "test-password", acceptTerms: true });
  const setCookie = res.headers["set-cookie"] as unknown as string[];
  return setCookie[0].split(";")[0];
}

// ---------------------------------------------------------------------------
// Base row shapes — one wide scenariosTable row per model.
// ---------------------------------------------------------------------------
const OWNER = "seed-user-id";

const pmedianInputs = {
  p: 3,
  distanceBands: [200, 400, 800, 1600],
  capacityMode: "none",
  uniformCapacity: null,
  warehouseOverrides: [],
  customerOverrides: [],
  gap: 0,
  timeLimitSec: 120,
  addedWarehouses: [],
  addedCustomers: [],
  distanceOverrides: [],
};

const pmedianRow = {
  id: 1,
  name: "Base",
  modelId: "p-median-us",
  userId: OWNER,
  inputs: pmedianInputs,
  result: null,
  solvedAt: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

const transportInputs = {
  distanceBands: [500, 1000, 1500, 2000],
  gap: 0,
  timeLimitSec: 120,
  capacityFactor: 1.0,
  singleSource: false,
  capacityInactive: false,
};

const transportRow = {
  id: 8,
  name: "Coal Base Case",
  modelId: "transport-coal",
  userId: OWNER,
  inputs: transportInputs,
  result: null,
  solvedAt: null,
  createdAt: new Date("2026-01-02T00:00:00Z"),
  updatedAt: new Date("2026-01-02T00:00:00Z"),
};

const brazilInputs = {
  p: 5,
  distanceBands: [500, 1000, 2000, 4000],
  capacityMode: "uniform",
  uniformCapacity: 20000000,
  warehouseOverrides: [],
  customerOverrides: [],
  gap: 0,
  timeLimitSec: 120,
  singleSource: true,
  addedWarehouses: [],
  addedCustomers: [],
  distanceOverrides: [],
};

const brazilRow = {
  id: 10,
  name: "Brazil Base — 20M cap",
  modelId: "p-median-brazil",
  userId: OWNER,
  inputs: brazilInputs,
  result: null,
  solvedAt: null,
  createdAt: new Date("2026-01-03T00:00:00Z"),
  updatedAt: new Date("2026-01-03T00:00:00Z"),
};

const twoEchelonInputs = {
  bomRatio: 1.1,
  refineryOverrides: [],
  customerOverrides: [],
  distanceBands: [500, 1000, 1500, 2000, 2600],
  gap: 0,
  timeLimitSec: 120,
};

const twoEchelonRow = {
  id: 11,
  name: "Gold Base Case",
  modelId: "two-echelon-gold-au",
  userId: OWNER,
  inputs: twoEchelonInputs,
  result: null,
  solvedAt: null,
  createdAt: new Date("2026-01-04T00:00:00Z"),
  updatedAt: new Date("2026-01-04T00:00:00Z"),
};

// jade-T5 — two-echelon-jade-us (Chapter 9, JADE).
const jadeInputs = {
  p: 2,
  distanceBands: [200, 400, 800, 1600],
  gap: 0,
  timeLimitSec: 120,
  warehouseOverrides: [],
  customerOverrides: [],
  plantProductCapability: [],
  addedPlants: [],
  addedWarehouses: [],
  addedCustomers: [],
  distanceOverrides: [],
};

const jadeRow = {
  id: 12,
  name: "JADE Base Case",
  modelId: "two-echelon-jade-us",
  userId: OWNER,
  inputs: jadeInputs,
  result: null,
  solvedAt: null,
  createdAt: new Date("2026-01-05T00:00:00Z"),
  updatedAt: new Date("2026-01-05T00:00:00Z"),
};

// C4.7 — max-coverage-us (Chapter 4). Coverage-mode inputs; distanceBands
// carries THREE ascending boundaries (600, 3000, 5000) deliberately — T3
// (spec Part A, supersedes D19) preserves a supplied band array verbatim, so
// this fixture proves the schema no longer treats a third boundary as a
// stale value to overwrite back to [high, max].
const maxCoverageInputs = {
  p: 3,
  highServiceDistMi: 450,
  maxDistMi: 3400,
  avgServiceDistCapMi: 650,
  coverageFloorDemand: 0,
  gap: 0,
  timeLimitSec: 60,
  capacityMode: "none",
  distanceBands: [450, 1800, 3400],
  warehouseOverrides: [],
  customerOverrides: [],
  addedWarehouses: [],
  addedCustomers: [],
  distanceOverrides: [],
};

const maxCoverageRow = {
  id: 13,
  name: "Max Coverage Base Case",
  modelId: "max-coverage-us",
  userId: OWNER,
  inputs: maxCoverageInputs,
  result: null,
  solvedAt: null,
  createdAt: new Date("2026-01-06T00:00:00Z"),
  updatedAt: new Date("2026-01-06T00:00:00Z"),
};

// Task 12 — delivery-teaching-us (Chapter 5). Shape matches
// deliveryContract.test.ts's own baseInputs().
const deliveryInputs = {
  p: 3,
  distanceBands: [400, 800, 1200, 1600],
  gap: 0,
  timeLimitSec: 120,
  costAdjustEnabled: false,
  distanceThreshold: 800,
  costPerMile: 1,
  costPerMileOver: 10,
  laneCostOverrides: [],
};

const deliveryRow = {
  id: 14,
  name: "Delivery Base Case",
  modelId: "delivery-teaching-us",
  userId: OWNER,
  inputs: deliveryInputs,
  result: null,
  solvedAt: null,
  createdAt: new Date("2026-01-07T00:00:00Z"),
  updatedAt: new Date("2026-01-07T00:00:00Z"),
};

// A8 (SCND Correctness, §2.7.1), fixed under A-fix (F1b/F3) — output-entity
// export 409s only a GENUINELY pre-B legacy-unverified result (neither
// solutionStatus nor terminationReason ever set — see resultEnvelope.ts's
// hasTruthfulStatusEvidence/normalizeLegacyResult). This helper used to
// fabricate `envelopeVersion:2, legacyUnverified:false` directly onto the
// fixture — a shape production code NEVER actually writes without going
// through composePublishedResult (which, pre-A-fix, had zero production
// callers — see resultEnvelope.ts's own header). That let this whole test
// file's "verified/200" fixtures pass for the wrong reason, silently masking
// the real F1 wiring gap. Now produces the TRUTHFUL, ACTUALLY-PRODUCED B
// shape instead: a real `solutionStatus`/`terminationReason` (exactly what
// jobRunner.ts's markSucceeded has written for every solve since Bundle B),
// no `envelopeVersion`/`legacyUnverified` fields at all — B rows never carry
// either. `isLegacyUnverifiedResult` correctly returns false for this shape
// under the fixed rule, same test outcome, honest mechanism.
function verifiedResult<T extends { status: string; objective: number }>(base: T): T & Record<string, unknown> {
  return {
    solutionStatus: base.status,
    terminationReason: base.status === "optimal" ? "optimality_proven" : "unknown",
    achievedGap: 0,
    solverIncumbentObjective: base.objective,
    solverBestBound: base.objective,
    ...base,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetLoginRateLimiterForTests();
  // ch4-lock — every pre-existing test in this file predates the lock and
  // exercises real max-coverage-us/JADE behavior. Unlock for their duration so locking a
  // chapter in production does not silently delete that coverage; the lock's
  // own describe re-arms the set it needs.
  setLockedModelsForTests([]);
  // Defaults: not found / no-op. clearAllMocks() only resets call history, not
  // configured return values, so every mock needs an explicit per-test-file default
  // or a later test can silently inherit an earlier test's mockReturnValue.
  mockDb.select.mockReturnValue(makeChain([]));
  mockDb.update.mockReturnValue(makeChain([]));
  mockDb.delete.mockReturnValue(makeChain([]));
  mockDb.execute.mockResolvedValue({ rows: [] });
  // transaction defaults to running the callback against the shared mockDb,
  // so a route that deletes child rows then the parent resolves in order.
  mockDb.transaction.mockImplementation(async (cb: (tx: typeof mockDb) => Promise<unknown>) => cb(mockDb));
  mockGetQueueDepth.mockReturnValue(0);
});

// ── Health ─────────────────────────────────────────────────────────────────
describe("GET /api/healthz", () => {
  beforeEach(() => {
    mockPool.query.mockReset();
    mockPool.query.mockResolvedValue({ rows: [{ "?column?": 1 }] });
  });

  it("returns 200 with status ok and db ok when the pool responds", async () => {
    const res = await request(app).get("/api/healthz");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "ok", db: "ok" });
    expect(mockPool.query).toHaveBeenCalled();
  });

  it("reports db down (still 200) when the pool query throws", async () => {
    mockPool.query.mockRejectedValueOnce(new Error("connection refused"));
    const res = await request(app).get("/api/healthz");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "ok", db: "down" });
  });
});

// ── Dataset ────────────────────────────────────────────────────────────────
describe("GET /api/dataset", () => {
  it("returns 200 with 26 warehouses and 200 customers", async () => {
    const res = await request(app).get("/api/dataset");
    expect(res.status).toBe(200);
    expect(res.body.warehouses).toHaveLength(WAREHOUSES.length);
    expect(res.body.customers).toHaveLength(CUSTOMERS.length);
  });

  it("warehouse entries have id, city, lat, lng fields", async () => {
    const res = await request(app).get("/api/dataset");
    const wh = res.body.warehouses[0];
    expect(wh).toHaveProperty("id");
    expect(wh).toHaveProperty("city");
    expect(wh).toHaveProperty("lat");
    expect(wh).toHaveProperty("lng");
  });

  it("customer entries have a numeric demand field", async () => {
    const res = await request(app).get("/api/dataset");
    expect(typeof res.body.customers[0].demand).toBe("number");
  });

  it("serves the C2.1-corrected warehouse labels (single source of truth with solve.py)", async () => {
    const res = await request(app).get("/api/dataset");
    const byId = (id: string) => res.body.warehouses.find((w: { id: string }) => w.id === id);
    expect(byId("SFO")).toMatchObject({ city: "San Francisco", state: "CA" });
    expect(byId("STL")).toMatchObject({ city: "St. Louis", state: "MO" });
    expect(byId("LBB")).toMatchObject({ city: "Lubbock - Current WH", state: "TX" });
  });
});

// ── Anonymous access ───────────────────────────────────────────────────────
// A2.2: every scenario endpoint requires a session; none reachable anonymously.
describe("scenario endpoints require authentication", () => {
  it("GET /api/scenarios returns 401 without a session", async () => {
    expect((await request(app).get("/api/scenarios")).status).toBe(401);
  });
  it("POST /api/scenarios returns 401 without a session", async () => {
    expect((await request(app).post("/api/scenarios").send({ name: "x" })).status).toBe(401);
  });
  it("GET /api/scenarios/:id returns 401 without a session", async () => {
    expect((await request(app).get("/api/scenarios/1")).status).toBe(401);
  });
  it("PATCH /api/scenarios/:id returns 401 without a session", async () => {
    expect((await request(app).patch("/api/scenarios/1").send({ inputs: { p: 5 } })).status).toBe(401);
  });
  it("DELETE /api/scenarios/:id returns 401 without a session", async () => {
    expect((await request(app).delete("/api/scenarios/1")).status).toBe(401);
  });
  it("POST /api/scenarios/:id/solve returns 401 without a session", async () => {
    expect((await request(app).post("/api/scenarios/1/solve")).status).toBe(401);
  });
  it("POST /api/scenarios/:id/clone returns 401 without a session", async () => {
    expect((await request(app).post("/api/scenarios/1/clone")).status).toBe(401);
  });
});

// SM-16 — an oversized body is a client error: 413, and PostHog's exception
// capture (Sentry ignores <500, PostHog does not) must never see it.
describe("oversized body (SM-16)", () => {
  it("413 payload_too_large without reaching PostHog's error handler", async () => {
    const cookie = await loginAs(OWNER);
    mockPosthogAddPending.mockClear();
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie).send({ name: "x".repeat(2 * 1024 * 1024 + 10) });
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: "payload_too_large" });
    expect(mockPosthogAddPending).not.toHaveBeenCalled();
  });
});

// ── List scenarios ─────────────────────────────────────────────────────────
// GET /api/scenarios issues a single query against the one scenariosTable.
describe("GET /api/scenarios", () => {
  it("returns 200 with array of the caller's own scenarios", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).get("/api/scenarios").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body[0].id).toBe(1);
    expect(res.body[0].modelId).toBe("p-median-us");
  });

  it("maps dates to ISO strings", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).get("/api/scenarios").set("Cookie", cookie);
    expect(res.body[0].createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("returns rows for every model in one query", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow, transportRow, brazilRow]));
    const res = await request(app).get("/api/scenarios").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(3);
    const ids = res.body.map((s: { modelId: string }) => s.modelId);
    expect(ids).toContain("p-median-us");
    expect(ids).toContain("transport-coal");
    expect(ids).toContain("p-median-brazil");
  });

  it("accepts ?modelId= to scope the list to one chapter's model", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([transportRow]));
    const res = await request(app).get("/api/scenarios?modelId=transport-coal").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].modelId).toBe("transport-coal");
  });
});

// ── Create scenario ────────────────────────────────────────────────────────
describe("POST /api/scenarios", () => {
  it("returns 201 with created p-median-us scenario", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.insert.mockReturnValue(makeChain([{ ...pmedianRow, name: "New" }]));
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie)
      .send({ name: "New", modelId: "p-median-us", inputs: pmedianInputs });
    expect(res.status).toBe(201);
    expect(res.body.name).toBe("New");
    expect(res.body.modelId).toBe("p-median-us");
    expect(res.body.result).toBeNull();
  });

  it("stamps the created scenario with the caller's own userId", async () => {
    const cookie = await loginAs(OWNER);
    const chain = makeChain([{ ...pmedianRow, name: "New" }]);
    mockDb.insert.mockReturnValue(chain);
    await request(app).post("/api/scenarios").set("Cookie", cookie)
      .send({ name: "New", modelId: "p-median-us", inputs: pmedianInputs });
    expect(chain.values).toHaveBeenCalledWith(expect.objectContaining({ userId: OWNER }));
  });

  it("returns 201 with transport scenario when modelId=transport-coal", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.insert.mockReturnValue(makeChain([{ ...transportRow, name: "New Transport" }]));
    const res = await request(app)
      .post("/api/scenarios")
      .set("Cookie", cookie)
      .send({ name: "New Transport", modelId: "transport-coal", inputs: transportInputs });
    expect(res.status).toBe(201);
    expect(res.body.modelId).toBe("transport-coal");
  });

  it("returns 201 with Brazil scenario when modelId=p-median-brazil", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.insert.mockReturnValue(makeChain([{ ...brazilRow, id: 11, name: "Brazil Relaxed", inputs: { ...brazilInputs, singleSource: false } }]));
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie).send({
      name: "Brazil Relaxed",
      modelId: "p-median-brazil",
      inputs: { ...brazilInputs, singleSource: false },
    });
    expect(res.status).toBe(201);
    expect(res.body.modelId).toBe("p-median-brazil");
    expect(res.body.inputs.uniformCapacity).toBe(20000000);
    expect(res.body.inputs.singleSource).toBe(false);
  });

  // jade-T5 — two-echelon-jade-us (Chapter 9, JADE) joins VALID_MODEL_IDS +
  // KNOWN_SCHEMAS in this commit; a genuinely unknown modelId must still 422.
  it("returns 201 with JADE scenario when modelId=two-echelon-jade-us", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.insert.mockReturnValue(makeChain([{ ...jadeRow, name: "New JADE" }]));
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie)
      .send({ name: "New JADE", modelId: "two-echelon-jade-us", inputs: jadeInputs });
    expect(res.status).toBe(201);
    expect(res.body.modelId).toBe("two-echelon-jade-us");
    expect(res.body.inputs.p).toBe(2);
  });

  it("returns 422 when modelId is missing", async () => {
    const cookie = await loginAs(OWNER);
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie).send({ name: "No type" });
    expect(res.status).toBe(422);
  });

  it("returns 422 when modelId is not a recognized model", async () => {
    const cookie = await loginAs(OWNER);
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie)
      .send({ name: "Bad type", modelId: "not_a_real_model", inputs: pmedianInputs });
    expect(res.status).toBe(422);
  });

  it("returns 422 when inputs fails model-specific validation", async () => {
    const cookie = await loginAs(OWNER);
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie)
      .send({ name: "Bad inputs", modelId: "p-median-us", inputs: { ...pmedianInputs, capacityMode: "bogus" } });
    expect(res.status).toBe(422);
  });

  // WF-1 — proves the 422 body is a readable sentence, not a Zod dump.
  it("a rejected scenario input returns a readable sentence, not a Zod dump", async () => {
    const cookie = await loginAs(OWNER);
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie).send({
      name: "bad", modelId: "max-coverage-us",
      inputs: { p: 3, highServiceDistMi: 450, maxDistMi: 3400, avgServiceDistCapMi: 0,
                coverageFloorDemand: 0, gap: 0, timeLimitSec: 120, capacityMode: "none",
                distanceBands: [450], warehouseOverrides: [], customerOverrides: [],
                addedWarehouses: [], addedCustomers: [], distanceOverrides: [] },
    });
    expect(res.status).toBe(422);
    expect(res.body.error).toBe("Average service distance cap must be greater than 0.");
    // The defect this fixes: the body used to be a JSON array.
    expect(res.body.error).not.toContain("{");
    expect(res.body.error).not.toContain("too_small");
  });
});

// ── Get scenario ───────────────────────────────────────────────────────────
describe("GET /api/scenarios/:id", () => {
  it("returns 200 with the matching scenario", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).get("/api/scenarios/1").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(1);
    expect(res.body.modelId).toBe("p-median-us");
  });

  it("returns 200 with Brazil fields when scenario is p-median-brazil", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([brazilRow]));
    const res = await request(app).get("/api/scenarios/10").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.modelId).toBe("p-median-brazil");
    expect(res.body.inputs.p).toBe(5);
    expect(res.body.inputs.uniformCapacity).toBe(20000000);
    expect(res.body.inputs.singleSource).toBe(true);
  });

  it("returns 404 when not found", async () => {
    const cookie = await loginAs(OWNER);
    // Default beforeEach: select returns []
    const res = await request(app).get("/api/scenarios/999").set("Cookie", cookie);
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ error: "Not found" });
  });

  it("returns 404 (not 403) for a scenario owned by a different user", async () => {
    const cookie = await loginAs("other-user-id");
    // The AND-filtered query finds nothing for this caller, same as truly not found.
    mockDb.select.mockReturnValue(makeChain([]));
    const res = await request(app).get("/api/scenarios/1").set("Cookie", cookie);
    expect(res.status).toBe(404);
  });
});

// ── Update scenario ────────────────────────────────────────────────────────
describe("PATCH /api/scenarios/:id", () => {
  it("returns 200 with updated pmedian scenario", async () => {
    const cookie = await loginAs(OWNER);
    const newInputs = { ...pmedianInputs, p: 5 };
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    mockDb.update.mockReturnValue(makeChain([{ ...pmedianRow, inputs: newInputs }]));
    const res = await request(app).patch("/api/scenarios/1").set("Cookie", cookie).send({ inputs: newInputs });
    expect(res.status).toBe(200);
    expect(res.body.inputs.p).toBe(5);
  });

  it("updates transport capacityFactor and singleSource", async () => {
    const cookie = await loginAs(OWNER);
    const newInputs = { ...transportInputs, capacityFactor: 1.1, singleSource: true };
    mockDb.select.mockReturnValue(makeChain([transportRow]));
    mockDb.update.mockReturnValue(makeChain([{ ...transportRow, inputs: newInputs }]));
    const res = await request(app).patch("/api/scenarios/8").set("Cookie", cookie).send({
      inputs: newInputs,
    });
    expect(res.status).toBe(200);
    expect(res.body.inputs.capacityFactor).toBe(1.1);
    expect(res.body.inputs.singleSource).toBe(true);
  });

  it("updates Brazil uniformCapacity and singleSource", async () => {
    const cookie = await loginAs(OWNER);
    const newInputs = { ...brazilInputs, uniformCapacity: 30000000, singleSource: false };
    mockDb.select.mockReturnValue(makeChain([brazilRow]));
    mockDb.update.mockReturnValue(makeChain([{ ...brazilRow, inputs: newInputs }]));
    const res = await request(app).patch("/api/scenarios/10").set("Cookie", cookie).send({
      inputs: newInputs,
    });
    expect(res.status).toBe(200);
    expect(res.body.inputs.uniformCapacity).toBe(30000000);
    expect(res.body.inputs.singleSource).toBe(false);
  });

  it("returns 404 when not found", async () => {
    const cookie = await loginAs(OWNER);
    // Default: select returns [] → 404
    const res = await request(app).patch("/api/scenarios/999").set("Cookie", cookie).send({ inputs: pmedianInputs });
    expect(res.status).toBe(404);
  });

  it("returns 404 (not 403) when patching a scenario owned by a different user", async () => {
    const cookie = await loginAs("other-user-id");
    mockDb.select.mockReturnValue(makeChain([]));
    mockDb.update.mockReturnValue(makeChain([]));
    const res = await request(app).patch("/api/scenarios/1").set("Cookie", cookie).send({ inputs: pmedianInputs });
    expect(res.status).toBe(404);
  });

  it("returns 422 when the body includes modelId (fixed at creation)", async () => {
    const cookie = await loginAs(OWNER);
    const res = await request(app).patch("/api/scenarios/1").set("Cookie", cookie)
      .send({ inputs: pmedianInputs, modelId: "transport-coal" });
    expect(res.status).toBe(422);
  });

  // A-fix (F2) — `result` is solver-owned; a client can never PATCH it.
  // Before this fix, `body.result` was read and written verbatim with no
  // schema constraining it — a real, confirmed vector for an owner to
  // self-certify a fabricated `{envelopeVersion:2, legacyUnverified:false}`
  // result and pass the output-export legacy-unverified gate with no real
  // solve having run.
  it("returns 422 when the body includes result (solver-owned, never client-settable) and never writes it", async () => {
    const cookie = await loginAs(OWNER);
    const forged = {
      envelopeVersion: 2, status: "optimal", solutionStatus: "optimal",
      terminationReason: "optimality_proven", achievedGap: 0,
      solverIncumbentObjective: 1, solverBestBound: 1, objective: 1,
      runTimeSec: 0.01, quality: "Proven optimal", edges: [], metrics: {},
      details: {}, solverUsed: "CBC", infeasibilityReason: null,
      requestedGap: null, requestedGapSource: null,
      requestedTimeLimitSec: null, requestedTimeLimitSource: null,
      legacyUnverified: false,
    };
    const res = await request(app).patch("/api/scenarios/1").set("Cookie", cookie)
      .send({ result: forged });
    expect(res.status).toBe(422);
    // The forgery attempt never reaches db.update at all.
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it("returns 422 for a result-forgery attempt even when combined with a legitimate inputs change (the whole request is rejected, not partially applied)", async () => {
    const cookie = await loginAs(OWNER);
    const res = await request(app).patch("/api/scenarios/1").set("Cookie", cookie)
      .send({ inputs: pmedianInputs, result: { status: "optimal" } });
    expect(res.status).toBe(422);
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it("returns 422 when inputs fails model-specific validation", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).patch("/api/scenarios/1").set("Cookie", cookie)
      .send({ inputs: { ...pmedianInputs, capacityMode: "bogus" } });
    expect(res.status).toBe(422);
  });
});

// ── T1 (Input Map v2) / follow-up item 3 — auto-estimate distance normalizer
// Applied on every persist path (POST create, PATCH, import/apply) for
// p-median-us, transport-coal, and two-echelon-gold-au, right before the DB
// write — see routes/scenarios.ts's normalizeAddedEntityDistances /
// services/autoDistance.ts.
describe("T1 — auto-estimate distance normalizer (p-median-us persist paths)", () => {
  const newWarehouse = { id: "WH-NEW1", city: "Reno", state: "NV", lat: 39.53, lng: -119.81, status: "active" };

  it("POST /api/scenarios: an added warehouse with no distanceOverrides gets estimated rows to every active customer", async () => {
    const cookie = await loginAs(OWNER);
    const inputsWithAddedWarehouse = { ...pmedianInputs, addedWarehouses: [newWarehouse] };
    const chain = makeChain([{ ...pmedianRow, inputs: inputsWithAddedWarehouse }]);
    mockDb.insert.mockReturnValue(chain);
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie)
      .send({ name: "New", modelId: "p-median-us", inputs: inputsWithAddedWarehouse });
    expect(res.status).toBe(201);
    const insertArgs = (chain.values as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: { distanceOverrides: Array<{ fromId: string; toId: string; estimated?: boolean }> };
    };
    const fromNew = insertArgs.inputs.distanceOverrides.filter((o) => o.fromId === "WH-NEW1");
    expect(fromNew.length).toBe(CUSTOMERS.length);
    expect(fromNew.every((o) => o.estimated === true)).toBe(true);
  });

  it("PATCH /api/scenarios/:id: an added warehouse gets estimated rows filled in on save", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const newInputs = { ...pmedianInputs, addedWarehouses: [newWarehouse] };
    const chain = makeChain([{ ...pmedianRow, inputs: newInputs }]);
    mockDb.update.mockReturnValue(chain);
    const res = await request(app).patch("/api/scenarios/1").set("Cookie", cookie).send({ inputs: newInputs });
    expect(res.status).toBe(200);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: { distanceOverrides: Array<{ fromId: string; estimated?: boolean }> };
    };
    const fromNew = setArgs.inputs.distanceOverrides.filter((o) => o.fromId === "WH-NEW1");
    expect(fromNew.length).toBe(CUSTOMERS.length);
    expect(fromNew.every((o) => o.estimated === true)).toBe(true);
  });

  it("POST /api/scenarios/:id/import/apply: an ADD-classified warehouse row gets estimated distances filled on save", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const chain = makeChain([{ ...pmedianRow, inputs: pmedianInputs }]);
    mockDb.update.mockReturnValue(chain);
    // T11 — blank id is the ADD trigger now; "WH-NEW1" goes in display_code
    // instead. The persisted id is a server-minted uid, unknown ahead of
    // time — look it up via displayCode rather than hardcoding it.
    const addCsv = "template_version,id,display_code,city,state,lat,lng,capacity,status\n1,,WH-NEW1,Reno,NV,39.53,-119.81,50000,active\n";
    const res = await request(app).post("/api/scenarios/1/import/apply").set("Cookie", cookie)
      .send({ entity: "warehouses", csvText: addCsv, mode: "all_or_nothing" });
    expect(res.status).toBe(200);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: {
        distanceOverrides: Array<{ fromId: string; estimated?: boolean }>;
        addedWarehouses: Array<{ id: string; displayCode?: string }>;
      };
    };
    const addedId = setArgs.inputs.addedWarehouses.find((w) => w.displayCode === "WH-NEW1")!.id;
    expect(addedId).toMatch(/^aw-/);
    const fromNew = setArgs.inputs.distanceOverrides.filter((o) => o.fromId === addedId);
    expect(fromNew.length).toBe(CUSTOMERS.length);
    expect(fromNew.every((o) => o.estimated === true)).toBe(true);
  });

  it("PATCH /api/scenarios/:id: transport-coal inputs with no added mines/stations pass through the normalizer as a no-op", async () => {
    const cookie = await loginAs(OWNER);
    const newInputs = { ...transportInputs, capacityFactor: 1.2 };
    mockDb.select.mockReturnValue(makeChain([transportRow]));
    const chain = makeChain([{ ...transportRow, inputs: newInputs }]);
    mockDb.update.mockReturnValue(chain);
    const res = await request(app).patch("/api/scenarios/8").set("Cookie", cookie).send({ inputs: newInputs });
    expect(res.status).toBe(200);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as { inputs: Record<string, unknown> };
    // The normalizer now runs for transport-coal too (follow-up item 3), but
    // with no addedMines/addedStations there's nothing to fill — the
    // persisted capacityFactor edit survives and laneCostOverrides stays
    // empty (transportLpInputsSchema has no `distanceOverrides` field at
    // all; its own override array is `laneCostOverrides`).
    expect(setArgs.inputs.capacityFactor).toBe(1.2);
    expect(setArgs.inputs).not.toHaveProperty("distanceOverrides");
    expect(setArgs.inputs.laneCostOverrides).toEqual([]);
  });
});

// ── follow-up item 3 — auto-estimate normalizer, transport-coal + two-echelon
describe("follow-up item 3 — auto-estimate distance normalizer (transport-coal, two-echelon-gold-au)", () => {
  const newMine = { id: "MINE-NEW1", city: "Reno", state: "NV", lat: 39.53, lng: -119.81 };
  const newRefinery = { id: "REF-NEW1", city: "Perth", state: "WA", lat: -31.9505, lng: 115.8605, status: "active" };

  it("PATCH /api/scenarios/:id: transport-coal — an added mine gets estimated lane costs to every station", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([transportRow]));
    const newInputs = { ...transportInputs, addedMines: [newMine] };
    const chain = makeChain([{ ...transportRow, inputs: newInputs }]);
    mockDb.update.mockReturnValue(chain);
    const res = await request(app).patch("/api/scenarios/8").set("Cookie", cookie).send({ inputs: newInputs });
    expect(res.status).toBe(200);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: { laneCostOverrides: Array<{ fromId: string; toId: string; estimated?: boolean }> };
    };
    const fromNew = setArgs.inputs.laneCostOverrides.filter((o) => o.fromId === "MINE-NEW1");
    expect(fromNew.length).toBe(TRANSPORT_COAL_CUSTOMERS.length);
    expect(fromNew.every((o) => o.estimated === true)).toBe(true);
  });

  it("PATCH /api/scenarios/:id: two-echelon-gold-au — an added refinery gets both legs estimated (mine->refinery + refinery->every customer)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([twoEchelonRow]));
    const newInputs = { ...twoEchelonInputs, addedRefineries: [newRefinery] };
    const chain = makeChain([{ ...twoEchelonRow, inputs: newInputs }]);
    mockDb.update.mockReturnValue(chain);
    const res = await request(app).patch("/api/scenarios/11").set("Cookie", cookie).send({ inputs: newInputs });
    expect(res.status).toBe(200);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: { distanceOverrides: Array<{ fromId: string; toId: string; estimated?: boolean }> };
    };
    const mineLeg = setArgs.inputs.distanceOverrides.filter((o) => o.toId === "REF-NEW1");
    expect(mineLeg.length).toBe(1); // one fixed mine
    expect(mineLeg[0].estimated).toBe(true);
    const customerLeg = setArgs.inputs.distanceOverrides.filter((o) => o.fromId === "REF-NEW1");
    expect(customerLeg.length).toBe(GOLD_CUSTOMERS.length);
    expect(customerLeg.every((o) => o.estimated === true)).toBe(true);
  });

  it("PATCH /api/scenarios/:id: p-median-brazil — an added warehouse gets estimated rows to every region (B2-T2)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([brazilRow]));
    const newInputs = { ...brazilInputs, addedWarehouses: [{ id: "BW-NEW1", city: "Reno", state: "NV", lat: 39.53, lng: -119.81, status: "active" }] };
    const chain = makeChain([{ ...brazilRow, inputs: newInputs }]);
    mockDb.update.mockReturnValue(chain);
    const res = await request(app).patch("/api/scenarios/10").set("Cookie", cookie).send({ inputs: newInputs });
    expect(res.status).toBe(200);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: { distanceOverrides: Array<{ fromId: string; estimated?: boolean }> };
    };
    // B2-T2 closed the boundary the old comment described — p-median-brazil
    // now has its own estimator (fillEstimatedBrazilDistances).
    const fromNew = setArgs.inputs.distanceOverrides.filter((o) => o.fromId === "BW-NEW1");
    expect(fromNew.length).toBe(BRAZIL_REGIONS.length);
    expect(fromNew.every((o) => o.estimated === true)).toBe(true);
  });

  it("POST /api/scenarios: p-median-brazil — an added warehouse with no distanceOverrides gets estimated rows to every region", async () => {
    const cookie = await loginAs(OWNER);
    const inputsWithAddedWarehouse = { ...brazilInputs, addedWarehouses: [{ id: "BW-NEW2", city: "Curitiba", state: "PR", lat: -25.43, lng: -49.27, status: "active" }] };
    const chain = makeChain([{ ...brazilRow, inputs: inputsWithAddedWarehouse }]);
    mockDb.insert.mockReturnValue(chain);
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie)
      .send({ name: "New Brazil", modelId: "p-median-brazil", inputs: inputsWithAddedWarehouse });
    expect(res.status).toBe(201);
    const insertArgs = (chain.values as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: { distanceOverrides: Array<{ fromId: string; toId: string; estimated?: boolean }> };
    };
    const fromNew = insertArgs.inputs.distanceOverrides.filter((o) => o.fromId === "BW-NEW2");
    expect(fromNew.length).toBe(BRAZIL_REGIONS.length);
    expect(fromNew.every((o) => o.estimated === true)).toBe(true);
  });

  // NOTE (B2-T2): import/apply for p-median-brazil is NOT covered here —
  // routes/scenarios.ts's import/apply route still hard-gates
  // `scenario.modelId !== "p-median-us" && ... !== "transport-coal" && ...
  // !== "two-echelon-gold-au"` to a flat 422 ("Import is not supported for
  // this model"), independent of this task's estimator work. Verified live
  // against this exact test (422 received). Wiring Brazil into the
  // import/export gate is a real remaining gap for whichever task owns
  // Brazil's CSV import/export UI (see this task's report to the
  // controller) — out of scope for T2 (estimators only).
});

// jade-T12 (Chapter 9 JADE, Gate 6.5) — auto-estimate normalizer, fourth
// writer of routes/scenarios.ts's normalizeAddedEntityDistances (after
// T5/T6/T7). Both legs (plant_to_warehouse, warehouse_to_customer) fill
// `estimated: true` rows on POST/PATCH/import-apply; base<->base pairs are
// never touched (e2e_accuracy.py's JADE anchor stays unaffected).
describe("jade-T12 — auto-estimate distance normalizer (two-echelon-jade-us)", () => {
  const newWarehouse = { id: "WH-NEW1", city: "Reno", state: "NV", lat: 39.53, lng: -119.81, status: "active" };
  const newPlant = { id: "PLANT-NEW1", city: "Denver", state: "CO", lat: 39.7392, lng: -104.9903 };

  it("POST /api/scenarios: an added warehouse with no distanceOverrides gets BOTH legs estimated (plant->warehouse + warehouse->every customer)", async () => {
    const cookie = await loginAs(OWNER);
    const inputsWithAddedWarehouse = { ...jadeInputs, addedWarehouses: [newWarehouse] };
    const chain = makeChain([{ ...jadeRow, inputs: inputsWithAddedWarehouse }]);
    mockDb.insert.mockReturnValue(chain);
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie)
      .send({ name: "New JADE", modelId: "two-echelon-jade-us", inputs: inputsWithAddedWarehouse });
    expect(res.status).toBe(201);
    const insertArgs = (chain.values as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: { distanceOverrides: Array<{ leg: string; fromId: string; toId: string; estimated?: boolean }> };
    };
    const inboundToNew = insertArgs.inputs.distanceOverrides.filter((o) => o.leg === "plant_to_warehouse" && o.toId === "WH-NEW1");
    expect(inboundToNew.every((o) => o.estimated === true)).toBe(true);
    const outboundFromNew = insertArgs.inputs.distanceOverrides.filter((o) => o.leg === "warehouse_to_customer" && o.fromId === "WH-NEW1");
    expect(outboundFromNew.length).toBe(JADE_CUSTOMERS.length);
    expect(outboundFromNew.every((o) => o.estimated === true)).toBe(true);
  });

  it("PATCH /api/scenarios/:id: an added plant gets a plant->warehouse leg estimated to every active warehouse", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([jadeRow]));
    const newInputs = { ...jadeInputs, addedPlants: [newPlant] };
    const chain = makeChain([{ ...jadeRow, inputs: newInputs }]);
    mockDb.update.mockReturnValue(chain);
    const res = await request(app).patch("/api/scenarios/12").set("Cookie", cookie).send({ inputs: newInputs });
    expect(res.status).toBe(200);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: { distanceOverrides: Array<{ leg: string; fromId: string; toId: string; estimated?: boolean }> };
    };
    const fromNewPlant = setArgs.inputs.distanceOverrides.filter((o) => o.leg === "plant_to_warehouse" && o.fromId === "PLANT-NEW1");
    expect(fromNewPlant.length).toBe(JADE_WAREHOUSES.length);
    expect(fromNewPlant.every((o) => o.estimated === true)).toBe(true);
  });

  it("POST /api/scenarios/:id/import/apply: an ADD-classified warehouse row gets both legs' estimated distances filled on save", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([jadeRow]));
    const chain = makeChain([{ ...jadeRow, inputs: jadeInputs }]);
    mockDb.update.mockReturnValue(chain);
    const addCsv = "template_version,id,display_code,city,state,lat,lng,capacity,status\n1,,WH-NEW1,Reno,NV,39.53,-119.81,,active\n";
    const res = await request(app).post("/api/scenarios/12/import/apply").set("Cookie", cookie)
      .send({ entity: "warehouses", csvText: addCsv, mode: "all_or_nothing" });
    expect(res.status).toBe(200);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: {
        distanceOverrides: Array<{ leg: string; fromId: string; toId: string; estimated?: boolean }>;
        addedWarehouses: Array<{ id: string; displayCode?: string }>;
      };
    };
    const addedId = setArgs.inputs.addedWarehouses.find((w) => w.displayCode === "WH-NEW1")!.id;
    expect(addedId).toMatch(/^aw-/);
    const outbound = setArgs.inputs.distanceOverrides.filter((o) => o.leg === "warehouse_to_customer" && o.fromId === addedId);
    expect(outbound.length).toBe(JADE_CUSTOMERS.length);
    expect(outbound.every((o) => o.estimated === true)).toBe(true);
  });
});

// ch9-tc-4 — the real production write path (PATCH + clone), not just
// buildPayload/the Zod schema in isolation. Registration point 4 is silent
// if missed: an unlisted field in buildPayload never reaches the solver,
// but a dropped field on the PERSIST side is just as silent — a PATCH that
// "succeeds" while quietly discarding transportCosts would look identical
// to a correct one from the client's point of view.
//
// Fix round (review rejection): every assertion below reads the argument the
// ROUTE handed to `chain.set`/`chain.values` (i.e. what
// applyScenarioInputWrite/deriveServerOwnedInputs actually computed), never
// the mocked RETURN value a test itself authored — asserting on the mocked
// return would pass even if the production write path silently stripped the
// field, since this suite controls that return value directly. The real
// jsonb round trip this mocked suite structurally cannot prove is covered
// instead by jadeTransportCostsPersistence.test.ts (real Postgres).
describe("ch9-tc — transportCosts write path (two-echelon-jade-us)", () => {
  const RATES = { icTransCost: 0.09, icMinTrans: 5, obTransCost: 0.15, obMinTrans: 0 };

  it("persists all four transportCosts fields through the production write path", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([jadeRow]));
    const withRates = { ...jadeInputs, transportCosts: RATES };
    const chain = makeChain([{ ...jadeRow, inputs: withRates }]);
    mockDb.update.mockReturnValue(chain);
    const res = await request(app).patch("/api/scenarios/12").set("Cookie", cookie).send({ inputs: withRates });
    expect(res.status).toBe(200);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: { transportCosts?: unknown };
    };
    expect(setArgs.inputs.transportCosts).toEqual(RATES);
  });

  it("a reset (key omitted) persists as absent, not as the textbook literals", async () => {
    const cookie = await loginAs(OWNER);
    const withRates = { ...jadeInputs, transportCosts: RATES };
    // Scenario currently has custom rates persisted; the PATCH under test
    // omits the key entirely (the UI's "reset to textbook" action).
    mockDb.select.mockReturnValue(makeChain([{ ...jadeRow, inputs: withRates }]));
    const { transportCosts, ...withoutRates } = withRates;
    const chain = makeChain([{ ...jadeRow, inputs: withoutRates }]);
    mockDb.update.mockReturnValue(chain);
    const res = await request(app).patch("/api/scenarios/12").set("Cookie", cookie).send({ inputs: withoutRates });
    expect(res.status).toBe(200);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: Record<string, unknown>;
    };
    // Not merely "not RATES" -- genuinely absent (key missing, not just
    // undefined-valued), so a reset scenario stays indistinguishable from
    // one never edited (ch9-tc's hashing invariant). Checked on the value
    // the route actually computed and handed to the DB, not the mocked
    // return this test itself authored.
    expect("transportCosts" in setArgs.inputs).toBe(false);
  });

  it("rejects a partial transportCosts object with 422", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([jadeRow]));
    const res = await request(app).patch("/api/scenarios/12").set("Cookie", cookie)
      .send({ inputs: { ...jadeInputs, transportCosts: { icTransCost: 0.09 } } });
    expect(res.status).toBe(422);
  });

  it("clone preserves absent-vs-present semantics", async () => {
    const cookie = await loginAs(OWNER);
    const withRates = { ...jadeInputs, transportCosts: RATES };
    mockDb.select.mockReturnValue(makeChain([{ ...jadeRow, inputs: withRates }]));
    const chainWithRates = makeChain([{ ...jadeRow, id: 20, inputs: withRates }]);
    mockDb.insert.mockReturnValue(chainWithRates);
    const cloneWithRates = await request(app).post("/api/scenarios/12/clone").set("Cookie", cookie);
    expect(cloneWithRates.status).toBe(201);
    const insertArgsWithRates = (chainWithRates.values as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: { transportCosts?: unknown };
    };
    expect(insertArgsWithRates.inputs.transportCosts).toEqual(RATES);

    mockDb.select.mockReturnValue(makeChain([jadeRow]));
    const chainBare = makeChain([{ ...jadeRow, id: 21 }]);
    mockDb.insert.mockReturnValue(chainBare);
    const cloneBare = await request(app).post("/api/scenarios/12/clone").set("Cookie", cookie);
    expect(cloneBare.status).toBe(201);
    const insertArgsBare = (chainBare.values as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: Record<string, unknown>;
    };
    expect("transportCosts" in insertArgsBare.inputs).toBe(false);
  });
});

// C4.7 (Chapter 4, max-coverage-us) — auto-estimate normalizer, sixth
// writer of routes/scenarios.ts's normalizeAddedEntityDistances. Fills
// missing added-entity warehouse<->customer distances as RAW-mile
// `estimated: true` rows on all three persist paths (POST create, PATCH,
// import/apply). The maxCoverageInputsSchema reparse on each of these paths no
// longer overwrites `distanceBands` (T3, spec Part A supersedes D19) — the
// fixture's supplied 3-boundary array passes through unchanged.
describe("C4.7 — auto-estimate distance normalizer (max-coverage-us)", () => {
  const newWarehouse = { id: "wh-new1", city: "Bristol", state: "VA", lat: 36.5951, lng: -82.1857, status: "active" };

  it("POST /api/scenarios: an added warehouse with no distanceOverrides gets estimated rows to every active customer, at raw miles", async () => {
    const cookie = await loginAs(OWNER);
    const inputsWithAddedWarehouse = { ...maxCoverageInputs, addedWarehouses: [newWarehouse] };
    const chain = makeChain([{ ...maxCoverageRow, inputs: inputsWithAddedWarehouse }]);
    mockDb.insert.mockReturnValue(chain);
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie)
      .send({ name: "New Max Coverage", modelId: "max-coverage-us", inputs: inputsWithAddedWarehouse });
    expect(res.status).toBe(201);
    const insertArgs = (chain.values as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: { distanceOverrides: Array<{ fromId: string; toId: string; distance: number; estimated?: boolean }>; distanceBands: number[] };
    };
    const fromNew = insertArgs.inputs.distanceOverrides.filter((o) => o.fromId === "wh-new1");
    expect(fromNew.length).toBe(MAX_COVERAGE_CUSTOMERS.length);
    expect(fromNew.every((o) => o.estimated === true)).toBe(true);
    // All values are raw miles (positive), never 0.
    expect(fromNew.every((o) => o.distance > 0)).toBe(true);
    // T3 — bands are free: the supplied 3-boundary array is preserved verbatim.
    expect(insertArgs.inputs.distanceBands).toEqual([450, 1800, 3400]);
  });

  it("PATCH /api/scenarios/:id: an added warehouse gets estimated rows filled in on save", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([maxCoverageRow]));
    const newInputs = { ...maxCoverageInputs, addedWarehouses: [newWarehouse] };
    const chain = makeChain([{ ...maxCoverageRow, inputs: newInputs }]);
    mockDb.update.mockReturnValue(chain);
    const res = await request(app).patch("/api/scenarios/13").set("Cookie", cookie).send({ inputs: newInputs });
    expect(res.status).toBe(200);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: { distanceOverrides: Array<{ fromId: string; estimated?: boolean }>; distanceBands: number[] };
    };
    const fromNew = setArgs.inputs.distanceOverrides.filter((o) => o.fromId === "wh-new1");
    expect(fromNew.length).toBe(MAX_COVERAGE_CUSTOMERS.length);
    expect(fromNew.every((o) => o.estimated === true)).toBe(true);
    // T3 — bands are free: the supplied 3-boundary array is preserved verbatim.
    expect(setArgs.inputs.distanceBands).toEqual([450, 1800, 3400]);
  });

  it("POST /api/scenarios/:id/import/apply: an ADD-classified warehouse row gets estimated distances filled on save", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([maxCoverageRow]));
    const chain = makeChain([{ ...maxCoverageRow, inputs: maxCoverageInputs }]);
    mockDb.update.mockReturnValue(chain);
    // Blank id is the ADD trigger; the display code goes in display_code and
    // the persisted id is a server-minted `aw-` uid. max-coverage-us has no
    // capacity, so the capacity column is left blank.
    const addCsv = "template_version,id,display_code,city,state,lat,lng,capacity,status\n1,,WH-NEW1,Bristol,VA,36.5951,-82.1857,,active\n";
    const res = await request(app).post("/api/scenarios/13/import/apply").set("Cookie", cookie)
      .send({ entity: "warehouses", csvText: addCsv, mode: "all_or_nothing" });
    expect(res.status).toBe(200);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: {
        distanceOverrides: Array<{ fromId: string; estimated?: boolean }>;
        addedWarehouses: Array<{ id: string; displayCode?: string }>;
      };
    };
    const addedId = setArgs.inputs.addedWarehouses.find((w) => w.displayCode === "WH-NEW1")!.id;
    expect(addedId).toMatch(/^aw-/);
    const fromNew = setArgs.inputs.distanceOverrides.filter((o) => o.fromId === addedId);
    expect(fromNew.length).toBe(MAX_COVERAGE_CUSTOMERS.length);
    expect(fromNew.every((o) => o.estimated === true)).toBe(true);
  });

  // T3 (spec Part A, supersedes D19) — a `distances` import/apply that stages
  // no band change at all leaves a previously-supplied 3-boundary
  // distanceBands array untouched, because the normalizer's maxCoverageInputsSchema
  // reparse no longer overwrites a supplied array on any persist path.
  it("POST /api/scenarios/:id/import/apply (distances): a supplied 3-boundary distanceBands array is preserved verbatim", async () => {
    const cookie = await loginAs(OWNER);
    // maxCoverageRow.inputs.distanceBands is [600, 3000, 5000].
    mockDb.select.mockReturnValue(makeChain([maxCoverageRow]));
    const chain = makeChain([{ ...maxCoverageRow, inputs: maxCoverageInputs }]);
    mockDb.update.mockReturnValue(chain);
    const distancesCsv = "template_version,from_id,to_id,distance\n1,ALN,C1,123.4\n";
    const res = await request(app).post("/api/scenarios/13/import/apply").set("Cookie", cookie)
      .send({ entity: "distances", csvText: distancesCsv, mode: "all_or_nothing" });
    expect(res.status).toBe(200);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: { distanceBands: number[]; distanceOverrides: Array<{ fromId: string; toId: string; distance: number }> };
    };
    expect(setArgs.inputs.distanceBands).toEqual([450, 1800, 3400]);
    // The staged override was applied (base<->base pair, so it is a real
    // override the estimator then leaves untouched).
    const staged = setArgs.inputs.distanceOverrides.find((o) => o.fromId === "ALN" && o.toId === "C1");
    expect(staged?.distance).toBe(123.4);
  });
});

// T3 (spec Part A, supersedes D19) — dedicated route-level proof that the
// [high,max] overwrite is gone on the two JSON write paths. The distances
// import/apply write-path proof lives in importMultiModelRoundTrip.test.ts
// (a route-level assertion the applied bands land in scenario storage).
describe("max-coverage-us — distanceBands preserved verbatim on JSON write paths (T3)", () => {
  it("POST /scenarios (create) preserves a supplied band array verbatim", async () => {
    const cookie = await loginAs(OWNER);
    const supplied = { ...maxCoverageInputs, distanceBands: [600, 1200, 2400, 5000] };
    const chain = makeChain([{ ...maxCoverageRow, inputs: supplied }]);
    mockDb.insert.mockReturnValue(chain);
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie)
      .send({ name: "Max Coverage Free Bands", modelId: "max-coverage-us", inputs: supplied });
    expect(res.status).toBe(201);
    const insertArgs = (chain.values as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: { distanceBands: number[] };
    };
    expect(insertArgs.inputs.distanceBands).toEqual([600, 1200, 2400, 5000]);
  });

  it("POST /scenarios (create) derives [high,max] ONLY when distanceBands is omitted", async () => {
    const cookie = await loginAs(OWNER);
    const { distanceBands: _omit, ...withoutBands } = maxCoverageInputs;
    void _omit;
    const chain = makeChain([{ ...maxCoverageRow, inputs: maxCoverageInputs }]);
    mockDb.insert.mockReturnValue(chain);
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie)
      .send({ name: "Max Coverage Legacy", modelId: "max-coverage-us", inputs: withoutBands });
    expect(res.status).toBe(201);
    const insertArgs = (chain.values as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: { distanceBands: number[] };
    };
    expect(insertArgs.inputs.distanceBands).toEqual([withoutBands.highServiceDistMi, withoutBands.maxDistMi]);
  });

  it("PATCH /scenarios/:id (whole-input) preserves a supplied band array verbatim", async () => {
    const cookie = await loginAs(OWNER);
    // CH4-2s-2 — mockReturnValue (not Once): applyScenarioInputWrite issues
    // its own locked SELECT inside the transaction, on top of the route's
    // own lock-check SELECT, so this request now makes two select() calls.
    mockDb.select.mockReturnValue(makeChain([maxCoverageRow]));
    const supplied = { ...maxCoverageInputs, distanceBands: [600, 1200, 2400, 5000] };
    const chain = makeChain([{ ...maxCoverageRow, inputs: supplied }]);
    mockDb.update.mockReturnValue(chain);
    const res = await request(app).patch("/api/scenarios/13").set("Cookie", cookie).send({ inputs: supplied });
    expect(res.status).toBe(200);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: { distanceBands: number[] };
    };
    expect(setArgs.inputs.distanceBands).toEqual([600, 1200, 2400, 5000]);
  });

  it("PATCH /scenarios/:id (whole-input) derives [high,max] ONLY when distanceBands is omitted", async () => {
    const cookie = await loginAs(OWNER);
    // CH4-2s-2 — see the sibling test above: two select() calls now happen.
    mockDb.select.mockReturnValue(makeChain([maxCoverageRow]));
    const { distanceBands: _omit, ...withoutBands } = maxCoverageInputs;
    void _omit;
    const chain = makeChain([{ ...maxCoverageRow, inputs: maxCoverageInputs }]);
    mockDb.update.mockReturnValue(chain);
    const res = await request(app).patch("/api/scenarios/13").set("Cookie", cookie).send({ inputs: withoutBands });
    expect(res.status).toBe(200);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: { distanceBands: number[] };
    };
    expect(setArgs.inputs.distanceBands).toEqual([withoutBands.highServiceDistMi, withoutBands.maxDistMi]);
  });

  it("rejects maxDistMi <= highServiceDistMi at the route boundary", async () => {
    const cookie = await loginAs(OWNER);
    const invalid = { ...maxCoverageInputs, highServiceDistMi: 450, maxDistMi: 450 };
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie)
      .send({ name: "Max Coverage Invalid", modelId: "max-coverage-us", inputs: invalid });
    expect(res.status).toBe(422);
  });
});

// CH4OS (spec 2026-10-10 §3) — `objective` is conditionally client-authored.
// Floor 0: stored as sent, or absent (precheck's objective_required then blocks
// the solve). Positive floor: stored as sent; absent is stored as
// "min_distance" — no rejection path. Asserted on what the route hands the (mocked) DB.
describe("CH4OS — objective on every write path", () => {
  function insertedInputs(chain: ReturnType<typeof makeChain>): Record<string, unknown> {
    const args = (chain.values as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: Record<string, unknown>;
    };
    return args.inputs;
  }
  function setArgsOf(chain: ReturnType<typeof makeChain>) {
    return (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      inputs: Record<string, unknown>;
      solveInputRevision?: unknown;
    };
  }

  it("CREATE at floor 0 with no objective stores it ABSENT", async () => {
    const cookie = await loginAs(OWNER);
    const chain = makeChain([maxCoverageRow]);
    mockDb.insert.mockReturnValue(chain);
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie)
      .send({ name: "ch4 unchosen", modelId: "max-coverage-us", inputs: maxCoverageInputs });
    expect(res.status).toBe(201);
    expect("objective" in insertedInputs(chain)).toBe(false);
  });

  it("CREATE at floor 0 stores the student's objective as sent", async () => {
    const cookie = await loginAs(OWNER);
    const chain = makeChain([maxCoverageRow]);
    mockDb.insert.mockReturnValue(chain);
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie)
      .send({ name: "ch4 m2", modelId: "max-coverage-us", inputs: { ...maxCoverageInputs, objective: "min_distance" } });
    expect(res.status).toBe(201);
    expect(insertedInputs(chain).objective).toBe("min_distance");
  });

  it("CREATE at a positive floor keeps a sent `coverage` (Model 1 ignores the floor) — not a 422", async () => {
    const cookie = await loginAs(OWNER);
    const chain = makeChain([maxCoverageRow]);
    mockDb.insert.mockReturnValue(chain);
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie)
      .send({ name: "ch4 seq", modelId: "max-coverage-us", inputs: { ...maxCoverageInputs, coverageFloorDemand: 500, objective: "coverage" } });
    expect(res.status).toBe(201);
    expect(insertedInputs(chain).objective).toBe("coverage");
  });

  it("CREATE at a positive floor with no objective stores min_distance", async () => {
    const cookie = await loginAs(OWNER);
    const chain = makeChain([maxCoverageRow]);
    mockDb.insert.mockReturnValue(chain);
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie)
      .send({ name: "ch4 seq2", modelId: "max-coverage-us", inputs: { ...maxCoverageInputs, coverageFloorDemand: 500 } });
    expect(res.status).toBe(201);
    expect(insertedInputs(chain).objective).toBe("min_distance");
  });

  it("422s a CREATE whose inputs omit coverageFloorDemand", async () => {
    const cookie = await loginAs(OWNER);
    const { coverageFloorDemand: _omit, ...withoutFloor } = maxCoverageInputs;
    void _omit;
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie)
      .send({ name: "ch4 no floor", modelId: "max-coverage-us", inputs: withoutFloor });
    expect(res.status).toBe(422);
  });

  it("CLONE keeps a floor-0 source's chosen objective", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([
      { ...maxCoverageRow, inputs: { ...maxCoverageInputs, objective: "min_distance" } },
    ]));
    const chain = makeChain([maxCoverageRow]);
    mockDb.insert.mockReturnValue(chain);
    const res = await request(app).post("/api/scenarios/13/clone").set("Cookie", cookie).send({});
    expect(res.status).toBe(201);
    expect(insertedInputs(chain).objective).toBe("min_distance");
  });

  it("CLONE of a positive-floor source stores min_distance", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([
      { ...maxCoverageRow, inputs: { ...maxCoverageInputs, coverageFloorDemand: 500 } },
    ]));
    const chain = makeChain([maxCoverageRow]);
    mockDb.insert.mockReturnValue(chain);
    const res = await request(app).post("/api/scenarios/13/clone").set("Cookie", cookie).send({});
    expect(res.status).toBe(201);
    expect(insertedInputs(chain).objective).toBe("min_distance");
  });

  it("UPDATE accepts objective, and an objective-only change bumps the solve revision (makes a result stale)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([maxCoverageRow]));   // persisted: floor 0, no objective
    const chain = makeChain([maxCoverageRow]);
    mockDb.update.mockReturnValue(chain);
    const res = await request(app).patch("/api/scenarios/13").set("Cookie", cookie)
      .send({ inputs: { ...maxCoverageInputs, objective: "coverage" } });
    expect(res.status).toBe(200);
    const setArgs = setArgsOf(chain);
    expect(setArgs.inputs.objective).toBe("coverage");
    expect(setArgs.solveInputRevision).toBeDefined();
  });

  // Control for the test above: without it, "solveInputRevision is defined"
  // passes against a writer that bumps on EVERY save.
  it("UPDATE with identical inputs does NOT bump the solve revision", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([maxCoverageRow]));
    const chain = makeChain([maxCoverageRow]);
    mockDb.update.mockReturnValue(chain);
    const res = await request(app).patch("/api/scenarios/13").set("Cookie", cookie)
      .send({ inputs: maxCoverageInputs });
    expect(res.status).toBe(200);
    expect(setArgsOf(chain).solveInputRevision).toBeUndefined();
  });

  it("UPDATE at a positive floor keeps a sent `coverage`", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([maxCoverageRow]));
    const chain = makeChain([maxCoverageRow]);
    mockDb.update.mockReturnValue(chain);
    const res = await request(app).patch("/api/scenarios/13").set("Cookie", cookie)
      .send({ inputs: { ...maxCoverageInputs, coverageFloorDemand: 500, objective: "coverage" } });
    expect(res.status).toBe(200);
    expect(setArgsOf(chain).inputs.objective).toBe("coverage");
    expect(setArgsOf(chain).inputs.coverageFloorDemand).toBe(500);
  });

  it("UPDATE at a positive floor with no objective stores min_distance", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([maxCoverageRow]));
    const chain = makeChain([maxCoverageRow]);
    mockDb.update.mockReturnValue(chain);
    const { objective: _omit, ...withoutObjective } = maxCoverageInputs as Record<string, unknown>;
    void _omit;
    const res = await request(app).patch("/api/scenarios/13").set("Cookie", cookie)
      .send({ inputs: { ...withoutObjective, coverageFloorDemand: 500 } });
    expect(res.status).toBe(200);
    expect(setArgsOf(chain).inputs.objective).toBe("min_distance");
  });
});

// ── Scenario.stale (X1.1) ───────────────────────────────────────────────────
describe("Scenario.stale", () => {
  it("an unsolved scenario is never stale", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).get("/api/scenarios/1").set("Cookie", cookie);
    expect(res.body.stale).toBe(false);
    expect(res.body.solvedAt).toBeNull();
  });

  it("a freshly solved scenario (solvedAt >= inputsUpdatedAt) is not stale", async () => {
    // G3.1: solve is now async (jobRunner writes scenarios.result/solvedAt
    // in the background — covered by jobRunner.test.ts). This test checks
    // isStale()'s own logic via GET against a row shaped like the result
    // of a completed solve.
    const cookie = await loginAs(OWNER);
    const solvedAt = new Date("2026-01-02T00:00:00Z");
    mockDb.select.mockReturnValue(makeChain([{ ...pmedianRow, result: { status: "optimal" }, solvedAt, inputsUpdatedAt: pmedianRow.createdAt }]));
    const res = await request(app).get("/api/scenarios/1").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.stale).toBe(false);
    expect(res.body.solvedAt).toBe(solvedAt.toISOString());
  });

  it("patching inputs on a previously-solved scenario marks it stale", async () => {
    const cookie = await loginAs(OWNER);
    const solvedAt = new Date("2026-01-01T00:00:00Z");
    const solvedRow = { ...pmedianRow, result: { status: "optimal" }, solvedAt, inputsUpdatedAt: solvedAt };
    mockDb.select.mockReturnValue(makeChain([solvedRow]));
    const newInputs = { ...pmedianInputs, p: 5 };
    const bumpedAt = new Date("2026-01-02T00:00:00Z");
    mockDb.update.mockReturnValue(makeChain([{ ...solvedRow, inputs: newInputs, inputsUpdatedAt: bumpedAt }]));
    const res = await request(app).patch("/api/scenarios/1").set("Cookie", cookie).send({ inputs: newInputs });
    expect(res.status).toBe(200);
    expect(res.body.stale).toBe(true);
  });

  it("patching only name does not bump inputsUpdatedAt", async () => {
    const cookie = await loginAs(OWNER);
    const solvedAt = new Date("2026-01-01T00:00:00Z");
    const solvedRow = { ...pmedianRow, result: { status: "optimal" }, solvedAt, inputsUpdatedAt: solvedAt };
    mockDb.select.mockReturnValue(makeChain([solvedRow]));
    const chain = makeChain([{ ...solvedRow, name: "Renamed" }]);
    mockDb.update.mockReturnValue(chain);
    const res = await request(app).patch("/api/scenarios/1").set("Cookie", cookie).send({ name: "Renamed" });
    expect(res.status).toBe(200);
    expect(res.body.stale).toBe(false);
    const setArg = (chain.set as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(setArg).not.toHaveProperty("inputsUpdatedAt");
  });

  it("after a re-solve catches solvedAt up to inputsUpdatedAt, GET shows stale=false", async () => {
    // Same isStale() logic, exercised against the row shape a completed
    // re-solve leaves behind (jobRunner.test.ts covers the write itself).
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([{
      ...pmedianRow,
      result: { status: "optimal" },
      solvedAt: new Date("2026-01-03T00:00:00Z"),
      inputsUpdatedAt: new Date("2026-01-02T00:00:00Z"),
    }]));
    const res = await request(app).get("/api/scenarios/1").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.stale).toBe(false);
  });
});

// ── distanceBands non-staling save (JADE Ch.9 workspace bundle, task A4) ────
// Spec §2 (strict rule, approver-decided Option C): a save is non-geometric
// (does NOT bump inputsUpdatedAt / trip `stale`) ONLY when `distanceBands`
// is the SOLE changed `inputs` key — for ALL models, since bands are
// non-geometric everywhere (sent to the solver only to stamp reporting
// metadata, never the objective/open-set/assignments). Scoped to
// services/scenarioInputWrite.ts's `applyScenarioInputWrite` (CH4-2s-2
// moved the per-key diff that used to be routes/scenarios.ts's local
// `diffInputKeys()` helper into that single write-authority module).
describe("Scenario.stale — distanceBands non-staling save (task A4)", () => {
  it("a distanceBands-only PATCH does not stale a previously-solved p-median-us scenario", async () => {
    const cookie = await loginAs(OWNER);
    const solvedAt = new Date("2026-01-01T00:00:00Z");
    const solvedRow = { ...pmedianRow, result: { status: "optimal" }, solvedAt, inputsUpdatedAt: solvedAt };
    mockDb.select.mockReturnValue(makeChain([solvedRow]));
    const newInputs = { ...pmedianInputs, distanceBands: [300, 500, 900, 1700] };
    const chain = makeChain([{ ...solvedRow, inputs: newInputs }]);
    mockDb.update.mockReturnValueOnce(chain);

    const res = await request(app).patch("/api/scenarios/1").set("Cookie", cookie).send({ inputs: newInputs });

    expect(res.status).toBe(200);
    expect(res.body.stale).toBe(false);
    const setArg = (chain.set as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(setArg).not.toHaveProperty("inputsUpdatedAt");
  });

  it("a distanceBands-only PATCH does not stale a previously-solved JADE scenario", async () => {
    const cookie = await loginAs(OWNER);
    const solvedAt = new Date("2026-01-05T00:00:00Z");
    const solvedRow = { ...jadeRow, result: { status: "optimal" }, solvedAt, inputsUpdatedAt: solvedAt };
    mockDb.select.mockReturnValue(makeChain([solvedRow]));
    const newInputs = { ...jadeInputs, distanceBands: [250, 450, 850, 1650] };
    const chain = makeChain([{ ...solvedRow, inputs: newInputs }]);
    mockDb.update.mockReturnValueOnce(chain);

    const res = await request(app).patch("/api/scenarios/12").set("Cookie", cookie).send({ inputs: newInputs });

    expect(res.status).toBe(200);
    expect(res.body.stale).toBe(false);
    const setArg = (chain.set as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(setArg).not.toHaveProperty("inputsUpdatedAt");
  });

  it("a distanceBands+p PATCH DOES stale (a geometric key changing wins, even alongside distanceBands)", async () => {
    const cookie = await loginAs(OWNER);
    const solvedAt = new Date("2026-01-01T00:00:00Z");
    const solvedRow = { ...pmedianRow, result: { status: "optimal" }, solvedAt, inputsUpdatedAt: solvedAt };
    mockDb.select.mockReturnValue(makeChain([solvedRow]));
    const newInputs = { ...pmedianInputs, distanceBands: [300, 500, 900, 1700], p: 5 };
    const bumpedAt = new Date("2026-01-02T00:00:00Z");
    const chain = makeChain([{ ...solvedRow, inputs: newInputs, inputsUpdatedAt: bumpedAt }]);
    mockDb.update.mockReturnValueOnce(chain);

    const res = await request(app).patch("/api/scenarios/1").set("Cookie", cookie).send({ inputs: newInputs });

    expect(res.status).toBe(200);
    expect(res.body.stale).toBe(true);
    const setArg = (chain.set as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(setArg).toHaveProperty("inputsUpdatedAt");
  });

  // JADE's distanceBands was relaxed from exactly-4 to a free `.min(1)`
  // band count (matching pMedian/transportLp/twoEchelon), keeping only the
  // strictly-ascending-positive-integers refine. Route-level acceptance for
  // 1/3/5-band counts, all bypassing the UI via a hand-crafted API body.
  it.each([
    ["1 band", [200]],
    ["3 bands", [200, 400, 800]],
    ["5 bands", [200, 400, 800, 1600, 3200]],
  ])("accepts a %s distanceBands PATCH on JADE (free-band rule)", async (_label, distanceBands) => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([jadeRow]));
    const newInputs = { ...jadeInputs, distanceBands };
    const chain = makeChain([{ ...jadeRow, inputs: newInputs }]);
    mockDb.update.mockReturnValueOnce(chain);
    const res = await request(app).patch("/api/scenarios/12").set("Cookie", cookie)
      .send({ inputs: newInputs });
    expect(res.status).toBe(200);
  });

  it("a hand-crafted invalid distanceBands (non-positive) still 422s on JADE", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([jadeRow]));
    const res = await request(app).patch("/api/scenarios/12").set("Cookie", cookie)
      .send({ inputs: { ...jadeInputs, distanceBands: [0, 400, 800, 1600] } });
    expect(res.status).toBe(422);
  });

  it("a hand-crafted invalid distanceBands (non-ascending) still 422s on JADE", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([jadeRow]));
    const res = await request(app).patch("/api/scenarios/12").set("Cookie", cookie)
      .send({ inputs: { ...jadeInputs, distanceBands: [800, 400, 200, 1600] } });
    expect(res.status).toBe(422);
  });
});

// ── B3 — truthful-status contract (OpenAPI/Zod additive fields + the
// read-path legacy-unverified guard) ────────────────────────────────────────
describe("B3 — result envelope truthful status", () => {
  it("a v2-shaped (feasible/gap_limit) envelope round-trips through GET unchanged", async () => {
    const cookie = await loginAs(OWNER);
    const v2Result = {
      status: "feasible",
      solutionStatus: "feasible",
      terminationReason: "gap_limit",
      achievedGap: 0.05,
      solverIncumbentObjective: 1_000_000,
      solverBestBound: 950_000,
      objective: 1_000_000,
      runTimeSec: 2.3,
      quality: "Feasible — within gap",
      edges: [],
      metrics: {},
      details: {},
      solverUsed: "CBC (PuLP)",
      infeasibilityReason: null,
    };
    mockDb.select.mockReturnValue(makeChain([{ ...pmedianRow, result: v2Result, solvedAt: new Date() }]));
    const res = await request(app).get("/api/scenarios/1").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.result.status).toBe("feasible");
    expect(res.body.result.solutionStatus).toBe("feasible");
    expect(res.body.result.terminationReason).toBe("gap_limit");
    expect(res.body.result.achievedGap).toBe(0.05);
    expect(res.body.result.solverIncumbentObjective).toBe(1_000_000);
    expect(res.body.result.solverBestBound).toBe(950_000);
  });

  it("a v2-shaped optimal/optimality_proven envelope round-trips through GET unchanged", async () => {
    const cookie = await loginAs(OWNER);
    const v2Result = {
      status: "optimal",
      solutionStatus: "optimal",
      terminationReason: "optimality_proven",
      achievedGap: 0,
      solverIncumbentObjective: 500_000,
      solverBestBound: 500_000,
      objective: 500_000,
      runTimeSec: 0.4,
      quality: "Proven optimal",
      edges: [],
      metrics: {},
      details: {},
      solverUsed: "CBC (PuLP)",
      infeasibilityReason: null,
    };
    mockDb.select.mockReturnValue(makeChain([{ ...pmedianRow, result: v2Result, solvedAt: new Date() }]));
    const res = await request(app).get("/api/scenarios/1").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.result.solutionStatus).toBe("optimal");
    expect(res.body.result.terminationReason).toBe("optimality_proven");
  });

  it("a legacy stored result (no solutionStatus key at all) reads as unverified, never proven", async () => {
    const cookie = await loginAs(OWNER);
    // Shape a pre-B2 solve.py actually persisted: `status` hardcoded
    // "optimal" regardless of the real CBC outcome, and no solutionStatus/
    // terminationReason/achievedGap keys whatsoever (JSON simply never had
    // them — not present-as-null).
    const legacyResult = {
      status: "optimal",
      objective: 42,
      runTimeSec: 1.1,
      quality: "Proven optimal",
      edges: [],
      metrics: {},
      details: {},
      solverUsed: "CBC (PuLP)",
      infeasibilityReason: null,
    };
    mockDb.select.mockReturnValue(makeChain([{ ...pmedianRow, result: legacyResult, solvedAt: new Date() }]));
    const res = await request(app).get("/api/scenarios/1").set("Cookie", cookie);
    expect(res.status).toBe(200);
    // The deprecated `status` field is left exactly as stored (per the plan:
    // "leave status as-stored") -- NOT rewritten or hidden.
    expect(res.body.result.status).toBe("optimal");
    // But the response must not let a reader treat that as a proven claim:
    // solutionStatus is explicitly stamped null (present key, null value --
    // not simply absent), the one unambiguous "unverified" signal.
    expect(res.body.result).toHaveProperty("solutionStatus");
    expect(res.body.result.solutionStatus).toBeNull();
    expect(res.body.result.terminationReason).toBeNull();
  });

  it("an unsolved scenario's null result is not synthesized into an object", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow])); // result: null
    const res = await request(app).get("/api/scenarios/1").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.result).toBeNull();
  });

  it("the legacy-unverified guard also applies on the LIST endpoint (GET /api/scenarios)", async () => {
    const cookie = await loginAs(OWNER);
    const legacyResult = {
      status: "optimal", objective: 42, runTimeSec: 1.1, quality: "Proven optimal",
      edges: [], metrics: {}, details: {}, solverUsed: "CBC (PuLP)", infeasibilityReason: null,
    };
    mockDb.select.mockReturnValue(makeChain([{ ...pmedianRow, result: legacyResult, solvedAt: new Date() }]));
    const res = await request(app).get("/api/scenarios").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body[0].result.solutionStatus).toBeNull();
  });
});

// ── Delete scenario ────────────────────────────────────────────────────────
describe("DELETE /api/scenarios/:id", () => {
  it("returns 204 on successful delete", async () => {
    const cookie = await loginAs(OWNER);
    // IPD1.15-fix-api: the delete transaction locks the owned scenario row first (1st select: the locked-model check, 2nd: that lock).
    mockDb.select.mockReturnValueOnce(makeChain([pmedianRow])).mockReturnValueOnce(makeChain([{ id: 1 }]));
    mockDb.delete.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).delete("/api/scenarios/1").set("Cookie", cookie);
    expect(res.status).toBe(204);
  });

  // Regression: a solved scenario owns solve_jobs rows whose
  // scenario_id FK points at it (no ON DELETE CASCADE). Deleting the
  // scenario first trips the FK constraint → 500. The fix deletes
  // solve_jobs inside a transaction BEFORE the scenario, scoped by both
  // scenarioId AND userId.
  it("returns 204 (not 500) when deleting a solved scenario that owns solve_jobs rows, and deletes the jobs first", async () => {
    const cookie = await loginAs(OWNER);
    // IPD1.15-fix-api: the delete transaction locks the owned scenario row first (1st select: the locked-model check, 2nd: that lock).
    mockDb.select.mockReturnValueOnce(makeChain([pmedianRow])).mockReturnValueOnce(makeChain([{ id: 1 }]));
    // Sequence the deletes so the FIRST db.delete call (the solve_jobs
    // cleanup, scoped by scenarioId + userId) resolves cleanly, and the
    // SECOND (the scenario itself) returns the deleted scenario row.
    mockDb.delete
      .mockReturnValueOnce(makeChain([{ count: 1 }])) // solve_jobs delete (before the scenario lock)
      .mockReturnValueOnce(makeChain([])) // solve_jobs delete again (after the scenario lock)
      .mockReturnValueOnce(makeChain([pmedianRow])); // scenario delete

    const res = await request(app).delete("/api/scenarios/1").set("Cookie", cookie);

    expect(res.status).toBe(204);
    expect(mockDb.delete).toHaveBeenCalledTimes(3);
    expect(mockDb.transaction).toHaveBeenCalledTimes(1);
    // Both deletes happened inside the transaction's callback (tx.delete),
    // not against the top-level db directly.
    const deleteCalls = (mockDb.delete as ReturnType<typeof vi.fn>).mock.calls;
    expect(deleteCalls[0][0]).toBe(solveJobsTable);
    expect(deleteCalls[1][0]).toBe(solveJobsTable);
    expect(deleteCalls[2][0]).toBe(scenariosTable);
  });

  // T2 regression (scenarios.result_run_id FK, ON DELETE SET NULL): the
  // delete-child-jobs-first order above must still work now that a SECOND FK
  // (scenarios.result_run_id -> solve_jobs.id) also points at the row being
  // deleted first. A restrictive default FK action would make this delete
  // order deadlock/500; ON DELETE SET NULL is what keeps it a clean no-op at
  // the DB level, and this route never touches result_run_id itself either
  // way — this test proves the observable HTTP contract (204 then 404 on
  // refetch) survives the new FK's presence, exactly like a real never-solved
  // scenario would.
  it("204s a solved scenario delete, then 404s a refetch, with the new resultRunId FK in place", async () => {
    const cookie = await loginAs(OWNER);
    // IPD1.15-fix-api: the delete transaction locks the owned scenario row first (1st select: the locked-model check, 2nd: that lock).
    mockDb.select.mockReturnValueOnce(makeChain([pmedianRow])).mockReturnValueOnce(makeChain([{ id: 1 }]));
    mockDb.delete
      .mockReturnValueOnce(makeChain([{ count: 1 }])) // solve_jobs delete (before the scenario lock)
      .mockReturnValueOnce(makeChain([])) // solve_jobs delete again (after the scenario lock)
      .mockReturnValueOnce(makeChain([pmedianRow])); // scenario delete

    const deleteRes = await request(app).delete("/api/scenarios/1").set("Cookie", cookie);
    expect(deleteRes.status).toBe(204);

    // Refetch: mockDb.select still holds its beforeEach default ([]), which
    // is exactly what the real table looks like post-delete (and post
    // ON DELETE SET NULL on any sibling scenario's now-dangling pointer).
    const refetchRes = await request(app).get("/api/scenarios/1").set("Cookie", cookie);
    expect(refetchRes.status).toBe(404);
    expect(refetchRes.body).toMatchObject({ error: "Not found" });
  });

  it("returns 404 when not found (no row deleted)", async () => {
    const cookie = await loginAs(OWNER);
    // Default: delete returns no deleted row → 404
    const res = await request(app).delete("/api/scenarios/999").set("Cookie", cookie);
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ error: "Not found" });
  });

  it("returns 404 (never leaks existence) when deleting a scenario owned by a different user", async () => {
    const cookie = await loginAs("other-user-id");
    // Ownership-filtered delete affects zero rows → 404, same as nonexistent.
    mockDb.delete.mockReturnValue(makeChain([]));
    const res = await request(app).delete("/api/scenarios/1").set("Cookie", cookie);
    expect(res.status).toBe(404);
  });
});

// ── Export scenario ────────────────────────────────────────────────────────
describe("GET /api/scenarios/:id/export", () => {
  it("returns 401 without a session", async () => {
    expect((await request(app).get("/api/scenarios/1/export?entity=warehouses&format=json")).status).toBe(401);
  });

  it("returns 422 for an invalid entity", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).get("/api/scenarios/1/export?entity=bogus&format=json").set("Cookie", cookie);
    expect(res.status).toBe(422);
  });

  it("returns 422 for an invalid format", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).get("/api/scenarios/1/export?entity=warehouses&format=bogus").set("Cookie", cookie);
    expect(res.status).toBe(422);
  });

  it("returns 404 when not found", async () => {
    const cookie = await loginAs(OWNER);
    const res = await request(app).get("/api/scenarios/999/export?entity=warehouses&format=json").set("Cookie", cookie);
    expect(res.status).toBe(404);
  });

  it("returns 404 (not 403) when exporting a scenario owned by a different user", async () => {
    const cookie = await loginAs("other-user-id");
    mockDb.select.mockReturnValue(makeChain([]));
    const res = await request(app).get("/api/scenarios/1/export?entity=warehouses&format=json").set("Cookie", cookie);
    expect(res.status).toBe(404);
  });

  it("returns 422 for a non-p-median-us scenario (transport)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([transportRow]));
    const res = await request(app).get("/api/scenarios/8/export?entity=warehouses&format=json").set("Cookie", cookie);
    expect(res.status).toBe(422);
  });

  it("returns JSON with templateVersion/entity/rows reflecting scenario overrides", async () => {
    const cookie = await loginAs(OWNER);
    const row = { ...pmedianRow, inputs: { ...pmedianInputs, warehouseOverrides: [{ id: "ALN", status: "forced_open" }] } };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/1/export?entity=warehouses&format=json").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.entity).toBe("warehouses");
    expect(typeof res.body.templateVersion).toBe("number");
    expect(res.body.rows).toHaveLength(26);
    expect(res.body.rows.find((r: { id: string }) => r.id === "ALN").status).toBe("forced_open");
  });

  it("returns CSV with a header row and one line per warehouse", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).get("/api/scenarios/1/export?entity=warehouses&format=csv").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/csv/);
    const lines = (res.text as string).trim().split("\n");
    expect(lines[0]).toBe("template_version,id,display_code,city,state,lat,lng,capacity,status");
    expect(lines.length).toBe(27); // header + 26 warehouses
  });

  it("customer export reflects a demand override", async () => {
    const cookie = await loginAs(OWNER);
    const row = { ...pmedianRow, inputs: { ...pmedianInputs, customerOverrides: [{ id: "C1", status: "active", demand: 999 }] } };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/1/export?entity=customers&format=json").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.rows).toHaveLength(200);
    expect(res.body.rows.find((r: { id: string }) => r.id === "C1").demand).toBe(999);
  });

  // T9 — p-median-brazil shares p-median-us's warehouses/customers/
  // distances export entity set (B6.3/B2-T1), scoped to modelId=
  // p-median-brazil (scenario id 10, brazilRow) — real Brazil ids (ANP,
  // SP), not p-median-us's (ALN, C1), proving export resolved Brazil's own
  // base dataset.
  it("exports a p-median-brazil scenario's warehouses against its own 25-warehouse dataset, not p-median-us's", async () => {
    const cookie = await loginAs(OWNER);
    const row = { ...brazilRow, inputs: { ...brazilInputs, warehouseOverrides: [{ id: "ANP", status: "forced_open" }] } };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/10/export?entity=warehouses&format=json").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.rows).toHaveLength(25);
    const anp = res.body.rows.find((r: { id: string }) => r.id === "ANP");
    expect(anp).toMatchObject({ city: "Anápolis", state: "GO", status: "forced_open" });
    expect(res.body.rows.some((r: { id: string }) => r.id === "ALN")).toBe(false);
  });

  it("exports a p-median-brazil scenario's customers against its own 25-region dataset, not p-median-us's 200", async () => {
    const cookie = await loginAs(OWNER);
    const row = { ...brazilRow, inputs: { ...brazilInputs, customerOverrides: [{ id: "SP", status: "active", demand: 1 }] } };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/10/export?entity=customers&format=json").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.rows).toHaveLength(25);
    expect(res.body.rows.find((r: { id: string }) => r.id === "SP").demand).toBe(1);
    expect(res.body.rows.some((r: { id: string }) => r.id === "C1")).toBe(false);
  });

  it("exports a p-median-brazil scenario's distanceOverrides as CSV with the shared 5-column v2 header (unit-labeled)", async () => {
    const cookie = await loginAs(OWNER);
    const row = { ...brazilRow, inputs: { ...brazilInputs, distanceOverrides: [{ fromId: "ANP", toId: "SP", distance: 123.4 }] } };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/10/export?entity=distances&format=csv").set("Cookie", cookie);
    expect(res.status).toBe(200);
    const lines = (res.text as string).trim().split("\n");
    // Chen-bands-units bundle, Part E — v2: DISTANCE_TEMPLATE_VERSION (2),
    // `unit` column added right after template_version. Route hasn't wired
    // a real requested unit yet (T9) so applyDistanceOverrides' unit
    // defaults to "mi".
    expect(lines[0]).toBe("template_version,unit,from_id,to_id,distance");
    expect(lines[1]).toBe(`2,mi,ANP,SP,123.4`);
  });

  it("stubFor a Brazil warehouse id emits one blank row per active Brazil region (not p-median-us's 200)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([brazilRow]));
    const res = await request(app).get("/api/scenarios/10/export?entity=distances&format=json&stubFor=ANP").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.rows).toHaveLength(25);
    expect(res.body.rows.every((r: { fromId: string; distance: null }) => r.fromId === "ANP" && r.distance === null)).toBe(true);
  });

  it("rejects entity=mines for a p-median-brazil scenario (422)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([brazilRow]));
    const res = await request(app).get("/api/scenarios/10/export?entity=mines&format=csv").set("Cookie", cookie);
    expect(res.status).toBe(422);
  });

  // Transport-coal mine/station export (Task 7) — mirrors the p-median-us
  // warehouses/customers export above, scoped to entity=mines|stations and
  // modelId=transport-coal.
  it("exports a transport-coal scenario's mine capacity overrides as CSV", async () => {
    const cookie = await loginAs(OWNER);
    const row = { ...transportRow, inputs: { ...transportInputs, mineCapacities: { KY: 1000000 } } };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/8/export?entity=mines&format=csv").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/csv/);
    const lines = (res.text as string).trim().split("\n");
    expect(lines[0]).toBe("template_version,id,display_code,city,state,lat,lng,capacity");
    expect(lines.length).toBe(5); // header + 4 mines
    // KY's override must surface on its row.
    expect(lines.some((l) => l.startsWith("1,KY,"))).toBe(true);
  });

  it("exports a transport-coal scenario's mine overrides as JSON reflecting overrides", async () => {
    const cookie = await loginAs(OWNER);
    const row = { ...transportRow, inputs: { ...transportInputs, mineCapacities: { KY: 1000000 } } };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/8/export?entity=mines&format=json").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.entity).toBe("mines");
    expect(res.body.rows).toHaveLength(4);
    expect(res.body.rows.find((r: { id: string }) => r.id === "KY").capacity).toBe(1000000);
  });

  it("exports a transport-coal scenario's station demand overrides as CSV", async () => {
    const cookie = await loginAs(OWNER);
    const row = { ...transportRow, inputs: { ...transportInputs, stationDemands: { CHI: 12000000 } } };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/8/export?entity=stations&format=csv").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/csv/);
    const lines = (res.text as string).trim().split("\n");
    expect(lines[0]).toBe("template_version,id,display_code,city,state,lat,lng,demand");
    expect(lines.length).toBe(16); // header + 15 stations
    // CHI's override must surface on its row.
    expect(lines.some((l) => l.startsWith("1,CHI,"))).toBe(true);
  });

  it("exports a transport-coal scenario's station overrides as JSON reflecting overrides", async () => {
    const cookie = await loginAs(OWNER);
    const row = { ...transportRow, inputs: { ...transportInputs, stationDemands: { CHI: 12000000 } } };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/8/export?entity=stations&format=json").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.entity).toBe("stations");
    expect(res.body.rows).toHaveLength(15);
    expect(res.body.rows.find((r: { id: string }) => r.id === "CHI").demand).toBe(12000000);
  });

  it("rejects entity=warehouses for a transport-coal scenario (422)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([transportRow]));
    const res = await request(app).get("/api/scenarios/8/export?entity=warehouses&format=csv").set("Cookie", cookie);
    expect(res.status).toBe(422);
  });

  it("rejects entity=mines for a p-median-us scenario (422)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).get("/api/scenarios/1/export?entity=mines&format=csv").set("Cookie", cookie);
    expect(res.status).toBe(422);
  });

  // Two-echelon-gold-au refinery/customer export — mirrors the transport-coal
  // mines/stations pairing above, scoped to entity=refineries|customers and
  // modelId=two-echelon-gold-au. Only 2 refineries (the mine is excluded).
  it("exports a two-echelon-gold-au scenario's refinery overrides as CSV (mine excluded)", async () => {
    const cookie = await loginAs(OWNER);
    const row = { ...twoEchelonRow, inputs: { ...twoEchelonInputs, refineryOverrides: [{ id: "cunnamulla", status: "forced_open" }] } };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/11/export?entity=refineries&format=csv").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/csv/);
    const lines = (res.text as string).trim().split("\n");
    expect(lines[0]).toBe("template_version,id,display_code,city,state,lat,lng,status");
    expect(lines.length).toBe(3); // header + 2 refineries, mine not included
    expect(lines.some((l) => l.startsWith("1,cunnamulla,") && l.endsWith("forced_open"))).toBe(true);
  });

  it("exports a two-echelon-gold-au scenario's refinery overrides as JSON", async () => {
    const cookie = await loginAs(OWNER);
    const row = { ...twoEchelonRow, inputs: { ...twoEchelonInputs, refineryOverrides: [{ id: "cunnamulla", status: "forced_open" }] } };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/11/export?entity=refineries&format=json").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.entity).toBe("refineries");
    expect(res.body.rows).toHaveLength(2);
    expect(res.body.rows.find((r: { id: string }) => r.id === "cunnamulla").status).toBe("forced_open");
  });

  it("exports a two-echelon-gold-au scenario's customer overrides against its own 10-customer dataset", async () => {
    const cookie = await loginAs(OWNER);
    const row = { ...twoEchelonRow, inputs: { ...twoEchelonInputs, customerOverrides: [{ id: "sydney", status: "active", demand: 1 }] } };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/11/export?entity=customers&format=json").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.rows).toHaveLength(10);
    expect(res.body.rows.find((r: { id: string }) => r.id === "sydney").demand).toBe(1);
  });

  it("rejects entity=warehouses for a two-echelon-gold-au scenario (422)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([twoEchelonRow]));
    const res = await request(app).get("/api/scenarios/11/export?entity=warehouses&format=csv").set("Cookie", cookie);
    expect(res.status).toBe(422);
  });

  it("rejects entity=refineries for a p-median-us scenario (422)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).get("/api/scenarios/1/export?entity=refineries&format=csv").set("Cookie", cookie);
    expect(res.status).toBe(422);
  });

  // B4.3 — warehouse/customer export gains lat/lng + overridden, plus added
  // entities.
  it("warehouse export includes lat/lng matching the real dataset coordinates", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).get("/api/scenarios/1/export?entity=warehouses&format=json").set("Cookie", cookie);
    expect(res.status).toBe(200);
    const aln = res.body.rows.find((r: { id: string }) => r.id === "ALN");
    const real = WAREHOUSES.find(w => w.id === "ALN")!;
    expect(aln.lat).toBeCloseTo(real.lat);
    expect(aln.lng).toBeCloseTo(real.lng);
    expect(aln.overridden).toBe(false);
  });

  it("an added warehouse appears in the export with overridden: true", async () => {
    const cookie = await loginAs(OWNER);
    const row = {
      ...pmedianRow,
      inputs: { ...pmedianInputs, addedWarehouses: [{ id: "WH-NEW1", city: "Newtown", state: "NC", lat: 35.5, lng: -80.2, capacity: null, status: "active" }] },
    };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/1/export?entity=warehouses&format=json").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.rows).toHaveLength(27);
    const added = res.body.rows.find((r: { id: string }) => r.id === "WH-NEW1");
    expect(added).toMatchObject({ city: "Newtown", state: "NC", lat: 35.5, lng: -80.2, overridden: true });
  });

  it("a base warehouse with an active capacity override exports overridden: true", async () => {
    const cookie = await loginAs(OWNER);
    const row = { ...pmedianRow, inputs: { ...pmedianInputs, warehouseOverrides: [{ id: "ALN", status: "active", capacity: 500000 }] } };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/1/export?entity=warehouses&format=json").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.rows.find((r: { id: string }) => r.id === "ALN").overridden).toBe(true);
  });

  // B4.3 — distances export.
  it("distances export returns only the current distanceOverrides, not the full base matrix", async () => {
    const cookie = await loginAs(OWNER);
    const row = {
      ...pmedianRow,
      inputs: { ...pmedianInputs, distanceOverrides: [{ fromId: "ALN", toId: "C1", distance: 123.4 }] },
    };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/1/export?entity=distances&format=json").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.entity).toBe("distances");
    expect(res.body.rows).toHaveLength(1);
    expect(res.body.rows[0]).toMatchObject({ fromId: "ALN", toId: "C1", distance: 123.4, overridden: true });
  });

  it("distances export CSV has the 5-column v2 header (unit-labeled), no overridden column", async () => {
    const cookie = await loginAs(OWNER);
    const row = { ...pmedianRow, inputs: { ...pmedianInputs, distanceOverrides: [{ fromId: "ALN", toId: "C1", distance: 123.4 }] } };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/1/export?entity=distances&format=csv").set("Cookie", cookie);
    expect(res.status).toBe(200);
    const lines = (res.text as string).trim().split("\n");
    expect(lines[0]).toBe("template_version,unit,from_id,to_id,distance");
    expect(lines.length).toBe(2);
  });

  it("returns an empty distances export when the scenario has no distanceOverrides", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).get("/api/scenarios/1/export?entity=distances&format=json").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.rows).toEqual([]);
  });

  it("rejects entity=distances for a transport-coal scenario (422)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([transportRow]));
    const res = await request(app).get("/api/scenarios/8/export?entity=distances&format=json").set("Cookie", cookie);
    expect(res.status).toBe(422);
  });

  // B4.3 — stub generator (fill-in-the-blanks distance template).
  it("stubFor a warehouse id emits one blank row per active customer (200 minus excluded)", async () => {
    const cookie = await loginAs(OWNER);
    const row = { ...pmedianRow, inputs: { ...pmedianInputs, customerOverrides: [{ id: "C1", status: "excluded" }] } };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/1/export?entity=distances&format=json&stubFor=ALN").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.rows).toHaveLength(CUSTOMERS.length - 1);
    expect(res.body.rows.every((r: { fromId: string; distance: null }) => r.fromId === "ALN" && r.distance === null)).toBe(true);
    expect(res.body.rows.some((r: { toId: string }) => r.toId === "C1")).toBe(false);
  });

  it("stubFor a customer id emits one blank row per active warehouse (26 minus excluded)", async () => {
    const cookie = await loginAs(OWNER);
    const row = { ...pmedianRow, inputs: { ...pmedianInputs, warehouseOverrides: [{ id: "ALN", status: "inactive" }] } };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/1/export?entity=distances&format=json&stubFor=C1").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.rows).toHaveLength(WAREHOUSES.length - 1);
    expect(res.body.rows.every((r: { toId: string; distance: null }) => r.toId === "C1" && r.distance === null)).toBe(true);
    expect(res.body.rows.some((r: { fromId: string }) => r.fromId === "ALN")).toBe(false);
  });

  it("stubFor an unrecognized id returns 422", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).get("/api/scenarios/1/export?entity=distances&format=json&stubFor=bogus-id").set("Cookie", cookie);
    expect(res.status).toBe(422);
  });

  it("stubFor combined with an entity other than distances returns 422", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).get("/api/scenarios/1/export?entity=warehouses&format=json&stubFor=ALN").set("Cookie", cookie);
    expect(res.status).toBe(422);
  });

  // Phase C, Task 2 — output-entity export (assignments/openWarehouses/
  // costSummary/serviceStats), derived from the scenario's stored result
  // rather than its inputs.
  it("exports assignments as JSON, derived from the scenario's stored result", async () => {
    const cookie = await loginAs(OWNER);
    const solvedRow = {
      ...pmedianRow,
      result: verifiedResult({
        status: "optimal", objective: 100, runTimeSec: 0.5, quality: "Proven optimal",
        edges: [{ fromId: "ALN", toId: "C1", flow: 50, distance: 42.1, band: 0 }],
        metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
      }),
      solvedAt: new Date("2026-01-01T00:00:00Z"),
    };
    mockDb.select.mockReturnValue(makeChain([solvedRow]));

    const res = await request(app).get("/api/scenarios/1/export?entity=assignments&format=json").set("Cookie", cookie);

    expect(res.status).toBe(200);
    expect(res.body.entity).toBe("assignments");
    // C4.9 / D24 — distanceMi renamed to distance + distanceUnit ("mi" for
    // p-median-us) ; D28 — wrapper AND row templateVersion ==
    // OUTPUT_TEMPLATE_VERSION. Chen-bands-units bundle bumped this constant
    // 2 -> 3 (band is now always computed from the saved lens, never null).
    // T9 — the envelope carries `unit` once; JSON rows never duplicate
    // templateVersion/distanceUnit (CSV rows still carry both as columns).
    expect(res.body.templateVersion).toBe(OUTPUT_TEMPLATE_VERSION);
    expect(res.body.unit).toBe("mi");
    expect(res.body.rows).toEqual([{ customerId: "C1", warehouseId: "ALN", distance: 42.1, band: 0, flow: 50 }]);
    expect(res.text).not.toContain("distanceMi");
  });

  it("exports openWarehouses/costSummary/serviceStats as CSV", async () => {
    const cookie = await loginAs(OWNER);
    const solvedRow = {
      ...pmedianRow,
      result: verifiedResult({
        status: "optimal", objective: 100, runTimeSec: 0.5, quality: "Proven optimal",
        edges: [{ fromId: "ALN", toId: "C1", flow: 50, distance: 42.1, band: 0 }],
        metrics: { bandCoverage: [{ band: 200, percent: 100 }] }, details: {}, solverUsed: "CBC", infeasibilityReason: null,
      }),
      solvedAt: new Date("2026-01-01T00:00:00Z"),
    };
    mockDb.select.mockReturnValue(makeChain([solvedRow]));

    for (const entity of ["openWarehouses", "costSummary", "serviceStats"]) {
      const res = await request(app).get(`/api/scenarios/1/export?entity=${entity}&format=csv`).set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toMatch(/text\/csv/);
      expect(res.text).toContain("template_version");
    }
  });

  it("422s an output-entity export when the scenario is unsolved (result is null)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([{ ...pmedianRow, result: null }]));

    const res = await request(app).get("/api/scenarios/1/export?entity=assignments&format=json").set("Cookie", cookie);

    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/solved and not stale/i);
  });

  it("422s an output-entity export when the scenario is stale", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([{
      ...pmedianRow,
      result: { status: "optimal", objective: 1, runTimeSec: 0.1, quality: "x", edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null },
      inputsUpdatedAt: new Date("2099-01-01"),
      solvedAt: new Date("2000-01-01"),
    }]));

    const res = await request(app).get("/api/scenarios/1/export?entity=assignments&format=json").set("Cookie", cookie);

    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/solved and not stale/i);
  });

  it("422s an output-entity export for a model whose outputGrids doesn't include the entity", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([{ ...transportRow, result: { status: "optimal", objective: 1, runTimeSec: 0.1, quality: "x", edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null }, solvedAt: new Date("2026-01-01T00:00:00Z") }]));

    const res = await request(app).get("/api/scenarios/8/export?entity=assignments&format=json").set("Cookie", cookie);

    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/not supported for this model/i);
  });

  // C6.1 — generalized to capabilities.outputGrids: flows for transport-coal,
  // openWarehouses for two-echelon (previously blocked to p-median-us only).
  it("exports flows as JSON for a solved transport-coal scenario", async () => {
    const cookie = await loginAs(OWNER);
    const solvedRow = {
      ...transportRow,
      result: verifiedResult({
        status: "optimal", objective: 100, runTimeSec: 0.5, quality: "x",
        edges: [{ fromId: "KY", toId: "CHI", flow: 500, distance: 300 }],
        metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
      }),
      stale: false,
    };
    mockDb.select.mockReturnValue(makeChain([solvedRow]));

    const res = await request(app).get("/api/scenarios/8/export?entity=flows&format=json").set("Cookie", cookie);

    expect(res.status).toBe(200);
    // Chen-bands-units bundle — flows moves OFF TEMPLATE_VERSION straight
    // onto OUTPUT_TEMPLATE_VERSION (v1 -> v3, skipping v2 — it never had
    // one); distanceMi renamed to neutral distance + distanceUnit; band is
    // now always computed (numeric index, never null) from the scenario's
    // saved distanceBands lens (empty here -> band 0, per
    // assignBandOrOverflow's contract for an empty bands array). The JSON
    // wrapper version must match the row version — both OUTPUT_TEMPLATE_VERSION.
    // T9 — `unit` lives on the envelope only; JSON rows never duplicate it.
    expect(res.body.templateVersion).toBe(OUTPUT_TEMPLATE_VERSION);
    expect(res.body.unit).toBe("mi");
    expect(res.body.rows).toEqual([{ fromId: "KY", toId: "CHI", distance: 300, band: 0, flow: 500 }]);
  });

  it("exports openWarehouses for a solved two-echelon scenario (previously p-median-us only)", async () => {
    const cookie = await loginAs(OWNER);
    const solvedRow = {
      ...twoEchelonRow,
      result: verifiedResult({
        status: "optimal", objective: 100, runTimeSec: 0.5, quality: "x",
        edges: [{ fromId: "daggar-hills", toId: "sydney", flow: 80, distance: 2381.79, leg: "refinery_to_customer" }],
        metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
      }),
      stale: false,
    };
    mockDb.select.mockReturnValue(makeChain([solvedRow]));

    const res = await request(app).get("/api/scenarios/11/export?entity=openWarehouses&format=json").set("Cookie", cookie);

    expect(res.status).toBe(200);
    // C4.9 / D29 — city now sourced from the effective facility lookup
    // (GOLD_REFINERIES), not the empty utilizationByNode. openWarehouses stays v1.
    expect(res.body.templateVersion).toBe(1);
    expect(res.body.rows).toEqual([{ templateVersion: 1, warehouseId: "daggar-hills", city: "Daggar Hills", totalFlow: 80, utilization: null }]);
  });

  // C4.9 / D28 — output wrapper templateVersion: OUTPUT_TEMPLATE_VERSION for
  // the unit-aware exports, 1 for openWarehouses (+ distances, an input
  // entity). Chen-bands-units bundle bumped OUTPUT_TEMPLATE_VERSION 2 -> 3.
  // Task 11 (CH4O) — costSummary moved OFF OUTPUT_TEMPLATE_VERSION onto its
  // own grid-local COST_SUMMARY_TEMPLATE_VERSION, since
  // buildCostSummaryRows now stamps rows with that constant; the JSON
  // wrapper follows so it never declares a version its own rows disagree
  // with. serviceStats/openWarehouses are unaffected by this task.
  it("uses COST_SUMMARY_TEMPLATE_VERSION at the JSON wrapper for costSummary, SERVICE_STATS_TEMPLATE_VERSION for serviceStats, v1 for openWarehouses", async () => {
    const cookie = await loginAs(OWNER);
    const solvedRow = {
      ...pmedianRow,
      result: verifiedResult({
        status: "optimal", objective: 100, runTimeSec: 0.5, quality: "Proven optimal",
        edges: [{ fromId: "ALN", toId: "C1", flow: 50, distance: 42.1, band: 0 }],
        metrics: { bandCoverage: [{ band: 200, percent: 100 }], weightedAvgDistance: 42.1 }, details: {}, solverUsed: "CBC", infeasibilityReason: null,
      }),
      solvedAt: new Date("2026-01-01T00:00:00Z"),
    };
    for (const [entity, expected] of [["costSummary", COST_SUMMARY_TEMPLATE_VERSION], ["serviceStats", SERVICE_STATS_TEMPLATE_VERSION], ["openWarehouses", 1]] as const) {
      mockDb.select.mockReturnValue(makeChain([solvedRow]));
      const res = await request(app).get(`/api/scenarios/1/export?entity=${entity}&format=json`).set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body.templateVersion).toBe(expected);
    }
  });

  // C4.9 / D20/D24/D25 — max-coverage-us exports its own manifest unit +
  // coverage objectiveMode. CH4O-8 (§2.1): that unit is "mi" now.
  it("exports max-coverage-us assignments/costSummary with distance_unit=mi and objectiveMode from details", async () => {
    const cookie = await loginAs(OWNER);
    const solvedRow = {
      ...maxCoverageRow,
      result: verifiedResult({
        status: "optimal", objective: 87.5, runTimeSec: 0.3, quality: "optimal",
        edges: [{ fromId: "wh-15", toId: "cn-1", flow: 100, distance: 250.5, band: 0 }],
        metrics: { bandCoverage: [{ band: 500, percent: 87.5 }], weightedAvgDistance: 250.5, utilizationByNode: [], openFacilityIds: ["wh-15"] },
        // Task 11 (CH4O) — highServiceDistMi/coveragePct/coveredDemand added
        // to exercise the new cost-summary coverage columns end-to-end
        // through the real route, not just templates.ts in isolation.
        details: { objective: "coverage", highServiceDistMi: 450, coveragePct: 66.6667, coveredDemand: 131645389 },
        solverUsed: "CBC", infeasibilityReason: null,
      }),
      solvedAt: new Date("2026-01-06T00:00:00Z"),
    };
    mockDb.select.mockReturnValue(makeChain([solvedRow]));
    const asg = await request(app).get("/api/scenarios/13/export?entity=assignments&format=csv").set("Cookie", cookie);
    expect(asg.status).toBe(200);
    expect(asg.text.split("\n")[0]).toBe("template_version,customer_id,warehouse_id,distance,distance_unit,band,flow");
    expect(asg.text).toContain("3,cn-1,wh-15,250.5,mi,0,100");
    expect(asg.text).not.toContain("distance_mi");

    mockDb.select.mockReturnValue(makeChain([solvedRow]));
    const costCsv = await request(app).get("/api/scenarios/13/export?entity=costSummary&format=csv").set("Cookie", cookie);
    expect(costCsv.status).toBe(200);
    expect(costCsv.text.split("\n")[0]).toBe(
      "template_version,objective,objective_mode,high_service_dist,coverage_pct,covered_demand,weighted_avg_distance,distance_unit,run_time_sec,quality,solution_status,termination_reason,solver_used,total_cost,inbound_cost,outbound_cost,plant_variable_cost,avg_dist_plant_to_wh,avg_dist_wh_to_customer",
    );
    expect(costCsv.text).toContain(`${COST_SUMMARY_TEMPLATE_VERSION},87.5,coverage,450,66.6667,131645389,250.5,mi`);

    mockDb.select.mockReturnValue(makeChain([solvedRow]));
    const cost = await request(app).get("/api/scenarios/13/export?entity=costSummary&format=json").set("Cookie", cookie);
    expect(cost.status).toBe(200);
    // T9 — `distanceUnit`/`templateVersion` live on the envelope only in
    // JSON (`unit`/`templateVersion`); the row itself never duplicates them.
    // Task 11 (CH4O) — costSummary's wrapper is now COST_SUMMARY_TEMPLATE_VERSION.
    expect(cost.body.templateVersion).toBe(COST_SUMMARY_TEMPLATE_VERSION);
    expect(cost.body.unit).toBe("mi");
    expect(cost.body.rows[0]).toMatchObject({
      objectiveMode: "coverage", highServiceDist: 450, coveragePct: 66.6667, coveredDemand: 131645389,
    });
    expect(cost.body.rows[0]).not.toHaveProperty("distanceUnit");
    expect(cost.body.rows[0]).not.toHaveProperty("templateVersion");
  });

  // Task 12 (Chapter 5, delivery-teaching-us) — output-grid exports. No live
  // CBC; a golden, hand-built envelope (400/800 boundaries collapsed to a
  // single [800] lens for this row so 81.45%/18.55% are exact, not
  // rounding-dependent). This is the automated version of manual Step 7
  // (real-browser export confirmation).
  describe("delivery-teaching-us output-grid exports (Task 12)", () => {
    const deliverySolvedResult = verifiedResult({
      status: "optimal", objective: 987654.4321, runTimeSec: 1.1, quality: "x",
      edges: [
        { fromId: "W1", toId: "C1", flow: 16290, distance: 100 },
        { fromId: "W2", toId: "C2", flow: 3710, distance: 900 },
      ],
      metrics: { weightedAvgDistance: 422.5511 },
      details: { objective: "base" },
      solverUsed: "CBC", infeasibilityReason: null,
    });
    const deliverySolvedRow = {
      ...deliveryRow,
      inputs: { ...deliveryInputs, distanceBands: [800] },
      result: deliverySolvedResult,
      solvedAt: new Date("2026-01-07T00:00:00Z"),
      stale: false,
    };

    it("exports openWarehouses CSV with a populated city column for W1 (Los Angeles)", async () => {
      const cookie = await loginAs(OWNER);
      mockDb.select.mockReturnValue(makeChain([deliverySolvedRow]));
      const res = await request(app).get("/api/scenarios/14/export?entity=openWarehouses&format=csv").set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.text).toContain("Los Angeles");
    });

    it("exports costSummary JSON with objectiveMode 'base' and the 4dp envelope weightedAvgDistance (422.5511)", async () => {
      const cookie = await loginAs(OWNER);
      mockDb.select.mockReturnValue(makeChain([deliverySolvedRow]));
      const res = await request(app).get("/api/scenarios/14/export?entity=costSummary&format=json").set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body.rows[0]).toMatchObject({ objectiveMode: "base", weightedAvgDistance: 422.5511 });
    });

    it("exports serviceStats JSON at 2dp (81.45%) with an Overflow (band: -1) row", async () => {
      const cookie = await loginAs(OWNER);
      mockDb.select.mockReturnValue(makeChain([deliverySolvedRow]));
      const res = await request(app).get("/api/scenarios/14/export?entity=serviceStats&format=json").set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body.rows).toEqual([
        { section: "outbound", band: 800, percent: 81.45, flow: null },
        { section: "outbound", band: -1, percent: 18.55, flow: null },
      ]);
    });

    it("422s a flows export — not supported for this model (flows absent from its outputGrids)", async () => {
      const cookie = await loginAs(OWNER);
      mockDb.select.mockReturnValue(makeChain([deliverySolvedRow]));
      const res = await request(app).get("/api/scenarios/14/export?entity=flows&format=json").set("Cookie", cookie);
      expect(res.status).toBe(422);
      expect(res.body.error).toMatch(/not supported for this model/i);
    });
  });

  // C4.9 / D25 — objectiveMode is serialized as explicit null (not omitted) for
  // a model whose details carries no objective mode.
  it("serializes costSummary objectiveMode as explicit null when details has no mode (p-median-us)", async () => {
    const cookie = await loginAs(OWNER);
    const solvedRow = {
      ...pmedianRow,
      result: verifiedResult({
        status: "optimal", objective: 100, runTimeSec: 0.5, quality: "Proven optimal",
        edges: [{ fromId: "ALN", toId: "C1", flow: 50, distance: 42.1, band: 0 }],
        metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
      }),
      solvedAt: new Date("2026-01-01T00:00:00Z"),
    };
    mockDb.select.mockReturnValue(makeChain([solvedRow]));
    const res = await request(app).get("/api/scenarios/1/export?entity=costSummary&format=json").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.rows[0].objectiveMode).toBeNull();
    expect("objectiveMode" in res.body.rows[0]).toBe(true);
  });

  // C4.9 / D29 — a forced-open zero-flow facility (present only in
  // metrics.openFacilityIds, no edge) exports WITH its real base-dataset city.
  it("exports a zero-flow forced-open max-coverage-us facility with its real city (openFacilityIds union)", async () => {
    const cookie = await loginAs(OWNER);
    const solvedRow = {
      ...maxCoverageRow,
      result: verifiedResult({
        status: "optimal", objective: 87.5, runTimeSec: 0.3, quality: "optimal",
        edges: [{ fromId: "ATL", toId: "C1", flow: 100, distance: 250.5, band: 0 }],
        // ALN (Allentown) is forced-open but serves no customer → no edge.
        metrics: { utilizationByNode: [], openFacilityIds: ["ATL", "ALN"] },
        details: {}, solverUsed: "CBC", infeasibilityReason: null,
      }),
      solvedAt: new Date("2026-01-06T00:00:00Z"),
    };
    mockDb.select.mockReturnValue(makeChain([solvedRow]));
    const res = await request(app).get("/api/scenarios/13/export?entity=openWarehouses&format=json").set("Cookie", cookie);
    expect(res.status).toBe(200);
    const zeroFlow = res.body.rows.find((r: { warehouseId: string }) => r.warehouseId === "ALN");
    expect(zeroFlow).toEqual({ templateVersion: 1, warehouseId: "ALN", city: "Allentown", totalFlow: 0, utilization: null });
  });

  it("422s flows export for p-median-us (not in its outputGrids)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([{ ...pmedianRow, result: { status: "optimal", objective: 1, runTimeSec: 0.1, quality: "x", edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null }, stale: false }]));

    const res = await request(app).get("/api/scenarios/1/export?entity=flows&format=json").set("Cookie", cookie);

    expect(res.status).toBe(422);
  });

  // A8 (SCND Correctness, §2.7.1) — the latest-path (no runId) counterpart
  // of the runId-path 409 test below. A legacy-unverified result is REJECTED
  // for every output entity, not just assignments — asserted here as never
  // rendered/exported as proven optimal (DoD item 5): the response body
  // carries neither `rows` nor any quality/status claim.
  it.each(["assignments", "openWarehouses", "costSummary", "serviceStats"] as const)(
    "a legacy-unverified latest result → 409 LEGACY_RESULT_REQUIRES_RESOLVE for entity=%s, never exported",
    async (entity) => {
      const cookie = await loginAs(OWNER);
      const legacyRow = {
        ...pmedianRow,
        result: {
          status: "optimal", objective: 100, runTimeSec: 0.5, quality: "Proven optimal",
          edges: [{ fromId: "ALN", toId: "C1", flow: 50, distance: 42.1, band: 0 }],
          metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
          // Deliberately no envelopeVersion/solutionStatus/terminationReason.
        },
        solvedAt: new Date("2026-01-01T00:00:00Z"),
      };
      mockDb.select.mockReturnValue(makeChain([legacyRow]));

      const res = await request(app).get(`/api/scenarios/1/export?entity=${entity}&format=json`).set("Cookie", cookie);

      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        error: "This scenario's result predates verified solve tracking and cannot be exported as output data — re-solve to produce a verified result.",
        code: "LEGACY_RESULT_REQUIRES_RESOLVE",
      });
      expect(res.body).not.toHaveProperty("rows");
      expect(JSON.stringify(res.body)).not.toMatch(/proven/i);
    },
  );

  it("a genuinely verified (v2) latest result exports normally (200) — the counterpart positive case", async () => {
    const cookie = await loginAs(OWNER);
    const verifiedRow = {
      ...pmedianRow,
      result: verifiedResult({
        status: "optimal", objective: 100, runTimeSec: 0.5, quality: "Proven optimal",
        edges: [{ fromId: "ALN", toId: "C1", flow: 50, distance: 42.1, band: 0 }],
        metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
      }),
      solvedAt: new Date("2026-01-01T00:00:00Z"),
    };
    mockDb.select.mockReturnValue(makeChain([verifiedRow]));

    const res = await request(app).get("/api/scenarios/1/export?entity=assignments&format=json").set("Cookie", cookie);

    expect(res.status).toBe(200);
    expect(res.body.rows).toHaveLength(1);
  });
});

// ── T9: unit=/runId export addressing + field-scoped distance-bands PATCH ──
describe("GET /api/scenarios/:id/export — unit= (T9, spec Part E / decision 5b)", () => {
  it("rejects an unknown unit with 400 on ANY entity, distance-bearing or not", async () => {
    const cookie = await loginAs(OWNER);
    // Validated before any DB lookup (spec decision, test 14b) — no
    // mockReturnValueOnce queued here, since db.select() is never reached.
    const res = await request(app).get("/api/scenarios/1/export?entity=warehouses&format=json&unit=furlongs").set("Cookie", cookie);
    expect(res.status).toBe(400);
  });

  it("a valid unit on a non-distance entity yields byte-identical output to omitting it", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([pmedianRow]));
    const withUnit = await request(app).get("/api/scenarios/1/export?entity=warehouses&format=json&unit=km").set("Cookie", cookie);
    mockDb.select.mockReturnValueOnce(makeChain([pmedianRow]));
    const withoutUnit = await request(app).get("/api/scenarios/1/export?entity=warehouses&format=json").set("Cookie", cookie);
    expect(withUnit.status).toBe(200);
    expect(withUnit.body).toEqual(withoutUnit.body);
    // v1 entities never gain a `unit` property at all.
    expect(withUnit.body).not.toHaveProperty("unit");
  });

  it("omitted unit defaults to the model's own canonical unit (max-coverage-us: mi)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([maxCoverageRow]));
    const res = await request(app).get("/api/scenarios/13/export?entity=distances&format=json").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.unit).toBe("mi");
  });

  // CH4O-8 (§2.1) — the cross-unit direction is inverted, because every model
  // is "mi"-canonical now: the REQUESTED unit is what differs from canonical,
  // not the model's. Same conversion machinery, exercised the only way it can
  // still be exercised for this model.
  it("unit=km converts a max-coverage-us distanceOverride value from its canonical mi", async () => {
    const cookie = await loginAs(OWNER);
    const row = { ...maxCoverageRow, inputs: { ...maxCoverageInputs, distanceOverrides: [{ fromId: "wh-15", toId: "cs-1", distance: 100 }] } };
    mockDb.select.mockReturnValueOnce(makeChain([row]));
    const res = await request(app).get("/api/scenarios/13/export?entity=distances&format=json&unit=km").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.unit).toBe("km");
    // 100 mi -> km = 160.9344, exact at roundForFile's 4 dp.
    expect(res.body.rows[0].distance).toBe(160.9344);
  });
});

describe("GET /api/scenarios/:id/export — runId (T9, spec Part F)", () => {
  const solvedRow = {
    ...pmedianRow,
    result: verifiedResult({
      status: "optimal", objective: 100, runTimeSec: 0.5, quality: "Proven optimal",
      edges: [{ fromId: "ALN", toId: "C1", flow: 50, distance: 42.1, band: 0 }],
      metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
    }),
    solvedAt: new Date("2026-01-01T00:00:00Z"),
  };
  const historicalResult = verifiedResult({
    status: "optimal", objective: 55, runTimeSec: 0.3, quality: "Proven optimal",
    edges: [{ fromId: "ATL", toId: "C2", flow: 20, distance: 10 }],
    metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
  });

  it("exports the addressed run, not the latest", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([solvedRow]));
    mockDb.select.mockReturnValueOnce(makeChain([{ id: 77, scenarioId: 1, userId: OWNER, result: historicalResult }]));
    const res = await request(app).get("/api/scenarios/1/export?entity=assignments&format=json&runId=77").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.rows[0].warehouseId).toBe("ATL");
  });

  it("OMITTED runId retains the unchanged latest-export behavior byte-for-byte", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([solvedRow]));
    const res = await request(app).get("/api/scenarios/1/export?entity=assignments&format=json").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.rows[0].warehouseId).toBe("ALN");
  });

  it("cross-user runId → 404, never 403 (hard rule #5)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([solvedRow]));
    // The job lookup is scoped by userId too — a run owned by someone else
    // resolves to no rows, indistinguishable from a non-existent id.
    mockDb.select.mockReturnValueOnce(makeChain([]));
    const res = await request(app).get("/api/scenarios/1/export?entity=assignments&format=json&runId=999").set("Cookie", cookie);
    expect(res.status).toBe(404);
  });

  it("cross-scenario runId → 404 (a run owned by this user but a different scenario)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([solvedRow]));
    // Scoped by scenarioId too — a run belonging to a DIFFERENT scenario of
    // this same user's resolves to no rows.
    mockDb.select.mockReturnValueOnce(makeChain([]));
    const res = await request(app).get("/api/scenarios/1/export?entity=assignments&format=json&runId=88").set("Cookie", cookie);
    expect(res.status).toBe(404);
  });

  it("stale scenario + explicit runId → 200 (the stale-gate is the latest-path only)", async () => {
    const cookie = await loginAs(OWNER);
    const staleRow = { ...solvedRow, inputsUpdatedAt: new Date("2099-01-01"), solvedAt: new Date("2000-01-01") };
    mockDb.select.mockReturnValueOnce(makeChain([staleRow]));
    mockDb.select.mockReturnValueOnce(makeChain([{ id: 77, scenarioId: 1, userId: OWNER, result: historicalResult }]));
    const res = await request(app).get("/api/scenarios/1/export?entity=assignments&format=json&runId=77").set("Cookie", cookie);
    expect(res.status).toBe(200);
  });

  it("a legacy null solve_jobs.result → 422 (full result was never retained)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([solvedRow]));
    mockDb.select.mockReturnValueOnce(makeChain([{ id: 77, scenarioId: 1, userId: OWNER, result: null }]));
    const res = await request(app).get("/api/scenarios/1/export?entity=assignments&format=json&runId=77").set("Cookie", cookie);
    expect(res.status).toBe(422);
  });

  it("a malformed stored envelope → 422, never a throw", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([solvedRow]));
    mockDb.select.mockReturnValueOnce(makeChain([{ id: 77, scenarioId: 1, userId: OWNER, result: { not: "a valid envelope" } }]));
    const res = await request(app).get("/api/scenarios/1/export?entity=assignments&format=json&runId=77").set("Cookie", cookie);
    expect(res.status).toBe(422);
  });

  it.each([0, -1, 1.5, "abc"])("runId=%s → 400", async (bad) => {
    const cookie = await loginAs(OWNER);
    const res = await request(app).get(`/api/scenarios/1/export?entity=assignments&format=json&runId=${bad}`).set("Cookie", cookie);
    expect(res.status).toBe(400);
  });

  // A8 (SCND Correctness, §2.7.1) — a syntactically-valid but legacy-shaped
  // (no envelopeVersion) runId result is REJECTED, not exported — distinct
  // from the "malformed" 422 case above (that one fails ResultEnvelopeSchema
  // outright; this one is a perfectly valid legacy envelope, just unverified).
  it("a legacy-unverified runId result → 409 LEGACY_RESULT_REQUIRES_RESOLVE, never exported", async () => {
    const cookie = await loginAs(OWNER);
    const legacyHistoricalResult = {
      status: "optimal", objective: 55, runTimeSec: 0.3, quality: "Proven optimal",
      edges: [{ fromId: "ATL", toId: "C2", flow: 20, distance: 10 }],
      metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
      // Deliberately no envelopeVersion/solutionStatus/terminationReason —
      // the exact bare shape solve.py has always written pre-A11 activation.
    };
    mockDb.select.mockReturnValueOnce(makeChain([solvedRow]));
    mockDb.select.mockReturnValueOnce(makeChain([{ id: 77, scenarioId: 1, userId: OWNER, result: legacyHistoricalResult }]));
    const res = await request(app).get("/api/scenarios/1/export?entity=assignments&format=json&runId=77").set("Cookie", cookie);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("LEGACY_RESULT_REQUIRES_RESOLVE");
    expect(res.body).not.toHaveProperty("rows");
  });
});

describe("PATCH /api/scenarios/:scenarioId/distance-bands (T9, spec Part G)", () => {
  it("changes ONLY distanceBands — every other inputs key is byte-identical, and returns the new bands", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([pmedianRow]));
    const newBands = [100, 300, 900, 1800];
    const updatedRow = { ...pmedianRow, inputs: { ...pmedianInputs, distanceBands: newBands } };
    const chain = makeChain([updatedRow]);
    mockDb.update.mockReturnValueOnce(chain);

    const res = await request(app).patch("/api/scenarios/1/distance-bands").set("Cookie", cookie)
      .send({ distanceBands: newBands });

    expect(res.status).toBe(200);
    expect(res.body.inputs.distanceBands).toEqual(newBands);
    // Every other key that was already on pmedianInputs is untouched — the
    // atomic jsonb_set never touched them, so the mocked row (constructed by
    // spreading pmedianInputs verbatim, band array aside) proves it here.
    for (const key of Object.keys(pmedianInputs)) {
      if (key === "distanceBands") continue;
      expect(res.body.inputs[key]).toEqual((pmedianInputs as Record<string, unknown>)[key]);
    }
  });

  it("404s for a scenario owned by another user (never 403)", async () => {
    const cookie = await loginAs("other-user-id");
    mockDb.select.mockReturnValueOnce(makeChain([]));
    const res = await request(app).patch("/api/scenarios/1/distance-bands").set("Cookie", cookie)
      .send({ distanceBands: [100, 200] });
    expect(res.status).toBe(404);
  });

  it("404s for a missing scenario", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([]));
    const res = await request(app).patch("/api/scenarios/999/distance-bands").set("Cookie", cookie)
      .send({ distanceBands: [100, 200] });
    expect(res.status).toBe(404);
  });

  it("400s for a missing body", async () => {
    const cookie = await loginAs(OWNER);
    const res = await request(app).patch("/api/scenarios/1/distance-bands").set("Cookie", cookie).send({});
    expect(res.status).toBe(400);
  });

  it("400s for an invalid body (non-array, non-positive, non-ascending)", async () => {
    const cookie = await loginAs(OWNER);
    const res = await request(app).patch("/api/scenarios/1/distance-bands").set("Cookie", cookie)
      .send({ distanceBands: "not-an-array" });
    expect(res.status).toBe(400);
  });

  // NOTE (post workspace-fixups-2 merge): JADE no longer requires exactly 4
  // bands — that bundle's [T4] relaxed `.length(4)` to `.min(1)`, so `[100]`
  // is now VALID and this test's original premise is dead. What survives is
  // the strict-ascent refine, which is also what stays true after this
  // bundle's own T3b-JADE drops `.int()` (spec decision 1j — the union of
  // both relaxations). A non-ascending array is therefore the stable
  // model-invalid case; a non-integral one would start passing later.
  it("400s for a model-invalid band array (JADE still requires strict ascent)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([jadeRow]));
    const res = await request(app).patch("/api/scenarios/12/distance-bands").set("Cookie", cookie)
      .send({ distanceBands: [400, 200] });
    expect(res.status).toBe(400);
  });

  it("does not flip stale (no inputsUpdatedAt bump) even for an already-solved scenario", async () => {
    const cookie = await loginAs(OWNER);
    const solvedAt = new Date("2026-01-01T00:00:00Z");
    const solvedRow = {
      ...pmedianRow,
      result: { status: "optimal", objective: 1, runTimeSec: 0.1, quality: "x", edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null },
      solvedAt,
      inputsUpdatedAt: solvedAt,
    };
    mockDb.select.mockReturnValueOnce(makeChain([solvedRow]));
    const newBands = [50, 150, 450, 900];
    const chain = makeChain([{ ...solvedRow, inputs: { ...pmedianInputs, distanceBands: newBands } }]);
    mockDb.update.mockReturnValueOnce(chain);

    const res = await request(app).patch("/api/scenarios/1/distance-bands").set("Cookie", cookie)
      .send({ distanceBands: newBands });

    expect(res.status).toBe(200);
    expect(res.body.stale).toBe(false);
    const setArg = (chain.set as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(setArg).not.toHaveProperty("inputsUpdatedAt");
  });

  // B6 whole-branch review Finding #3 — distanceBands.ts hand-duplicates
  // scenarios.ts's toApiScenario (see its own header comment) and must apply
  // the SAME legacy-unverified read guard (presentResultForRead), or a
  // legacy result returned via this bands-only PATCH would skip the
  // `solutionStatus: null` stamp every other read path applies — the "one
  // unambiguous signal" contract (see routes/scenarios.ts's B3 comment
  // block) must hold here too.
  it("stamps solutionStatus: null on a legacy result (no solutionStatus key) returned by this endpoint", async () => {
    const cookie = await loginAs(OWNER);
    const solvedAt = new Date("2026-01-01T00:00:00Z");
    const legacyResult = {
      status: "optimal", objective: 1, runTimeSec: 0.1, quality: "x",
      edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
      // Deliberately no solutionStatus/terminationReason keys — a pre-B2 shape.
    };
    const solvedRow = { ...pmedianRow, result: legacyResult, solvedAt, inputsUpdatedAt: solvedAt };
    mockDb.select.mockReturnValueOnce(makeChain([solvedRow]));
    const newBands = [50, 150, 450, 900];
    const chain = makeChain([{ ...solvedRow, inputs: { ...pmedianInputs, distanceBands: newBands }, result: legacyResult }]);
    mockDb.update.mockReturnValueOnce(chain);

    const res = await request(app).patch("/api/scenarios/1/distance-bands").set("Cookie", cookie)
      .send({ distanceBands: newBands });

    expect(res.status).toBe(200);
    // The deprecated `status` field is left exactly as stored, per B3's
    // "leave status as-stored" contract.
    expect(res.body.result.status).toBe("optimal");
    expect("solutionStatus" in res.body.result).toBe(true);
    expect(res.body.result.solutionStatus).toBeNull();
  });
});

describe("PATCH /api/scenarios/:scenarioId/inbound-distance-bands (DU-4.1)", () => {
  const URL_ = "/api/scenarios/12/inbound-distance-bands";

  it("returns the saved inboundDistanceBands for an owned JADE scenario and issues one update", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([jadeRow]));
    const bands = [300, 900];
    const chain = makeChain([{ ...jadeRow, inputs: { ...jadeInputs, inboundDistanceBands: bands } }]);
    mockDb.update.mockReturnValueOnce(chain);
    const res = await request(app).patch(URL_).set("Cookie", cookie).send({ inboundDistanceBands: bands });
    expect(res.status).toBe(200);
    expect(res.body.inputs.inboundDistanceBands).toEqual(bands);
    const setArg = (chain.set as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(setArg).not.toHaveProperty("inputsUpdatedAt");
  });

  it("accepts a gold (two-echelon-gold-au) scenario too", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([twoEchelonRow]));
    mockDb.update.mockReturnValueOnce(makeChain([{ ...twoEchelonRow, inputs: { ...twoEchelonRow.inputs, inboundDistanceBands: [900, 300] } }]));
    const res = await request(app).patch("/api/scenarios/11/inbound-distance-bands").set("Cookie", cookie)
      .send({ inboundDistanceBands: [900, 300] });
    expect(res.status).toBe(200);
  });

  it("404s for another user's scenario and for a missing one (never 403)", async () => {
    const cookie = await loginAs("other-user-id");
    mockDb.select.mockReturnValueOnce(makeChain([]));
    expect((await request(app).patch(URL_).set("Cookie", cookie).send({ inboundDistanceBands: [100] })).status).toBe(404);
    mockDb.select.mockReturnValueOnce(makeChain([]));
    expect((await request(app).patch("/api/scenarios/999/inbound-distance-bands").set("Cookie", cookie)
      .send({ inboundDistanceBands: [100] })).status).toBe(404);
  });

  it("400s for {}, [], [0]", async () => {
    const cookie = await loginAs(OWNER);
    for (const body of [{}, { inboundDistanceBands: [] }, { inboundDistanceBands: [0] }]) {
      mockDb.select.mockReturnValueOnce(makeChain([jadeRow]));
      expect((await request(app).patch(URL_).set("Cookie", cookie).send(body)).status).toBe(400);
    }
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it("400s for JADE non-ascending bands (Q1)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([jadeRow]));
    const res = await request(app).patch(URL_).set("Cookie", cookie).send({ inboundDistanceBands: [900, 300] });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Inbound distance bands must be one or more strictly-ascending positive numbers.");
  });

  it("DU-4.R1: a row failing for an unrelated reason gets the formatter's sentence, not the bands message", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([{ ...jadeRow, inputs: { ...jadeRow.inputs, p: 0 } }]));
    const res = await request(app).patch(URL_).set("Cookie", cookie).send({ inboundDistanceBands: [100, 200] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/^Number of warehouses/);
    expect(res.body.error).not.toMatch(/inboundDistanceBands/);
  });

  it("400s for a model whose schema strips the key (p-median-us)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([pmedianRow]));
    const res = await request(app).patch("/api/scenarios/1/inbound-distance-bands").set("Cookie", cookie)
      .send({ inboundDistanceBands: [100, 200] });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Invalid inboundDistanceBands for this model");
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it("401s without a session", async () => {
    expect((await request(app).patch(URL_).send({ inboundDistanceBands: [100] })).status).toBe(401);
  });

  it("returns the lock response and writes nothing for a locked model", async () => {
    setLockedModelsForTests(["two-echelon-jade-us"]);
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([jadeRow]));
    const res = await request(app).patch(URL_).set("Cookie", cookie).send({ inboundDistanceBands: [100] });
    expect(res.status).toBe(403);
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it("PR4-3 precedence: a malformed body on another user's scenario is 404; on an owned locked scenario it is the lock response", async () => {
    const cookie = await loginAs("other-user-id");
    mockDb.select.mockReturnValueOnce(makeChain([]));
    expect((await request(app).patch(URL_).set("Cookie", cookie).send({ nope: 1 })).status).toBe(404);

    setLockedModelsForTests(["two-echelon-jade-us"]);
    const ownerCookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([jadeRow]));
    expect((await request(app).patch(URL_).set("Cookie", ownerCookie).send({ nope: 1 })).status).toBe(403);
  });

  it("null clears the key: 200 and the returned inputs have no inboundDistanceBands", async () => {
    const cookie = await loginAs(OWNER);
    const withKey = { ...jadeRow, inputs: { ...jadeInputs, inboundDistanceBands: [300, 900] } };
    mockDb.select.mockReturnValueOnce(makeChain([withKey]));
    const chain = makeChain([jadeRow]);
    mockDb.update.mockReturnValueOnce(chain);
    const res = await request(app).patch(URL_).set("Cookie", cookie).send({ inboundDistanceBands: null });
    expect(res.status).toBe(200);
    expect("inboundDistanceBands" in res.body.inputs).toBe(false);
    const setArg = (chain.set as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(setArg).not.toHaveProperty("inputsUpdatedAt");
  });

  it("clearing an absent key is a 200 no-op", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([jadeRow]));
    mockDb.update.mockReturnValueOnce(makeChain([jadeRow]));
    const res = await request(app).patch(URL_).set("Cookie", cookie).send({ inboundDistanceBands: null });
    expect(res.status).toBe(200);
  });
});

// ── JADE model-branched assignments/flows export (task A4, spec §5c) ───────
// two-echelon-jade-us gets model-specific schemas for entity=assignments
// (product-level, from details.assignments) and entity=flows (ONE combined
// file spanning both legs, P->W aggregated across products) — every other
// model keeps using the generic edges-derived buildAssignmentRows/
// buildFlowRows, unchanged.
describe("GET /api/scenarios/:id/export — JADE model-branched assignments/flows (task A4)", () => {
  // PL1 supplies WH1 with two products (P1, P2) — the inbound edges are
  // per-product, so P->W aggregation (summing flow across products into one
  // row per plant-warehouse pair) is actually exercised. WH1 serves two
  // customers: C1 at 250mi (within [200,400,800,1600] -> "200–400 mi") and C2 at
  // 2000mi (beyond the highest boundary -> "> 1,600 mi").
  const jadeSolvedRow = {
    ...jadeRow,
    inputs: { ...jadeInputs, distanceBands: [200, 400, 800, 1600] },
    result: verifiedResult({
      status: "optimal", objective: 1000, runTimeSec: 0.5, quality: "Proven optimal",
      edges: [
        { fromId: "PL1", toId: "WH1", flow: 100, distance: 150, leg: "plant_to_warehouse", productId: "P1" },
        { fromId: "PL1", toId: "WH1", flow: 50, distance: 150, leg: "plant_to_warehouse", productId: "P2" },
        { fromId: "WH1", toId: "C1", flow: 120, distance: 250, leg: "warehouse_to_customer" },
        { fromId: "WH1", toId: "C2", flow: 900, distance: 2000, leg: "warehouse_to_customer" },
      ],
      metrics: {},
      details: {
        openWarehouseIds: ["WH1"],
        assignments: [
          { customerId: "C1", warehouseId: "WH1", productId: "P1", flow: 80, distanceMi: 250 },
          { customerId: "C1", warehouseId: "WH1", productId: "P2", flow: 40, distanceMi: 250 },
          { customerId: "C2", warehouseId: "WH1", productId: "P1", flow: 900, distanceMi: 2000 },
        ],
      },
      solverUsed: "CBC", infeasibilityReason: null,
    }),
    solvedAt: new Date("2026-01-05T00:00:00Z"),
  };

  it("exports JADE assignments as JSON — product-level, one row per (product, customer), from details.assignments", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([jadeSolvedRow]));

    const res = await request(app).get("/api/scenarios/12/export?entity=assignments&format=json").set("Cookie", cookie);

    expect(res.status).toBe(200);
    expect(res.body.entity).toBe("assignments");
    // DU-4.2 — JADE grids are on their own v4 envelope. T9 — `unit` lives on
    // the envelope only; JSON rows never duplicate templateVersion/distanceUnit.
    expect(res.body.templateVersion).toBe(JADE_EXPORT_TEMPLATE_VERSION);
    expect(res.body.unit).toBe("mi");
    expect(res.body.rows).toEqual([
      { productId: "P1", customerId: "C1", warehouseId: "WH1", distance: 250, band: "200–400 mi", flow: 80 },
      { productId: "P2", customerId: "C1", warehouseId: "WH1", distance: 250, band: "200–400 mi", flow: 40 },
      { productId: "P1", customerId: "C2", warehouseId: "WH1", distance: 2000, band: "> 1,600 mi", flow: 900 },
    ]);
  });

  it("exports JADE assignments as CSV with the exact literal header", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([jadeSolvedRow]));

    const res = await request(app).get("/api/scenarios/12/export?entity=assignments&format=csv").set("Cookie", cookie);

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/csv/);
    const lines = (res.text as string).trim().split("\n");
    // Chen-bands-units bundle, Part E (sixth-review #3) — JADE serializers
    // become self-describing: the header now carries template_version +
    // distance_unit, matching the locked v3 table exactly.
    expect(lines[0]).toBe("template_version,product,customer,assigned_warehouse,distance,distance_unit,distance_band,flow");
    expect(lines).toContain(`${JADE_EXPORT_TEMPLATE_VERSION},P1,C1,WH1,250,mi,200–400 mi,80`);
    expect(lines).toContain(`${JADE_EXPORT_TEMPLATE_VERSION},P1,C2,WH1,2000,mi,"> 1,600 mi",900`);
  });

  it("exports JADE flows as JSON — ONE combined file, P->W per product, W->C one row per customer", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([jadeSolvedRow]));

    const res = await request(app).get("/api/scenarios/12/export?entity=flows&format=json").set("Cookie", cookie);

    expect(res.status).toBe(200);
    expect(res.body.entity).toBe("flows");
    // DU-4.2 — JADE grids are on their own v4 envelope. T9 — `unit` lives on
    // the envelope only; JSON rows never duplicate templateVersion/distanceUnit.
    expect(res.body.templateVersion).toBe(JADE_EXPORT_TEMPLATE_VERSION);
    expect(res.body.unit).toBe("mi");
    expect(res.body.rows).toEqual([
      // Inbound: PL1->WH1 stays per product (P1 100, P2 50), not summed.
      { leg: "plant_to_warehouse", fromId: "PL1", toId: "WH1", productId: "P1", distance: 150, band: "≤ 200 mi", flows: 100 },
      { leg: "plant_to_warehouse", fromId: "PL1", toId: "WH1", productId: "P2", distance: 150, band: "≤ 200 mi", flows: 50 },
      // Outbound: one row per customer, cross-product (null product).
      { leg: "warehouse_to_customer", fromId: "WH1", toId: "C1", productId: null, distance: 250, band: "200–400 mi", flows: 120 },
      { leg: "warehouse_to_customer", fromId: "WH1", toId: "C2", productId: null, distance: 2000, band: "> 1,600 mi", flows: 900 },
    ]);
  });

  it("DU-4.1: a saved inboundDistanceBands bands plant_to_warehouse rows, outbound rows keep distanceBands", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([
      { ...jadeSolvedRow, inputs: { ...jadeSolvedRow.inputs, inboundDistanceBands: [100] } },
    ]));
    const res = await request(app).get("/api/scenarios/12/export?entity=flows&format=json").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.rows.map((r: { leg: string; band: string }) => [r.leg, r.band])).toEqual([
      ["plant_to_warehouse", "> 100 mi"], // P1, 150 > 100
      ["plant_to_warehouse", "> 100 mi"], // P2
      ["warehouse_to_customer", "200–400 mi"],
      ["warehouse_to_customer", "> 1,600 mi"],
    ]);
  });

  it("exports JADE flows as CSV with the exact literal combined header", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValueOnce(makeChain([jadeSolvedRow]));

    const res = await request(app).get("/api/scenarios/12/export?entity=flows&format=csv").set("Cookie", cookie);

    expect(res.status).toBe(200);
    const lines = (res.text as string).trim().split("\n");
    // Chen-bands-units bundle, Part E (sixth-review #3) — header gains
    // template_version + distance_unit, matching the locked v3 table.
    expect(lines[0]).toBe("template_version,leg,from_id,to_id,product,distance,distance_unit,distance_band,flows");
    expect(lines).toContain(`${JADE_EXPORT_TEMPLATE_VERSION},plant_to_warehouse,PL1,WH1,P1,150,mi,≤ 200 mi,100`);
    expect(lines).toContain(`${JADE_EXPORT_TEMPLATE_VERSION},warehouse_to_customer,WH1,C2,,2000,mi,"> 1,600 mi",900`);
  });

  it("JADE distance_band reflects the CURRENT SAVED scenario.inputs.distanceBands, not solve.py's default", async () => {
    const cookie = await loginAs(OWNER);
    // Narrow the bands so 250mi (previously "200–400 mi" under [200,400,800,1600])
    // now overflows past a lowered highest boundary.
    const narrowRow = { ...jadeSolvedRow, inputs: { ...jadeSolvedRow.inputs, distanceBands: [50, 100, 150, 200] } };
    mockDb.select.mockReturnValueOnce(makeChain([narrowRow]));

    const res = await request(app).get("/api/scenarios/12/export?entity=assignments&format=json").set("Cookie", cookie);

    expect(res.status).toBe(200);
    expect(res.body.rows.find((r: { customerId: string }) => r.customerId === "C1").band).toBe("> 200 mi");
  });

  // Export after a non-staling bands-only save (spec §2/§5c, review R3-4) —
  // reflects the newly SAVED bands, proving the PATCH staleness change (this
  // same task) and the export's band source (also this task) compose
  // correctly end to end.
  it("export reflects new bands after a non-staling bands-only save", async () => {
    const cookie = await loginAs(OWNER);

    // Step 1: PATCH a distanceBands-only change — must not stale.
    const narrowedBands = [100, 200, 800, 1600];
    const newInputs = { ...jadeSolvedRow.inputs, distanceBands: narrowedBands };
    // CH4-2s-2 — two queued values: the route's own lock-check SELECT, then
    // applyScenarioInputWrite's own locked SELECT inside the transaction.
    mockDb.select.mockReturnValueOnce(makeChain([jadeSolvedRow]));
    mockDb.select.mockReturnValueOnce(makeChain([jadeSolvedRow]));
    const patchChain = makeChain([{ ...jadeSolvedRow, inputs: newInputs }]);
    mockDb.update.mockReturnValueOnce(patchChain);

    const patchRes = await request(app).patch("/api/scenarios/12").set("Cookie", cookie).send({ inputs: newInputs });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.stale).toBe(false);
    const setArg = (patchChain.set as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(setArg).not.toHaveProperty("inputsUpdatedAt");

    // Step 2: export reads the newly saved bands — 250mi was "200–400 mi" under
    // the original [200,400,800,1600]; under the narrowed [100,200,800,1600]
    // it reclassifies to "200–800 mi".
    mockDb.select.mockReturnValueOnce(makeChain([{ ...jadeSolvedRow, inputs: newInputs }]));
    const exportRes = await request(app).get("/api/scenarios/12/export?entity=assignments&format=json").set("Cookie", cookie);
    expect(exportRes.status).toBe(200);
    expect(exportRes.body.rows.find((r: { customerId: string }) => r.customerId === "C1").band).toBe("200–800 mi");
  });

  // Non-JADE regression (task A4) — proves the generic edges-derived
  // buildAssignmentRows/buildFlowRows path (p-median-us/transport-coal/
  // two-echelon-gold-au/p-median-brazil/max-coverage-us) is byte-identical
  // to before the JADE branch was added.
  it("a non-JADE model's assignments export is unaffected by the JADE branch (byte-identical regression)", async () => {
    const cookie = await loginAs(OWNER);
    const solvedRow = {
      ...pmedianRow,
      result: verifiedResult({
        status: "optimal", objective: 100, runTimeSec: 0.5, quality: "Proven optimal",
        edges: [{ fromId: "ALN", toId: "C1", flow: 50, distance: 42.1, band: 0 }],
        metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
      }),
      solvedAt: new Date("2026-01-01T00:00:00Z"),
    };
    mockDb.select.mockReturnValueOnce(makeChain([solvedRow]));

    const res = await request(app).get("/api/scenarios/1/export?entity=assignments&format=json").set("Cookie", cookie);

    expect(res.status).toBe(200);
    // Still the GENERIC edges-derived shape (customerId/warehouseId, a
    // numeric band index) — NOT the JADE product-level shape
    // (product/customer/assigned_warehouse, a string band label). T9 —
    // `unit` lives on the envelope only.
    expect(res.body.unit).toBe("mi");
    expect(res.body.rows).toEqual([{ customerId: "C1", warehouseId: "ALN", distance: 42.1, band: 0, flow: 50 }]);
  });

  it("a non-JADE model's flows export is unaffected by the JADE branch (byte-identical regression)", async () => {
    const cookie = await loginAs(OWNER);
    const solvedRow = {
      ...transportRow,
      result: verifiedResult({
        status: "optimal", objective: 100, runTimeSec: 0.5, quality: "x",
        edges: [{ fromId: "KY", toId: "CHI", flow: 500, distance: 300 }],
        metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
      }),
      stale: false,
    };
    mockDb.select.mockReturnValueOnce(makeChain([solvedRow]));

    const res = await request(app).get("/api/scenarios/8/export?entity=flows&format=json").set("Cookie", cookie);

    expect(res.status).toBe(200);
    // Still the GENERIC single-file shape with a numeric band and NO `leg`/
    // `flows` fields — NOT the JADE combined leg/flows shape. T9 — `unit`
    // lives on the envelope only.
    expect(res.body.unit).toBe("mi");
    expect(res.body.rows).toEqual([{ fromId: "KY", toId: "CHI", distance: 300, band: 0, flow: 500 }]);
  });
});

// ── Import preview + apply ─────────────────────────────────────────────────
describe("POST /api/scenarios/:id/import", () => {
  // B4.2 — 9-column format (T11 added display_code after id, lat/lng
  // inserted after state). ATL is an existing base warehouse id (an
  // UPDATE), so display_code/lat/lng are left blank — allowed on update
  // rows.
  const cleanCsv = "template_version,id,display_code,city,state,lat,lng,capacity,status\n1,ATL,,Atlanta,GA,,,500000,forced_open\n";
  // T11 — blank id (the ADD trigger) but missing lat/lng, which is required
  // to add a brand-new warehouse — still a genuine logic error, just via
  // the "missing required add-mode field" path instead of the old blanket
  // "unknown id" path.
  const badCsv = "template_version,id,display_code,city,state,lat,lng,capacity,status\n1,,ZZZ,Nowhere,XX,,,,active\n";

  it("returns 401 without a session", async () => {
    const res = await request(app).post("/api/scenarios/1/import").send({ entity: "warehouses", csvText: cleanCsv });
    expect(res.status).toBe(401);
  });

  it("returns 404 (not 403) for a scenario owned by a different user", async () => {
    const cookie = await loginAs("other-user-id");
    mockDb.select.mockReturnValue(makeChain([]));
    const res = await request(app).post("/api/scenarios/1/import").set("Cookie", cookie).send({ entity: "warehouses", csvText: cleanCsv });
    expect(res.status).toBe(404);
  });

  it("returns 422 for a non-p-median-us scenario", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([transportRow]));
    const res = await request(app).post("/api/scenarios/8/import").set("Cookie", cookie).send({ entity: "warehouses", csvText: cleanCsv });
    expect(res.status).toBe(422);
  });

  it("returns a preview with no errors and one change for a clean CSV, without mutating the scenario", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).post("/api/scenarios/1/import").set("Cookie", cookie).send({ entity: "warehouses", csvText: cleanCsv });
    expect(res.status).toBe(200);
    expect(res.body.errors).toEqual([]);
    expect(res.body.changes).toHaveLength(1);
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it("returns a preview with a logic error for an add-candidate row missing required lat/lng", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).post("/api/scenarios/1/import").set("Cookie", cookie).send({ entity: "warehouses", csvText: badCsv });
    expect(res.status).toBe(200);
    expect(res.body.errors).toHaveLength(1);
    expect(res.body.errors[0].errorClass).toBe("logic");
  });

  // B4.2 — a blank id with full valid data (including lat/lng) is no
  // longer an error at all; it's an ADD-classified change with a
  // server-minted uid (T11 — the trigger changed from "unrecognized
  // non-blank id" to "blank id").
  it("returns a preview with no errors and one ADD-classified change for a blank id with valid full data", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const addCsv = "template_version,id,display_code,city,state,lat,lng,capacity,status\n1,,WH-NEW1,Newtown,NC,35.5,-80.2,50000,active\n";
    const res = await request(app).post("/api/scenarios/1/import").set("Cookie", cookie).send({ entity: "warehouses", csvText: addCsv });
    expect(res.status).toBe(200);
    expect(res.body.errors).toEqual([]);
    expect(res.body.changes).toHaveLength(1);
    expect(res.body.changes[0]).toMatchObject({ id: expect.stringMatching(/^aw-/), changeType: "add", city: "Newtown", state: "NC", lat: 35.5, lng: -80.2, displayCode: "WH-NEW1" });
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  // Transport-coal mine/station import preview (Task 7).
  it("previews a transport-coal mine import with one change and no mutation", async () => {
    const cookie = await loginAs(OWNER);
    const mineCsv = "template_version,id,display_code,city,state,lat,lng,capacity\n1,KY,,Pikeville,KY,,,1000000\n";
    mockDb.select.mockReturnValue(makeChain([transportRow]));
    const res = await request(app).post("/api/scenarios/8/import").set("Cookie", cookie).send({ entity: "mines", csvText: mineCsv });
    expect(res.status).toBe(200);
    expect(res.body.errors).toEqual([]);
    expect(res.body.changes).toHaveLength(1);
    expect(res.body.changes[0].id).toBe("KY");
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it("previews a transport-coal station import with one change", async () => {
    const cookie = await loginAs(OWNER);
    const stationCsv = "template_version,id,display_code,city,state,lat,lng,demand\n1,CHI,,Chicago,IL,,,12000000\n";
    mockDb.select.mockReturnValue(makeChain([transportRow]));
    const res = await request(app).post("/api/scenarios/8/import").set("Cookie", cookie).send({ entity: "stations", csvText: stationCsv });
    expect(res.status).toBe(200);
    expect(res.body.errors).toEqual([]);
    expect(res.body.changes).toHaveLength(1);
    expect(res.body.changes[0].id).toBe("CHI");
  });

  it("rejects entity=warehouses for a transport-coal import (422)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([transportRow]));
    const res = await request(app).post("/api/scenarios/8/import").set("Cookie", cookie).send({ entity: "warehouses", csvText: cleanCsv });
    expect(res.status).toBe(422);
  });

  // Two-echelon-gold-au refinery import preview (Task 7). T11 — header
  // gained display_code + lat/lng (refineries joined the uid+displayCode
  // add-mode set); this is a base-id UPDATE row so both are left blank.
  it("previews a two-echelon-gold-au refinery import with one change and no mutation", async () => {
    const cookie = await loginAs(OWNER);
    const refineryCsv = "template_version,id,display_code,city,state,lat,lng,status\n1,cunnamulla,,Cunnamulla,QLD,,,forced_open\n";
    mockDb.select.mockReturnValue(makeChain([twoEchelonRow]));
    const res = await request(app).post("/api/scenarios/11/import").set("Cookie", cookie).send({ entity: "refineries", csvText: refineryCsv });
    expect(res.status).toBe(200);
    expect(res.body.errors).toEqual([]);
    expect(res.body.changes).toHaveLength(1);
    expect(res.body.changes[0].id).toBe("cunnamulla");
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it("previews a two-echelon-gold-au customer import against its own dataset (not p-median's)", async () => {
    const cookie = await loginAs(OWNER);
    const customerCsv = "template_version,id,display_code,city,state,lat,lng,demand,status\n1,sydney,,Sydney,NSW,,,1,active\n";
    mockDb.select.mockReturnValue(makeChain([twoEchelonRow]));
    const res = await request(app).post("/api/scenarios/11/import").set("Cookie", cookie).send({ entity: "customers", csvText: customerCsv });
    expect(res.status).toBe(200);
    expect(res.body.errors).toEqual([]);
    expect(res.body.changes).toHaveLength(1);
    expect(res.body.changes[0].id).toBe("sydney");
  });

  it("rejects entity=warehouses for a two-echelon-gold-au import (422)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([twoEchelonRow]));
    const res = await request(app).post("/api/scenarios/11/import").set("Cookie", cookie).send({ entity: "warehouses", csvText: cleanCsv });
    expect(res.status).toBe(422);
  });

  // T9 — p-median-brazil import preview, scoped to scenario id 10 (brazilRow)
  // — real Brazil ids (ANP, SP), proving preview validated against Brazil's
  // own dataset, not p-median-us's (an ANP/SP row would otherwise be an
  // "unknown id" error against p-median-us's 26/200 datasets).
  it("previews a p-median-brazil warehouse import against its own dataset (not p-median-us's)", async () => {
    const cookie = await loginAs(OWNER);
    const brazilWarehouseCsv = "template_version,id,display_code,city,state,lat,lng,capacity,status\n1,ANP,,Anápolis,GO,,,1000000,forced_open\n";
    mockDb.select.mockReturnValue(makeChain([brazilRow]));
    const res = await request(app).post("/api/scenarios/10/import").set("Cookie", cookie).send({ entity: "warehouses", csvText: brazilWarehouseCsv });
    expect(res.status).toBe(200);
    expect(res.body.errors).toEqual([]);
    expect(res.body.changes).toHaveLength(1);
    expect(res.body.changes[0].id).toBe("ANP");
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it("previews a p-median-brazil customer import against its own 25-region dataset (not p-median's 200)", async () => {
    const cookie = await loginAs(OWNER);
    const brazilCustomerCsv = "template_version,id,display_code,city,state,lat,lng,demand,status\n1,SP,,São Paulo Region,SP,,,1,active\n";
    mockDb.select.mockReturnValue(makeChain([brazilRow]));
    const res = await request(app).post("/api/scenarios/10/import").set("Cookie", cookie).send({ entity: "customers", csvText: brazilCustomerCsv });
    expect(res.status).toBe(200);
    expect(res.body.errors).toEqual([]);
    expect(res.body.changes).toHaveLength(1);
    expect(res.body.changes[0].id).toBe("SP");
  });

  it("rejects entity=mines for a p-median-brazil import (422)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([brazilRow]));
    const res = await request(app).post("/api/scenarios/10/import").set("Cookie", cookie).send({ entity: "mines", csvText: cleanCsv });
    expect(res.status).toBe(422);
  });

  it("previews a p-median-brazil distances import with real Brazil ids (composite-keyed)", async () => {
    const cookie = await loginAs(OWNER);
    const distancesCsv = "template_version,from_id,to_id,distance\n1,ANP,SP,123.4\n";
    mockDb.select.mockReturnValue(makeChain([brazilRow]));
    const res = await request(app).post("/api/scenarios/10/import").set("Cookie", cookie).send({ entity: "distances", csvText: distancesCsv });
    expect(res.status).toBe(200);
    expect(res.body.errors).toEqual([]);
    expect(res.body.changes).toEqual([{
      id: "ANP|SP",
      line: 2,
      before: { status: "active", value: null },
      after: { status: "active", value: 123.4 },
      fromId: "ANP",
      toId: "SP",
    }]);
  });

  // B4.1 — distances is p-median-us only (composite key, uses real
  // WAREHOUSES/CUSTOMERS ids ALN/C1 via mocked scenario 1).
  it("previews a p-median-us distances import with one composite-keyed change", async () => {
    const cookie = await loginAs(OWNER);
    const distancesCsv = "template_version,from_id,to_id,distance\n1,ALN,C1,123.4\n";
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).post("/api/scenarios/1/import").set("Cookie", cookie).send({ entity: "distances", csvText: distancesCsv });
    expect(res.status).toBe(200);
    expect(res.body.errors).toEqual([]);
    expect(res.body.changes).toEqual([{
      id: "ALN|C1",
      line: 2,
      before: { status: "active", value: null },
      after: { status: "active", value: 123.4 },
      fromId: "ALN",
      toId: "C1",
    }]);
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it("rejects entity=distances for a transport-coal import (422)", async () => {
    const cookie = await loginAs(OWNER);
    const distancesCsv = "template_version,from_id,to_id,distance\n1,ALN,C1,123.4\n";
    mockDb.select.mockReturnValue(makeChain([transportRow]));
    const res = await request(app).post("/api/scenarios/8/import").set("Cookie", cookie).send({ entity: "distances", csvText: distancesCsv });
    expect(res.status).toBe(422);
  });
});

describe("POST /api/scenarios/:id/import/apply", () => {
  const cleanCsv = "template_version,id,display_code,city,state,lat,lng,capacity,status\n1,ATL,,Atlanta,GA,,,500000,forced_open\n";
  const badCsv = "template_version,id,display_code,city,state,lat,lng,capacity,status\n1,,ZZZ,Nowhere,XX,,,,active\n";

  it("all_or_nothing mode: an import with errors applies nothing (no DB write) and returns 422", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).post("/api/scenarios/1/import/apply").set("Cookie", cookie)
      .send({ entity: "warehouses", csvText: badCsv, mode: "all_or_nothing" });
    expect(res.status).toBe(422);
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it("all_or_nothing mode: a clean import applies and persists the change via a single update", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const updatedRow = { ...pmedianRow, inputs: { ...pmedianInputs, warehouseOverrides: [{ id: "ATL", status: "forced_open", capacity: 500000 }] } };
    mockDb.update.mockReturnValue(makeChain([updatedRow]));
    const res = await request(app).post("/api/scenarios/1/import/apply").set("Cookie", cookie)
      .send({ entity: "warehouses", csvText: cleanCsv, mode: "all_or_nothing" });
    expect(res.status).toBe(200);
    expect(res.body.applied).toBe(1);
    expect(res.body.errors).toEqual([]);
    expect(mockDb.update).toHaveBeenCalledTimes(1);
  });

  // B4.2 — ADD-classified rows write into addedWarehouses/addedCustomers,
  // not warehouseOverrides/customerOverrides; captures the actual
  // `.set(...)` payload (not just the mocked return value) to prove the
  // route computed and persisted the right shape, re-validated against
  // B1.1's Zod schema.
  it("all_or_nothing mode: applies an ADD-classified warehouse row into addedWarehouses, re-validated", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const chain = makeChain([{ ...pmedianRow, inputs: { ...pmedianInputs, addedWarehouses: [{ id: "aw-mocked", displayCode: "WH-NEW1", city: "Newtown", state: "NC", lat: 35.5, lng: -80.2, capacity: 50000, status: "active" }] } }]);
    mockDb.update.mockReturnValue(chain);
    // T11 — blank id (ADD trigger), "WH-NEW1" moves to display_code.
    const addCsv = "template_version,id,display_code,city,state,lat,lng,capacity,status\n1,,WH-NEW1,Newtown,NC,35.5,-80.2,50000,active\n";
    const res = await request(app).post("/api/scenarios/1/import/apply").set("Cookie", cookie)
      .send({ entity: "warehouses", csvText: addCsv, mode: "all_or_nothing" });
    expect(res.status).toBe(200);
    expect(res.body.applied).toBe(1);
    expect(res.body.errors).toEqual([]);
    expect(mockDb.update).toHaveBeenCalledTimes(1);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as { inputs: { addedWarehouses: Array<{ id: string; displayCode?: string }>; warehouseOverrides: unknown[] } };
    expect(setArgs.inputs.addedWarehouses).toHaveLength(1);
    expect(setArgs.inputs.addedWarehouses[0]).toMatchObject({ id: expect.stringMatching(/^aw-/), displayCode: "WH-NEW1", city: "Newtown", state: "NC", lat: 35.5, lng: -80.2, capacity: 50000, status: "active" });
    // The ADD row must not also land in warehouseOverrides — the two
    // arrays are disjoint write targets.
    expect(setArgs.inputs.warehouseOverrides).toEqual([]);
  });

  // T11 — an id matching an already-added warehouse's uid updates that
  // entity's own record directly (never warehouseOverrides).
  it("all_or_nothing mode: applies an update_added warehouse row into addedWarehouses in place, not warehouseOverrides", async () => {
    const cookie = await loginAs(OWNER);
    const existingAdded = { id: "aw-existing", displayCode: "WH-NEW1", city: "Newtown", state: "NC", lat: 35.5, lng: -80.2, capacity: 50000, status: "active" as const };
    mockDb.select.mockReturnValue(makeChain([{ ...pmedianRow, inputs: { ...pmedianInputs, addedWarehouses: [existingAdded] } }]));
    const chain = makeChain([{ ...pmedianRow, inputs: { ...pmedianInputs, addedWarehouses: [{ ...existingAdded, capacity: 75000, status: "forced_open" }] } }]);
    mockDb.update.mockReturnValue(chain);
    const updateCsv = "template_version,id,display_code,city,state,lat,lng,capacity,status\n1,aw-existing,,Newtown,NC,,,75000,forced_open\n";
    const res = await request(app).post("/api/scenarios/1/import/apply").set("Cookie", cookie)
      .send({ entity: "warehouses", csvText: updateCsv, mode: "all_or_nothing" });
    expect(res.status).toBe(200);
    expect(res.body.applied).toBe(1);
    expect(res.body.errors).toEqual([]);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as { inputs: { addedWarehouses: Array<{ id: string; capacity: number; status: string }>; warehouseOverrides: unknown[] } };
    expect(setArgs.inputs.addedWarehouses).toEqual([{ ...existingAdded, capacity: 75000, status: "forced_open" }]);
    expect(setArgs.inputs.warehouseOverrides).toEqual([]);
  });

  // Task 26 — addedCustomerSchema now has a real `state` field, so an
  // ADD-classified customer row's parsed CSV `state` column value is carried
  // all the way through to the persisted addedCustomers record (previously
  // discarded, since the schema had nowhere to put it).
  it("all_or_nothing mode: applies an ADD-classified customer row into addedCustomers, including state", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const chain = makeChain([{ ...pmedianRow, inputs: { ...pmedianInputs, addedCustomers: [{ id: "ac-mocked", displayCode: "CS-NEW1", city: "Newtown", state: "NC", lat: 35.5, lng: -80.2, demand: 1200 }] } }]);
    mockDb.update.mockReturnValue(chain);
    // T11 — blank id (ADD trigger), "CS-NEW1" moves to display_code.
    const addCsv = "template_version,id,display_code,city,state,lat,lng,demand,status\n1,,CS-NEW1,Newtown,NC,35.5,-80.2,1200,active\n";
    const res = await request(app).post("/api/scenarios/1/import/apply").set("Cookie", cookie)
      .send({ entity: "customers", csvText: addCsv, mode: "all_or_nothing" });
    expect(res.status).toBe(200);
    expect(res.body.applied).toBe(1);
    expect(res.body.errors).toEqual([]);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as { inputs: { addedCustomers: Array<{ id: string; displayCode?: string }> } };
    expect(setArgs.inputs.addedCustomers).toHaveLength(1);
    expect(setArgs.inputs.addedCustomers[0]).toMatchObject({ id: expect.stringMatching(/^ac-/), displayCode: "CS-NEW1", city: "Newtown", state: "NC", lat: 35.5, lng: -80.2, demand: 1200 });
  });

  it("returns 404 (not 403) when applying to a scenario owned by a different user", async () => {
    const cookie = await loginAs("other-user-id");
    mockDb.select.mockReturnValue(makeChain([]));
    const res = await request(app).post("/api/scenarios/1/import/apply").set("Cookie", cookie)
      .send({ entity: "warehouses", csvText: cleanCsv, mode: "all_or_nothing" });
    expect(res.status).toBe(404);
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  // Transport-coal mine import apply (Task 7) — persists into the
  // mineCapacities sparse dict, mirroring the warehouses array apply above.
  it("all_or_nothing mode: applies a clean transport-coal mine import into mineCapacities", async () => {
    const cookie = await loginAs(OWNER);
    const mineCsv = "template_version,id,display_code,city,state,lat,lng,capacity\n1,KY,,Pikeville,KY,,,1000000\n";
    mockDb.select.mockReturnValue(makeChain([transportRow]));
    const updatedRow = { ...transportRow, inputs: { ...transportInputs, mineCapacities: { KY: 1000000 } } };
    mockDb.update.mockReturnValue(makeChain([updatedRow]));
    const res = await request(app).post("/api/scenarios/8/import/apply").set("Cookie", cookie)
      .send({ entity: "mines", csvText: mineCsv, mode: "all_or_nothing" });
    expect(res.status).toBe(200);
    expect(res.body.applied).toBe(1);
    expect(res.body.errors).toEqual([]);
    expect(mockDb.update).toHaveBeenCalledTimes(1);
  });

  // Two-echelon-gold-au refinery import apply (Task 7) — persists into the
  // refineryOverrides array (status-only, no capacity field), mirroring the
  // warehouses array apply above.
  it("all_or_nothing mode: applies a clean two-echelon-gold-au refinery import into refineryOverrides", async () => {
    const cookie = await loginAs(OWNER);
    const refineryCsv = "template_version,id,display_code,city,state,lat,lng,status\n1,cunnamulla,,Cunnamulla,QLD,,,forced_open\n";
    mockDb.select.mockReturnValue(makeChain([twoEchelonRow]));
    const updatedRow = { ...twoEchelonRow, inputs: { ...twoEchelonInputs, refineryOverrides: [{ id: "cunnamulla", status: "forced_open" }] } };
    mockDb.update.mockReturnValue(makeChain([updatedRow]));
    const res = await request(app).post("/api/scenarios/11/import/apply").set("Cookie", cookie)
      .send({ entity: "refineries", csvText: refineryCsv, mode: "all_or_nothing" });
    expect(res.status).toBe(200);
    expect(res.body.applied).toBe(1);
    expect(res.body.errors).toEqual([]);
    expect(res.body.scenario.inputs.refineryOverrides).toEqual([{ id: "cunnamulla", status: "forced_open" }]);
    expect(mockDb.update).toHaveBeenCalledTimes(1);
  });

  // B4.2 — two-echelon-gold-au's customer entity also flows through the new
  // warehouses/customers apply branch (it shares the "customers" entity name
  // with p-median-us), but CSV add-mode (services/import.ts's changeType:
  // "add") is p-median-us only — this scenario's modelId means addChanges is
  // always empty here. B6.2 gave twoEchelonInputsSchema its own real
  // addedCustomers field (default []), so re-validation now fills it in as
  // an empty array rather than leaving it absent — updated from this test's
  // pre-B6.2 premise ("no addedCustomers field at all").
  it("all_or_nothing mode: applies a clean two-echelon-gold-au customer import into customerOverrides (add-mode inapplicable, re-validation is a no-op)", async () => {
    const cookie = await loginAs(OWNER);
    const customerCsv = "template_version,id,display_code,city,state,lat,lng,demand,status\n1,sydney,,Sydney,NSW,,,999,active\n";
    mockDb.select.mockReturnValue(makeChain([twoEchelonRow]));
    const chain = makeChain([{ ...twoEchelonRow, inputs: { ...twoEchelonInputs, customerOverrides: [{ id: "sydney", status: "active", demand: 999 }] } }]);
    mockDb.update.mockReturnValue(chain);
    const res = await request(app).post("/api/scenarios/11/import/apply").set("Cookie", cookie)
      .send({ entity: "customers", csvText: customerCsv, mode: "all_or_nothing" });
    expect(res.status).toBe(200);
    expect(res.body.applied).toBe(1);
    expect(res.body.errors).toEqual([]);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as { inputs: Record<string, unknown> };
    expect(setArgs.inputs.customerOverrides).toEqual([{ id: "sydney", status: "active", demand: 999 }]);
    // No ADD-classified change ever reached addedCustomers (still empty) —
    // the CSV row was a plain update to an existing base customer.
    expect(setArgs.inputs.addedCustomers).toEqual([]);
  });

  // B4.1 — distances apply persists into distanceOverrides via the
  // composite-key merge (mergeDistanceChangesIntoOverrides), not the
  // single-id mergeChangesIntoOverrides every other array-shaped entity uses.
  it("all_or_nothing mode: applies a clean p-median-us distances import into distanceOverrides", async () => {
    const cookie = await loginAs(OWNER);
    const distancesCsv = "template_version,from_id,to_id,distance\n1,ALN,C1,123.4\n";
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const updatedRow = { ...pmedianRow, inputs: { ...pmedianInputs, distanceOverrides: [{ fromId: "ALN", toId: "C1", distance: 123.4 }] } };
    mockDb.update.mockReturnValue(makeChain([updatedRow]));
    const res = await request(app).post("/api/scenarios/1/import/apply").set("Cookie", cookie)
      .send({ entity: "distances", csvText: distancesCsv, mode: "all_or_nothing" });
    expect(res.status).toBe(200);
    expect(res.body.applied).toBe(1);
    expect(res.body.errors).toEqual([]);
    expect(res.body.scenario.inputs.distanceOverrides).toEqual([{ fromId: "ALN", toId: "C1", distance: 123.4 }]);
    expect(mockDb.update).toHaveBeenCalledTimes(1);
  });

  it("all_or_nothing mode: a distances import with an unresolvable from_id applies nothing (422)", async () => {
    const cookie = await loginAs(OWNER);
    const badDistancesCsv = "template_version,from_id,to_id,distance\n1,ZZZ,C1,123.4\n";
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).post("/api/scenarios/1/import/apply").set("Cookie", cookie)
      .send({ entity: "distances", csvText: badDistancesCsv, mode: "all_or_nothing" });
    expect(res.status).toBe(422);
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  // T9 — p-median-brazil apply, scenario id 10 (brazilRow), real Brazil ids
  // (ANP a warehouse, SP a region/customer). Re-validation
  // (validateInputsForModel) reuses p-median-us's PMedianInputs schema
  // (B6.3/B2-T1) — a Brazil scenario's merged inputs must still pass it.
  it("all_or_nothing mode: applies a clean p-median-brazil warehouse import into warehouseOverrides", async () => {
    const cookie = await loginAs(OWNER);
    const brazilWarehouseCsv = "template_version,id,display_code,city,state,lat,lng,capacity,status\n1,ANP,,Anápolis,GO,,,1000000,forced_open\n";
    mockDb.select.mockReturnValue(makeChain([brazilRow]));
    const chain = makeChain([{ ...brazilRow, inputs: { ...brazilInputs, warehouseOverrides: [{ id: "ANP", status: "forced_open", capacity: 1000000 }] } }]);
    mockDb.update.mockReturnValue(chain);
    const res = await request(app).post("/api/scenarios/10/import/apply").set("Cookie", cookie)
      .send({ entity: "warehouses", csvText: brazilWarehouseCsv, mode: "all_or_nothing" });
    expect(res.status).toBe(200);
    expect(res.body.applied).toBe(1);
    expect(res.body.errors).toEqual([]);
    const setArgs = (chain.set as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as { inputs: { warehouseOverrides: Array<{ id: string; status: string; capacity: number }> } };
    expect(setArgs.inputs.warehouseOverrides).toEqual([{ id: "ANP", status: "forced_open", capacity: 1000000 }]);
  });

  it("all_or_nothing mode: applies a clean p-median-brazil distances import into distanceOverrides (real Brazil ids)", async () => {
    const cookie = await loginAs(OWNER);
    const distancesCsv = "template_version,from_id,to_id,distance\n1,ANP,SP,123.4\n";
    mockDb.select.mockReturnValue(makeChain([brazilRow]));
    const updatedRow = { ...brazilRow, inputs: { ...brazilInputs, distanceOverrides: [{ fromId: "ANP", toId: "SP", distance: 123.4 }] } };
    mockDb.update.mockReturnValue(makeChain([updatedRow]));
    const res = await request(app).post("/api/scenarios/10/import/apply").set("Cookie", cookie)
      .send({ entity: "distances", csvText: distancesCsv, mode: "all_or_nothing" });
    expect(res.status).toBe(200);
    expect(res.body.applied).toBe(1);
    expect(res.body.errors).toEqual([]);
    expect(res.body.scenario.inputs.distanceOverrides).toEqual([{ fromId: "ANP", toId: "SP", distance: 123.4 }]);
    expect(mockDb.update).toHaveBeenCalledTimes(1);
  });

  it("all_or_nothing mode: a p-median-brazil distances import with a p-median-us-only id applies nothing (422)", async () => {
    const cookie = await loginAs(OWNER);
    const badDistancesCsv = "template_version,from_id,to_id,distance\n1,ALN,C1,123.4\n";
    mockDb.select.mockReturnValue(makeChain([brazilRow]));
    const res = await request(app).post("/api/scenarios/10/import/apply").set("Cookie", cookie)
      .send({ entity: "distances", csvText: badDistancesCsv, mode: "all_or_nothing" });
    expect(res.status).toBe(422);
    expect(mockDb.update).not.toHaveBeenCalled();
  });
});

// ── Clone scenario ─────────────────────────────────────────────────────────
describe("POST /api/scenarios/:id/clone", () => {
  it("returns 201 with the inserted clone row and null result", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([{ ...pmedianRow, name: "My Scenario" }]));
    mockDb.insert.mockReturnValue(makeChain([{ ...pmedianRow, id: 2, name: "My Scenario (copy)" }]));
    const res = await request(app).post("/api/scenarios/1/clone").set("Cookie", cookie);
    expect(res.status).toBe(201);
    expect(res.body.name).toBe("My Scenario (copy)");
    expect(res.body.result).toBeNull();
  });

  it("clones a Brazil scenario with null result", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([{ ...brazilRow, name: "Brazil Base" }]));
    mockDb.insert.mockReturnValue(makeChain([{ ...brazilRow, id: 11, name: "Brazil Base (copy)" }]));
    const res = await request(app).post("/api/scenarios/10/clone").set("Cookie", cookie);
    expect(res.status).toBe(201);
    expect(res.body.name).toBe("Brazil Base (copy)");
    expect(res.body.modelId).toBe("p-median-brazil");
    expect(res.body.result).toBeNull();
  });

  it("returns 404 when original not found", async () => {
    const cookie = await loginAs(OWNER);
    // Default: select returns [] → 404
    const res = await request(app).post("/api/scenarios/999/clone").set("Cookie", cookie);
    expect(res.status).toBe(404);
  });

  it("returns 404 (not 403) when cloning a scenario owned by a different user", async () => {
    const cookie = await loginAs("other-user-id");
    mockDb.select.mockReturnValue(makeChain([]));
    const res = await request(app).post("/api/scenarios/1/clone").set("Cookie", cookie);
    expect(res.status).toBe(404);
  });
});

// WF-4 — clone was the only scenario-write path that never re-validated the
// source row's inputs, so duplicating a stale/pre-migration-shaped row
// produced another row that can never be saved or solved.
describe("POST /api/scenarios/:id/clone — validation", () => {
  it("422s when the source row's inputs are invalid, instead of copying them", async () => {
    const cookie = await loginAs(OWNER);
    // A kilometre-era shaped row, the way a pre-migration row looks — the
    // production writer can no longer produce this (it only ever writes the
    // Mi-named fields), which is the point: clone is how such a row
    // propagates if it isn't re-validated.
    const kmEraInputs = {
      p: 3, highServiceDistKm: 700, maxDistKm: 5500, gap: 0, timeLimitSec: 120,
      capacityMode: "none", distanceBands: [700], warehouseOverrides: [],
      customerOverrides: [], addedWarehouses: [], addedCustomers: [],
      distanceOverrides: [],
    };
    mockDb.select.mockReturnValue(makeChain([{ ...maxCoverageRow, inputs: kmEraInputs }]));
    const res = await request(app).post("/api/scenarios/13/clone").set("Cookie", cookie);
    expect(res.status).toBe(422);
    expect(res.body.error).toContain("required");
    expect(res.body.error).not.toContain("{");
    expect(mockDb.insert).not.toHaveBeenCalled();
  });

  it("still clones a valid source row", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([maxCoverageRow]));
    mockDb.insert.mockReturnValue(makeChain([{ ...maxCoverageRow, id: 20, name: "Max Coverage Base Case (copy)" }]));
    const res = await request(app).post("/api/scenarios/13/clone").set("Cookie", cookie);
    expect(res.status).toBe(201);
    expect(res.body.id).not.toBe(13);
  });

  // Ownership must still win, or a 422 becomes an existence oracle. The
  // ownership-scoped lookup is simulated here the same way the 404 test
  // above does it — an empty result, as a real `and(eq(id), eq(userId))`
  // lookup would return for a non-owned row. `scenario` is therefore
  // `undefined` at this point: if validation were moved above the
  // `if (!scenario)` guard, this would throw (TypeError reading `.modelId`
  // off `undefined`) and surface as a 500, not a 404 — which is exactly how
  // this test would catch that reordering.
  it("404s for a non-owned source even when its inputs are invalid", async () => {
    const cookie = await loginAs("other-user-id");
    mockDb.select.mockReturnValue(makeChain([]));
    const res = await request(app).post("/api/scenarios/13/clone").set("Cookie", cookie);
    expect(res.status).toBe(404);
  });
});

// ── Solve scenario ─────────────────────────────────────────────────────────
// A1 (SCND Correctness) — the route's own select+validate+precheck logic
// (previously tested here directly against fabricated scenario rows) moved
// INTO jobRunner.ts's `enqueueScenarioSolve` — a single atomic
// lock-then-validate-then-precheck-then-insert transaction (see that
// function's own header comment for the race it closes). The route is now a
// thin outcome-to-HTTP-status mapper, so these tests mock
// `enqueueScenarioSolve`'s return value directly instead of a fake DB row.
// Per-model precheck MESSAGE-BODY coverage (id_collision etc, for every
// model) already lives in precheck.test.ts, directly against the precheck
// functions — this block only proves the route's OWN contract: status-code
// mapping per outcome kind, the 429 backpressure fast-path (still
// route-level, before enqueueScenarioSolve is ever called), and the posthog
// events. Genuine end-to-end atomicity (the real lock/revalidate/precheck
// behavior enqueueScenarioSolve performs against a REAL Postgres row) is
// covered by a dedicated real-DB test file (scenarioSolveAtomicity.test.ts),
// since mocking `enqueueScenarioSolve` here necessarily bypasses its real
// internals.
describe("POST /api/scenarios/:id/solve", () => {
  it("returns 401 without a session", async () => {
    expect((await request(app).post("/api/scenarios/1/solve")).status).toBe(401);
  });

  it("returns 202 with the jobId and calls enqueueScenarioSolve(id, userId)", async () => {
    const cookie = await loginAs(OWNER);
    // ch4-lock — the solve route does its own lightweight ownership-scoped
    // fetch (modelId only) BEFORE calling enqueueScenarioSolve, so a locked
    // model can be refused before the atomic enqueue transaction ever runs.
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    mockEnqueueScenarioSolve.mockResolvedValue({ kind: "queued", jobId: 42, modelId: "p-median-us" });

    const res = await request(app).post("/api/scenarios/1/solve").set("Cookie", cookie);
    expect(res.status).toBe(202);
    expect(res.body.jobId).toBe(42);
    expect(mockEnqueueScenarioSolve).toHaveBeenCalledWith(1, OWNER);
  });

  it("captures 'scenario solve enqueued' with the outcome's modelId/jobId", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([transportRow]));
    mockEnqueueScenarioSolve.mockResolvedValue({ kind: "queued", jobId: 7, modelId: "transport-coal" });

    await request(app).post("/api/scenarios/8/solve").set("Cookie", cookie);
    expect(mockPosthogCapture).toHaveBeenCalledWith(
      expect.objectContaining({
        distinctId: OWNER,
        event: "scenario solve enqueued",
        properties: { scenario_id: 8, model_id: "transport-coal", job_id: 7 },
      }),
    );
  });

  it("returns 404 when the outcome is not_found (unknown or cross-user scenario — never 403)", async () => {
    const cookie = await loginAs(OWNER);
    mockEnqueueScenarioSolve.mockResolvedValue({ kind: "not_found" });
    const res = await request(app).post("/api/scenarios/999/solve").set("Cookie", cookie);
    expect(res.status).toBe(404);
  });

  it("returns 422 with the validation message when the outcome is invalid (locked row's stored inputs fail model validation)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    mockEnqueueScenarioSolve.mockResolvedValue({ kind: "invalid", error: "capacityMode must be one of ..." });
    const res = await request(app).post("/api/scenarios/1/solve").set("Cookie", cookie);
    expect(res.status).toBe(422);
    expect(res.body.error).toBe("capacityMode must be one of ...");
  });

  // B2.1 — semantic precheck runs after shape validation, before enqueue.
  it("returns 422 with structured precheck errors when the outcome is precheck_failed", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    mockEnqueueScenarioSolve.mockResolvedValue({
      kind: "precheck_failed",
      errors: [{ code: "id_collision", message: `Added warehouse id '${WAREHOUSES[0].id}' collides with an existing base-dataset warehouse id` }],
    });
    const res = await request(app).post("/api/scenarios/1/solve").set("Cookie", cookie);
    expect(res.status).toBe(422);
    expect(res.body.error).toBe("Network-edit precheck failed");
    expect(res.body.errors).toContainEqual({
      code: "id_collision",
      message: `Added warehouse id '${WAREHOUSES[0].id}' collides with an existing base-dataset warehouse id`,
    });
  });

  // P1.1 — backpressure: queue depth at/over the threshold sheds load with
  // 429 + Retry-After instead of ever calling enqueueScenarioSolve. Unchanged
  // by A1 — this check stays entirely route-level, before any DB work.
  it("returns 429 with a Retry-After header when queue depth is at the limit, and does not call enqueueScenarioSolve", async () => {
    const cookie = await loginAs(OWNER);
    mockGetQueueDepth.mockReturnValue(30); // mocked QUEUE_DEPTH_LIMIT is 30

    const res = await request(app).post("/api/scenarios/1/solve").set("Cookie", cookie);

    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBeDefined();
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
    expect(res.body.error).toBeTypeOf("string");
    expect(mockEnqueueScenarioSolve).not.toHaveBeenCalled();
  });

  it("returns 429 when queue depth exceeds the limit (not just exactly at it)", async () => {
    const cookie = await loginAs(OWNER);
    mockGetQueueDepth.mockReturnValue(31);

    const res = await request(app).post("/api/scenarios/1/solve").set("Cookie", cookie);
    expect(res.status).toBe(429);
    expect(mockEnqueueScenarioSolve).not.toHaveBeenCalled();
  });

  it("still enqueues normally when queue depth is just below the limit", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    mockGetQueueDepth.mockReturnValue(29);
    mockEnqueueScenarioSolve.mockResolvedValue({ kind: "queued", jobId: 55, modelId: "p-median-us" });

    const res = await request(app).post("/api/scenarios/1/solve").set("Cookie", cookie);
    expect(res.status).toBe(202);
    expect(res.body.jobId).toBe(55);
    expect(mockEnqueueScenarioSolve).toHaveBeenCalled();
  });

  it("the 429 backpressure check runs before calling enqueueScenarioSolve at all (fails fast)", async () => {
    const cookie = await loginAs(OWNER);
    mockGetQueueDepth.mockReturnValue(30);
    const res = await request(app).post("/api/scenarios/999999/solve").set("Cookie", cookie);
    expect(res.status).toBe(429);
    expect(mockEnqueueScenarioSolve).not.toHaveBeenCalled();
  });

  // POSTHOG-2 — the 429 backpressure branch captures a "scenario solve
  // rejected" event. No `model_id`: enqueueScenarioSolve is never called on
  // this path, so it isn't known yet at this point.
  it("captures 'scenario solve rejected' when the queue is at capacity", async () => {
    const cookie = await loginAs(OWNER);
    mockGetQueueDepth.mockReturnValue(30); // mocked QUEUE_DEPTH_LIMIT is 30

    const res = await request(app).post("/api/scenarios/1/solve").set("Cookie", cookie);

    expect(res.status).toBe(429);
    expect(mockPosthogCapture).toHaveBeenCalledWith(
      expect.objectContaining({
        distinctId: OWNER,
        event: "scenario solve rejected",
        // Exact payload — model_id is NOT present (see comment above). Use a
        // strict object match, not objectContaining, to catch any extra key.
        properties: {
          scenario_id: 1,
          queue_depth: expect.any(Number),
        },
      }),
    );
  });
});

// B2.1 — standalone precheck endpoint (frontend inline warnings, B5.2).
describe("GET /api/scenarios/:id/precheck", () => {
  it("returns 401 without a session", async () => {
    expect((await request(app).get("/api/scenarios/1/precheck")).status).toBe(401);
  });

  it("returns 404 when not found", async () => {
    const cookie = await loginAs(OWNER);
    const res = await request(app).get("/api/scenarios/999/precheck").set("Cookie", cookie);
    expect(res.status).toBe(404);
  });

  it("returns 404 (not 403) for a scenario owned by a different user", async () => {
    const cookie = await loginAs("other-user-id");
    mockDb.select.mockReturnValue(makeChain([]));
    const res = await request(app).get("/api/scenarios/1/precheck").set("Cookie", cookie);
    expect(res.status).toBe(404);
  });

  it("returns ok:true with no errors for a scenario with no network edits", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    const res = await request(app).get("/api/scenarios/1/precheck").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, errors: [] });
  });

  it("returns the same structured errors the solve route's 422 would return, for the same scenario state", async () => {
    const cookie = await loginAs(OWNER);
    const row = {
      ...pmedianRow,
      inputs: {
        ...pmedianInputs,
        addedWarehouses: [{ id: WAREHOUSES[0].id, city: "X", state: "XX", lat: 0, lng: 0, status: "active" }],
      },
    };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/1/precheck").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(false);
    expect(res.body.errors).toContainEqual({
      code: "id_collision",
      message: `Added warehouse id '${WAREHOUSES[0].id}' collides with an existing base-dataset warehouse id`,
    });
  });

  it("never writes to the DB (read-only)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([pmedianRow]));
    await request(app).get("/api/scenarios/1/precheck").set("Cookie", cookie);
    expect(mockDb.update).not.toHaveBeenCalled();
    expect(mockDb.insert).not.toHaveBeenCalled();
    expect(mockDb.delete).not.toHaveBeenCalled();
  });

  // B6.3 — p-median-brazil fast-follow: same endpoint, checked against the
  // real Brazil base dataset (BRAZIL_DATASET) instead of p-median-us's.
  it("returns structured precheck errors for a p-median-brazil scenario against the real Brazil dataset", async () => {
    const cookie = await loginAs(OWNER);
    const row = {
      ...brazilRow,
      inputs: {
        ...brazilInputs,
        addedWarehouses: [{ id: BRAZIL_WAREHOUSES[0].id, city: "X", state: "XX", lat: 0, lng: 0, status: "active" }],
      },
    };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/10/precheck").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(false);
    expect(res.body.errors).toContainEqual({
      code: "id_collision",
      message: `Added warehouse id '${BRAZIL_WAREHOUSES[0].id}' collides with an existing base-dataset warehouse id`,
    });
  });

  // B6.1 — transport-coal fast-follow: same endpoint, checked against
  // precheckTransportInputs and the real transport-coal base dataset.
  it("returns structured precheck errors for a transport-coal scenario against the real transport-coal dataset", async () => {
    const cookie = await loginAs(OWNER);
    const row = {
      ...transportRow,
      inputs: {
        ...transportInputs,
        addedMines: [{ id: TRANSPORT_COAL_WAREHOUSES[0].id, city: "X", state: "XX", lat: 0, lng: 0 }],
      },
    };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/8/precheck").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(false);
    expect(res.body.errors).toContainEqual({
      code: "id_collision",
      message: `Added mine id '${TRANSPORT_COAL_WAREHOUSES[0].id}' collides with an existing base-dataset mine id`,
    });
  });

  it("returns ok:true with no errors for a transport-coal scenario with no network edits", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([transportRow]));
    const res = await request(app).get("/api/scenarios/8/precheck").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, errors: [] });
  });

  // B6.2 — two-echelon-gold-au fast-follow: same endpoint, checked against
  // precheckTwoEchelonInputs and the real two-echelon-gold-au base dataset.
  it("returns structured precheck errors for a two-echelon-gold-au scenario against the real dataset", async () => {
    const cookie = await loginAs(OWNER);
    const row = {
      ...twoEchelonRow,
      inputs: {
        ...twoEchelonInputs,
        addedRefineries: [{ id: GOLD_REFINERIES[0].id, city: "X", state: "XX", lat: 0, lng: 0, status: "active" }],
      },
    };
    mockDb.select.mockReturnValue(makeChain([row]));
    const res = await request(app).get("/api/scenarios/11/precheck").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(false);
    expect(res.body.errors).toContainEqual({
      code: "id_collision",
      message: `Added refinery id '${GOLD_REFINERIES[0].id}' collides with an existing base-dataset refinery id`,
    });
  });

  it("returns ok:true with no errors for a two-echelon-gold-au scenario with no network edits", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([twoEchelonRow]));
    const res = await request(app).get("/api/scenarios/11/precheck").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, errors: [] });
  });
});

// ── Solve job polling ──────────────────────────────────────────────────────
describe("GET /api/scenarios/:id/solve-jobs/:jobId", () => {
  const jobRow = {
    id: 42, scenarioId: 1, userId: OWNER, status: "succeeded",
    inputsHash: "abc123", resultSummary: { status: "optimal", objective: 100 }, error: null,
    queuedAt: new Date("2026-01-01T00:00:00Z"),
    startedAt: new Date("2026-01-01T00:00:01Z"),
    finishedAt: new Date("2026-01-01T00:00:02Z"),
  };

  it("returns 200 with the job's status", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([jobRow]));
    const res = await request(app).get("/api/scenarios/1/solve-jobs/42").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("succeeded");
    expect(res.body.resultSummary).toEqual({ status: "optimal", objective: 100 });
    expect(res.body.error).toBeNull();
    expect(res.body.errorCode).toBeNull();
    expect(res.body.errorMessage).toBeNull();
  });

  // A5 — the permanent public errorCode/errorMessage shape, and the
  // negative-leakage guarantee: a failed job's raw internal diagnostic
  // (`error`, `errorDetail`, `failureReason`, `failureStage`) must NEVER
  // reach this response, even when those columns carry something that
  // LOOKS like a real leak (a filesystem path, a stack-trace-shaped
  // string) — the route only ever derives `error`/`errorCode`/
  // `errorMessage` from the closed, fixed public mapping.
  describe("A5 — public errorCode/errorMessage + negative leakage", () => {
    const LEAK_MARKER = "/tmp/nos-solve-abc123/secret_traceback.py line 42 Traceback (most recent call last)";

    it("TIMEOUT: errorCode column TIMEOUT -> errorCode=TIMEOUT, errorMessage=\"Solve timed out\", error aliases errorMessage", async () => {
      const cookie = await loginAs(OWNER);
      mockDb.select.mockReturnValue(makeChain([{
        ...jobRow, status: "failed", error: LEAK_MARKER, errorCode: "TIMEOUT",
        failureReason: "timeout", failureStage: "timeout", errorDetail: LEAK_MARKER,
      }]));
      const res = await request(app).get("/api/scenarios/1/solve-jobs/42").set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body.errorCode).toBe("TIMEOUT");
      expect(res.body.errorMessage).toBe("Solve timed out");
      expect(res.body.error).toBe("Solve timed out"); // transitional alias, not the raw column
      expect(JSON.stringify(res.body)).not.toContain(LEAK_MARKER);
      expect(JSON.stringify(res.body)).not.toMatch(/failureReason|failureStage|errorDetail/);
    });

    it("interrupted: failureReason=interrupted -> errorCode=SOLVE_FAILED, errorMessage=\"Solve interrupted\" — never leaks the raw error/errorDetail column", async () => {
      const cookie = await loginAs(OWNER);
      mockDb.select.mockReturnValue(makeChain([{
        ...jobRow, status: "failed", error: LEAK_MARKER, errorCode: "SOLVE_FAILED",
        failureReason: "interrupted", failureStage: "reaper", errorDetail: LEAK_MARKER,
      }]));
      const res = await request(app).get("/api/scenarios/1/solve-jobs/42").set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body.errorCode).toBe("SOLVE_FAILED");
      expect(res.body.errorMessage).toBe("Solve interrupted");
      expect(res.body.error).toBe("Solve interrupted");
      expect(JSON.stringify(res.body)).not.toContain(LEAK_MARKER);
    });

    it("a historical row (all typed failure columns null) reads as the conservative SOLVE_FAILED default, never TIMEOUT — and still never leaks the raw error text", async () => {
      const cookie = await loginAs(OWNER);
      mockDb.select.mockReturnValue(makeChain([{
        ...jobRow, status: "failed", error: LEAK_MARKER, errorCode: null,
        failureReason: null, failureStage: null, errorDetail: null,
      }]));
      const res = await request(app).get("/api/scenarios/1/solve-jobs/42").set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body.errorCode).toBe("SOLVE_FAILED");
      expect(res.body.errorMessage).toBe("Solve failed");
      expect(JSON.stringify(res.body)).not.toContain(LEAK_MARKER);
    });

    it("a generic protocol/exit failure (solver_error/internal_error taxonomy) -> the generic \"Solve failed\", raw error/errorDetail never surfaced", async () => {
      const cookie = await loginAs(OWNER);
      mockDb.select.mockReturnValue(makeChain([{
        ...jobRow, status: "failed", error: "Solver failed (internal_error/protocol)",
        errorCode: "SOLVE_FAILED", failureReason: "internal_error", failureStage: "protocol", errorDetail: LEAK_MARKER,
      }]));
      const res = await request(app).get("/api/scenarios/1/solve-jobs/42").set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body.errorCode).toBe("SOLVE_FAILED");
      expect(res.body.errorMessage).toBe("Solve failed");
      // The internal diagnostic text must not appear even indirectly (it
      // names failureReason/failureStage, which are internal-only).
      expect(JSON.stringify(res.body)).not.toContain("internal_error");
      expect(JSON.stringify(res.body)).not.toContain("protocol");
      expect(JSON.stringify(res.body)).not.toContain(LEAK_MARKER);
    });
  });

  it("returns 401 without a session", async () => {
    const res = await request(app).get("/api/scenarios/1/solve-jobs/42");
    expect(res.status).toBe(401);
  });

  it("returns 404 when the job does not exist", async () => {
    const cookie = await loginAs(OWNER);
    // Default: select returns [] → 404
    const res = await request(app).get("/api/scenarios/1/solve-jobs/999").set("Cookie", cookie);
    expect(res.status).toBe(404);
  });

  it("returns 404 (not 403) for a job owned by a different user", async () => {
    const cookie = await loginAs("other-user-id");
    mockDb.select.mockReturnValue(makeChain([]));
    const res = await request(app).get("/api/scenarios/1/solve-jobs/42").set("Cookie", cookie);
    expect(res.status).toBe(404);
  });
});

// ── Solve history (G3.2) ─────────────────────────────────────────────────────
describe("GET /api/solve-history", () => {
  // Legacy successful row (C4.10): a pre-migration summary carries only the
  // mile-locked weightedAvgDistanceMi — no objectiveMode/distanceUnit. It must
  // read back as weightedAvgDistance + distanceUnit:"mi" + objectiveMode:null.
  const historyRow1 = {
    id: 10, scenarioId: 1, status: "succeeded",
    resultSummary: { status: "optimal", objective: 94500000, weightedAvgDistanceMi: 412.6, runTimeSec: 0.4 },
    queuedAt: new Date("2026-01-02T00:00:00Z"),
    finishedAt: new Date("2026-01-02T00:00:01Z"),
    scenarioName: "3 Warehouses", modelId: "p-median-us",
  };
  const historyRow2 = {
    id: 9, scenarioId: 8, status: "failed",
    resultSummary: null,
    queuedAt: new Date("2026-01-01T00:00:00Z"),
    finishedAt: new Date("2026-01-01T00:00:05Z"),
    scenarioName: "Coal Base Case", modelId: "transport-coal",
  };
  // New-shape successful row (C4.10 producer output): summary already carries
  // objectiveMode + distanceUnit + the unit-agnostic weightedAvgDistance.
  const historyRowNew = {
    id: 11, scenarioId: 4, status: "succeeded",
    resultSummary: { status: "optimal", objective: 66.0, objectiveMode: "coverage", weightedAvgDistance: 250.5, distanceUnit: "km", runTimeSec: 0.7 },
    queuedAt: new Date("2026-01-03T00:00:00Z"),
    finishedAt: new Date("2026-01-03T00:00:01Z"),
    scenarioName: "Max Coverage Coverage", modelId: "max-coverage-us",
  };
  // Failed max-coverage-us job with no summary: numeric fields null, but
  // distanceUnit is derived from the model manifest (km) — never null, never
  // a misleading "mi".
  const historyRowFailedMaxCoverage = {
    id: 12, scenarioId: 5, status: "failed",
    resultSummary: null,
    queuedAt: new Date("2026-01-04T00:00:00Z"),
    finishedAt: new Date("2026-01-04T00:00:05Z"),
    scenarioName: "Max Coverage Broke", modelId: "max-coverage-us",
  };

  it("returns 401 without a session", async () => {
    const res = await request(app).get("/api/solve-history");
    expect(res.status).toBe(401);
  });

  it("returns the caller's jobs newest first, joined to scenario name/modelId", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockClear();
    mockDb.selectDistinctOn.mockClear();
    configureSolveHistoryMocks([historyRow1, historyRow2]);
    const res = await request(app).get("/api/solve-history").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(2);
    // Legacy successful row → new unit-carrying shape (C4.10): the old
    // weightedAvgDistanceMi becomes weightedAvgDistance, unit defaults "mi",
    // objectiveMode null. The removed field must NOT appear in the response.
    expect(res.body[0]).toMatchObject({
      id: 10, scenarioId: 1, scenarioName: "3 Warehouses", modelId: "p-median-us",
      status: "succeeded", objective: 94500000, objectiveMode: null,
      weightedAvgDistance: 412.6, distanceUnit: "mi", runTimeSec: 0.4,
    });
    expect("weightedAvgDistanceMi" in res.body[0]).toBe(false);
  });

  it("passes a new-shape summary through unchanged (objectiveMode + km distanceUnit)", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockClear();
    mockDb.selectDistinctOn.mockClear();
    configureSolveHistoryMocks([historyRowNew]);
    const res = await request(app).get("/api/solve-history").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body[0]).toMatchObject({
      id: 11, scenarioId: 4, scenarioName: "Max Coverage Coverage", modelId: "max-coverage-us",
      status: "succeeded", objective: 66.0, objectiveMode: "coverage",
      weightedAvgDistance: 250.5, distanceUnit: "km", runTimeSec: 0.7,
    });
  });

  it("defaults numeric resultSummary fields to null for a failed job, but distanceUnit stays the model's manifest unit", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockClear();
    mockDb.selectDistinctOn.mockClear();
    configureSolveHistoryMocks([historyRow2]);
    const res = await request(app).get("/api/solve-history").set("Cookie", cookie);
    expect(res.status).toBe(200);
    // transport-coal manifest reports "mi" — the failed job still carries its
    // own model's unit (never null, never a bare literal fallback).
    expect(res.body[0]).toMatchObject({
      status: "failed", objective: null, objectiveMode: null,
      weightedAvgDistance: null, distanceUnit: "mi", runTimeSec: null,
    });
  });

  // CH4O-8 (§2.1) — HONEST NOTE ON LOST COVERAGE. This test used to
  // discriminate a real bug: solve-history derived distanceUnit from the model
  // manifest rather than a hardcoded "mi", and max-coverage-us's "km" was the
  // only input that could tell the two implementations apart. Every model is
  // "mi" now, so NOTHING reachable from this route can distinguish "read the
  // manifest" from "return the literal 'mi'". Rather than leave an assertion
  // that cannot fail, the expectation is tied to the LIVE manifest value, so a
  // future non-mi model restores the discriminating power automatically instead
  // of needing someone to remember this test exists.
  it("derives a failed max-coverage-us job's distanceUnit from the live manifest, not a hardcoded literal", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockClear();
    mockDb.selectDistinctOn.mockClear();
    configureSolveHistoryMocks([historyRowFailedMaxCoverage]);
    const res = await request(app).get("/api/solve-history").set("Cookie", cookie);
    expect(res.status).toBe(200);
    const manifestUnit = getManifest("max-coverage-us")!.distanceUnit;
    expect(manifestUnit).toBe("mi");   // pins the manifest side; not a tautology
    expect(res.body[0]).toMatchObject({
      status: "failed", objective: null, objectiveMode: null,
      weightedAvgDistance: null, distanceUnit: manifestUnit, runTimeSec: null,
    });
  });

  it("defaults limit to 5 and caps an oversized limit at 50", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockClear();
    mockDb.selectDistinctOn.mockClear();
    const { outer } = configureSolveHistoryMocks([]);
    await request(app).get("/api/solve-history?limit=9999").set("Cookie", cookie);
    expect(outer.limit).toHaveBeenCalledWith(50);
  });

  it("returns an empty array when the caller has never solved anything", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockClear();
    mockDb.selectDistinctOn.mockClear();
    configureSolveHistoryMocks([]);
    const res = await request(app).get("/api/solve-history").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  // A8 (SCND Correctness, §2.7.1) — the typed legacyUnverified marker.
  // Mixed collection: historical-legacy (no result at all), a genuinely
  // verified v2 result, and a failure, all in ONE response — each row's
  // value is independently correct.
  describe("A8 — legacyUnverified marker + mixed collections", () => {
    it("a succeeded row with no full result at all → legacyUnverified:true (conservative, never promoted to proven)", async () => {
      const cookie = await loginAs(OWNER);
      mockDb.select.mockClear();
      mockDb.selectDistinctOn.mockClear();
      // historyRow1 above never sets `result` (only `resultSummary`) — the
      // real shape of every solve today, since jobRunner.ts's write path
      // never carries envelopeVersion (out of A8's scope to change).
      configureSolveHistoryMocks([historyRow1]);
      const res = await request(app).get("/api/solve-history").set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body[0]).toMatchObject({ status: "succeeded", legacyUnverified: true });
    });

    it("a succeeded row with a genuine v2 published result → legacyUnverified:false", async () => {
      const cookie = await loginAs(OWNER);
      mockDb.select.mockClear();
      mockDb.selectDistinctOn.mockClear();
      configureSolveHistoryMocks([{
        ...historyRow1,
        result: verifiedResult({
          status: "optimal", objective: 94500000, runTimeSec: 0.4, quality: "Proven optimal",
          edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
        }),
      }]);
      const res = await request(app).get("/api/solve-history").set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body[0]).toMatchObject({ status: "succeeded", legacyUnverified: false });
    });

    it("a malformed stored result → legacyUnverified:true, never a throw", async () => {
      const cookie = await loginAs(OWNER);
      mockDb.select.mockClear();
      mockDb.selectDistinctOn.mockClear();
      configureSolveHistoryMocks([{ ...historyRow1, result: { not: "a valid envelope" } }]);
      const res = await request(app).get("/api/solve-history").set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body[0]).toMatchObject({ legacyUnverified: true });
    });

    it("a failed row → legacyUnverified:false (no result exists to (un)verify)", async () => {
      const cookie = await loginAs(OWNER);
      mockDb.select.mockClear();
      mockDb.selectDistinctOn.mockClear();
      configureSolveHistoryMocks([historyRow2]);
      const res = await request(app).get("/api/solve-history").set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body[0]).toMatchObject({ status: "failed", legacyUnverified: false });
    });

    it("a mixed collection (legacy-succeeded + v2-succeeded + failed) in one response — each row independently correct, never a proven claim on the legacy row", async () => {
      const cookie = await loginAs(OWNER);
      mockDb.select.mockClear();
      mockDb.selectDistinctOn.mockClear();
      const v2Row = {
        ...historyRowNew,
        id: 30, scenarioId: 30,
        result: verifiedResult({
          status: "optimal", objective: 66.0, runTimeSec: 0.7, quality: "Proven optimal",
          edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
        }),
      };
      configureSolveHistoryMocks([historyRow1, v2Row, historyRow2]);
      const res = await request(app).get("/api/solve-history").set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(3);
      const byId = Object.fromEntries(res.body.map((r: { id: number }) => [r.id, r]));
      expect(byId[10]).toMatchObject({ status: "succeeded", legacyUnverified: true });
      expect(byId[30]).toMatchObject({ status: "succeeded", legacyUnverified: false });
      expect(byId[9]).toMatchObject({ status: "failed", legacyUnverified: false });
      // The legacy row's own `quality`/summary never claims proof — a
      // resultSummary field, not the full result; asserted here only that
      // the marker itself, not any rendered text, is what a consumer must
      // gate on (A9's job to actually render this).
      expect(byId[10].legacyUnverified).toBe(true);
    });
  });

  // A5 — same permanent public failure shape + negative-leakage guarantee
  // as the job-poll endpoint above. solveHistory.ts's inner query selects
  // ONLY the typed errorCode/failureReason/failureStage columns (never
  // `error`/`errorDetail`) — this asserts the resulting HTTP response
  // reflects that: a row shaped like it came straight off a raw DB read
  // (carrying `error`/`errorDetail` text a naive implementation might have
  // spread through) never surfaces that text.
  describe("A5 — public errorCode/errorMessage + negative leakage", () => {
    const LEAK_MARKER = "/tmp/nos-solve-xyz/secret_traceback.py Traceback (most recent call last)";

    it("a failed row with errorCode=TIMEOUT -> errorCode=TIMEOUT, errorMessage=\"Solve timed out\", no raw leakage", async () => {
      const cookie = await loginAs(OWNER);
      mockDb.select.mockClear();
      mockDb.selectDistinctOn.mockClear();
      configureSolveHistoryMocks([{
        id: 20, scenarioId: 1, status: "failed", resultSummary: null,
        queuedAt: new Date("2026-01-05T00:00:00Z"), finishedAt: new Date("2026-01-05T00:00:05Z"),
        scenarioName: "Timed Out", modelId: "p-median-us",
        errorCode: "TIMEOUT", failureReason: "timeout", failureStage: "timeout",
        error: LEAK_MARKER, errorDetail: LEAK_MARKER,
      }]);
      const res = await request(app).get("/api/solve-history").set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body[0]).toMatchObject({ errorCode: "TIMEOUT", errorMessage: "Solve timed out" });
      expect(JSON.stringify(res.body)).not.toContain(LEAK_MARKER);
      expect(JSON.stringify(res.body)).not.toMatch(/failureReason|failureStage|errorDetail|"error"/);
    });

    it("a failed row with failureReason=interrupted -> errorCode=SOLVE_FAILED, errorMessage=\"Solve interrupted\"", async () => {
      const cookie = await loginAs(OWNER);
      mockDb.select.mockClear();
      mockDb.selectDistinctOn.mockClear();
      configureSolveHistoryMocks([{
        id: 21, scenarioId: 2, status: "failed", resultSummary: null,
        queuedAt: new Date("2026-01-06T00:00:00Z"), finishedAt: new Date("2026-01-06T00:00:05Z"),
        scenarioName: "Interrupted", modelId: "p-median-us",
        errorCode: "SOLVE_FAILED", failureReason: "interrupted", failureStage: "reaper",
        error: LEAK_MARKER, errorDetail: LEAK_MARKER,
      }]);
      const res = await request(app).get("/api/solve-history").set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body[0]).toMatchObject({ errorCode: "SOLVE_FAILED", errorMessage: "Solve interrupted" });
      expect(JSON.stringify(res.body)).not.toContain(LEAK_MARKER);
    });

    it("a succeeded row's errorCode/errorMessage are both null (no failure to report)", async () => {
      const cookie = await loginAs(OWNER);
      mockDb.select.mockClear();
      mockDb.selectDistinctOn.mockClear();
      configureSolveHistoryMocks([{
        id: 22, scenarioId: 3, status: "succeeded",
        resultSummary: { status: "optimal", objective: 5, runTimeSec: 0.1 },
        queuedAt: new Date("2026-01-07T00:00:00Z"), finishedAt: new Date("2026-01-07T00:00:01Z"),
        scenarioName: "OK", modelId: "p-median-us",
        errorCode: null, failureReason: null, failureStage: null,
      }]);
      const res = await request(app).get("/api/solve-history").set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body[0]).toMatchObject({ errorCode: null, errorMessage: null });
    });
  });
});

describe("GET /api/solve-history (latest per scenario)", () => {
  beforeEach(() => { resetLoginRateLimiterForTests(); });

  it("dedupes to one row per scenario via a DISTINCT ON subquery, newest-first with id tiebreaker", async () => {
    const cookie = await loginAs("user-A");
    mockDb.selectDistinctOn.mockClear();
    mockDb.select.mockClear();
    const { inner, outer } = configureSolveHistoryMocks([
      { id: 10, scenarioId: 1, status: "succeeded", resultSummary: { objective: 5, runTimeSec: 1 }, queuedAt: new Date("2026-09-04T12:00:00Z"), finishedAt: new Date("2026-09-04T12:00:01Z"), scenarioName: "A", modelId: "p-median-us" },
      { id: 8, scenarioId: 2, status: "failed", resultSummary: null, queuedAt: new Date("2026-09-04T11:00:00Z"), finishedAt: null, scenarioName: "B", modelId: "transport-coal" },
    ]);

    const res = await request(app).get("/api/solve-history").set("Cookie", cookie);
    expect(res.status).toBe(200);

    // dedupe is in SQL: selectDistinctOn partitioned on scenario_id
    expect(mockDb.selectDistinctOn).toHaveBeenCalledWith([solveJobsTable.scenarioId], expect.any(Object));
    // inner ordering leads with the distinct column, then the newest tiebreaker
    expect(inner.orderBy).toHaveBeenCalledWith(solveJobsTable.scenarioId, { desc: solveJobsTable.queuedAt }, { desc: solveJobsTable.id });
    // outer newest-first + id tiebreaker + the requested limit
    expect(outer.limit).toHaveBeenCalledWith(5);

    expect(res.body).toHaveLength(2);
    expect(res.body[0]).toMatchObject({ scenarioId: 1, scenarioName: "A", status: "succeeded", objective: 5 });
    expect(res.body[1]).toMatchObject({ scenarioId: 2, scenarioName: "B", status: "failed", objective: null });
  });
});

describe("GET /landing-summary", () => {
  beforeEach(() => { resetLoginRateLimiterForTests(); });

  it("401s when unauthenticated", async () => {
    const res = await request(app).get("/api/landing-summary");
    expect(res.status).toBe(401);
  });

  it("returns zeros for a user with no scenarios or solves", async () => {
    const cookie = await loginAs("user-A");
    mockDb.select.mockClear(); // drop loginAs's own select from the call history
    mockDb.select.mockReturnValueOnce(makeChain([])).mockReturnValueOnce(makeChain([]));

    const res = await request(app).get("/api/landing-summary").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ perChapter: [], totals: { scenarios: 0, solvedScenarios: 0 } });
    expect(mockDb.select).toHaveBeenCalledTimes(2);
  });

  it("builds exactly two grouped queries, both tenant-scoped, with the right projections (resolutions #1/#2/#3)", async () => {
    const cookie = await loginAs("user-A");
    mockDb.select.mockClear();
    const scen = makeChain([{ modelId: "p-median-us", scenarioCount: 3 }]);
    const solve = makeChain([{ modelId: "p-median-us", lastSucceededSolveAt: new Date("2026-09-03T12:00:00Z"), solvedScenarios: 1 }]);
    mockDb.select.mockReturnValueOnce(scen).mockReturnValueOnce(solve);

    await request(app).get("/api/landing-summary").set("Cookie", cookie);

    // exactly two selects (loginAs's was cleared)
    expect(mockDb.select).toHaveBeenCalledTimes(2);

    // --- projections (proves both aggregations are issued) ---
    // count() → { count: true }; max(col) → { max: col }; countDistinct(col) → { countDistinct: col }
    const scenProj = mockDb.select.mock.calls[0][0];
    expect(scenProj.scenarioCount).toEqual({ count: true });
    const solveProj = mockDb.select.mock.calls[1][0];
    expect(solveProj.lastSucceededSolveAt).toEqual({ max: solveJobsTable.finishedAt });
    expect(solveProj.solvedScenarios).toEqual({ countDistinct: solveJobsTable.scenarioId });

    // --- scenarios query: user-scoped, grouped by model ---
    expect(scen.where).toHaveBeenCalledWith({ col: scenariosTable.userId, val: "user-A" });
    expect(scen.groupBy).toHaveBeenCalledWith(scenariosTable.modelId);

    // --- solve query: BOTH independent user_id predicates + succeeded status ---
    // Exact toEqual (not arrayContaining): with table-qualified markers the two
    // ownership predicates are distinct, so this fails if either is dropped.
    // Filtering solve_jobs.user_id ALONE is insufficient — scenarios.user_id is
    // an independent column with no DB constraint tying it to the job's owner.
    const whereArg = (solve.where as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(whereArg.and).toEqual([
      { col: solveJobsTable.userId, val: "user-A" },   // "solve_jobs.user_id"
      { col: scenariosTable.userId, val: "user-A" },   // "scenarios.user_id"
      { col: solveJobsTable.status, val: "succeeded" },
    ]);
    expect(solve.groupBy).toHaveBeenCalledWith(scenariosTable.modelId);
  });

  it("maps grouped rows to perChapter + honest totals; distinct-scenario solves (resolution #4)", async () => {
    const cookie = await loginAs("user-A");
    mockDb.select.mockClear();
    const scen = makeChain([
      { modelId: "p-median-us", scenarioCount: 3 },
      { modelId: "transport-coal", scenarioCount: 2 },
    ]);
    // p-median-us: one scenario solved many times → solvedScenarios stays 1
    const solve = makeChain([
      { modelId: "p-median-us", lastSucceededSolveAt: new Date("2026-09-03T12:00:00Z"), solvedScenarios: 1 },
    ]);
    mockDb.select.mockReturnValueOnce(scen).mockReturnValueOnce(solve);

    const res = await request(app).get("/api/landing-summary").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.perChapter).toEqual([
      { modelId: "p-median-us", scenarioCount: 3, solvedScenarioCount: 1, lastSucceededSolveAt: "2026-09-03T12:00:00.000Z" },
      { modelId: "transport-coal", scenarioCount: 2, solvedScenarioCount: 0, lastSucceededSolveAt: null },
    ]);
    expect(res.body.totals).toEqual({ scenarios: 5, solvedScenarios: 1 });
  });
});

// ── Transport LP field serialization ───────────────────────────────────────
describe("transport scenario — field serialization", () => {
  it("GET /api/scenarios returns transport fields", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([transportRow]));
    const res = await request(app).get("/api/scenarios").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    const s = res.body[0];
    expect(s.modelId).toBe("transport-coal");
    expect(s.inputs.capacityFactor).toBe(1.0);
    expect(s.inputs.singleSource).toBe(false);
    expect(s.inputs.capacityInactive).toBe(false);
  });

  it("GET /api/scenarios/:id returns transport fields", async () => {
    const cookie = await loginAs(OWNER);
    mockDb.select.mockReturnValue(makeChain([transportRow]));
    const res = await request(app).get("/api/scenarios/8").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.modelId).toBe("transport-coal");
    expect(res.body.inputs.capacityFactor).toBe(1.0);
    expect(res.body.inputs.singleSource).toBe(false);
    expect(res.body.inputs.capacityInactive).toBe(false);
  });

  it("POST /api/scenarios stores transport fields from body", async () => {
    const cookie = await loginAs(OWNER);
    const newInputs = { ...transportInputs, capacityFactor: 1.1, singleSource: true };
    const created = { ...transportRow, id: 9, inputs: newInputs };
    mockDb.insert.mockReturnValue(makeChain([created]));
    const res = await request(app).post("/api/scenarios").set("Cookie", cookie).send({
      name: "Coal +10%",
      modelId: "transport-coal",
      inputs: newInputs,
    });
    expect(res.status).toBe(201);
    expect(res.body.modelId).toBe("transport-coal");
    expect(res.body.inputs.capacityFactor).toBe(1.1);
    expect(res.body.inputs.singleSource).toBe(true);
  });
});


// ---------------------------------------------------------------------------
// ch4-lock — server-side enforcement of a withheld chapter.
//
// The frontend greys the card and guards the route, but a route guard is worth
// about thirty seconds against devtools. These assert the half that actually
// holds: no client, however crafted, can reach a locked model's data.
// ---------------------------------------------------------------------------
describe("locked models (ch4-lock)", () => {
  // ch9-unlock (2026-09-30) — NO model ships locked any more. Chapter 4
  // (chens-cosmetics-cn, later max-coverage-us) was the original subject
  // here, was unlocked on 2026-09-26, relocked for Stage A of the dataset
  // migration, and reopened at that cutover (Step 8b); JADE took its place
  // and is reopened here.
  //
  // So the subject below is now a SYNTHETIC lock, applied through
  // `setLockedModelsForTests` — which is exactly what that seam exists for,
  // and the only remaining way to exercise these paths at all. The previous
  // revision of this comment warned against precisely that (a lock asserted
  // through a model the manifests do not lock "reads as a claim about
  // shipped behaviour that is false"); that warning is answered, not
  // ignored, by the three manifest-truth tests immediately below, which
  // clear the override and pin the real shipped set as EMPTY. The behaviour
  // suite proves the guards work; those three prove nobody is behind them.
  //
  // JADE is kept as the stand-in only because its fixture row already exists
  // here. Any model id would do — nothing about the lock is JADE-specific.
  const LOCKED_MODEL = "two-echelon-jade-us";
  const OPEN_MODEL = "p-median-us";
  // Every path below is built from this row's id rather than a literal, so
  // pointing the suite at a different model is a one-line change and can't
  // leave a stale hardcoded id behind (which is exactly what the Chapter 4
  // unlock turned up: ten paths pinned to `/api/scenarios/13`).
  const LOCKED_ROW = jadeRow;

  // Re-arm the real lock for this describe only — the file-wide beforeEach
  // unlocks everything so the pre-lock suites keep their coverage.
  beforeEach(() => { setLockedModelsForTests([LOCKED_MODEL]); });

  describe("the locked set comes from the manifests, not a hardcoded route list", () => {
    // Reads the REAL manifests (override cleared), so this genuinely pins
    // what ships — not what a test happened to set.
    it("reports exactly the locked chapters, from the manifests", () => {
      setLockedModelsForTests(null);
      // ch9-unlock: Chapter 9 (two-echelon-jade-us) was the last locked
      // chapter and is now reopened, so no manifest carries `locked` and
      // nothing is withheld from students. This is the server-side half of
      // the same tripwire `lockedChapterDrift.test.ts` holds on the frontend
      // — relocking a chapter has to be stated in both places.
      expect(lockedModelIds().sort()).toEqual([]);
    });

    it("Stage D reopens Chapter 4 — max-coverage-us is not locked", () => {
      setLockedModelsForTests(null);
      expect(isModelLocked("max-coverage-us")).toBe(false);
    });

    it("ch9-unlock reopens Chapter 9 — two-echelon-jade-us is not locked", () => {
      setLockedModelsForTests(null);
      // Pinned POSITIVELY and by name, so a half-applied unlock (manifest
      // edited, `chapters.ts` forgotten, or the reverse) fails here rather
      // than only shrinking the list above.
      expect(isModelLocked(LOCKED_MODEL)).toBe(false);
    });

    it("does not lock an open or unknown model", () => {
      setLockedModelsForTests(null);
      expect(isModelLocked(OPEN_MODEL)).toBe(false);
      expect(isModelLocked(undefined)).toBe(false);
      expect(isModelLocked("no-such-model")).toBe(false);
    });
  });

  describe("creation", () => {
    it("refuses to create a scenario in a locked chapter, writing nothing", async () => {
      const cookie = await loginAs(OWNER);
      const res = await request(app)
        .post("/api/scenarios")
        .set("Cookie", cookie)
        .send({ name: "sneaky", modelId: LOCKED_MODEL, inputs: jadeInputs });
      expect(res.status).toBe(403);
      expect(res.body.error).toBe("This chapter is locked.");
      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it("keeps an unknown model at 422 — malformed and withheld stay distinguishable", async () => {
      const cookie = await loginAs(OWNER);
      const res = await request(app)
        .post("/api/scenarios")
        .set("Cookie", cookie)
        .send({ name: "x", modelId: "not-a-model", inputs: {} });
      expect(res.status).toBe(422);
    });
  });

  describe("listing", () => {
    it("refuses an explicit ?modelId= for a locked chapter", async () => {
      const cookie = await loginAs(OWNER);
      const res = await request(app).get(`/api/scenarios?modelId=${LOCKED_MODEL}`).set("Cookie", cookie);
      expect(res.status).toBe(403);
    });

    // A student with both a Chapter 3 and a Chapter 4 scenario must still
    // get their Chapter 3 list — 403-ing the whole request would break the
    // homepage for anyone who ever opened a now-locked chapter. Chapter 4 is
    // in the fixture deliberately: it is reopened as of this cutover, so it
    // must survive the filter, which doubles as proof the drop is per-model
    // and not a blanket "anything that was ever locked" rule.
    it("drops locked rows from an unscoped list while keeping open ones", async () => {
      const cookie = await loginAs(OWNER);
      mockDb.select.mockReturnValueOnce(makeChain([pmedianRow, maxCoverageRow, jadeRow]));
      const res = await request(app).get("/api/scenarios").set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body.map((s: { id: number }) => s.id)).toEqual([pmedianRow.id, maxCoverageRow.id]);
    });
  });

  // The param guard is the whole point: asserted as a SET so a route added
  // later is covered by construction, and removing the guard fails loudly
  // across every one of them at once rather than in a single forgotten spot.
  describe("every :scenarioId route is refused", () => {
    // Each case carries a body its route accepts. Several handlers validate
    // the body BEFORE they ever look the scenario up, so a junk body would
    // return 422/400 and the test would "pass" the lock check without the
    // lock having been consulted at all.
    const IMPORT_BODY = { entity: "customers", csvText: "id,demand\n" };
    const ID = LOCKED_ROW.id;
    const cases: Array<[string, "get" | "post" | "patch" | "delete", string, object]> = [
      ["read", "get", `/api/scenarios/${ID}`, {}],
      ["update", "patch", `/api/scenarios/${ID}`, { name: "renamed" }],
      ["delete", "delete", `/api/scenarios/${ID}`, {}],
      ["solve", "post", `/api/scenarios/${ID}/solve`, {}],
      ["precheck", "get", `/api/scenarios/${ID}/precheck`, {}],
      ["export", "get", `/api/scenarios/${ID}/export?entity=customers&format=csv`, {}],
      ["import", "post", `/api/scenarios/${ID}/import`, IMPORT_BODY],
      ["import apply", "post", `/api/scenarios/${ID}/import/apply`, { ...IMPORT_BODY, mode: "all_or_nothing" }],
      ["clone", "post", `/api/scenarios/${ID}/clone`, {}],
      ["distance-bands", "patch", `/api/scenarios/${ID}/distance-bands`, { distanceBands: [100] }],
    ];

    it.each(cases)("refuses %s with 403", async (_label, method, path, body) => {
      const cookie = await loginAs(OWNER);
      // A full row, not a `{modelId}` stub: several of these handlers read
      // other columns before reaching the guard, and a stub would make them
      // fail for the wrong reason.
      mockDb.select.mockReturnValue(makeChain([LOCKED_ROW]));
      const res = await request(app)[method](path).set("Cookie", cookie).send(body);
      expect(res.status).toBe(403);
      expect(res.body.error).toBe("This chapter is locked.");
    });

    it("leaves an open model's scenario fully reachable (no collateral damage)", async () => {
      const cookie = await loginAs(OWNER);
      // ONE queued result: the handler's own ownership-scoped fetch is the
      // same read the guard inspects — queuing two would leave residue in the
      // shared mock queue and break whichever test ran next.
      mockDb.select.mockReturnValueOnce(makeChain([pmedianRow]));
      const res = await request(app).get(`/api/scenarios/${pmedianRow.id}`).set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(pmedianRow.id);
    });
  });

  // Hard rule #5. If the guard answered 403 for a row the caller does not own,
  // 403-vs-404 would confirm another user's scenario id exists — the exact
  // side channel 404-never-403 exists to close. The guard's lookup is
  // ownership-scoped, so a non-owned id finds nothing and falls through.
  describe("anti-enumeration", () => {
    it("returns 404, not 403, for another user's locked scenario", async () => {
      const cookie = await loginAs("intruder");
      // Ownership-scoped read finds nothing for this caller, so the lock is
      // never consulted and the handler's own 404 stands.
      mockDb.select.mockReturnValueOnce(makeChain([]));
      const res = await request(app).get(`/api/scenarios/${maxCoverageRow.id}`).set("Cookie", cookie);
      expect(res.status).toBe(404);
    });

    it("is indistinguishable from a wholly non-existent id", async () => {
      const cookie = await loginAs("intruder");
      mockDb.select.mockReturnValueOnce(makeChain([]));
      const res = await request(app).get("/api/scenarios/999999").set("Cookie", cookie);
      expect(res.status).toBe(404);
    });
  });

  it("still answers 401 before any lock hint for an unauthenticated caller", async () => {
    const res = await request(app).get(`/api/scenarios/${maxCoverageRow.id}`);
    expect(res.status).toBe(401);
  });
});
