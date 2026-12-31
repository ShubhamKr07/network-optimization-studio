// RRT — OpenRouteService Directions client (one route per request). Shares the Matrix client's base-URL rule and test seam.
// Never throws; never echoes the key, a coordinate or a response body (R-13). Tests inject fetch.
import { z } from "zod";
import { orsFetch, orsMatrixUrl } from "./orsClient.js";
import type { Coord } from "./roadPairKey.js";
import { encodePolyline, simplify, type LngLat } from "./roadPolyline.js";
import { ROUTE_MAX_POINTS, ROUTE_REQUEST_TIMEOUT_MS, ROUTE_TOLERANCE_DEG } from "./roadRouteConfig.js";

/** Same base logic as `orsMatrixUrl` (ORS_BASE_URL, https only in production, may throw). */
export const orsDirectionsUrl = (): string => orsMatrixUrl().replace(/\/v2\/matrix\/driving-hgv$/, "/v2/directions/driving-hgv/geojson");

export type RouteOutcome =
  | { kind: "shape"; polyline: string }
  | { kind: "no_route" }                                  // permanent: 404, or 400 with ORS code 2009/2010/2004
  | { kind: "rate_limited"; retryAfterSec?: number }      // 429
  | { kind: "quota" }                                     // 403 naming a quota or limit
  | { kind: "auth" }                                      // 401, or 403 that names neither: the key is invalid or rejected
  | { kind: "failed" };                                   // timeout, 5xx, other 4xx, malformed body

// [lng, lat] with an optional elevation third value
const Geo = z.object({ features: z.array(z.object({ geometry: z.object({ coordinates: z.array(z.tuple([z.number().finite(), z.number().finite()]).rest(z.number())) }) })).min(1) });
const PERMANENT = new Set([2009, 2010, 2004]);

// RT-15: radiuses -1 = unlimited snap distance (ORS default is ~350 m; a farther off-road point returns 2010, which would cache as no_route forever).
export async function fetchRoute(o: { apiKey: string; from: Coord; to: Coord; fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<RouteOutcome> {
  let res: Response;
  try {
    res = await (o.fetchImpl ?? orsFetch())(orsDirectionsUrl(), {
      method: "POST",
      headers: { Authorization: o.apiKey, "Content-Type": "application/json", Accept: "application/geo+json, application/json" },
      body: JSON.stringify({ coordinates: [[o.from.lng, o.from.lat], [o.to.lng, o.to.lat]], instructions: false, radiuses: [-1, -1] }),
      signal: AbortSignal.timeout(o.timeoutMs ?? ROUTE_REQUEST_TIMEOUT_MS),
    });
  } catch { return { kind: "failed" }; }                  // no binding: nothing from the request can leak
  if (res.status === 429) {
    const s = Number(res.headers.get("Retry-After"));
    return Number.isFinite(s) && s > 0 ? { kind: "rate_limited", retryAfterSec: s } : { kind: "rate_limited" };
  }
  if (res.status === 401) return { kind: "auth" };
  const text = await res.text().catch(() => "");
  if (res.status === 403) return /quota|limit/i.test(text) ? { kind: "quota" } : { kind: "auth" };
  if (res.status === 404) return { kind: "no_route" };
  if (res.status === 400) {
    let code: unknown;
    try { code = (JSON.parse(text) as { error?: { code?: unknown } })?.error?.code; } catch { /* not JSON */ }
    return typeof code === "number" && PERMANENT.has(code) ? { kind: "no_route" } : { kind: "failed" };
  }
  if (!res.ok) return { kind: "failed" };
  let json: unknown;
  try { json = JSON.parse(text); } catch { return { kind: "failed" }; }
  const g = Geo.safeParse(json);
  const line = g.success ? g.data.features[0]!.geometry.coordinates : [];
  if (line.length < 2) return { kind: "failed" };
  const pts = simplify(line.map(([lng, lat]) => [lng, lat] as LngLat), ROUTE_TOLERANCE_DEG, ROUTE_MAX_POINTS);
  return { kind: "shape", polyline: encodePolyline(pts.map(([lng, lat]) => [lat, lng])) };
}
