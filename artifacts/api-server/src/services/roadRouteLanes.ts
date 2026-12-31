// RRT — lane identity: the DB-free half of the queue (the offline script imports it with no DATABASE_URL). `laneKey`/`laneIndex` are
// the ONLY builders of the lane key "<leg ?? ''>|<fromId>|<toId>" (RT-9). roadRouteQueue.ts re-exports everything here.
import crypto from "crypto";
import { enumerateRoadPairs, type PairLeg, type Pt } from "./distanceMethod.js";
import type { RoadPair } from "./activeNetwork.js";
import { pairKey, routeKey, isZeroLength, routingPt, type Coord } from "./roadPairKey.js";

export type { RoadPair };
export interface LaneEdge { fromId: string; toId: string; leg?: PairLeg }
export type RouteMode = "off" | "verify" | "on";

/** ROAD_ROUTES_ENABLED: `1` = on, `verify` = one live request ever, anything else (or no ORS_API_KEY) = off. Read per call. */
export function roadRouteMode(): RouteMode {
  if (!process.env.ORS_API_KEY) return "off";
  const v = process.env.ROAD_ROUTES_ENABLED;
  return v === "1" ? "on" : v === "verify" ? "verify" : "off";
}
export const roadRoutesEnabled = (): boolean => roadRouteMode() !== "off";

/** The map's own "has a drawable plan" rule (studio `hasIncumbent(classifyResultOutcome(r))`): optimal/feasible, or a legacy row
 *  (no solutionStatus) that is not infeasible/error. A result without one draws no lanes, so nothing is queued for it. */
export const hasDrawablePlan = (r: { status?: string | null; solutionStatus?: string | null }): boolean =>
  r.solutionStatus != null ? r.solutionStatus === "optimal" || r.solutionStatus === "feasible" : r.status !== "infeasible" && r.status !== "error";

export const laneKey = (e: LaneEdge): string => `${e.leg ?? ""}|${e.fromId}|${e.toId}`;

/** Lane key -> the pair (routing points applied). Six models: `enumerateRoadPairs` as is. Super: `enumerateRoadPairs` emits no
 *  leg but its result edges carry one, so Super's pairs are rebuilt here with the leg taken from the endpoint ROLES. */
export function laneIndex(modelId: string, inputs: object): Map<string, RoadPair> {
  let pairs: RoadPair[];
  if (modelId === "super-model") {
    const v = inputs as { plants?: Pt[]; warehouses?: (Pt & { status?: string })[]; customers?: (Pt & { status?: string })[] };
    const wh = (v.warehouses ?? []).filter((w) => w.status !== "inactive");
    const cu = (v.customers ?? []).filter((c) => c.status !== "excluded");
    const mk = (a: Pt, b: Pt, leg: PairLeg): RoadPair => ({ from: routingPt(a), to: routingPt(b), leg });
    pairs = [...(v.plants ?? []).flatMap((a) => wh.map((b) => mk(a, b, "plant_to_warehouse"))), ...wh.flatMap((a) => cu.map((b) => mk(a, b, "warehouse_to_customer")))];
  } else pairs = enumerateRoadPairs(modelId, inputs);
  return new Map(pairs.map((p) => [laneKey({ fromId: p.from.id, toId: p.to.id, leg: p.leg }), p]));
}

/** `key` is the shape-cache/pending key (versioned, RT-17); `matrixKey` the Matrix pair_key; `zero` lanes are never fetched (RT-16). One entry per distinct lane of `edges` that resolves under `inputs` (an edge of a vanished entity is dropped). The one edge-to-key mapper. */
export function laneKeys(modelId: string, inputs: object, edges: LaneEdge[]): { edge: LaneEdge; key: string; matrixKey: string; zero: boolean; from: Coord; to: Coord }[] {
  const index = laneIndex(modelId, inputs);
  const seen = new Set<string>();
  const out: { edge: LaneEdge; key: string; matrixKey: string; zero: boolean; from: Coord; to: Coord }[] = [];
  for (const edge of edges) {
    const lk = laneKey(edge);
    if (seen.has(lk)) continue;
    seen.add(lk);
    const p = index.get(lk);
    if (p) out.push({ edge, key: routeKey(p.from, p.to), matrixKey: pairKey(p.from, p.to), zero: isZeroLength(p.from, p.to), from: { lat: p.from.lat, lng: p.from.lng }, to: { lat: p.to.lat, lng: p.to.lng } });
  }
  return out;
}

/** First 16 hex of sha256 over the sorted, newline-joined keys: the identity of a lane SET, whatever its order. */
export const lanesFingerprint = (keys: string[]): string => crypto.createHash("sha256").update([...keys].sort().join("\n")).digest("hex").slice(0, 16);

