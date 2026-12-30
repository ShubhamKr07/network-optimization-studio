// ROAD-2 (c), (g2) — the Road precheck for the six models, from an in-memory cache map (no database): the missing / unroutable
// errors, the RS-2 silent-mixed-basis case, the active-network rule (R-9) and the hash/digest interplay (spec §7.4).
import { describe, it, expect } from "vitest";
import { WAREHOUSES, BRAZIL_WAREHOUSES } from "../data/dataset.js";
import { MAX_COVERAGE_WAREHOUSES } from "../data/maxCoverageDataset.js";
import { GOLD_REFINERIES } from "../data/twoEchelonDataset.js";
import { JADE_WAREHOUSES } from "../data/jadeDataset.js";
import { enumerateRoadPairs, resolveOverlay } from "../services/distanceMethod.js";
import { requiredRoadPairs } from "../services/activeNetwork.js";
import { runNetworkEditsPrecheckForModel } from "../services/precheck.js";
import { pairKey } from "../services/roadPairKey.js";
import { computeInputsHash } from "../solver/jobRunner.js";
import type { RoadCacheEntry } from "../services/roadCache.js";
import { PrecheckScenarioResponse } from "@workspace/api-zod";
import { distanceModelInputs as fixture, DISTANCE_MODEL_IDS } from "./fixtures/distanceMethodInputs.js";

// max-coverage at floor 0 needs an objective to be solvable (CH4OS); every other model's fixture is already solvable.
const distanceModelInputs = (model: string, extra: Record<string, unknown> = {}) =>
  fixture(model, { ...(model === "max-coverage-us" ? { objective: "min_distance" } : {}), ...extra });

const T = new Date("2026-12-01T10:00:00Z");
type Inputs = Record<string, unknown>;
const mapOf = (model: string, inputs: object, keep: (p: { from: { id: string }; to: { id: string } }) => boolean = () => true) =>
  new Map<string, RoadCacheEntry>(enumerateRoadPairs(model, inputs).filter(keep).map((p, i) => [pairKey(p.from, p.to), { miles: 100 + i, fetchedAt: T }]));
const check = (model: string, inputs: Inputs, map: Map<string, RoadCacheEntry>) => {
  const resolved = resolveOverlay(model, inputs, map);
  return { resolved, result: runNetworkEditsPrecheckForModel(model, inputs, resolved) };
};
const keyOf = (p: { from: { lat: number; lng: number }; to: { lat: number; lng: number } }) => pairKey(p.from, p.to);
const overrideRow = (model: string, p: { from: { id: string }; to: { id: string }; leg?: string }) =>
  model === "transport-coal" ? { fromId: p.from.id, toId: p.to.id, cost: 9 } : { fromId: p.from.id, toId: p.to.id, distance: 9, ...(model === "two-echelon-jade-us" ? { leg: p.leg } : {}) };
const overrideKey = (model: string) => (model === "transport-coal" ? "laneCostOverrides" : "distanceOverrides");
const roadErrors = (r: { errors: { road?: boolean; message: string }[] }) => r.errors.filter((e) => e.road);

describe.each(DISTANCE_MODEL_IDS)("ROAD-2 (c) road precheck: %s", (model) => {
  const inputs = () => distanceModelInputs(model, { distanceMethod: "road" });

  it("a fully cached scenario passes", () => {
    const { result } = check(model, inputs(), mapOf(model, inputs()));
    expect(result).toEqual({ ok: true, errors: [] });
  });

  it("RS-2: a base pair missing from the cache is blocked by the Road check, and the Textbook-only precheck would have passed it", () => {
    const i = inputs();
    const first = requiredRoadPairs(model, i)[0]!;
    const map = mapOf(model, i, (p) => !(p.from.id === first.from.id && p.to.id === first.to.id && keyOf(p as never) === keyOf(first)));
    expect(map.has(keyOf(first))).toBe(false);
    const { result } = check(model, i, map);
    expect(result.ok).toBe(false);
    expect(roadErrors(result)).toEqual([{ code: "completeness", road: true, message: "Road distances are missing for 1 pairs. Fetch road distances first." }]);
    expect(result.errors.filter((e) => !e.road)).toEqual([]);                       // nothing but the new check blocks it
    expect(runNetworkEditsPrecheckForModel(model, i, null).ok).toBe(true);           // the existing completeness treats the base pair as covered
  });

  it("a pair cached as null names at most five pairs and 'and M more'; one override unblocks that pair", () => {
    const i = inputs();
    const req = requiredRoadPairs(model, i);
    const nulls = req.slice(0, 7);
    const map = mapOf(model, i);
    for (const p of nulls) map.set(keyOf(p), { miles: null, fetchedAt: T });
    const { result } = check(model, i, map);
    const [e] = roadErrors(result);
    expect(roadErrors(result)).toHaveLength(1);
    expect(e!.message).toBe(`No road route exists for 7 pairs (${nulls.slice(0, 5).map((p) => `${p.from.id} to ${p.to.id}`).join(", ")} and 2 more). Enter a distance for each below, or choose another method.`);
    const one = check(model, i, new Map(map).set(keyOf(nulls[1]!), { miles: 5, fetchedAt: T }).set(keyOf(nulls[0]!), { miles: null, fetchedAt: T }));
    expect(roadErrors(one.result)[0]!.message).toContain("for 6 pairs");
    const covered = { ...i, [overrideKey(model)]: nulls.map((p) => overrideRow(model, p)) };
    expect(check(model, covered, map).result).toEqual({ ok: true, errors: [] });
  });

  it("(g2) both road errors validate against the generated PrecheckScenarioResponse, and no other precheck error carries `road`", () => {
    const i = inputs();
    const req = requiredRoadPairs(model, i);
    const map = mapOf(model, i, (p) => keyOf(p as never) !== keyOf(req[0]!));
    map.set(keyOf(req[1]!), { miles: null, fetchedAt: T });
    const { result } = check(model, i, map);
    expect(roadErrors(result)).toHaveLength(2);
    expect(PrecheckScenarioResponse.parse(result)).toEqual(result);   // `road` survives the generated schema (a stripped key would differ)
    // a non-road scenario (no overlay) never carries it, even when its own precheck fails
    const bad = runNetworkEditsPrecheckForModel(model, { ...distanceModelInputs(model), [overrideKey(model)]: [overrideRow(model, { from: { id: "NOPE" }, to: { id: "NOPE2" } })] });
    expect(bad.errors.length).toBeGreaterThan(0);   // non-vacuous: the scenario really fails its own precheck
    for (const e of bad.errors) expect(e).not.toHaveProperty("road");
  });
});

// The five models with statuses; each closes the first warehouse/refinery. transport-coal has no statuses (ROAD-1 deviation 1).
const CLOSED: { model: string; key: string; id: string }[] = [
  { model: "p-median-us", key: "warehouseOverrides", id: WAREHOUSES[0]!.id },
  { model: "max-coverage-us", key: "warehouseOverrides", id: MAX_COVERAGE_WAREHOUSES[0]!.id },
  { model: "p-median-brazil", key: "warehouseOverrides", id: BRAZIL_WAREHOUSES[0]!.id },
  { model: "two-echelon-gold-au", key: "refineryOverrides", id: GOLD_REFINERIES[0]!.id },
  { model: "two-echelon-jade-us", key: "warehouseOverrides", id: JADE_WAREHOUSES[0]!.id },
];

describe.each(CLOSED)("ROAD-2 (c) active network (R-9): $model", ({ model, key, id }) => {
  const closed = () => distanceModelInputs(model, { distanceMethod: "road", [key]: [{ id, status: "inactive" }] });
  const reopened = () => distanceModelInputs(model, { distanceMethod: "road", [key]: [{ id, status: "active" }] });
  const touching = (p: { from: { id: string }; to: { id: string } }) => p.from.id === id || p.to.id === id;

  it("(i) a closed facility's unroutable or uncached pairs are neither reported nor blocking; an ACTIVE facility's null pair blocks (ii)", () => {
    const i = closed();
    const full = enumerateRoadPairs(model, i);
    expect(full.filter(touching).length).toBeGreaterThan(0);
    const map = mapOf(model, i);
    for (const p of full.filter(touching)) map.set(keyOf(p), { miles: null, fetchedAt: T });
    expect(check(model, i, map).result).toEqual({ ok: true, errors: [] });
    for (const p of full.filter(touching)) map.delete(keyOf(p));
    const ok = check(model, i, map);
    expect(ok.result).toEqual({ ok: true, errors: [] });
    expect(ok.resolved.missing).toEqual([]);
    // (ii) same scenario, one pair of an ACTIVE facility cached as null
    const active = requiredRoadPairs(model, i)[0]!;
    expect(touching(active)).toBe(false);
    map.set(keyOf(active), { miles: null, fetchedAt: T });
    expect(roadErrors(check(model, i, map).result)).toHaveLength(1);
  });

  it("(iii) reopening the facility newly requires its pairs: the exact count is reported, and seeding them clears it", () => {
    const i = reopened();
    const full = enumerateRoadPairs(model, i);
    const N = full.filter(touching).length;
    expect(N).toBeGreaterThan(0);
    const map = mapOf(model, i, (p) => !touching(p));
    const blocked = check(model, i, map);
    expect(roadErrors(blocked.result)[0]!.message).toBe(`Road distances are missing for ${N} pairs. Fetch road distances first.`);
    for (const p of full.filter(touching)) map.set(keyOf(p), { miles: 50, fetchedAt: T });
    expect(check(model, i, map).result).toEqual({ ok: true, errors: [] });
  });

  it("(iv) the status change moves the inputs hash and, once seeded, the digest; unrelated cache rows move neither", () => {
    const c = closed(), r = reopened();
    const full = enumerateRoadPairs(model, r);
    const map = mapOf(model, r, (p) => !touching(p));
    const closedO = resolveOverlay(model, c, map);
    const hash = (inputs: Inputs, resolved: ReturnType<typeof resolveOverlay>) => computeInputsHash({ modelId: model, inputs, resolved } as never);
    // adding the closed facility's pairs to the cache changes nothing about the closed scenario
    const grown = new Map(map);
    for (const p of full.filter(touching)) grown.set(keyOf(p), { miles: 77, fetchedAt: new Date("2027-01-01T00:00:00Z") });
    const closedAfter = resolveOverlay(model, c, grown);
    expect(closedAfter.digest).toBe(closedO.digest);
    expect(hash(c, closedAfter)).toBe(hash(c, closedO));
    // the reopened scenario is a different solve: different inputs hash, and a different digest once its pairs exist
    const reopenedO = resolveOverlay(model, r, grown);
    expect(hash(r, reopenedO)).not.toBe(hash(c, closedAfter));
    expect(reopenedO.digest).not.toBe(closedO.digest);
  });
});

describe("ROAD-2 (c) transport-coal has no statuses: its required set is the whole matrix", () => {
  it("a missing pair of any mine or station blocks", () => {
    const i = distanceModelInputs("transport-coal", { distanceMethod: "road" });
    const last = requiredRoadPairs("transport-coal", i).at(-1)!;
    const map = mapOf("transport-coal", i, (p) => keyOf(p as never) !== keyOf(last));
    expect(roadErrors(check("transport-coal", i, map).result)).toHaveLength(1);
  });
});
