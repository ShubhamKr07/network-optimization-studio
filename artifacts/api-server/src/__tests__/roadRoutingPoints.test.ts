// ROAD-F1 (R-14) — two off-road built-in sites are looked up (key + ORS request) at their city centre; nothing else moves.
import { describe, it, expect } from "vitest";
import { routingPt, pairKey } from "../services/roadPairKey.js";
import { enumerateRoadPairs, resolveOverlay } from "../services/distanceMethod.js";
import { requiredRoadPairs } from "../services/activeNetwork.js";
import { expectedRoadKeys } from "../scripts/roadExpectedKeys.js";
import { planMissingBatches, fetchRoadMatrix } from "../services/orsClient.js";
import type { RoadCacheEntry } from "../services/roadCache.js";

const C37 = { lat: 34.04, lng: -80.89 }, C37R = { lat: 34.0007, lng: -81.0348 };
const WY = { lat: 41.56, lng: -110.27 }, WYR = { lat: 41.5875, lng: -109.2029 };

describe("routingPt", () => {
  it("remaps the two sites (also at 5-dp equivalent input), keeps id/other fields, leaves everything else the same object", () => {
    expect(routingPt({ id: "C37", ...C37 })).toEqual({ id: "C37", ...C37R });
    expect(routingPt({ id: "x", lat: 34.040004, lng: -80.890004 })).toMatchObject(C37R);
    expect(routingPt({ id: "WY", ...WY })).toEqual({ id: "WY", ...WYR });
    const other = { id: "C36", lat: 34.05, lng: -80.89 };
    expect(routingPt(other)).toBe(other);
    expect(routingPt({ id: "q", lat: 34.04002, lng: -80.89 })).toMatchObject({ lat: 34.04002 });   // beyond 5 dp rounding: not the site
  });
});

describe("expected keys", () => {
  it.each([["p-median-us", 5200, "C37", 26], ["max-coverage-us", 5200, "C37", 26], ["transport-coal", 60, "WY", 15]] as const)("%s: count %i unchanged, only the %s keys moved", (model, count, id, moved) => {
    const pairs = enumerateRoadPairs(model, {});
    expect(pairs).toHaveLength(count);
    expect(expectedRoadKeys(model).count).toBe(count);
    const touching = pairs.filter((p) => p.from.id === id || p.to.id === id);
    expect(touching).toHaveLength(moved);
    const r = id === "C37" ? C37R : WYR;
    for (const p of touching) expect([p.from, p.to].find((x) => x.id === id)).toMatchObject(r);
    // untouched pairs keep the exact original coordinates
    const raw = pairs.filter((p) => p.from.id !== id && p.to.id !== id);
    expect(raw.every((p) => routingPt(p.from) === p.from && routingPt(p.to) === p.to)).toBe(true);
    console.log(`ROAD-F1: ${model} ${touching.length} new keys`);
  });
});

describe("overlay + ORS request", () => {
  it("a value cached under the NEW key resolves; the old null key is no longer referenced", () => {
    const inputs = { distanceMethod: "road" };
    const req = requiredRoadPairs("transport-coal", inputs);
    const wy = req.filter((p) => p.from.id === "WY");
    expect(wy).toHaveLength(15);
    const oldKey = (p: (typeof wy)[number]) => pairKey({ lat: WY.lat, lng: WY.lng }, p.to);
    const map = new Map<string, RoadCacheEntry>(req.map((p) => [pairKey(p.from, p.to), { miles: 10, fetchedAt: new Date() }]));
    for (const p of wy) map.set(oldKey(p), { miles: null, fetchedAt: new Date() });
    const o = resolveOverlay("transport-coal", inputs, map);
    expect(o.unroutable).toEqual([]);
    expect(o.missing).toEqual([]);
    expect(o.pairs).toHaveLength(req.length);
    map.delete(pairKey(wy[0]!.from, wy[0]!.to));
    expect(resolveOverlay("transport-coal", inputs, map).missing).toEqual([{ fromId: "WY", toId: wy[0]!.to.id }]);
  });

  it("the ORS request body carries the routing coordinate ([lng, lat])", async () => {
    const wy = requiredRoadPairs("transport-coal", {}).filter((p) => p.from.id === "WY").slice(0, 2);
    const batches = planMissingBatches(wy.map((p) => ({ from: p.from, to: p.to })));
    const bodies: { locations: number[][] }[] = [];
    const fetchImpl = (async (_u: unknown, init: RequestInit) => {
      const b = JSON.parse(String(init.body)); bodies.push(b);
      return new Response(JSON.stringify({ distances: [b.destinations.map(() => 1)] }));
    }) as unknown as typeof fetch;
    await fetchRoadMatrix({ apiKey: "k", batches, fetchImpl, onBatch: async () => {} });
    expect(bodies[0]!.locations[0]).toEqual([WYR.lng, WYR.lat]);
    expect(JSON.stringify(bodies)).not.toContain("-110.27");
  });
});
