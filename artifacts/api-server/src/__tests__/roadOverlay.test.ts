// ROAD-2 (a) — the Road overlay from an in-memory cache map (no database): required pairs only, saved overrides win.
import { describe, it, expect } from "vitest";
import { enumerateRoadPairs, resolveOverlay } from "../services/distanceMethod.js";
import { requiredRoadPairs } from "../services/activeNetwork.js";
import { pairKey } from "../services/roadPairKey.js";
import { buildPayload } from "../solver/pmedian.js";
import type { RoadCacheEntry } from "../services/roadCache.js";
import { distanceModelInputs } from "./fixtures/distanceMethodInputs.js";

const MODEL = "p-median-brazil";
const T1 = new Date("2026-12-01T10:00:00Z"), T2 = new Date("2026-12-20T10:00:00Z");
const road = () => distanceModelInputs(MODEL, { distanceMethod: "road" });
/** Cache for every pair of the FULL matrix: miles = 100 + index. */
const fullMap = (inputs: object, at = T1) =>
  new Map<string, RoadCacheEntry>(enumerateRoadPairs(MODEL, inputs).map((p, i) => [pairKey(p.from, p.to), { miles: 100 + i, fetchedAt: at }]));
const keyOf = (inputs: object, k: number) => { const p = requiredRoadPairs(MODEL, inputs)[k]!; return { key: pairKey(p.from, p.to), id: p.from.id + "|" + p.to.id, from: p.from.id, to: p.to.id }; };

describe("ROAD-2 (a) resolveOverlay road", () => {
  it("a fully cached network resolves every required pair; roadFetchedAt is the max fetchedAt", () => {
    const inputs = road();
    const map = fullMap(inputs);
    map.set(keyOf(inputs, 3).key, { miles: 7, fetchedAt: T2 });
    const o = resolveOverlay(MODEL, inputs, map);
    expect(o.method).toBe("road");
    expect(o.pairs).toHaveLength(requiredRoadPairs(MODEL, inputs).length);
    expect(o.pairs.length).toBe(26 * 26);
    expect(o.missing).toEqual([]);
    expect(o.unroutable).toEqual([]);
    expect(o.roadFetchedAt).toBe(T2.toISOString());
  });

  it("an uncached pair is `missing` and absent from pairs; a cached-null pair is `unroutable`", () => {
    const inputs = road();
    const map = fullMap(inputs);
    const a = keyOf(inputs, 0), b = keyOf(inputs, 1);
    map.delete(a.key);
    map.set(b.key, { miles: null, fetchedAt: T1 });
    const o = resolveOverlay(MODEL, inputs, map);
    expect(o.missing).toEqual([{ fromId: a.from, toId: a.to }]);
    expect(o.unroutable).toEqual([{ fromId: b.from, toId: b.to }]);
    expect(o.pairs.some((p) => p.fromId === a.from && p.toId === a.to)).toBe(false);
    expect(o.pairs.some((p) => p.fromId === b.from && p.toId === b.to)).toBe(false);
  });

  it("a saved non-estimated override covers a missing or unroutable pair and wins in buildPayload; an estimated row is dropped", () => {
    const base = road();
    const map = fullMap(base);
    const a = keyOf(base, 0), b = keyOf(base, 1), c = keyOf(base, 2);
    map.delete(a.key);
    map.set(b.key, { miles: null, fetchedAt: T1 });
    const inputs = { ...base, distanceOverrides: [
      { fromId: a.from, toId: a.to, distance: 11 }, { fromId: b.from, toId: b.to, distance: 22 },
      { fromId: c.from, toId: c.to, distance: 33, estimated: true },
    ] };
    const o = resolveOverlay(MODEL, inputs, map);
    expect(o.missing).toEqual([]);
    expect(o.unroutable).toEqual([]);
    const rows = (buildPayload({ modelId: MODEL, inputs, resolved: o } as never).distanceOverrides as { fromId: string; toId: string; distance: number }[]);
    const at = (x: { from: string; to: string }) => rows.filter((r) => r.fromId === x.from && r.toId === x.to);
    expect(at(a)).toEqual([{ fromId: a.from, toId: a.to, distance: 11 }]);
    expect(at(b)).toEqual([{ fromId: b.from, toId: b.to, distance: 22 }]);
    expect(at(c)).toHaveLength(1);
    expect(at(c)[0]!.distance).toBe(map.get(c.key)!.miles);   // the estimated stand-in is gone; the road number is used
  });

  it("the digest depends only on pairs: not on fetchedAt, the lists or unrelated cache rows; it moves with one distance", () => {
    const inputs = road();
    const map = fullMap(inputs);
    const d0 = resolveOverlay(MODEL, inputs, map).digest;
    expect(resolveOverlay(MODEL, inputs, fullMap(inputs, T2)).digest).toBe(d0);
    map.set("driving-hgv|unrelated", { miles: 5, fetchedAt: T1 });
    expect(resolveOverlay(MODEL, inputs, map).digest).toBe(d0);
    const k = keyOf(inputs, 4);
    const moved = new Map(map).set(k.key, { miles: 12345, fetchedAt: T1 });
    expect(resolveOverlay(MODEL, inputs, moved).digest).not.toBe(d0);
    const gone = new Map(map); gone.delete(k.key);   // a missing pair leaves `pairs`, so the digest differs too, and `missing` is not hashed
    expect(resolveOverlay(MODEL, inputs, gone).digest).not.toBe(d0);
  });

  it("no lookup map means everything required is missing (never a throw)", () => {
    const inputs = road();
    const o = resolveOverlay(MODEL, inputs);
    expect(o.pairs).toEqual([]);
    expect(o.missing).toHaveLength(requiredRoadPairs(MODEL, inputs).length);
    expect(o.roadFetchedAt).toBeUndefined();
  });
});
