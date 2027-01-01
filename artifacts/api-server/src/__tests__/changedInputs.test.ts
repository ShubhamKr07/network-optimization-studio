import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { MODEL_DEFAULT_INPUTS, computeChangedInputs } from "../services/changedInputs.js";

describe("MODEL_DEFAULT_INPUTS parity", () => {
  // Chain of custody: studio defaultInputsForModel == defaultInputs.json (+ Brazil deviation, studio test) == this constant.
  const file = JSON.parse(readFileSync(new URL("../watbot/eval/defaultInputs.json", import.meta.url), "utf8")) as Record<string, Record<string, unknown>>;
  it("equals the WatBot eval defaults with the Brazil deviation reversed", () => {
    expect(MODEL_DEFAULT_INPUTS).toEqual({ ...file, "p-median-brazil": { ...file["p-median-brazil"], singleSource: true } });
  });
  it("covers the seven dataset models and not super-model", () => {
    expect(Object.keys(MODEL_DEFAULT_INPUTS).sort()).toEqual(
      ["delivery-teaching-us", "max-coverage-us", "p-median-brazil", "p-median-us", "transport-coal", "two-echelon-gold-au", "two-echelon-jade-us"]);
  });
});

describe("computeChangedInputs", () => {
  const d = MODEL_DEFAULT_INPUTS["p-median-us"]!;
  it("an untouched scenario has no changed inputs", () => {
    expect(computeChangedInputs("p-median-us", { ...d })).toEqual([]);
  });
  it("lists the top-level keys whose value differs, sorted", () => {
    expect(computeChangedInputs("p-median-us", { ...d, p: 5, capacityMode: "uniform", uniformCapacity: 9 })).toEqual(["capacityMode", "p", "uniformCapacity"]);
  });
  it("compares arrays by value, not identity", () => {
    expect(computeChangedInputs("p-median-us", { ...d, distanceBands: [200, 400, 800, 1600] })).toEqual([]);
    expect(computeChangedInputs("p-median-us", { ...d, distanceBands: [200, 400, 800, 1700] })).toEqual(["distanceBands"]);
  });
  it("keys the defaults file does not carry count only when they hold a non-empty list (added entities)", () => {
    expect(computeChangedInputs("p-median-us", { ...d, addedWarehouses: [], distanceOverrides: [], distanceMethod: "textbook" })).toEqual([]);
    expect(computeChangedInputs("p-median-us", { ...d, addedWarehouses: [{ id: "W9" }] })).toEqual(["addedWarehouses"]);
  });
  it("a key missing from the inputs is not a change", () => {
    const { p: _p, ...rest } = d;
    expect(computeChangedInputs("p-median-us", rest)).toEqual([]);
  });
  it("Brazil's real default (single source on) reads as unchanged", () => {
    expect(computeChangedInputs("p-median-brazil", { ...MODEL_DEFAULT_INPUTS["p-median-brazil"] })).toEqual([]);
    expect(computeChangedInputs("p-median-brazil", { ...MODEL_DEFAULT_INPUTS["p-median-brazil"], singleSource: false })).toEqual(["singleSource"]);
  });
  it("a model with no server-side defaults answers null, never a guess", () => {
    expect(computeChangedInputs("super-model", { anything: 1 })).toBeNull();
    expect(computeChangedInputs("no-such-model", {})).toBeNull();
  });
});
