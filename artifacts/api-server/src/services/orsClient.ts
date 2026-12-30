// SM2-9 (spec §8, D7/D9) — OpenRouteService matrix client. Tests inject fetch; nothing here ever logs the key.
import { z } from "zod";
import type { RoadPair } from "./superRoad.js";

export type RoadDistancesErrorCode =
  | "road_distances_unavailable" | "road_distances_quota" | "road_distances_failed" | "road_distances_unroutable" | "road_distances_busy";
export const ROAD_ERROR_STATUS: Record<RoadDistancesErrorCode, number> = {
  road_distances_unavailable: 503, road_distances_quota: 429, road_distances_failed: 502, road_distances_unroutable: 422, road_distances_busy: 409,
};
export class RoadDistancesError extends Error {
  constructor(readonly code: RoadDistancesErrorCode, message: string) { super(message); this.name = "RoadDistancesError"; }
}
// UNVERIFIED until a real ORS key is supplied (SM2-6): the /v2/matrix/driving-hgv path, the Authorization header carrying the key,
// and the hosted 3,500-pair limit. The self-hosted default is 2,500; if the live check disagrees, change ORS_MAX_PAIRS only.
export const ORS_MAX_PAIRS = 3500;                       // THE batch-size constant (R-4c)
export const ROAD_MAX_PAIRS_PER_FETCH = 6000;            // work cap per fetch request (RS-5)
const ORS_DEFAULT_BASE = "https://api.openrouteservice.org";
export const ORS_REQUEST_TIMEOUT_MS = 30_000;
export const ORS_DEADLINE_MS = 120_000;
const QUOTA = "OpenRouteService per-minute quota reached, try again later";
const REFUSED = "OpenRouteService refused the request: daily quota reached or API key rejected. Try again later or check ORS_API_KEY.";
const BUSY = "Road distances are already being fetched on this server. Try again in a minute.";
const BAD_BASE = "Road distances are not available: ORS_BASE_URL is not a valid https URL.";

/** R-3: ORS_BASE_URL (default the hosted API), read per call. https only in production; anything else is unavailable. */
export function orsMatrixUrl(): string {
  const base = (process.env.ORS_BASE_URL || ORS_DEFAULT_BASE).replace(/\/+$/, "");
  let proto: string;
  try { proto = new URL(base).protocol; } catch { throw new RoadDistancesError("road_distances_unavailable", BAD_BASE); }
  if (proto !== "https:" && !(proto === "http:" && process.env.NODE_ENV !== "production")) throw new RoadDistancesError("road_distances_unavailable", BAD_BASE);
  return base + "/v2/matrix/driving-hgv";
}

export interface OrsLocation { id: string; lat: number; lng: number }
export interface OrsBatch { label: string; sources: OrsLocation[]; destinations: OrsLocation[] }
export interface RoadPairReq { from: OrsLocation; to: OrsLocation; leg?: string }

/** Missing pairs -> batches of at most ORS_MAX_PAIRS routes (sources x destinations). Pairs are grouped by leg, then
 *  sources that share an identical missing destination set, then destinations are chunked: one new warehouse over 200
 *  customers is one 1 x 200 batch, one new customer over 26 warehouses is one 26 x 1 batch. */
export function planMissingBatches(missing: RoadPairReq[]): OrsBatch[] {
  const byLeg = new Map<string, Map<string, { src: OrsLocation; dests: Map<string, OrsLocation> }>>();
  for (const m of missing) {
    const legKey = m.leg ?? "";
    const srcs = byLeg.get(legKey) ?? byLeg.set(legKey, new Map()).get(legKey)!;
    const e = srcs.get(m.from.id) ?? srcs.set(m.from.id, { src: m.from, dests: new Map() }).get(m.from.id)!;
    e.dests.set(m.to.id, m.to);
  }
  const out: OrsBatch[] = [];
  for (const [leg, srcs] of byLeg) {
    const groups = new Map<string, { sources: OrsLocation[]; dests: OrsLocation[] }>();
    for (const { src, dests } of srcs.values()) {
      const sig = [...dests.keys()].sort().join("\u0000");
      (groups.get(sig) ?? groups.set(sig, { sources: [], dests: [...dests.values()] }).get(sig)!).sources.push(src);
    }
    for (const g of groups.values()) {
      for (let a = 0; a < g.sources.length; a += ORS_MAX_PAIRS) {
        const sources = g.sources.slice(a, a + ORS_MAX_PAIRS);
        const chunk = Math.floor(ORS_MAX_PAIRS / sources.length);
        for (let b = 0; b < g.dests.length; b += chunk)
          out.push({ label: `${leg || "pairs"} ${out.length + 1}`, sources, destinations: g.dests.slice(b, b + chunk) });
      }
    }
  }
  return out;
}

/** §8: all plants × all warehouses, then customers in chunks of floor(3500 / warehouses) with every warehouse as a source.
 *  R8: no warehouses or no customers => nothing to fetch (the network cannot be solved anyway). */
// removed in ROAD-3 (Super's old endpoint is the last caller)
export function planBatches(plants: OrsLocation[], warehouses: OrsLocation[], customers: OrsLocation[]): OrsBatch[] {
  if (warehouses.length === 0 || customers.length === 0) return [];
  const out: OrsBatch[] = [];
  if (plants.length > 0) out.push({ label: "plants → warehouses", sources: plants, destinations: warehouses });
  const chunk = Math.floor(ORS_MAX_PAIRS / warehouses.length);
  for (let i = 0; i < customers.length; i += chunk)
    out.push({ label: `warehouses → customers ${i + 1}–${Math.min(i + chunk, customers.length)}`, sources: warehouses, destinations: customers.slice(i, i + chunk) });
  return out;
}

const failed = (b: OrsBatch, why: string) => new RoadDistancesError("road_distances_failed", `OpenRouteService ${why} for ${b.label}.`);
const matrixCell = z.number().finite().nonnegative().nullable();

export type RoadMatrixRow = { from: string; to: string; miles: number | null };

/** Serial, no retries. `onBatch` runs after each finished batch (the caller stores it); a null cell is reported as
 *  `miles: null` (no route), never thrown. `done: false` = the overall deadline ended the run early. */
export async function fetchRoadMatrix(o: {
  apiKey: string; batches: OrsBatch[]; fetchImpl?: typeof fetch; requestTimeoutMs?: number; deadlineMs?: number;
  onBatch: (rows: RoadMatrixRow[]) => Promise<void>;
}): Promise<{ done: boolean }> {
  const fetchImpl = o.fetchImpl ?? fetch;
  const url = orsMatrixUrl();
  const deadline = new AbortController();
  const deadlineTimer = setTimeout(() => deadline.abort(), o.deadlineMs ?? ORS_DEADLINE_MS);
  try {
    for (const b of o.batches) {                                     // serial, no retries (§8)
      if (deadline.signal.aborted) return { done: false };
      const body = {
        locations: [...b.sources, ...b.destinations].map(l => [l.lng, l.lat]),   // ORS wants [longitude, latitude]
        sources: b.sources.map((_, i) => String(i)),             // ORS MatrixRequest types these String[]
        destinations: b.destinations.map((_, j) => String(b.sources.length + j)),
        metrics: ["distance"], units: "mi",
      };
      // O2: per-request controller + cancellable timer, cleared in finally, so a finished request can never abort later.
      const request = new AbortController();
      const requestTimer = setTimeout(() => request.abort(), o.requestTimeoutMs ?? ORS_REQUEST_TIMEOUT_MS);
      let d: unknown;
      try {
        let res: Response;
        try {
          res = await fetchImpl(url, {
            method: "POST",
            headers: { Authorization: o.apiKey, "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify(body),
            signal: AbortSignal.any([deadline.signal, request.signal]),
          });
        } catch {                                                     // no binding: nothing from the request can leak
          if (deadline.signal.aborted) return { done: false };
          throw failed(b, "did not answer (timed out or unreachable)");
        }
        // 403 = daily quota, 429 = per-minute (ORS FAQ); one code for both
        if (res.status === 429 || res.status === 403) throw new RoadDistancesError("road_distances_quota", res.status === 403 ? REFUSED : QUOTA);
        if (!res.ok) throw failed(b, `failed (HTTP ${res.status})`);
        d = ((await res.json().catch(() => null)) as { distances?: unknown } | null)?.distances;
      } finally {
        clearTimeout(requestTimer);
      }
      const rows = z.array(z.array(matrixCell)).safeParse(d);
      if (!rows.success || rows.data.length !== b.sources.length || rows.data.some(r => r.length !== b.destinations.length))
        throw failed(b, "returned an unexpected response");
      await o.onBatch(b.sources.flatMap((s, i) => b.destinations.map((t, j) => ({ from: s.id, to: t.id, miles: rows.data[i]![j]! }))));   // unrounded (§8)
    }
    return { done: true };
  } finally {
    clearTimeout(deadlineTimer);
  }
}

// removed in ROAD-3 — Super's old endpoint still wants every pair or a typed error.
export async function fetchRoadPairs(o: { apiKey: string; batches: OrsBatch[]; fetchImpl?: typeof fetch; requestTimeoutMs?: number; deadlineMs?: number }): Promise<RoadPair[]> {
  const pairs: RoadPair[] = [];
  const out = await fetchRoadMatrix({ ...o, onBatch: async (rows) => {
    for (const r of rows) {
      if (r.miles === null) throw new RoadDistancesError("road_distances_unroutable", `No road route from ${r.from} to ${r.to}. Add a distance override for that pair.`);
      pairs.push({ fromId: r.from, toId: r.to, miles: r.miles });
    }
  } });
  if (!out.done) throw new RoadDistancesError("road_distances_failed", "OpenRouteService did not answer in time.");
  return pairs;
}

// removed in ROAD-3 (replaced by the DB-backed withRoadFetchLock in roadFetchGuard.ts).
let busy = false;
export async function runIfIdle<T>(task: () => Promise<T>): Promise<T> {
  if (busy) throw new RoadDistancesError("road_distances_busy", BUSY);
  busy = true;
  try { return await task(); } finally { busy = false; }
}

let fetchForTests: typeof fetch | null = null;
/** Test-only seam (module variable, not an env var or config flag), same pattern as setLockedModelsForTests. */
export function setOrsFetchForTests(f: typeof fetch | null): void { fetchForTests = f; }
export function orsFetch(): typeof fetch { return fetchForTests ?? fetch; }
