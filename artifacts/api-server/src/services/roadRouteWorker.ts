// RRT — the road-route worker: ONE leader (session advisory lock), strictly serial, about 34 requests/minute, durable breaker.
// The only caller of Directions. Nothing here ever logs the key, a coordinate or an error value (R-13).
import { and, asc, eq, inArray, lt, sql } from "drizzle-orm";
import { db, pool, roadRouteCacheTable, roadRoutePendingTable } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { fetchRoute, type RouteOutcome } from "./orsDirections.js";
import { logRoadFetch } from "./roadFetchLog.js";
import { withRoadFetchLock, type LockPool } from "./roadFetchGuard.js";
import { roadRouteMode } from "./roadRouteQueue.js";
import { claimVerify, getRouteState, patchRouteState } from "./roadRouteState.js";
import {
  ROUTE_AUTH_PAUSE_MS, ROUTE_FAIL_PAUSE_MS, ROUTE_FAIL_STREAK, ROUTE_INTERVAL_MS, ROUTE_LEADER_RETRY_MS, ROUTE_LOCK_KEY, ROUTE_MAX_ATTEMPTS,
  ROUTE_QUOTA_PAUSE_CAP_MS, ROUTE_QUOTA_PAUSE_MS, ROUTE_RATE_PAUSE_MS, ROUTE_REQUEST_TIMEOUT_MS,
} from "./roadRouteConfig.js";

export interface TickDeps {
  now(): number; sleep(ms: number): Promise<void>; fetchImpl?: typeof fetch;
  /** Test seam: restrict the queue to these keys (nos_dev is shared with other sessions' rows). Production never passes it. */
  pairKeys?: string[];
}

let lockKey = ROUTE_LOCK_KEY;
/** A test file picks its own advisory-lock key; production never calls it. */
export const setRoadRouteLockKeyForTests = (k: number | null) => { lockKey = k ?? ROUTE_LOCK_KEY; };
let lastSendAt = 0;
// ponytail: in-memory streak (a restart resets it, harmless); the pause itself is durable in next_attempt_at.
let failStreak = 0;

/** The oldest not-parked row; a row whose shape was cached meanwhile is deleted without a request. */
async function nextRow(only?: string[]) {
  const cond = and(lt(roadRoutePendingTable.attempts, ROUTE_MAX_ATTEMPTS), only ? inArray(roadRoutePendingTable.pairKey, only) : undefined);
  for (;;) {
    const [r] = await db.select().from(roadRoutePendingTable).where(cond).orderBy(asc(roadRoutePendingTable.enqueuedAt), asc(roadRoutePendingTable.pairKey)).limit(1);
    if (!r) return null;
    const hit = await db.select({ k: roadRouteCacheTable.pairKey }).from(roadRouteCacheTable).where(eq(roadRouteCacheTable.pairKey, r.pairKey)).limit(1);
    if (!hit.length) return r;
    await db.delete(roadRoutePendingTable).where(eq(roadRoutePendingTable.pairKey, r.pairKey));
  }
}

/** One lane: pause check, request, outcome. Never throws (a DB error, such as a skipped schema push, is `idle`). */
export async function runRoadRouteTick(deps: TickDeps): Promise<"worked" | "idle" | "paused"> {
  const mode = roadRouteMode();
  if (mode === "off") return "idle";
  try {
    const st = await getRouteState();
    if (st.nextAttemptAt && deps.now() < st.nextAttemptAt.getTime()) return "paused";   // also bounds an 'auth' halt to its pause
    if (mode === "verify" && st.verifyRequests > 0) return "idle";
    const row = await nextRow(deps.pairKeys);
    if (!row) return "idle";
    if (mode === "verify" && !(await claimVerify(row.pairKey, deps.now()))) return "idle";   // claimed BEFORE the send: at most one, ever

    if (lastSendAt > 0) await deps.sleep(Math.min(ROUTE_INTERVAL_MS, Math.max(0, ROUTE_INTERVAL_MS - (deps.now() - lastSendAt))));
    const o: RouteOutcome = await fetchRoute({
      apiKey: process.env.ORS_API_KEY!, from: { lat: row.fromLat, lng: row.fromLng }, to: { lat: row.toLat, lng: row.toLng },
      fetchImpl: deps.fetchImpl, timeoutMs: ROUTE_REQUEST_TIMEOUT_MS,
    });
    lastSendAt = deps.now();
    const at = lastSendAt;
    let breaker = false;
    const pause = (ms: number, extra: Parameters<typeof patchRouteState>[0] = {}) => patchRouteState({ nextAttemptAt: new Date(at + ms), ...extra }, at);

    if (o.kind === "shape" || o.kind === "no_route") {
      await db.insert(roadRouteCacheTable).values({ pairKey: row.pairKey, polyline: o.kind === "shape" ? o.polyline : null }).onConflictDoNothing();
      await db.delete(roadRoutePendingTable).where(eq(roadRoutePendingTable.pairKey, row.pairKey));
      if (o.kind === "shape" && (st.consecutiveQuota || st.haltReason)) await patchRouteState({ consecutiveQuota: 0, haltReason: null }, at);
    } else if (o.kind === "rate_limited") await pause(Math.max(ROUTE_RATE_PAUSE_MS, (o.retryAfterSec ?? 0) * 1000));
    else if (o.kind === "quota") {
      const c = st.consecutiveQuota + 1;
      await pause(Math.min(ROUTE_QUOTA_PAUSE_MS * 2 ** (c - 1), ROUTE_QUOTA_PAUSE_CAP_MS), { consecutiveQuota: c });
    } else if (o.kind === "auth") {
      await pause(ROUTE_AUTH_PAUSE_MS, { haltReason: "auth" });
      logger.error("road route worker halted: ORS rejected the key");
    } else {
      // failed: back of the queue (a short ORS blip must not park the oldest lanes first), and a streak pauses the worker.
      await db.update(roadRoutePendingTable).set({ attempts: sql`${roadRoutePendingTable.attempts} + 1`, enqueuedAt: new Date(at) }).where(eq(roadRoutePendingTable.pairKey, row.pairKey));
      if (++failStreak >= ROUTE_FAIL_STREAK) { failStreak = 0; breaker = true; await pause(ROUTE_FAIL_PAUSE_MS); }
    }
    if (o.kind !== "failed") failStreak = 0;

    await logRoadFetch({
      kind: "directions", userId: null, requests: 1, pairs: o.kind === "shape" ? 1 : 0, unroutable: o.kind === "no_route" ? 1 : 0,
      outcome: o.kind === "shape" || o.kind === "no_route" ? "ok" : o.kind === "rate_limited" || o.kind === "quota" ? "quota" : "failed",
    });
    if (mode === "verify") await patchRouteState({ verifyOutcome: o.kind }, at);
    return breaker || o.kind === "rate_limited" || o.kind === "quota" || o.kind === "auth" ? "paused" : "worked";
  } catch {                                                  // no binding: a drizzle error message carries parameter values
    logger.error("road route tick failed");
    return "idle";
  }
}

/** Hold the advisory lock and tick until aborted; a process that loses the lock retries every ROUTE_LEADER_RETRY_MS. */
export async function leaderLoop(p: LockPool, signal: AbortSignal, deps: TickDeps): Promise<void> {
  while (!signal.aborted) {
    try {
      await withRoadFetchLock(async (lockClient) => {
        while (!signal.aborted) {
          if ((await runRoadRouteTick(deps)) !== "worked") await deps.sleep(ROUTE_INTERVAL_MS * 10);
          await lockClient.query("select 1");                                     // a dead lock connection throws: leadership is released, retried below
        }
      }, lockKey, p);
    } catch { /* busy (another leader) or database unreachable: retry below */ }
    if (!signal.aborted) await deps.sleep(ROUTE_LEADER_RETRY_MS);
  }
}

/** Resolves after ms, or at once when the signal aborts (already aborted included). */
export const abortableSleep = (ms: number, signal: AbortSignal) => new Promise<void>((res) => {
  if (signal.aborted) return res();
  const t = setTimeout(res, ms);
  signal.addEventListener("abort", () => { clearTimeout(t); res(); }, { once: true });
});

let ac: AbortController | null = null;
let loop: Promise<void> | null = null;

/** A no-op while ROAD_ROUTES_ENABLED is not verify/1 or ORS_API_KEY is unset (RT-7). Called from index.ts only. */
export function startRoadRouteWorker(): void {
  if (loop || roadRouteMode() === "off") return;
  const a = (ac = new AbortController());
  const sleep = (ms: number) => abortableSleep(ms, a.signal);
  loop = leaderLoop(pool, a.signal, { now: Date.now, sleep }).catch(() => {});
}

export async function stopRoadRouteWorker(): Promise<void> {
  ac?.abort();
  await loop;
  ac = null; loop = null;
}
