// ROAD-1 (c0) — the cross-process guards, DB-backed. Two INDEPENDENT pools (distinct backend sessions) stand in for two
// `nos-api` processes: a test that only toggled an in-process flag would pass on one process and prove nothing.
import { describe, it, expect, afterAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db, pool, usersTable, roadFetchAttemptTable } from "@workspace/db";
import { withRoadFetchLock, claimRoadCooldown, ROAD_FETCH_LOCK_KEY } from "../services/roadFetchGuard.js";

const Pool = pool.constructor as new (o: object) => typeof pool;
const mkPool = () => {
  const p = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  // same non-fatal handling lib/db gives the production pool: a terminated backend emits "error" on its client
  p.on("error", () => {}); p.on("connect", (c: { on: (e: string, f: () => void) => void }) => c.on("error", () => {}));
  return p;
};
const poolA = mkPool(), poolB = mkPool();
const KEY = 7_300_000 + Math.floor(Math.random() * 90_000);   // per-run; never the production constant
const users: string[] = [];
const newUser = async () => {
  const id = `road-guard-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  await db.insert(usersTable).values({ id, email: `${id}@example.test` });
  users.push(id);
  return id;
};
afterAll(async () => {
  await db.delete(usersTable).where(inArray(usersTable.id, users));   // road_fetch_attempt cascades
  await poolA.end(); await poolB.end();
});
const gate = () => { let open!: () => void; const p = new Promise<void>((r) => { open = r; }); return { p, open }; };
const busy = { code: "road_distances_busy" };

describe("withRoadFetchLock", () => {
  it("is not the production key in this test", () => { expect(KEY).not.toBe(ROAD_FETCH_LOCK_KEY); });
  it("while pool A holds it inside a slow task, pool B gets road_distances_busy; released after success", async () => {
    const g = gate(), entered = gate();
    const a = withRoadFetchLock(async () => { entered.open(); await g.p; return "a"; }, KEY, poolA);
    await entered.p;
    await expect(withRoadFetchLock(async () => "b", KEY, poolB)).rejects.toMatchObject(busy);
    g.open();
    expect(await a).toBe("a");
    expect(await withRoadFetchLock(async () => "b2", KEY, poolB)).toBe("b2");
  });
  it("is released after a thrown error", async () => {
    await expect(withRoadFetchLock(async () => { throw new Error("boom"); }, KEY, poolA)).rejects.toThrow("boom");
    expect(await withRoadFetchLock(async () => "ok", KEY, poolB)).toBe("ok");
  });
  it("is released when the holder's backend dies (a crash)", async () => {
    const g = gate(), entered = gate();
    let pid = 0;
    const held = withRoadFetchLock(async () => { entered.open(); await g.p; }, KEY, {
      connect: async () => { const c = await poolA.connect(); pid = (await c.query("select pg_backend_pid() as p")).rows[0].p; return c; },
    });
    held.catch(() => {});
    await entered.p;
    await expect(withRoadFetchLock(async () => 1, KEY, poolB)).rejects.toMatchObject(busy);
    await pool.query("select pg_terminate_backend($1)", [pid]);
    await expect.poll(() => withRoadFetchLock(async () => "freed", KEY, poolB).catch(() => "busy"), { timeout: 5000, interval: 50 }).toBe("freed");
    g.open();
    await held.catch(() => {});   // its unlock fails on the dead connection; the lock is already gone and nothing hangs
  });
});

describe("claimRoadCooldown", () => {
  it("two simultaneous calls for one user give exactly one ok and one refusal with waitSec in 1..30", async () => {
    const u = await newUser();
    const r = await Promise.all([claimRoadCooldown(u), claimRoadCooldown(u)]);
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    const refused = r.find((x) => !x.ok) as { ok: false; waitSec: number };
    expect(refused.waitSec).toBeGreaterThanOrEqual(1);
    expect(refused.waitSec).toBeLessThanOrEqual(30);
  });
  it("a call after the row's started_at is 31 s in the past succeeds", async () => {
    const u = await newUser();
    expect((await claimRoadCooldown(u)).ok).toBe(true);
    await pool.query("update road_fetch_attempt set started_at = now() - interval '31 seconds' where user_id = $1", [u]);
    expect((await claimRoadCooldown(u)).ok).toBe(true);
    const [row] = await db.select().from(roadFetchAttemptTable).where(eq(roadFetchAttemptTable.userId, u));
    expect(Date.now() - row!.startedAt.getTime()).toBeLessThan(5000);
  });
  it("different users do not share a cooldown", async () => {
    const [a, b] = [await newUser(), await newUser()];
    expect((await claimRoadCooldown(a)).ok).toBe(true);
    expect((await claimRoadCooldown(b)).ok).toBe(true);
  });
});
