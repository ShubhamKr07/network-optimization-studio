import { describe, it, expect } from "vitest";
import { render as rtlRender, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import type { SolveResult } from "@workspace/api-client-react";
import { ObjectiveBar } from "@/components/ObjectiveBar";
// Vite raw-import (not fs.readFileSync) — reading via node:fs + import.meta.url
// breaks under this project's jsdom test environment (import.meta.url doesn't
// resolve to a file:// URL there); a `?raw` import is handled by Vite's own
// transform instead, so it works under both jsdom and node.
import objectiveBarSource from "@/components/ObjectiveBar?raw";
import { UnitProvider } from "@/contexts/UnitContext";

// ObjectiveBar now calls useDisplayUnit() unconditionally — every render
// needs a UnitProvider ancestor. Shadowing `render` keeps every existing
// call site byte-identical, same pattern as AppShell.test.tsx's renderShell.
function render(ui: ReactElement) {
  return rtlRender(<UnitProvider>{ui}</UnitProvider>);
}

const optimalResult: SolveResult = {
  status: "optimal",
  objective: 1_000_000,
  runTimeSec: 0.5,
  quality: "Optimal",
  edges: [],
  metrics: { weightedAvgDistance: 340, bandCoverage: [], utilizationByNode: [] },
  details: { openWarehouseIds: ["CHI", "LA"], assignments: [] },
  solverUsed: "CBC (PuLP)",
  infeasibilityReason: null,
};

// ── Chapter/title by model (all 4 models) ───────────────────────────────────
// Regression coverage for the bug this replaced: ObjectiveBar used to be a
// hardcoded MODEL_TARGETS table with no entry for two-echelon-gold-au, so it
// silently fell back to "Chapter 3 · AL's Athletics" on every Chapter 10
// screen. Now it's sourced from chapters.ts (single source of truth) for
// every model, so every model gets a real assertion here, not just the ones
// the old table happened to cover.
describe("ObjectiveBar — chapter/title by model", () => {
  it("p-median-us shows Chapter 3 / AL's Athletics", () => {
    render(<ObjectiveBar result={null} scenarioId={5} modelId="p-median-us" />);
    expect(screen.getByText("Chapter 3")).toBeInTheDocument();
    expect(screen.getByText(/AL's Athletics/)).toBeInTheDocument();
  });

  it("transport-coal shows Chapter 5 / Coal Transport LP", () => {
    render(<ObjectiveBar result={null} scenarioId={8} modelId="transport-coal" />);
    expect(screen.getByText("Chapter 5")).toBeInTheDocument();
    expect(screen.getByText(/Coal Transport LP/)).toBeInTheDocument();
  });

  it("p-median-brazil shows Chapter 5 / Brazil Capacity", () => {
    render(<ObjectiveBar result={null} scenarioId={10} modelId="p-median-brazil" />);
    expect(screen.getByText("Chapter 5")).toBeInTheDocument();
    expect(screen.getByText(/Brazil Capacity/)).toBeInTheDocument();
  });

  it("two-echelon-gold-au shows Chapter 10 / Gold Refinery Siting, NOT AL's Athletics", () => {
    render(<ObjectiveBar result={null} scenarioId={20} modelId="two-echelon-gold-au" />);
    expect(screen.getByText("Chapter 10")).toBeInTheDocument();
    expect(screen.getByText(/Gold Refinery Siting/)).toBeInTheDocument();
    expect(screen.queryByText(/AL's Athletics/)).not.toBeInTheDocument();
  });

  it("shows a neutral 'Model' fallback (not AL's Athletics) when modelId is omitted", () => {
    render(<ObjectiveBar result={null} scenarioId={5} />);
    expect(screen.getByText("Model")).toBeInTheDocument();
    expect(screen.queryByText(/AL's Athletics/)).not.toBeInTheDocument();
  });

  // C4.14 (Gate-1 header audit) — the header title/subtitle come from the
  // CHAPTERS lookup, so max-coverage-us must show its OWN Chapter 4 title
  // (ch4-mig-8: the cutover's "Al's Athletics — Max Coverage" copy, not the
  // retired "Chen's Cosmetics" China title) AND must NOT fall back to a
  // coal/gold branch (the header-ternary bug class the mapped audit exists
  // to catch).
  it("max-coverage-us shows Chapter 4 / AL's Athletics — Max Coverage, NOT Ch3's bare AL's Athletics or Coal Transport LP", () => {
    render(<ObjectiveBar result={null} scenarioId={40} modelId="max-coverage-us" />);
    expect(screen.getByText("Chapter 4")).toBeInTheDocument();
    expect(screen.getByText(/AL's Athletics — Max Coverage/)).toBeInTheDocument();
    expect(screen.queryByText(/Coal Transport LP/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Gold Refinery Siting/)).not.toBeInTheDocument();
  });
});

// ── Teaching-intent description ─────────────────────────────────────────────
describe("ObjectiveBar — teaching-intent description", () => {
  it("shows each model's teaching-intent description (from chapters.ts), not just its title", () => {
    render(<ObjectiveBar result={null} scenarioId={5} modelId="p-median-us" />);
    expect(screen.getByText(/choose which warehouses to open to minimize weighted distance/)).toBeInTheDocument();
  });

  it("shows the two-echelon-gold-au description (BOM ratio / mine / refinery / customers)", () => {
    render(<ObjectiveBar result={null} scenarioId={20} modelId="two-echelon-gold-au" />);
    expect(screen.getByText(/bill-of-materials ratio changes/)).toBeInTheDocument();
  });

  it("omits the description line (no crash) when modelId is unrecognized", () => {
    render(<ObjectiveBar result={null} scenarioId={5} />);
    expect(screen.getByText("Model")).toBeInTheDocument();
  });
});

// ── Scenario name ────────────────────────────────────────────────────────────
describe("ObjectiveBar — scenario name", () => {
  it("shows the scenario name when provided", () => {
    render(<ObjectiveBar result={null} scenarioId={5} modelId="p-median-us" scenarioName="3 Warehouses" />);
    expect(screen.getByText(/3 Warehouses/)).toBeInTheDocument();
  });

  it("renders without a scenario name (no crash, nothing extra shown)", () => {
    render(<ObjectiveBar result={null} scenarioId={5} modelId="p-median-us" />);
    expect(screen.getByText(/AL's Athletics/)).toBeInTheDocument();
  });
});

// ── Book-cover theming (Bundle 3 / T7) ──────────────────────────────────────
// ObjectiveBar was the one live component still reading the dead `--arc-*`
// dark tokens (everything else that used them, Studio.tsx/.studio-lab, was
// retired). Source-check (not a computed-style check — jsdom doesn't resolve
// CSS custom properties) that none remain.
describe("ObjectiveBar — book-cover tokens", () => {
  it("reads no --arc-* token (rewritten off the dead dark theme)", () => {
    expect(objectiveBarSource).not.toMatch(/--arc-/);
  });
});

// ── Solve stats (neutral — no targets, no hit/miss, no checkmarks) ──────────
describe("ObjectiveBar — solve stats", () => {
  it("shows 'Not yet solved' when result is null", () => {
    render(<ObjectiveBar result={null} scenarioId={5} modelId="p-median-us" />);
    expect(screen.getByText("Not yet solved")).toBeInTheDocument();
  });

  it("shows objective, avg distance, and run time when a result is present", () => {
    // chen-bands-units, Part D — a real caller always resolves the canonical
    // unit before rendering; explicit here so this test keeps asserting a
    // rendered avg-distance value under the new no-fallback contract.
    render(<ObjectiveBar result={optimalResult} scenarioId={5} modelId="p-median-us" distanceUnit="mi" />);
    expect(screen.getByText(/objective 1,000,000/)).toBeInTheDocument();
    expect(screen.getByText(/avg distance 340 mi/)).toBeInTheDocument();
    expect(screen.getByText(/run 0\.50s/)).toBeInTheDocument();
    expect(screen.queryByText("Not yet solved")).not.toBeInTheDocument();
  });

  it("MPR-4c: a reused result shows the reuse label with the original run time, not 'run X s'", () => {
    render(<ObjectiveBar result={{ ...optimalResult, runTimeSec: 7.14, reused: true }} scenarioId={5} modelId="p-median-us" distanceUnit="mi" />);
    expect(screen.getByText("Same inputs as an earlier run: result reused (originally 7.1 s)")).toBeInTheDocument();
    expect(screen.queryByText(/^run /)).not.toBeInTheDocument();
  });

  // chen-bands-units, Part D "No fallback unit — reads": no `distanceUnit`
  // passed means the canonical unit is unresolved — the avg-distance stat
  // must show a loading placeholder, never a guessed "mi".
  it("shows an avg-distance placeholder — never a value or a guessed 'mi' — when distanceUnit is not resolved", () => {
    render(<ObjectiveBar result={optimalResult} scenarioId={5} modelId="p-median-us" />);
    expect(screen.queryByText(/avg distance 340 mi/)).not.toBeInTheDocument();
    expect(screen.getByText(/avg distance —/)).toBeInTheDocument();
  });

  // C4.11 — the avg-distance stat follows the `distanceUnit` prop, never a
  // hardcoded "mi". CH4O-8 (§2.1): every real model is "mi"-canonical now, so
  // the unit here is a deliberately SYNTHETIC non-mi value -- passing "mi"
  // would make this assertion unable to fail against a hardcoded "mi", which
  // is the only bug it exists to catch. Same precedent as
  // OutputMapTab.test.tsx's fictional "two-echelon-fake-km" model.
  it("renders avg distance in the given unit (never a hardcoded mi), driven by a synthetic km unit", () => {
    render(<ObjectiveBar result={optimalResult} scenarioId={5} modelId="max-coverage-us" distanceUnit="km" />);
    expect(screen.getByText(/avg distance 340 km/)).toBeInTheDocument();
    expect(screen.queryByText(/avg distance 340 mi/)).not.toBeInTheDocument();
  });

  it("formats a large objective with thousands separators, not scientific notation", () => {
    const bigResult: SolveResult = { ...optimalResult, objective: 29_873_735_731 };
    render(<ObjectiveBar result={bigResult} scenarioId={5} modelId="p-median-us" />);
    expect(screen.getByText(/objective 29,873,735,731/)).toBeInTheDocument();
    expect(screen.queryByText(/e\+/)).not.toBeInTheDocument();
  });

  it("omits the avg distance stat when the model's metrics don't populate it", () => {
    const noBandResult: SolveResult = { ...optimalResult, metrics: { weightedAvgDistance: undefined as unknown as number, bandCoverage: [], utilizationByNode: [] } };
    render(<ObjectiveBar result={noBandResult} scenarioId={5} modelId="p-median-us" />);
    expect(screen.queryByText(/avg distance/)).not.toBeInTheDocument();
    expect(screen.getByText(/objective/)).toBeInTheDocument();
  });

  it("never renders a hit/miss checkmark (no more arbitrary per-model targets)", () => {
    render(<ObjectiveBar result={optimalResult} scenarioId={5} modelId="p-median-us" />);
    expect(screen.queryByText(/✓/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Beat/)).not.toBeInTheDocument();
  });

  // C4.14 (D14) — the objective stat is mode-aware for Chen, keyed on
  // details.objective (coverage -> NN.NN %, min_distance -> demand-mi).
  it("renders a Chen coverage objective as a percentage", () => {
    const coverage: SolveResult = {
      ...optimalResult, objective: 66.6667,
      details: { objective: "coverage", coveragePct: 66.6667 },
    };
    render(<ObjectiveBar result={coverage} scenarioId={40} modelId="max-coverage-us" distanceUnit="mi" />);
    expect(screen.getByText(/objective 66\.67 %/)).toBeInTheDocument();
  });

  // chen-bands-units, Part D decision 6 — with BOTH modelId and the
  // canonical unit resolved, this call site now routes through the shared
  // `formatObjective` (six-model contract) instead of `formatChenObjective`,
  // which locale-formats the converted value rather than using
  // `.toExponential(2)` — an intentional format change from "1.32e+8" to
  // "131,645,389", since every other objective-displaying surface
  // (CostSummaryTab, Landing) shares this exact same formatter.
  it("renders a Chen min-distance objective as demand-mi", () => {
    const minDist: SolveResult = {
      ...optimalResult, objective: 131645389,
      details: { objective: "min_distance" },
    };
    // CH4O-8 — "mi" is this model's REAL canonical unit now, so the suffix is
    // demand-mi. The per-unit suffix matrix itself is covered exhaustively in
    // formatObjective.test.ts; this call site only has to agree with the
    // manifest.
    render(<ObjectiveBar result={minDist} scenarioId={41} modelId="max-coverage-us" distanceUnit="mi" />);
    expect(screen.getByText(/objective 131,645,389 demand-mi/)).toBeInTheDocument();
  });

  it("keeps the plain integer objective for a non-Chen model (no details.objective)", () => {
    render(<ObjectiveBar result={optimalResult} scenarioId={5} modelId="p-median-us" />);
    expect(screen.getByText(/objective 1,000,000/)).toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
    expect(screen.queryByText(/demand-mi/)).not.toBeInTheDocument();
  });
});
