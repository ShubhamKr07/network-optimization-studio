import { enumerateRoadPairs, type PairRef } from "./distanceMethod.js";
import { adoptLegacyRoad } from "./solveInputResolver.js";
import type { SuperInputs } from "../validation/inputs/superInputs.js";
import { requiredRoadPairs, savedOverrideKeys, type RoadPair } from "./activeNetwork.js";
import {
  ORS_DEADLINE_MS, ROAD_MAX_PAIRS_PER_FETCH, RoadDistancesError, fetchRoadMatrix, orsFetch, orsMatrixUrl, planMissingBatches,
  type RoadPairReq,
} from "./orsClient.js";
import { lookupRoad, pairKey, storeRoad, type RoadCacheEntry } from "./roadCache.js";
import { claimRoadCooldown, roadFetchLockKey, withRoadFetchLock } from "./roadFetchGuard.js";
import { logRoadFetch, type RoadFetchOutcome } from "./roadFetchLog.js";

// ROAD (spec §6.2) — the one fetch algorithm behind POST /scenarios/:id/road-distances. No ORS call happens anywhere on
// the solve path; this is the only caller of the third party.
export interface RoadFetchResult { fetched: number; alreadyCached: number; unroutable: number; remaining: number; unroutablePairs: PairRef[] }

/** A 429 that also tells the route how long to say to wait (Retry-After). */
export class RoadCooldownError extends RoadDistancesError {
  constructor(readonly waitSec: number) {
    super("road_distances_quota", `Road distances were fetched a moment ago. Wait ${waitSec} second${waitSec === 1 ? "" : "s"} and try again.`);
  }
}

const idKey = (p: { from: { id: string }; to: { id: string } }) => p.from.id + "|" + p.to.id;
const ref = (p: RoadPair): PairRef => ({ fromId: p.from.id, toId: p.to.id, ...(p.leg ? { leg: p.leg } : {}) });

async function plan(modelId: string, inputs: object) {
  const covered = savedOverrideKeys(inputs);
  const uncovered = (ps: RoadPair[]) => ps.filter((p) => !covered.has(idKey(p)));
  const required = uncovered(requiredRoadPairs(modelId, inputs));
  const requiredIds = new Set(required.map(idKey));
  const rest = uncovered(enumerateRoadPairs(modelId, inputs)).filter((p) => !requiredIds.has(idKey(p)));
  const keyOf = new Map([...required, ...rest].map((p) => [idKey(p), pairKey(p.from, p.to)]));
  let cached = await lookupRoad([...new Set(keyOf.values())]);
  if (modelId === "super-model") cached = await adoptLegacyRoad(inputs as SuperInputs, required, cached);   // D-16: a legacy blob counts before any ORS spend
  const key = (p: RoadPair) => keyOf.get(idKey(p))!;
  return { required, rest, key, cached, blocking: required.filter((p) => !cached.has(key(p))) };
}

const unroutableOf = (required: RoadPair[], key: (p: RoadPair) => string, has: (k: string) => RoadCacheEntry | undefined) =>
  required.filter((p) => has(key(p))?.miles === null).map(ref);

export async function fetchRoadForScenario(o: {
  userId: string; modelId: string; inputs: object;
  maxPairs?: number; deadlineMs?: number;
}): Promise<RoadFetchResult> {
  const first = await plan(o.modelId, o.inputs);
  const counts = (blocking: number, unroutablePairs: PairRef[]) =>
    ({ fetched: 0, alreadyCached: first.required.length - blocking, unroutable: 0, remaining: 0, unroutablePairs });
  // RS-4: nothing needed => answer without a key, the lock or the cooldown.
  if (first.blocking.length === 0) return counts(0, unroutableOf(first.required, first.key, (k) => first.cached.get(k)));

  const apiKey = process.env.ORS_API_KEY;
  if (!apiKey) throw new RoadDistancesError("road_distances_unavailable", "Road distances are not available: no OpenRouteService key is configured on this server.");
  orsMatrixUrl();   // an invalid ORS_BASE_URL is `unavailable` before any lock or cooldown is spent

  let logEntry: { requests: number; pairs: number; unroutable: number; outcome: RoadFetchOutcome } | null = null;
  try {
    return await withRoadFetchLock(async () => {
      const p = await plan(o.modelId, o.inputs);   // fresh view inside the lock: never spend quota on a pair another process just stored
      if (p.blocking.length === 0) return { ...counts(0, []), alreadyCached: p.required.length, unroutablePairs: unroutableOf(p.required, p.key, (k) => p.cached.get(k)) };
      const cool = await claimRoadCooldown(o.userId);
      if (!cool.ok) { logEntry = { requests: 0, pairs: 0, unroutable: 0, outcome: "cooldown" }; throw new RoadCooldownError(cool.waitSec); }

      // Blocking pairs first, then the rest of the model's matrix, up to the work cap; one entry per distinct key.
      const cap = o.maxPairs ?? ROAD_MAX_PAIRS_PER_FETCH;
      const distinct = (ps: RoadPair[], skip: Set<string>) => {
        const out: RoadPair[] = [];
        for (const x of ps) { const k = p.key(x); if (!p.cached.has(k) && !skip.has(k)) { skip.add(k); out.push(x); } }
        return out;
      };
      const seen = new Set<string>();
      const blockingAll = distinct(p.blocking, seen), restAll = distinct(p.rest, seen);
      const capped = blockingAll.length + restAll.length > cap;
      const blockingTodo = blockingAll.slice(0, cap);
      const restTodo = restAll.slice(0, Math.max(0, cap - blockingTodo.length));
      const keyById = new Map([...blockingTodo, ...restTodo].map((x) => [idKey(x), p.key(x)]));
      const toReq = (x: RoadPair): RoadPairReq => ({ from: x.from, to: x.to, ...(x.leg ? { leg: x.leg } : {}) });
      const batches = [...planMissingBatches(blockingTodo.map(toReq)), ...planMissingBatches(restTodo.map(toReq))];

      let requests = 0;
      const real = orsFetch();
      const counted = ((...a: Parameters<typeof fetch>) => { requests++; return real(...a); }) as typeof fetch;
      const stored = new Map<string, number | null>();
      const onBatch = async (rows: { from: string; to: string; miles: number | null }[]) => {
        const keyed = rows.map((r) => ({ key: keyById.get(r.from + "|" + r.to)!, miles: r.miles }));
        await storeRoad(keyed);
        for (const r of keyed) stored.set(r.key, r.miles);
      };
      let cause: "quota" | "failed" | null = null;
      let done = true;
      try {
        ({ done } = await fetchRoadMatrix({ apiKey, batches, fetchImpl: counted, onBatch, deadlineMs: o.deadlineMs ?? ORS_DEADLINE_MS }));
      } catch (e) {
        if (!(e instanceof RoadDistancesError)) { logEntry = { requests, pairs: 0, unroutable: 0, outcome: "failed" }; throw e; }   // L1: ORS was already hit, so the quota spend is logged
        cause = e.code === "road_distances_quota" ? "quota" : "failed";
        if (stored.size === 0) { logEntry = { requests, pairs: 0, unroutable: 0, outcome: cause }; throw e; }   // nothing stored: the typed error
      }
      if (!done && stored.size === 0) {
        logEntry = { requests, pairs: 0, unroutable: 0, outcome: "failed" };
        throw new RoadDistancesError("road_distances_failed", "OpenRouteService did not answer in time.");
      }
      const nulls = [...stored.values()].filter((m) => m === null).length;
      const remaining = p.blocking.filter((x) => !stored.has(p.key(x))).length;
      logEntry = { requests, pairs: stored.size - nulls, unroutable: nulls, outcome: cause ?? (capped || !done ? "partial" : "ok") };
      return {
        fetched: stored.size - nulls, alreadyCached: p.required.length - p.blocking.length, unroutable: nulls, remaining,
        unroutablePairs: unroutableOf(p.required, p.key, (k) => (stored.has(k) ? { miles: stored.get(k)!, fetchedAt: new Date() } : p.cached.get(k))),
      };
    }, roadFetchLockKey());
  } catch (e) {
    if (e instanceof RoadDistancesError && e.code === "road_distances_busy") logEntry = { requests: 0, pairs: 0, unroutable: 0, outcome: "busy" };
    throw e;
  } finally {
    if (logEntry) await logRoadFetch({ userId: o.userId, ...logEntry });
  }
}
