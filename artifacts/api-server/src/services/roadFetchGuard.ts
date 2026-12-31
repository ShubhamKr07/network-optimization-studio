import { db, pool, roadFetchAttemptTable } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { RoadDistancesError } from "./orsClient.js";

export type LockPool = Pick<typeof pool, "connect">;

// ROAD (CX-2) — cross-process guards for the fetch endpoint: nothing here is process-local.
export const ROAD_FETCH_LOCK_KEY = 7_204_001;
// Test files run in parallel against one database, so two files that fetch through the route would contend for this one
// key (a 409 "busy" that is not the behaviour under test). A file picks its own key here; production never calls it.
let routeLockKey = ROAD_FETCH_LOCK_KEY;
export const setRoadFetchLockKeyForTests = (key: number | null) => { routeLockKey = key ?? ROAD_FETCH_LOCK_KEY; };
export const roadFetchLockKey = () => routeLockKey;
export const ROAD_FETCH_COOLDOWN_SEC = 30;
const BUSY = "Another road distance fetch is running. Try again in a minute.";

/** Server-wide single flight: a session-level advisory lock on a dedicated pooled connection. A holder that
 *  crashes drops its connection and so its lock. `p` and `key` are injectable so tests can stand two pools in for
 *  two `nos-api` processes without touching the production key. */
export async function withRoadFetchLock<T>(fn: (client: { query: (q: string) => Promise<unknown> }) => Promise<T>, key = ROAD_FETCH_LOCK_KEY, p: LockPool = pool): Promise<T> {
  const client = await p.connect();
  let discard = false;
  // A checked-out client that is idle between queries emits 'error' when its connection dies; unhandled, that kills the process.
  // The next query on it rejects, which is how the holder finds out.
  const swallow = () => {};
  client.on("error", swallow);
  try {
    const { rows } = await client.query("select pg_try_advisory_lock($1) as ok", [key]);
    if (!rows[0].ok) throw new RoadDistancesError("road_distances_busy", BUSY);
    try { return await fn(client); }
    // Could not unlock (connection died): destroy the client so a live session never keeps the lock in the pool.
    finally { await client.query("select pg_advisory_unlock($1)", [key]).catch(() => { discard = true; }); }
  } finally { client.off("error", swallow); client.release(discard); }
}

/** Atomic across processes, DB clock only: claims the user's cooldown slot, or says how long is left. */
export async function claimRoadCooldown(userId: string): Promise<{ ok: true } | { ok: false; waitSec: number }> {
  const claimed = await db.insert(roadFetchAttemptTable).values({ userId, startedAt: sql`now()` })
    .onConflictDoUpdate({
      target: roadFetchAttemptTable.userId, set: { startedAt: sql`now()` },
      setWhere: sql`${roadFetchAttemptTable.startedAt} < now() - make_interval(secs => ${ROAD_FETCH_COOLDOWN_SEC})`,
    }).returning({ u: roadFetchAttemptTable.userId });
  if (claimed.length > 0) return { ok: true };
  const [row] = await db.select({ w: sql<number>`ceil(${ROAD_FETCH_COOLDOWN_SEC} - extract(epoch from now() - ${roadFetchAttemptTable.startedAt}))::int` })
    .from(roadFetchAttemptTable).where(eq(roadFetchAttemptTable.userId, userId));
  return { ok: false, waitSec: Math.min(ROAD_FETCH_COOLDOWN_SEC, Math.max(1, row?.w ?? 1)) };
}
