// RRT — the single `road_route_state` row (id = 1): durable breaker and one-lane verification record (RT-10, RT-12).
import { and, eq } from "drizzle-orm";
import { db, roadRouteStateTable } from "@workspace/db";

export type RouteState = typeof roadRouteStateTable.$inferSelect;
export type VerifyOutcome = "shape" | "no_route" | "rate_limited" | "quota" | "auth" | "failed";

/** Read-only (a GET must not write): the row, or the defaults when the worker has not created it yet. */
export async function readRouteState(): Promise<RouteState> {
  return (await db.select().from(roadRouteStateTable).where(eq(roadRouteStateTable.id, 1)))[0]
    ?? { id: 1, nextAttemptAt: null, haltReason: null, consecutiveQuota: 0, verifyRequests: 0, verifyPairKey: null, verifyOutcome: null, updatedAt: new Date(0) };
}

/** The worker's read: inserts the row lazily (the schema push seeds nothing). */
export async function getRouteState(): Promise<RouteState> {
  await db.insert(roadRouteStateTable).values({ id: 1 }).onConflictDoNothing();
  return readRouteState();
}

export const patchRouteState = async (patch: Partial<Omit<RouteState, "id" | "updatedAt">>, now: number): Promise<void> => {
  await db.update(roadRouteStateTable).set({ ...patch, updatedAt: new Date(now) }).where(eq(roadRouteStateTable.id, 1));
};

/** Atomically claims the ONE verify request (verify_requests 0 -> 1); false = it was already spent. The tick has already created the row. */
export async function claimVerify(pairKey: string, now: number): Promise<boolean> {
  const got = await db.update(roadRouteStateTable).set({ verifyRequests: 1, verifyPairKey: pairKey, updatedAt: new Date(now) })
    .where(and(eq(roadRouteStateTable.id, 1), eq(roadRouteStateTable.verifyRequests, 0))).returning({ id: roadRouteStateTable.id });
  return got.length === 1;
}
