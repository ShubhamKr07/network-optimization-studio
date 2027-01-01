import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";

// Same vi.hoisted + makeChain mocking pattern as auth.test.ts / routes.test.ts.
// The db.select mock is the lever we use to force an unhandled throw out of a
// route handler: by making select itself throw, the awaited `db.select()...`
// chain in GET /api/scenarios rejects before any try/catch in the route can
// convert it — so the request falls through to the catch-all error middleware.
const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
}));

vi.mock("@workspace/db", () => ({
  db: mockDb,
  WATBOT_MESSAGE_TYPES: [], coursePassagesTable: {}, // routes/index.ts now loads the WatBot router, which reads these at import
  usersTable: { id: "id", email: "email" },
  scenariosTable: {
    id: "id",
    name: "name",
    userId: "user_id",
    modelId: "model_id",
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
  solveJobsTable: { id: "id", scenarioId: "scenario_id", userId: "user_id", status: "status" },
}));

// IPD1.15-fix-api: login builds the auth payload (authUserPayload -> openCohortFor) before it sets the cookie; the mocked db has no row
// for that query, so the real lookup answered 500 on every login. The caller here is a student with no class.
vi.mock("../services/cohorts.js", async () => {
  const actual = await vi.importActual<typeof import("../services/cohorts.js")>("../services/cohorts.js");
  return { ...actual, openCohortFor: async () => null };
});

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((_col: unknown, val: unknown) => ({ col: _col, val })),
  and: vi.fn((...conds: unknown[]) => ({ and: conds })),
  desc: vi.fn((_col: unknown) => ({ desc: _col })),
  inArray: vi.fn((_col: unknown, vals: unknown) => ({ inArray: _col, vals })),
  // routes/auth.ts matches users with `lower(email) = <normalized>`; without
  // this stand-in the real login these suites perform would call undefined.
  sql: vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => ({ strings, values })),
}));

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
import { resetLoginRateLimiterForTests } from "../routes/auth.js";

// ---------------------------------------------------------------------------
// Chainable drizzle mock — identical helper to the other test files. The error
// test never actually awaits the chain (select throws first), but loginAs
// still needs it to satisfy the /auth/login lookup before we reach /scenarios.
// ---------------------------------------------------------------------------
function makeChain(returnValue: unknown) {
  const chain: Record<string, unknown> = {};
  ["select", "from", "where", "orderBy", "insert", "values", "returning"].forEach((m) => {
    chain[m] = vi.fn(() => chain);
  });
  (chain as { then: unknown }).then = (resolve: (v: unknown) => void) =>
    Promise.resolve(returnValue).then(resolve);
  return chain;
}

let testPasswordHash: string;
beforeAll(async () => {
  testPasswordHash = await argon2.hash("test-password");
});

beforeEach(() => {
  vi.clearAllMocks();
  resetLoginRateLimiterForTests();
});

// Logs in as the given user via the real /auth/login route (so the session
// cookie is genuinely signed by cookie-parser's secret), returning the Cookie
// header value to attach to the subsequent /scenarios request.
async function loginAs(userId: string): Promise<string> {
  mockDb.select.mockReturnValueOnce(
    makeChain([
      { id: userId, email: `${userId}@example.com`, role: "student", passwordHash: testPasswordHash, termsVersion: CURRENT_TERMS_VERSION },
    ]),
  );
  const res = await request(app)
    .post("/api/auth/login")
    .send({ email: `${userId}@example.com`, password: "test-password", acceptTerms: true });
  const setCookie = res.headers["set-cookie"] as unknown as string[];
  return setCookie[0].split(";")[0];
}

describe("catch-all error-handling middleware", () => {
  it("converts an unhandled thrown error into a JSON 500, never an HTML page", async () => {
    const cookie = await loginAs("owner-1");
    // Force the awaited db.select() chain in GET /api/scenarios to throw —
    // simulates a real DB failure (connection drop, etc.) propagating out of
    // an async handler with no try/catch. The catch-all middleware must turn
    // this into {error: "Internal server error"}.
    const boom = new Error("simulated database outage — connection refused");
    mockDb.select.mockImplementation(() => {
      throw boom;
    });

    const res = await request(app).get("/api/scenarios").set("Cookie", cookie);

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "Internal server error" });
    // The whole point of the middleware: the body is JSON, NOT Express's
    // default HTML error page.
    expect(res.headers["content-type"]).toMatch(/application\/json/);
    // Never leak internals — the thrown message/stack must not appear in the
    // response body in any environment.
    expect(res.text).not.toContain("simulated database outage");
    expect(res.text).not.toContain("connection refused");
  });
});
