import { sql } from "drizzle-orm";
import { db, roadRouteStateTable } from "@workspace/db";
import { ORS_DIRECTIONS_DAILY_LIMIT, ROUTE_CACHE_BUDGET_BYTES, ROUTE_MAX_ATTEMPTS } from "./roadRouteConfig.js";
import { roadRouteMode } from "./roadRouteLanes.js";
import { chicagoStart, chicagoEnd, chicagoDay, roleAllowlist, type AdminRange } from "./adminRange.js";

// Verified in the owner's ORS dashboard 2026-12-30; 250 is the R-10 revisit trigger (spec §17).
export const ORS_DAILY_REQUEST_LIMIT = 500;
export const ORS_REVIEW_THRESHOLD = 250;

/** RRT-3: Directions rows (kind 'directions', no user) are counted only here; every Matrix query above excludes them. */
const DIR = ["directionsRequests", "directionsOk", "directionsNoRoute", "directionsQuota", "directionsFailed"] as const;

const num = (v: unknown) => Number(v ?? 0);
const SUMS = ["requests", "fetches", "pairs", "unroutable", "quota", "failed", "cooldown", "busy"] as const;

/** R-12. Day totals count every role (and deleted accounts); topStudents follows the role switch and carries rank labels only. */
export async function getAdminRoadUsage(r: AdminRange) {
  const inRange = sql`l.started_at >= ${chicagoStart(r.from)} AND l.started_at < ${chicagoEnd(r.to)} AND l.kind IS DISTINCT FROM 'directions'`;   // RRT: Directions rows never move a Matrix number
  const inDir = sql`l.started_at >= ${chicagoStart(r.from)} AND l.started_at < ${chicagoEnd(r.to)} AND l.kind = 'directions'`;
  const [dayRes, topRes, dirRes, cacheRes, queueRes, stateRes] = await Promise.all([
    db.execute(sql`
      WITH d AS (SELECT generate_series(${r.from}::date, ${r.to}::date, interval '1 day')::date AS date)
      SELECT d.date::text AS date,
        coalesce(sum(l.requests), 0) AS requests,
        count(l.id) FILTER (WHERE l.outcome IN ('ok', 'partial', 'quota', 'failed')) AS fetches,
        coalesce(sum(l.pairs), 0) AS pairs, coalesce(sum(l.unroutable), 0) AS unroutable,
        count(l.id) FILTER (WHERE l.outcome = 'quota') AS quota, count(l.id) FILTER (WHERE l.outcome = 'failed') AS failed,
        count(l.id) FILTER (WHERE l.outcome = 'cooldown') AS cooldown, count(l.id) FILTER (WHERE l.outcome = 'busy') AS busy
      FROM d LEFT JOIN road_fetch_log l ON ${chicagoDay(sql`l.started_at`)} = d.date AND ${inRange}
      GROUP BY d.date ORDER BY d.date`),
    // user_id is read here only to GROUP BY; it never leaves this function.
    db.execute(sql`
      SELECT sum(l.requests) AS requests, count(*) FILTER (WHERE l.outcome IN ('ok', 'partial', 'quota', 'failed')) AS fetches,
        sum(l.pairs) AS pairs, sum(l.unroutable) AS unroutable
      FROM road_fetch_log l JOIN users u ON u.id = l.user_id
      WHERE ${roleAllowlist(r)} AND ${inRange}
      GROUP BY l.user_id HAVING sum(l.requests) > 0
      ORDER BY sum(l.requests) DESC, count(*) DESC, l.user_id LIMIT 10`),
    // outcome 'ok' with unroutable = 1 is a stored "no route"; an ORS auth rejection is logged as 'failed' (the halt shows in `worker`).
    db.execute(sql`
      WITH d AS (SELECT generate_series(${r.from}::date, ${r.to}::date, interval '1 day')::date AS date)
      SELECT d.date::text AS date, coalesce(sum(l.requests), 0) AS "directionsRequests",
        count(l.id) FILTER (WHERE l.outcome = 'ok' AND l.unroutable = 0) AS "directionsOk",
        count(l.id) FILTER (WHERE l.outcome = 'ok' AND l.unroutable > 0) AS "directionsNoRoute",
        count(l.id) FILTER (WHERE l.outcome = 'quota') AS "directionsQuota",
        count(l.id) FILTER (WHERE l.outcome = 'failed') AS "directionsFailed"
      FROM d LEFT JOIN road_fetch_log l ON ${chicagoDay(sql`l.started_at`)} = d.date AND ${inDir}
      GROUP BY d.date ORDER BY d.date`),
    db.execute(sql`SELECT count(*) AS rows, pg_total_relation_size('road_route_cache') AS bytes FROM road_route_cache`),
    db.execute(sql`SELECT count(*) FILTER (WHERE attempts < ${ROUTE_MAX_ATTEMPTS}) AS pending, count(*) FILTER (WHERE attempts >= ${ROUTE_MAX_ATTEMPTS}) AS parked FROM road_route_pending`),
    db.select().from(roadRouteStateTable).limit(1),   // read-only: getRouteState() would INSERT from a GET
  ]);
  const dirByDate = new Map((dirRes.rows as Record<string, string>[]).map(row => [row.date!, row]));
  const days = (dayRes.rows as Record<string, string>[]).map(row => ({
    date: row.date!, ...Object.fromEntries(SUMS.map(k => [k, num(row[k])])) as Record<(typeof SUMS)[number], number>,
    ...Object.fromEntries(DIR.map(k => [k, num(dirByDate.get(row.date!)?.[k])])) as Record<(typeof DIR)[number], number>,
  }));
  const totals = {
    ...Object.fromEntries(SUMS.map(k => [k, days.reduce((a, d) => a + d[k], 0)])) as Record<(typeof SUMS)[number], number>,
    ...Object.fromEntries(DIR.map(k => [k, days.reduce((a, d) => a + d[k], 0)])) as Record<(typeof DIR)[number], number>,
    peakDayRequests: Math.max(0, ...days.map(d => d.requests)),
    peakDayDirectionsRequests: Math.max(0, ...days.map(d => d.directionsRequests)),
  };
  const cache = cacheRes.rows[0] as Record<string, string>, queue = queueRes.rows[0] as Record<string, string>, st = stateRes[0];
  const routeCache = { rows: num(cache.rows), bytes: num(cache.bytes), budgetBytes: ROUTE_CACHE_BUDGET_BYTES };
  const paused = st?.nextAttemptAt && st.nextAttemptAt.getTime() > Date.now() ? st.nextAttemptAt.toISOString() : null;
  const worker = { mode: roadRouteMode(), haltReason: st?.haltReason ?? null, nextAttemptAt: paused };
  const topStudents = (topRes.rows as Record<string, string>[]).map((row, i) => ({
    label: `Student ${i + 1}`, fetches: num(row.fetches), requests: num(row.requests), pairs: num(row.pairs), unroutable: num(row.unroutable),
  }));
  return {
    dailyLimit: ORS_DAILY_REQUEST_LIMIT, reviewThreshold: ORS_REVIEW_THRESHOLD, days, totals, topStudents,
    directionsDailyLimit: ORS_DIRECTIONS_DAILY_LIMIT, routeCache, queue: { pending: num(queue.pending), parked: num(queue.parked) }, worker,
  };
}
