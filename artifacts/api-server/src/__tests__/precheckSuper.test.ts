import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { precheckSuperInputs } from "../services/precheckSuper.js";
import { superInputsSchema } from "../validation/inputs/superInputs.js";

const sample = JSON.parse(readFileSync(new URL("../../../studio/public/samples/super-model-sample.json", import.meta.url), "utf8"));
const base = sample;
const S = (o: object) => superInputsSchema.parse({ ...base, ...o });
const codes = (o: object) => precheckSuperInputs(S(o)).errors.map(e => e.code);

describe("precheckSuperInputs", () => {
  it("sample is ready", () => expect(precheckSuperInputs(S({}))).toEqual({ ok: true, errors: [] }));
  it("empty tables -> completeness", () => expect(codes({ products: [], plantProducts: [], demand: [] })).toContain("completeness"));
  it("no positive demand -> zero_demand", () => expect(codes({ demand: [] })).toContain("zero_demand"));
  it("capacity below demand -> capacity", () =>
    expect(codes({ plantProducts: sample.plantProducts.map((r: { capacity: number }) => ({ ...r, capacity: r.capacity > 0 ? 1 : 0 })) })).toContain("capacity"));
  it("p above eligible warehouses -> p_range", () => expect(codes({ p: 26 })).toContain("p_range"));
  it("forced-open above p -> p_range", () => expect(codes({ p: 1 })).toContain("p_range"));
  it("SM2-8 / ROAD-3: Road readiness comes from the resolver's missing/unroutable lists; no overlay (not Road) adds nothing", () => {
    const resolved = (o: object) => ({ method: "road" as const, pairs: [], digest: "d", ...o });
    const road = (r: object) => precheckSuperInputs(S({ distanceMethod: "road" }), resolved(r)).errors.filter(e => e.road);
    expect(road({ missing: [], unroutable: [] })).toEqual([]);
    expect(road({ missing: [{ fromId: "P", toId: "W" }], unroutable: [] })).toEqual([{ code: "completeness", road: true, message: "Road distances are missing for 1 pairs. Fetch road distances first." }]);
    expect(road({ missing: [], unroutable: [{ fromId: "P", toId: "W" }] }).map(e => e.message)).toEqual(["No road route exists for 1 pairs (P to W). Enter a distance for each below, or choose another method."]);
    expect(precheckSuperInputs(S({ distanceMethod: "road" }), null).errors.filter(e => e.road)).toEqual([]);
  });
});
