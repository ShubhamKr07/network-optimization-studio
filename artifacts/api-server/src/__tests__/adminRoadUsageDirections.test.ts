// RRT-3 — real Postgres, rows written by the production logRoadFetch. Seeds sit in Jan 2026 with exact-id cleanup.
import { describe, it, expect, afterAll } from "vitest";
import { eq, inArray, like } from "drizzle-orm";
import { db, usersTable, roadFetchLogTable, roadRoutePendingTable, roadRouteCacheTable } from "@workspace/db";
import { logRoadFetch } from "../services/roadFetchLog.js";
import { getAdminRoadUsage } from "../services/adminRoadUsage.js";
import { GetAdminRoadUsageResponse } from "@workspace/api-zod";

const R = { from: "2026-01-20", to: "2026-01-22" };
const userId = `rrt3-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const logIds: number[] = [];
const PFX = `rrt3-${Date.now()}`;
afterAll(async () => {
  if (logIds.length) await db.delete(roadFetchLogTable).where(inArray(roadFetchLogTable.id, logIds));
  await db.delete(usersTable).where(eq(usersTable.id, userId));
  await db.delete(roadRoutePendingTable).where(like(roadRoutePendingTable.pairKey, `${PFX}%`));
  await db.delete(roadRouteCacheTable).where(like(roadRouteCacheTable.pairKey, `${PFX}%`));
});

/** Writes through logRoadFetch, then moves the one new row (found by its unique requests value) to `at`. */
async function put(input: Parameters<typeof logRoadFetch>[0], at: string) {
  await logRoadFetch(input);
  const rows = await db.select({ id: roadFetchLogTable.id }).from(roadFetchLogTable).where(eq(roadFetchLogTable.requests, input.requests));
  const id = Math.max(...rows.map((r) => r.id));
  await db.update(roadFetchLogTable).set({ startedAt: new Date(at) }).where(eq(roadFetchLogTable.id, id));
  logIds.push(id);
}

describe("getAdminRoadUsage Directions fields (RRT-3)", () => {
  it("Directions rows never move a Matrix number; the new fields count only Directions rows", async () => {
    await db.insert(usersTable).values({ id: userId, email: `${userId}@example.test` });
    await put({ userId, requests: 8801, pairs: 9, unroutable: 1, outcome: "ok" }, "2026-01-20T18:00:00Z");
    const before = await getAdminRoadUsage(R);
    await put({ kind: "directions", userId: null, requests: 1, pairs: 1, unroutable: 0, outcome: "ok" }, "2026-01-20T19:00:00Z");
    await put({ kind: "directions", userId: null, requests: 1, pairs: 0, unroutable: 1, outcome: "ok" }, "2026-01-20T19:01:00Z");
    await put({ kind: "directions", userId: null, requests: 1, pairs: 0, unroutable: 0, outcome: "quota" }, "2026-01-21T19:00:00Z");
    await put({ kind: "directions", userId: null, requests: 1, pairs: 0, unroutable: 0, outcome: "failed" }, "2026-01-21T19:01:00Z");
    const after = await getAdminRoadUsage(R);
    const matrix = (u: typeof after) => ({ days: u.days.map(({ date, requests, fetches, pairs, unroutable, quota, failed, cooldown, busy }) => ({ date, requests, fetches, pairs, unroutable, quota, failed, cooldown, busy })), top: u.topStudents,
      t: (({ requests, fetches, pairs, unroutable, quota, failed, cooldown, busy, peakDayRequests }) => ({ requests, fetches, pairs, unroutable, quota, failed, cooldown, busy, peakDayRequests }))(u.totals) });
    expect(matrix(after)).toEqual(matrix(before));
    expect(after.days.map((d) => [d.directionsRequests, d.directionsOk, d.directionsNoRoute, d.directionsQuota, d.directionsFailed]))
      .toEqual([[2, 1, 1, 0, 0], [2, 0, 0, 1, 1], [0, 0, 0, 0, 0]]);
    expect(after.totals).toMatchObject({ directionsRequests: 4, directionsOk: 1, directionsNoRoute: 1, directionsQuota: 1, directionsFailed: 1, peakDayDirectionsRequests: 2 });
    expect(after.directionsDailyLimit).toBe(2000);
    expect(JSON.stringify(after)).not.toContain(userId);
    expect(() => GetAdminRoadUsageResponse.parse(after)).not.toThrow();
  });

  it("reports cache rows and bytes, pending and parked lanes, and the worker state", async () => {
    const base = await getAdminRoadUsage(R);
    await db.insert(roadRouteCacheTable).values([{ pairKey: `${PFX}-a`, polyline: "abc" }, { pairKey: `${PFX}-b`, polyline: null }]);
    const lane = (k: string, attempts: number) => ({ pairKey: `${PFX}-${k}`, fromLat: 1, fromLng: 2, toLat: 3, toLng: 4, attempts });
    await db.insert(roadRoutePendingTable).values([lane("p0", 0), lane("p4", 4), lane("p5", 5)]);
    const u = await getAdminRoadUsage(R);
    expect(u.routeCache.rows - base.routeCache.rows).toBe(2);
    expect(u.routeCache.bytes).toBeGreaterThan(0);
    expect(u.routeCache.budgetBytes).toBe(1_073_741_824);
    expect(u.queue.pending - base.queue.pending).toBe(2);
    expect(u.queue.parked - base.queue.parked).toBe(1);
    expect(["off", "verify", "on"]).toContain(u.worker.mode);
    expect(() => GetAdminRoadUsageResponse.parse(u)).not.toThrow();
  });
});
