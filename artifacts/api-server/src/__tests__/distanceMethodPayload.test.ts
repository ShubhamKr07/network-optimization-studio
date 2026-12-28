// MUX-9 (d) — solve.py needs no new key: one REAL solve with the Haversine overlay
// (p-median-brazil, 25 x 25, fast) gives the same answer as the same numbers sent
// through explicit saved overrides, and a different answer from the Textbook matrix.
import { describe, it, expect } from "vitest";
import { spawnSync } from "child_process";
import path from "path";
import { fileURLToPath } from "url";
import { buildPayload } from "../solver/pmedian.js";
import { resolveSolveInput } from "../services/solveInputResolver.js";
import { noOverlay } from "./fixtures/noOverlay.js";
import { distanceModelInputs } from "./fixtures/distanceMethodInputs.js";

const SOLVER_PY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "solver", "solve.py");
const solve = (payload: Record<string, unknown>) =>
  JSON.parse(spawnSync("python3", [SOLVER_PY], { input: JSON.stringify(payload), encoding: "utf8", timeout: 60_000 }).stdout) as { status: string; objective: number };

describe("MUX-9 (d) a real solve through solve.py", () => {
  it("the overlay and the same numbers as explicit overrides give the same objective, which differs from Textbook", async () => {
    const model = "p-median-brazil";
    const cap = { capacityMode: "uniform", uniformCapacity: 40_000_000, p: 5 }; // Brazil is capacitated: p x capacity must cover ~98.7M demand
    const resolved = await resolveSolveInput({ modelId: model, inputs: distanceModelInputs(model, { ...cap, distanceMethod: "haversine" }) });
    const viaOverlay = solve(buildPayload(resolved));

    // payload-level, not schema-validated: Haversine can give 0 for a co-located pair, which the
    // saved-override schema (positive) would refuse but the solver, like the Textbook matrix, accepts.
    const textbookPayload = buildPayload(noOverlay({ modelId: model, inputs: distanceModelInputs(model, cap) } as never));
    const explicit = {
      ...textbookPayload,
      distanceOverrides: resolved.resolved!.pairs.map((p) => ({ fromId: p.fromId, toId: p.toId, distance: p.distance })),
    };
    const viaExplicit = solve(explicit);

    const textbook = solve(textbookPayload);

    expect(viaOverlay.status).toBe("optimal");
    expect(viaOverlay.objective).toBe(viaExplicit.objective);
    expect(viaOverlay.objective).not.toBe(textbook.objective); // the numbers really reached the solver
  }, 120_000);
});
