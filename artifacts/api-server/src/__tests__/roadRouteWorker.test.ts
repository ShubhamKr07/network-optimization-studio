// RRT-1 — the worker against real Postgres, a fake clock/sleep and an injected fetch (hosted ORS is never called).
// Pending rows are scoped with `pairKeys` and deleted by exact key; the single road_route_state row is restored in afterAll.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { eq, gt, and, inArray } from "drizzle-orm";
import { db, pool, roadRouteCacheTable, roadRoutePendingTable, roadRouteStateTable, roadFetchLogTable } from "@workspace/db";
import { abortableSleep, leaderLoop, runRoadRouteTick, setRoadRouteLockKeyForTests, type TickDeps } from "../services/roadRouteWorker.js";
import { getRouteState } from "../services/roadRouteState.js";
import { lockRoadRouteState } from "./fixtures/roadTest.js";
import { ROUTE_FAIL_PAUSE_MS, ROUTE_FAIL_STREAK, ROUTE_INTERVAL_MS, ROUTE_LEADER_RETRY_MS, ROUTE_MAX_ATTEMPTS } from "../services/roadRouteConfig.js";

const LOCK = 7_400_000 + Math.floor(Math.random() * 90_000);
const env = { k: process.env.ORS_API_KEY, e: process.env.ROAD_ROUTES_ENABLED };
const keys = new Set<string>();
let savedState: typeof roadRouteStateTable.$inferSelect | undefined;
let logBase = 0;
let t = 1_800_000_000_000;                                   // fake clock (ms)
const sleeps: number[] = [];
const deps = (fetchImpl: typeof fetch, pairKeys: string[]): TickDeps => ({ now: () => t, sleep: async (ms) => { sleeps.push(ms); t += ms; }, fetchImpl, pairKeys });
const LINE = { type: "FeatureCollection", features: [{ geometry: { type: "LineString", coordinates: [[-90.5, 41.5], [-90.9, 41.9], [-91.5, 42.5]] } }] };
const resp = (status: number, b: unknown, h: Record<string, string> = {}) => new Response(typeof b === "string" ? b : JSON.stringify(b), { status, headers: h });
const stub = (...answers: (() => Response)[]) => { let i = 0; const fn = vi.fn(async () => answers[Math.min(i++, answers.length - 1)]!()) as unknown as typeof fetch & ReturnType<typeof vi.fn>; return fn; };
let n = 0;
const uk = () => { const k = `driving-hgv|${(20 + Math.random() * 5).toFixed(5)},-${(70 + n++ * 0.01).toFixed(5)}|1.00000,${Math.random().toFixed(5)}`; keys.add(k); return k; };
const seed = async (k: string, extra: Partial<typeof roadRoutePendingTable.$inferInsert> = {}) =>
  db.insert(roadRoutePendingTable).values({ pairKey: k, fromLat: 41.5, fromLng: -90.5, toLat: 42.5, toLng: -91.5, ...extra });
const pend = async (k: string) => (await db.select().from(roadRoutePendingTable).where(eq(roadRoutePendingTable.pairKey, k)))[0];
const cached = async (k: string) => (await db.select().from(roadRouteCacheTable).where(eq(roadRouteCacheTable.pairKey, k)))[0];
const logs = async () => db.select().from(roadFetchLogTable).where(and(gt(roadFetchLogTable.id, logBase), eq(roadFetchLogTable.kind, "directions")));
const setMode = (m: string) => { process.env.ROAD_ROUTES_ENABLED = m; };
const resetState = () => db.update(roadRouteStateTable).set({ nextAttemptAt: null, haltReason: null, consecutiveQuota: 0, verifyRequests: 0, verifyPairKey: null, verifyOutcome: null }).where(eq(roadRouteStateTable.id, 1));

let releaseState: () => Promise<void>;
beforeAll(async () => {
  releaseState = await lockRoadRouteState();
  process.env.ORS_API_KEY = "dummy-not-a-key"; setMode("1"); setRoadRouteLockKeyForTests(LOCK);
  savedState = (await db.select().from(roadRouteStateTable).where(eq(roadRouteStateTable.id, 1)))[0];
  await getRouteState();
  logBase = (await pool.query("select coalesce(max(id),0) m from road_fetch_log")).rows[0].m;
});
beforeEach(async () => { await resetState(); setMode("1"); sleeps.length = 0; t += 10 * 3_600_000; });
afterAll(async () => {
  await db.delete(roadRoutePendingTable).where(inArray(roadRoutePendingTable.pairKey, [...keys]));
  await db.delete(roadRouteCacheTable).where(inArray(roadRouteCacheTable.pairKey, [...keys]));
  const ids = (await logs()).map((r) => r.id);                         // directions rows written during this file
  if (ids.length) await db.delete(roadFetchLogTable).where(inArray(roadFetchLogTable.id, ids));
  if (savedState) await db.update(roadRouteStateTable).set(savedState).where(eq(roadRouteStateTable.id, 1));
  else await db.delete(roadRouteStateTable).where(eq(roadRouteStateTable.id, 1));
  setRoadRouteLockKeyForTests(null);
  await releaseState?.();
  if (env.k === undefined) delete process.env.ORS_API_KEY; else process.env.ORS_API_KEY = env.k;
  if (env.e === undefined) delete process.env.ROAD_ROUTES_ENABLED; else process.env.ROAD_ROUTES_ENABLED = env.e;
});

describe("one tick", () => {
  it("stores the polyline, deletes the pending row, logs one directions row", async () => {
    const k = uk(); await seed(k);
    const f = stub(() => resp(200, LINE));
    expect(await runRoadRouteTick(deps(f, [k]))).toBe("worked");
    expect((await cached(k))!.polyline).toMatch(/\S/);
    expect(await pend(k)).toBeUndefined();
    const l = (await logs()).filter((r) => r.requests === 1 && r.pairs === 1 && r.unroutable === 0);
    expect(l.at(-1)).toMatchObject({ kind: "directions", userId: null, outcome: "ok" });
  });
  it("no_route stores polyline NULL and logs unroutable 1", async () => {
    const k = uk(); await seed(k);
    expect(await runRoadRouteTick(deps(stub(() => resp(400, { error: { code: 2009 } })), [k]))).toBe("worked");
    expect(await cached(k)).toMatchObject({ polyline: null });
    expect(await pend(k)).toBeUndefined();
    expect((await logs()).some((r) => r.unroutable === 1 && r.pairs === 0)).toBe(true);
  });
  it("a row whose shape is already cached is deleted with NO request", async () => {
    const k = uk(); await seed(k); await db.insert(roadRouteCacheTable).values({ pairKey: k, polyline: "x" });
    const f = stub(() => resp(200, LINE));
    expect(await runRoadRouteTick(deps(f, [k]))).toBe("idle");
    expect(f).not.toHaveBeenCalled(); expect(await pend(k)).toBeUndefined();
  });
  it("serves the oldest row first and sleeps at least ROUTE_INTERVAL_MS between two requests", async () => {
    const a = uk(), b = uk();
    await seed(a, { enqueuedAt: new Date(t - 2000) }); await seed(b, { enqueuedAt: new Date(t - 1000) });
    const f = stub(() => resp(200, LINE));
    await runRoadRouteTick(deps(f, [a, b]));
    expect(await pend(a)).toBeUndefined(); expect(await pend(b)).toBeDefined();
    sleeps.length = 0;
    await runRoadRouteTick(deps(f, [a, b]));                           // clock has not advanced since the send
    expect(sleeps.some((s) => s >= ROUTE_INTERVAL_MS)).toBe(true);
    expect(await pend(b)).toBeUndefined();
  });
  it("five failed outcomes park the row; a sixth tick skips it", async () => {
    const k = uk(); await seed(k);
    const f = stub(() => resp(500, "boom"));
    for (let i = 0; i < ROUTE_MAX_ATTEMPTS; i++) { await runRoadRouteTick(deps(f, [k])); t += ROUTE_FAIL_PAUSE_MS + 1; }   // clear any streak pause
    expect((await pend(k))!.attempts).toBe(ROUTE_MAX_ATTEMPTS);
    expect(await runRoadRouteTick(deps(f, [k]))).toBe("idle");
    expect(f).toHaveBeenCalledTimes(ROUTE_MAX_ATTEMPTS);
  });
  it("M2: a failed lane goes to the back of the queue, so the next lane is served", async () => {
    const a = uk(), b = uk(); await seed(a, { enqueuedAt: new Date(t - 5000) }); await seed(b, { enqueuedAt: new Date(t - 1000) });
    const z = uk(); await seed(z); await runRoadRouteTick(deps(stub(() => resp(200, LINE)), [z]));   // a success: clears any streak left by an earlier test
    const f = stub(() => resp(500, "x"), () => resp(200, LINE));
    await runRoadRouteTick(deps(f, [a, b]));                                // a fails
    expect((await pend(a))!.enqueuedAt.getTime()).toBeGreaterThan(t - 1000);
    await runRoadRouteTick(deps(f, [a, b]));                                // b is now the oldest
    expect(await pend(b)).toBeUndefined(); expect(await pend(a)).toBeDefined();
  });
  it("M2: ROUTE_FAIL_STREAK consecutive failed outcomes pause the breaker ~60 s, durably; a success resets the streak", async () => {
    const k = uk(); await seed(k);
    const ok = uk(); await seed(ok);
    const f = stub(() => resp(500, "x"));
    const outcomes: string[] = [];
    for (let i = 0; i < ROUTE_FAIL_STREAK; i++) outcomes.push(await runRoadRouteTick(deps(f, [k])));
    expect(outcomes.at(-1)).toBe("paused"); expect(outcomes.slice(0, -1).every((o) => o === "worked")).toBe(true);
    expect((await getRouteState()).nextAttemptAt!.getTime()).toBe(t + ROUTE_FAIL_PAUSE_MS);
    const calls = (f as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(await runRoadRouteTick(deps(f, [k]))).toBe("paused");            // no request while paused
    expect((f as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(calls);
    t += ROUTE_FAIL_PAUSE_MS + 1;
    await runRoadRouteTick(deps(f, [k]));                                    // failed #1 of a new streak
    await runRoadRouteTick(deps(stub(() => resp(200, LINE)), [ok]));         // success resets it
    expect(await runRoadRouteTick(deps(f, [k]))).toBe("worked");             // failed #1 again, not #3: no pause
  });
  it("a database error is idle, not a throw (skipped schema push)", async () => {
    const spy = vi.spyOn(db, "select").mockImplementation(() => { throw new Error("relation does not exist"); });
    try { expect(await runRoadRouteTick(deps(stub(() => resp(200, LINE)), [uk()]))).toBe("idle"); } finally { spy.mockRestore(); }
  });
});

describe("durable breaker", () => {
  it("429 pauses (Retry-After wins when larger), leaves the row, and a FRESH call before the pause sends nothing", async () => {
    const k = uk(); await seed(k);
    const f = stub(() => resp(429, "{}", { "Retry-After": "120" }));
    expect(await runRoadRouteTick(deps(f, [k]))).toBe("paused");
    expect(await pend(k)).toMatchObject({ attempts: 0 });
    const st = await getRouteState();
    expect(st.nextAttemptAt!.getTime() - t).toBe(120_000);
    f.mockClear();
    expect(await runRoadRouteTick(deps(f, [k]))).toBe("paused");       // "restart": nothing in memory, the row says wait
    expect(f).not.toHaveBeenCalled();
    t += 120_001;
    expect(await runRoadRouteTick(deps(stub(() => resp(200, LINE)), [k]))).toBe("worked");
  });
  it("quota 403 backs off 15, 30, 60, 60 minutes and a stored shape resets it", async () => {
    const k = uk(); await seed(k);
    const quota = () => resp(403, { error: "Quota exceeded" });
    const waits: number[] = [];
    for (let i = 0; i < 4; i++) {
      expect(await runRoadRouteTick(deps(stub(quota), [k]))).toBe("paused");
      const st = await getRouteState(); waits.push(st.nextAttemptAt!.getTime() - t);
      t = st.nextAttemptAt!.getTime() + 1;
    }
    expect(waits).toEqual([900_000, 1_800_000, 3_600_000, 3_600_000]);
    expect((await getRouteState()).consecutiveQuota).toBe(4);
    await runRoadRouteTick(deps(stub(() => resp(200, LINE)), [k]));
    expect((await getRouteState()).consecutiveQuota).toBe(0);
  });
  it("401 and a 403 without a quota word halt with 'auth' for 6 h and log one failed row", async () => {
    const k = uk(); await seed(k);
    const before = (await logs()).length;
    expect(await runRoadRouteTick(deps(stub(() => resp(403, { error: "Access disallowed" })), [k]))).toBe("paused");
    const st = await getRouteState();
    expect(st.haltReason).toBe("auth"); expect(st.nextAttemptAt!.getTime() - t).toBe(21_600_000);
    expect((await logs()).length).toBe(before + 1);
    const f = stub(() => resp(200, LINE));
    expect(await runRoadRouteTick(deps(f, [k]))).toBe("paused"); expect(f).not.toHaveBeenCalled();
    await resetState();                                                  // the owner clears the row
    expect(await runRoadRouteTick(deps(stub(() => resp(401, "{}")), [k]))).toBe("paused");
    expect((await getRouteState()).haltReason).toBe("auth");
  });
  it("no daily ceiling exists in the worker or its constants", async () => {
    const { readFileSync } = await import("node:fs");
    const src = ["roadRouteWorker.ts", "roadRouteQueue.ts", "roadRouteConfig.ts"].map((f) => readFileSync(new URL(`../services/${f}`, import.meta.url), "utf8")).join("\n");
    expect(src.match(/ORS_DIRECTIONS_DAILY_LIMIT/g)!.length).toBe(1);        // declared, never compared
  });
});

describe("modes", () => {
  it("off (and no key) sends nothing", async () => {
    const k = uk(); await seed(k); const f = stub(() => resp(200, LINE));
    setMode("off"); expect(await runRoadRouteTick(deps(f, [k]))).toBe("idle");
    setMode("1"); delete process.env.ORS_API_KEY; expect(await runRoadRouteTick(deps(f, [k]))).toBe("idle");
    process.env.ORS_API_KEY = "dummy-not-a-key";
    expect(f).not.toHaveBeenCalled();
  });
  it.each([
    ["shape", () => resp(200, LINE)], ["no_route", () => resp(404, "{}")], ["rate_limited", () => resp(429, "{}")],
    ["quota", () => resp(403, "quota")], ["auth", () => resp(401, "{}")], ["failed", () => resp(500, "x")],
  ])("verify sends exactly one request, recording %s, then idles even with pending rows", async (outcome, mk) => {
    const a = uk(), b = uk(); await seed(a, { enqueuedAt: new Date(t - 5000) }); await seed(b, { enqueuedAt: new Date(t - 1000) });
    setMode("verify");
    const f = stub(mk);
    await runRoadRouteTick(deps(f, [a, b]));
    const st = await getRouteState();
    expect(st).toMatchObject({ verifyRequests: 1, verifyPairKey: a, verifyOutcome: outcome });
    t += 10 * 3_600_000;                                                  // past any pause
    await runRoadRouteTick(deps(f, [a, b]));
    expect(f).toHaveBeenCalledTimes(1);
    setMode("1");                                                          // `1` after verify proceeds
    await resetState().then(() => db.update(roadRouteStateTable).set({ verifyRequests: 1 }).where(eq(roadRouteStateTable.id, 1)));
    await runRoadRouteTick(deps(stub(() => resp(200, LINE)), [b]));
    expect(await pend(b)).toBeUndefined();
  });
});

describe("leader lock", () => {
  it("exactly one of two loops (two pools) leads; the loser waits ROUTE_LEADER_RETRY_MS", async () => {
    const Pool = pool.constructor as new (o: object) => typeof pool;
    const mk = () => { const p = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 }); p.on("error", () => {}); return p; };
    const [pa, pb] = [mk(), mk()];
    const acA = new AbortController(), acB = new AbortController();
    const real = (ms: number, sig: AbortSignal) => new Promise<void>((r) => { const h = setTimeout(r, ms); sig.addEventListener("abort", () => { clearTimeout(h); r(); }, { once: true }); });
    const sleepsB: number[] = [];
    const none = ["driving-hgv|leader-test-no-such-key"];   // no queue row matches: the ticks neither read other rows nor send
    const nofetch = vi.fn(async () => { throw new Error("leader test must not send"); }) as unknown as typeof fetch;
    const A = leaderLoop(pa, acA.signal, { now: Date.now, sleep: (ms) => real(Math.min(ms, 20), acA.signal), fetchImpl: nofetch, pairKeys: none });
    await expect.poll(async () => (await pool.query("select count(*)::int c from pg_locks where locktype = 'advisory' and objid = $1 and granted", [LOCK])).rows[0].c, { timeout: 5000 }).toBe(1);
    const B = leaderLoop(pb, acB.signal, { now: Date.now, sleep: (ms) => { sleepsB.push(ms); return real(20, acB.signal); }, fetchImpl: nofetch, pairKeys: none });
    await expect.poll(() => sleepsB.includes(ROUTE_LEADER_RETRY_MS), { timeout: 5000 }).toBe(true);
    expect((await pool.query("select count(*)::int c from pg_locks where locktype = 'advisory' and objid = $1 and granted", [LOCK])).rows[0].c).toBe(1);
    acA.abort(); acB.abort(); await Promise.all([A, B]); await pa.end(); await pb.end();
  });
});

describe("leader loop health (L2, L3)", () => {
  it("L3: abortableSleep returns at once when the signal is already aborted", async () => {
    const ac = new AbortController(); ac.abort();
    const t0 = Date.now(); await abortableSleep(60_000, ac.signal);
    expect(Date.now() - t0).toBeLessThan(1000);
  });
  it("L2: a leader whose lock connection dies notices, drops out and re-acquires on a NEW connection (without the check it ticks on, lock-less, forever)", async () => {
    const Pool = pool.constructor as new (o: object) => typeof pool;
    const mk = () => { const p = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 }); p.on("error", () => {}); return p; };
    const pa = mk();
    const acA = new AbortController();
    const none = ["driving-hgv|leader-test-no-such-key"];
    const nofetch = vi.fn(async () => { throw new Error("must not send"); }) as unknown as typeof fetch;
    const q = async () => (await pool.query("select pid from pg_locks where locktype = 'advisory' and objid = $1 and granted", [LOCK])).rows as { pid: number }[];
    const A = leaderLoop(pa, acA.signal, { now: Date.now, sleep: (ms) => abortableSleep(Math.min(ms, 20), acA.signal), fetchImpl: nofetch, pairKeys: none });
    await expect.poll(async () => (await q()).length, { timeout: 5000 }).toBe(1);
    const first = (await q())[0]!.pid;
    await pool.query("select pg_terminate_backend($1)", [first]);          // the leader's lock connection dies
    await expect.poll(async () => (await q()).map((r) => r.pid).filter((p) => p !== first).length, { timeout: 8000 }).toBe(1);
    acA.abort(); await A; await pa.end();
  });
});
