// RRT-2 — the read model behind GET /scenarios/:id/road-routes. Reads the shape cache and the queue; never calls ORS.
// The only write is the self-heal enqueue of lanes that are neither cached, pending nor unroutable (spec §7, §9).
import { and, eq, inArray } from "drizzle-orm";
import { db, roadRouteCacheTable, roadRoutePendingTable, solveJobsTable, scenariosTable } from "@workspace/db";
import { lookupRoad } from "./roadCache.js";
import { enqueueRoadRoutes, laneKeys, laneKey, lanesFingerprint, roadRoutesEnabled, hasDrawablePlan, type LaneEdge } from "./roadRouteQueue.js";
import { ROUTE_MAX_ATTEMPTS } from "./roadRouteConfig.js";
import { readRouteState } from "./roadRouteState.js";
import type { PairLeg } from "./distanceMethod.js";

export interface RoadRoutesView {
  applicable: boolean; enabled: boolean; disabledReason: "off" | "auth" | "budget" | null; fingerprint: string; cached: number; pending: number; straight: number;
  routes: { fromId: string; toId: string; leg?: PairLeg; polyline: string }[] | null;
}
type Scenario = typeof scenariosTable.$inferSelect;
const CHUNK = 5_000;

/** Applicability is decided from the displayed result's SOLVE-TIME method: the stamp (six models) or the job's resolved
 *  overlay (Super is never stamped, spec S-5). `job` is the history entry, else the job that produced the current result. */
function isRoadResult(result: Record<string, unknown>, job: { inputSnapshot: Record<string, unknown> | null } | undefined): boolean {
  if ((result.details as { distanceMethod?: unknown } | undefined)?.distanceMethod === "road") return true;
  return (job?.inputSnapshot?.resolved as { method?: unknown } | null | undefined)?.method === "road";
}

/** `null` = the jobId is not this scenario's and this user's (the route answers 404). */
export async function buildRoadRoutes(scenario: Scenario, q: { jobId?: number; fingerprint?: string; cached?: number }): Promise<RoadRoutesView | null> {
  let job: { result: Record<string, unknown> | null; inputSnapshot: Record<string, unknown> | null } | undefined;
  const jobId = q.jobId ?? scenario.resultRunId ?? undefined;
  if (jobId !== undefined) {
    [job] = await db.select({ result: solveJobsTable.result, inputSnapshot: solveJobsTable.inputSnapshot }).from(solveJobsTable)
      .where(and(eq(solveJobsTable.id, jobId), eq(solveJobsTable.scenarioId, scenario.id), eq(solveJobsTable.userId, scenario.userId)));
    if (!job && q.jobId !== undefined) return null;
  }
  // The entry that produced the scenario's current result reads the row (a pre-Part-F job has no stored result).
  const result = (q.jobId !== undefined && q.jobId !== scenario.resultRunId ? job?.result : scenario.result) as Record<string, unknown> | null | undefined;
  const none: RoadRoutesView = { applicable: false, enabled: roadRoutesEnabled(), disabledReason: roadRoutesEnabled() ? null : "off", fingerprint: "", cached: 0, pending: 0, straight: 0, routes: [] };
  const edges = ((result?.edges ?? []) as LaneEdge[]).filter((e) => typeof e?.fromId === "string" && typeof e?.toId === "string");
  if (!result || !edges.length || !hasDrawablePlan(result as { status?: string; solutionStatus?: string | null }) || !isRoadResult(result, job)) return none;

  const lanes = laneKeys(scenario.modelId, scenario.inputs as object, edges);   // CURRENT inputs (RT-6)
  const drawn = lanes.filter((l) => !l.zero);                                    // RT-16: a zero-length lane is its own point, neither pending nor straight
  const keys = [...new Set(drawn.map((l) => l.key))];
  const matrixKeyOf = new Map(drawn.map((l) => [l.key, l.matrixKey]));
  const unknown = new Set(edges.map(laneKey)).size - lanes.length;               // edges of entities the inputs no longer hold
  const shape = new Map<string, string | null>();
  const pending = new Map<string, number>();
  for (let i = 0; i < keys.length; i += CHUNK) {
    const part = keys.slice(i, i + CHUNK);
    for (const r of await db.select().from(roadRouteCacheTable).where(inArray(roadRouteCacheTable.pairKey, part))) shape.set(r.pairKey, r.polyline);
    for (const r of await db.select().from(roadRoutePendingTable).where(inArray(roadRoutePendingTable.pairKey, part))) pending.set(r.pairKey, r.attempts);
  }
  const uncached = keys.filter((k) => !shape.has(k));
  // Lanes the Matrix cache records as unroutable have no Directions route either: straight, never queued.
  const matrix = await lookupRoad(uncached.filter((k) => !pending.has(k)).map((k) => matrixKeyOf.get(k)!));
  const healable = uncached.filter((k) => !pending.has(k) && matrix.get(matrixKeyOf.get(k)!)?.miles !== null);
  let enabled = roadRoutesEnabled();
  // An auth halt (ORS rejected the key) holds the worker until next_attempt_at: nothing will arrive, so report disabled and
  // nothing pending (the studio then stops polling and shows the straight-lanes note). Quota pauses resume, so they stay enabled.
  const st = enabled ? await readRouteState() : null;
  const halted = st?.haltReason === "auth" && !!st.nextAttemptAt && st.nextAttemptAt.getTime() > Date.now();
  let disabledReason: RoadRoutesView["disabledReason"] = enabled ? null : "off";
  if (halted) { enabled = false; disabledReason = "auth"; }
  let queuedNow = 0;
  if (enabled && healable.length) {
    const r = await enqueueRoadRoutes({ modelId: scenario.modelId, inputs: scenario.inputs as object, edges });
    queuedNow = r.queued;
    if (r.budgetFull) { enabled = false; disabledReason = "budget"; }
  }
  const waiting = uncached.filter((k) => (pending.get(k) ?? ROUTE_MAX_ATTEMPTS) < ROUTE_MAX_ATTEMPTS).length;   // queued, not parked
  const pendingCount = halted || disabledReason === "off" ? 0 : waiting + queuedNow;
  const cached = keys.filter((k) => shape.get(k)).length;
  const straight = unknown + keys.length - cached - pendingCount;                // no route, parked, not queueable, unknown

  const fingerprint = lanesFingerprint(keys);
  const same = q.fingerprint === fingerprint && q.cached === cached;
  const routes = same ? null : drawn.filter((l) => shape.get(l.key)).map((l) => ({ fromId: l.edge.fromId, toId: l.edge.toId, ...(l.edge.leg ? { leg: l.edge.leg } : {}), polyline: shape.get(l.key)! }));
  return { applicable: true, enabled, disabledReason, fingerprint, cached, pending: pendingCount, straight, routes };
}
