// MUX-R1 (H1) — the precheck judges the SAME override list buildPayload sends
// (resolved overlay, saved non-estimated rows on top), not the Textbook dataset.
import { describe, it, expect } from "vitest";
import { resolveSolveInput } from "../services/solveInputResolver.js";
import { runNetworkEditsPrecheckForModel } from "../services/precheck.js";
import { distanceModelInputs } from "./fixtures/distanceMethodInputs.js";

async function check(modelId: string, inputs: Record<string, unknown>) {
  const { resolved } = await resolveSolveInput({ modelId, inputs });
  return {
    withOverlay: runNetworkEditsPrecheckForModel(modelId, inputs, resolved),
    textbookOnly: runNetworkEditsPrecheckForModel(modelId, inputs),
    resolved,
  };
}

describe("precheck consumes the resolved overlay", () => {
  it("max-coverage-us Haversine at maxDistMi 500: no false no_feasible_route", async () => {
    const inputs = distanceModelInputs("max-coverage-us", {
      distanceMethod: "haversine", maxDistMi: 500, addedWarehouses: [], addedCustomers: [],
    });
    const r = await check("max-coverage-us", inputs);
    expect(r.resolved).not.toBeNull();
    expect(r.withOverlay.errors.filter((e) => e.code === "no_feasible_route")).toEqual([]);
    // non-vacuous: judged on Textbook miles the same scenario is (wrongly) blocked
    expect(r.textbookOnly.errors.some((e) => e.code === "no_feasible_route")).toBe(true);
  });

  it("after Clear Overrides + Haversine the overlay covers added-entity pairs", async () => {
    const base = distanceModelInputs("p-median-us", { distanceMethod: "haversine" });
    const inputs = { ...base, distanceOverrides: [] };
    const r = await check("p-median-us", inputs);
    expect(r.withOverlay.ok).toBe(true);
    expect(r.textbookOnly.ok).toBe(false);
  });

  it("transport lanes: cleared laneCostOverrides are covered by the overlay", async () => {
    const base = distanceModelInputs("transport-coal", { distanceMethod: "haversine" });
    const r = await check("transport-coal", { ...base, laneCostOverrides: [] });
    expect(r.withOverlay.ok).toBe(true);
    expect(r.textbookOnly.ok).toBe(false);
  });

  it("jade legs: cleared distanceOverrides are covered by the overlay", async () => {
    const base = distanceModelInputs("two-echelon-jade-us", { distanceMethod: "haversine" });
    const r = await check("two-echelon-jade-us", { ...base, distanceOverrides: [] });
    expect(r.withOverlay.ok).toBe(true);
    expect(r.textbookOnly.ok).toBe(false);
  });
});
