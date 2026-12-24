import { render as rtlRender, screen, fireEvent, cleanup, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, afterEach } from "vitest";
import * as exportEntity from "@/lib/exportEntity";
import * as clientCsv from "@/lib/clientCsv";
import * as useToast from "@/hooks/use-toast";
import { chooseDownload } from "@/__tests__/helpers/downloadMenu";
import type { Scenario, SolveResult } from "@workspace/api-client-react";
import { UnitProvider } from "@/contexts/UnitContext";
import { ExportProvider } from "@/contexts/ExportContext";
import { makeExportProviderValue } from "@/__tests__/helpers/renderWithExportProvider";

// SCN chen-bands-units, Task 14b — CostSummaryTab now calls useExport()
// unconditionally. Every one of this file's ~37 call sites was updated
// in-place to inline `<UnitProvider><ExportProvider value={...}>` around its
// own `<CostSummaryTab .../>` (no `rerender()` calls anywhere in this file,
// so no double-wrap remount risk) — `render` is a bare alias, not an
// additional wrapping layer, to avoid nesting a second, redundant
// ExportProvider around every already-wrapped call site.
const render = rtlRender;

// R6+R8 — distanceUnit + the supportsP capability flag are both sourced from
// GET /api/models (via useListModels), same pattern ServiceStatsTab.test.tsx
// already established for this suite of Workspace-tab tests.
// T5 (B5) — supportsFacilityStatus mirrors real capability values: true for
// p-median-us/brazil AND two-echelon (all three have a real open/closed
// facility concept), false for transport-coal (every mine "opens" — no
// facility-location concept at all). This is intentionally NOT the same
// gate as supportsP (two-echelon has no P but does have facility status).
const mockUseListModels = vi.fn(() => ({
  data: [
    { id: "p-median-us", distanceUnit: "mi", capabilities: { supportsP: true, supportsFacilityStatus: true } },
    { id: "p-median-brazil", distanceUnit: "mi", capabilities: { supportsP: true, supportsFacilityStatus: true } },
    { id: "transport-coal", distanceUnit: "mi", capabilities: { supportsP: false, supportsFacilityStatus: false } },
    // Bundle 2 (B2-T1) relabels two-echelon-gold-au "km" -> "mi" (its base
    // numbers are geographically miles; zero data change).
    { id: "two-echelon-gold-au", distanceUnit: "mi", capabilities: { supportsP: false, supportsFacilityStatus: true } },
    // jade-T14 — Chapter 9 JADE has real facility open/closed status (no P).
    { id: "two-echelon-jade-us", distanceUnit: "mi", capabilities: { supportsP: false, supportsFacilityStatus: true } },
    // C4.14 / CH4O-8 — Al's Athletics Max Coverage: miles (§2.1 made this
    // model miles-canonical like every other), real facility status.
    { id: "max-coverage-us", distanceUnit: "mi", capabilities: { supportsP: true, supportsFacilityStatus: true } },
    // CH4O-P1 — a FICTIONAL km-canonical model, same precedent and same
    // reason as ServiceStatsTab.test.tsx's own `synthetic-km-model` (and
    // OutputMapTab.test.tsx's "two-echelon-fake-km"). Every real model is
    // "mi"-canonical now, and this file's display pref is the default "auto"
    // (= mi), so `toDisplay` is the IDENTITY for every real fixture here:
    // without a km entry, the Chapter 4 coverage-row tests below would pass
    // whether the code converted, double-converted, or skipped conversion
    // entirely. This is the entry that makes them discriminate.
    { id: "synthetic-km-model", distanceUnit: "km", capabilities: { supportsP: true, supportsFacilityStatus: true } },
    // Task 7 (§14, ch5-edit-7) — supportsFacilityStatus flips to `true` for
    // this model. §14 supersedes §6.1/§7.6's "locked false" framing (this
    // was never actually locked — the manifest capability was corrected).
    // Verified against solvers/delivery-teaching-us/manifest.json, which now
    // declares `supportsFacilityStatus: true`. The Open facilities row is
    // present, not absent.
    { id: "delivery-teaching-us", distanceUnit: "mi", capabilities: { supportsP: true, supportsFacilityStatus: true } },
  ],
}));

// T5 (B5) — base facility id -> city/state for the new city-list row. Only
// p-median-us's dataset is populated with fixture rows matching the
// scenario fixtures' edge ids (WH1/WH2) below; other models default to an
// empty dataset (exercises the "dataset not loaded / unknown id" fallback).
const mockUseGetDataset = vi.fn((params?: { modelId?: string }) => {
  if (params?.modelId === "p-median-us") {
    return {
      data: {
        warehouses: [
          { id: "WH1", city: "Chicago", state: "IL", lat: 0, lng: 0 },
          { id: "WH2", city: "Dallas", state: "TX", lat: 0, lng: 0 },
        ],
        customers: [],
      },
    };
  }
  if (params?.modelId === "two-echelon-gold-au") {
    return {
      data: {
        warehouses: [
          { id: "MINE1", city: "Kalgoorlie", state: "WA", lat: 0, lng: 0, kind: "mine" },
          { id: "REF1", city: "Daggar Hills", state: "QLD", lat: 0, lng: 0, kind: "facility" },
        ],
        customers: [],
      },
    };
  }
  return { data: undefined };
});
vi.mock("@workspace/api-client-react", () => ({
  useListModels: () => mockUseListModels(),
  useGetDataset: (params?: { modelId?: string }) => mockUseGetDataset(params),
  getGetDatasetQueryKey: (params?: { modelId?: string }) => ["dataset", params],
}));

import { UNVERIFIED_TOOLTIP } from "@/lib/resultOutcome";
import { CostSummaryTab } from "@/components/workspace/tabs/CostSummaryTab";

// B4.1 — a modern (post-B2) solved result carries `solutionStatus`/
// `terminationReason`; the Quality row now derives its text from those
// fields via `resultQualityText()`, not the raw `quality` string. Every
// fixture below that expects "Proven optimal" text needs these present, or
// it falls into the (correct, but different) legacy-unverified branch.
const result = {
  status: "optimal" as const, objective: 29873735731, runTimeSec: 0.45, quality: "Proven optimal",
  solutionStatus: "optimal" as const, terminationReason: "optimality_proven" as const, achievedGap: null,
  edges: [], metrics: { weightedAvgDistance: 382.9 }, details: {}, solverUsed: "CBC", infeasibilityReason: null,
};

function scenario(overrides: Partial<Scenario>): Scenario {
  return {
    id: 1,
    name: "Scenario",
    modelId: "p-median-us",
    inputs: {},
    result: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    stale: false,
    ...overrides,
  } as Scenario;
}

// Test-only helper for "same scenario, different model" fixtures (the
// facility-location-rows-absent tests below) — a plain object spread widens
// `modelId` back to `string`, so this goes through the same `as Scenario`
// cast `scenario()` above uses.
function withModel(s: Scenario, modelId: Scenario["modelId"]): Scenario {
  return { ...s, modelId } as Scenario;
}

// SCU-1.3 (spec B1.3) — the scenario picker is HIDDEN by default behind the
// "Compare Scenario" button. Every pre-existing test that reaches a
// `cost-summary-compare-toggle-*` checkbox goes through this: open the picker
// if it is not already open, then return the element.
function compareToggle(testId: string): HTMLElement {
  if (!screen.queryByTestId("cost-summary-compare-toggles")) {
    fireEvent.click(screen.getByTestId("button-toggle-compare"));
  }
  return screen.getByTestId(testId);
}

// CH4O-10 — `result` above IS this file's pre-existing "optimal,
// non-Chapter-4" fixture; aliased under the brief's own name so the task-10
// fixtures below read against the same vocabulary the brief specifies.
const optimalResult = result;

// CH4O-10 — shared render helper for the task-10 test blocks below. Mirrors
// every pre-existing call site's `<UnitProvider><ExportProvider ...>` wrap
// (never a second, redundant provider layer). When `scenarios` is supplied
// without an explicit `result`/`scenarioId`, defaults to the FIRST scenario
// (its own result becomes the single-scenario view's `result`, and it
// becomes the default compare anchor) — matching how every real call site
// (Workspace.tsx) derives these from the active scenario.
function renderTab(opts: {
  result?: SolveResult | null;
  modelId?: string;
  scenarioId?: number;
  scenarios?: Scenario[];
} = {}) {
  const scenarios = opts.scenarios ?? [];
  const scenarioId = opts.scenarioId ?? scenarios[0]?.id ?? 1;
  const resolvedResult = opts.result !== undefined ? opts.result : scenarios.find(s => s.id === scenarioId)?.result ?? null;
  return rtlRender(
    <UnitProvider>
      <ExportProvider value={makeExportProviderValue()}>
        <CostSummaryTab result={resolvedResult} scenarioId={scenarioId} modelId={opts.modelId} scenarios={scenarios} />
      </ExportProvider>
    </UnitProvider>,
  );
}

// CH4O-10 (spec §4.4, decisions 5-8) — Chapter 4's coverage rows, moved here
// from Service Stats (ServiceStatsTab.test.tsx's "Solution Summary move"
// describe block covers the removal from there).
describe("Solution Summary — Chapter 4 coverage rows", () => {
  const ch4Result = {
    ...optimalResult,
    details: { objective: "coverage", coveragePct: 68.4192, coveredDemand: 53385024, highServiceDistMi: 450 },
    metrics: { ...optimalResult.metrics, weightedAvgDistance: 394.6 },
  };

  afterEach(() => {
    // The conversion test below flips the persisted display-unit preference.
    // jsdom's localStorage is NOT reset between tests in the same file, so a
    // leaked pref would silently change every later test's expected unit.
    window.localStorage.removeItem("nos:display-unit-pref");
  });

  // CH4O-P1 — this one pins the mi-canonical rendering (the real model's own
  // path) and is deliberately NOT the conversion test: max-coverage-us is
  // "mi"-canonical and the pref is "auto" (= mi), so `toDisplay` is the
  // identity here and all three assertions would also pass against code that
  // converted wrongly or not at all. The km test below is what discriminates.
  it("renders the three rows for a Chapter 4 result (mi-canonical, no conversion)", () => {
    renderTab({ result: ch4Result, modelId: "max-coverage-us" });
    expect(screen.getByTestId("cost-summary-high-service-cutoff")).toHaveTextContent("450 mi");
    expect(screen.getByTestId("cost-summary-coverage-pct")).toHaveTextContent("68.42 %");
    expect(screen.getByTestId("cost-summary-covered-demand")).toHaveTextContent("53,385,024");
  });

  // CH4O-P1 (whole-branch review, Minor 3) — the discriminating half, driving
  // the FICTIONAL km-canonical model so canonical != display. Pins the exact
  // per-row contract, which is NOT uniform:
  //   - highServiceDistMi IS a distance and MUST convert;
  //   - coveragePct is a PERCENTAGE and must NEVER convert;
  //   - coveredDemand is a DEMAND figure and must NEVER convert.
  // The failure this prevents is concrete: wrap `coveragePct` in
  // `formatDistance` and a student toggling to km reads "110.11 %" of demand
  // covered. Nothing else in this repo would catch it.
  it("converts ONLY the distance row when canonical != display — percentage and demand never convert (CH4O-P1)", () => {
    // Pref "mi" against a km-canonical model is the only combination in this
    // file where canonical != display; the default "auto" resolves to the
    // model's own canonical unit and is therefore the identity. Same move as
    // ServiceStatsTab.test.tsx's Part D conversion test. Cleared in the
    // afterEach above — jsdom's localStorage is NOT reset between tests in a
    // file, so a leaked pref would silently break every test after this one.
    window.localStorage.setItem("nos:display-unit-pref", "mi");
    renderTab({ result: ch4Result, modelId: "synthetic-km-model" });

    // 450 km shown in mi: 450 / 1.609344 = 279.6169 -> "279.62 mi" at <=2 dp.
    // Asserting the CONVERTED value (not just "not 450") is what fails if the
    // row stops routing through formatDistance.
    expect(screen.getByTestId("cost-summary-high-service-cutoff")).toHaveTextContent("279.62 mi");
    expect(screen.getByTestId("cost-summary-high-service-cutoff")).not.toHaveTextContent("450");

    // A percentage has no distance dimension. Converted it would read
    // "42.51" (68.4192 / 1.609344) and carry a distance unit label.
    const pct = screen.getByTestId("cost-summary-coverage-pct");
    expect(pct).toHaveTextContent("68.42 %");
    expect(pct).not.toHaveTextContent("42.51");
    expect(pct).not.toHaveTextContent("mi");

    // A demand figure likewise. Converted it would read "33,171,887…".
    const demand = screen.getByTestId("cost-summary-covered-demand");
    expect(demand).toHaveTextContent("53,385,024");
    expect(demand).not.toHaveTextContent("33,171");
    expect(demand).not.toHaveTextContent("mi");
  });

  // The half that catches an accidental modelId gate.
  it("renders none of them for a non-Chapter-4 result", () => {
    renderTab({ result: optimalResult, modelId: "p-median-us" });
    expect(screen.queryByTestId("cost-summary-high-service-cutoff")).not.toBeInTheDocument();
    expect(screen.queryByTestId("cost-summary-coverage-pct")).not.toBeInTheDocument();
  });

  it("labels avg distance per model — both directions", () => {
    renderTab({ result: ch4Result, modelId: "max-coverage-us" });
    expect(screen.getByText(/Avg distance to customers/)).toBeInTheDocument();
    cleanup();
    renderTab({ result: optimalResult, modelId: "p-median-us" });
    expect(screen.getByText(/Weighted avg\. distance/)).toBeInTheDocument();
  });
});

describe("Solution Summary — cross-mode compare is allowed", () => {
  const coverageScenario = scenario({
    id: 90, name: "Coverage", modelId: "max-coverage-us",
    result: {
      ...optimalResult,
      details: { objective: "coverage", coveragePct: 68.4192, coveredDemand: 53385024, highServiceDistMi: 450 },
    },
  });
  // Deliberately a DIFFERENT coveredDemand (41,000,000) than
  // coverageScenario's 53,385,024 -- a row reading the wrong scenario's
  // details would pass against identical fixtures.
  const minDistanceScenario = scenario({
    id: 91, name: "Min Distance", modelId: "max-coverage-us",
    result: {
      ...optimalResult,
      details: { objective: "min_distance", coveragePct: 54.3, coveredDemand: 41000000, highServiceDistMi: 450 },
    },
  });
  const pmedianA = scenario({ id: 92, name: "PM A", modelId: "p-median-us", result: { ...optimalResult } });
  const pmedianB = scenario({ id: 93, name: "PM B", modelId: "p-median-us", result: { ...optimalResult, objective: 999 } });

  // Decision 10. lockedObjectiveMode blocked SELECTION by two mechanisms: a
  // disabled checkbox AND a refusal inside toggleScenario. Assert the
  // toggleScenario path too -- a test that only clicks an enabled checkbox
  // passes against a half-removed guard.
  it("lets a coverage and a min_distance scenario be selected together", () => {
    renderTab({ scenarios: [coverageScenario, minDistanceScenario], modelId: "max-coverage-us" });
    const checkbox = compareToggle(`cost-summary-compare-toggle-${minDistanceScenario.id}`).querySelector("input")!;
    expect(checkbox).toBeEnabled();
    fireEvent.click(checkbox);
    expect(screen.getByTestId(`cost-summary-compare-objective-${minDistanceScenario.id}`)).toBeInTheDocument();
    expect(screen.getByTestId(`cost-summary-compare-objective-${coverageScenario.id}`)).toBeInTheDocument();
  });

  it("renders each scenario's OWN coverage values in compare", () => {
    renderTab({ scenarios: [coverageScenario, minDistanceScenario], modelId: "max-coverage-us" });
    fireEvent.click(compareToggle(`cost-summary-compare-toggle-${minDistanceScenario.id}`).querySelector("input")!);
    // Deliberately different numbers: a row reading the wrong scenario's
    // details would pass against identical fixtures.
    expect(screen.getByTestId(`cost-summary-compare-covered-demand-${coverageScenario.id}`)).toHaveTextContent("53,385,024");
    expect(screen.getByTestId(`cost-summary-compare-covered-demand-${minDistanceScenario.id}`)).toHaveTextContent("41,000,000");
  });

  it("leaves non-Chapter-4 compare behaviour unchanged", () => {
    renderTab({ scenarios: [pmedianA, pmedianB], modelId: "p-median-us" });
    expect(compareToggle(`cost-summary-compare-toggle-${pmedianB.id}`).querySelector("input")).toBeEnabled();
  });
});

describe("CostSummaryTab — single-scenario view (unchanged)", () => {
  it("renders objective, weighted avg distance, runtime, quality, and solver", () => {
    // chen-bands-units, Part D — the pre-existing "382.9 mi" default relied
    // on the now-removed `?? "mi"` fallback; a real caller (Workspace.tsx)
    // always passes `modelId`, so this test does too to keep asserting the
    // SAME rendered text under the new no-fallback contract.
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={result} scenarioId={1} modelId="p-median-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-value-objective")).toHaveTextContent("29,873,735,731");
    expect(screen.getByTestId("cost-summary-value-weighted-avg-distance")).toHaveTextContent("382.9 mi");
    expect(screen.getByTestId("cost-summary-value-quality")).toHaveTextContent("Proven optimal");
  });

  // chen-bands-units, Part D "No fallback unit — reads": no modelId means
  // the canonical distance unit can never resolve — the cell must show a
  // loading placeholder, NEVER a value guessed under "mi".
  it("shows a distance placeholder — never a value or a guessed 'mi' label — when modelId/canonical unit hasn't resolved", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={result} scenarioId={1} /></ExportProvider></UnitProvider>);
    const cell = screen.getByTestId("cost-summary-value-weighted-avg-distance");
    expect(cell).toHaveTextContent("—");
    expect(cell).not.toHaveTextContent("mi");
    expect(cell).not.toHaveTextContent("382.9");
  });

  it("shows empty state when result is null", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={null} scenarioId={1} /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-empty")).toBeInTheDocument();
  });

  it("calls downloadEntityExport with entity=costSummary on Download click", () => {
    const spy = vi.spyOn(exportEntity, "downloadEntityExport").mockResolvedValue();
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={result} scenarioId={1} /></ExportProvider></UnitProvider>);
    chooseDownload("button-download-cost-summary", "button-download-cost-summary-csv");
    expect(spy).toHaveBeenCalledWith(1, "costSummary", "csv", { unit: "mi" });
  });

  // Task 14b — production-control assertions.
  describe("useExport() disabled-reason wiring (Task 14b)", () => {
    it("is disabled with the reason surfaced for a result entity when the displayed entry has no runId", () => {
      render(
        <UnitProvider>
          <ExportProvider value={makeExportProviderValue({ resultDisabledReason: "No run recorded for this entry." })}>
            <CostSummaryTab result={result} scenarioId={1} />
          </ExportProvider>
        </UnitProvider>,
      );
      const button = screen.getByTestId("button-download-cost-summary");
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute("title", "No run recorded for this entry.");
    });

    it("forwards runId when an older history entry is displayed", () => {
      const spy = vi.spyOn(exportEntity, "downloadEntityExport").mockResolvedValue();
      render(
        <UnitProvider>
          <ExportProvider value={makeExportProviderValue({ runId: 8 })}>
            <CostSummaryTab result={result} scenarioId={1} />
          </ExportProvider>
        </UnitProvider>,
      );
      chooseDownload("button-download-cost-summary", "button-download-cost-summary-csv");
      expect(spy).toHaveBeenCalledWith(1, "costSummary", "csv", { unit: "mi", runId: 8 });
    });
  });

  it("uses the model's distanceUnit ('mi') for a two-echelon-gold-au render", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={result} scenarioId={1} modelId="two-echelon-gold-au" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-value-weighted-avg-distance")).toHaveTextContent("382.9 mi");
  });

  // Bundle 3, T9 — mono-numbers pass: the numeric objective/distance stats
  // render in the monospace font; the text-valued Quality row doesn't.
  it("renders numeric stats with font-mono, text stats without (Bundle 3, T9)", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={result} scenarioId={1} /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-value-objective").querySelector(".font-mono")).not.toBeNull(); // SCU-2.P3.7: mono span inside the <td>
    expect(screen.getByTestId("cost-summary-value-weighted-avg-distance").querySelector(".font-mono")).not.toBeNull();
    expect(screen.getByTestId("cost-summary-value-quality").querySelector(".font-mono")).toBeNull();
  });
});

// Task 12 (Chapter 5, delivery-teaching-us) — spec §7.6/decision 10: no
// source change needed here (CostSummaryTab.tsx's rows are gated on metric
// PRESENCE, never modelId), so this is a pinning test, not a behavior change.
describe("CostSummaryTab — delivery-teaching-us (Task 12, spec §7.6/decision 10)", () => {
  // weightedAvgDistance carries the 4dp envelope value (Task 3); the screen
  // shows it at 1dp via the shared, hardcoded formatDistance (unchanged for
  // every model) — 422.5511 -> "422.6 mi".
  const deliveryResult = {
    status: "optimal" as const, objective: 1234.5, runTimeSec: 0.3, quality: "Proven optimal",
    solutionStatus: "optimal" as const, terminationReason: "optimality_proven" as const, achievedGap: null,
    edges: [], metrics: { weightedAvgDistance: 422.5511 }, details: { objective: "cost_adjusted" }, solverUsed: "CBC", infeasibilityReason: null,
  };

  it("renders a $ objective for details.objective: 'cost_adjusted', weighted avg. distance at 422.55 mi (<=2dp), and no Open facilities row", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={deliveryResult} scenarioId={1} modelId="delivery-teaching-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-value-objective")).toHaveTextContent("$1,235");
    expect(screen.getByTestId("cost-summary-value-weighted-avg-distance")).toHaveTextContent("422.55 mi");
    expect(screen.queryByText("Open facilities")).not.toBeInTheDocument();
  });

  it("renders a demand-mi objective for details.objective: 'base'", () => {
    const baseResult = { ...deliveryResult, objective: 987654, details: { objective: "base" } };
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={baseResult} scenarioId={1} modelId="delivery-teaching-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-value-objective")).toHaveTextContent("demand-mi");
    expect(screen.queryByText("Open facilities")).not.toBeInTheDocument();
  });
});

// B4.1 — the "Quality" row (single-result AND compare-mode) now derives its
// text from `resultQualityText()` (`@/lib/resultOutcome`), never the raw
// `result.quality` string solve.py emits — this is the actual live,
// reachable rendering path (every chapter routes through Workspace.tsx,
// never the dead `Studio.tsx`). The exact production defect this closes: a
// Brazil P=5/cap=20M/gap=0.05 gap-limited solve (`solutionStatus:"feasible"`,
// `terminationReason:"gap_limit"`) used to show "Optimal" here — textually
// identical to a genuinely proven solve.
describe("CostSummaryTab — B4.1 truthful Quality rendering", () => {
  const baseFields = {
    objective: 100, runTimeSec: 0.1, edges: [], metrics: { weightedAvgDistance: 50 },
    details: {}, solverUsed: "CBC (PuLP)", infeasibilityReason: null,
  };

  it("optimality_proven shows 'Proven optimal'", () => {
    const provenResult = {
      ...baseFields, status: "optimal" as const, quality: "Optimal",
      solutionStatus: "optimal" as const, terminationReason: "optimality_proven" as const, achievedGap: null,
    };
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={provenResult} scenarioId={1} modelId="p-median-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-value-quality")).toHaveTextContent("Proven optimal");
  });

  it("a gap-limited feasible stop shows the truthful feasible statement, NOT 'Optimal' — the exact production defect B4.1 fixes", () => {
    const gapLimitedResult = {
      ...baseFields, status: "feasible" as const, quality: "Optimal", // solve.py's raw string was ALWAYS "Optimal" for a feasible CBC stop
      solutionStatus: "feasible" as const, terminationReason: "gap_limit" as const, achievedGap: 0.0019,
    };
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={gapLimitedResult} scenarioId={1} modelId="p-median-brazil" /></ExportProvider></UnitProvider>);
    const cell = screen.getByTestId("cost-summary-value-quality");
    expect(cell).not.toHaveTextContent("Optimal");
    expect(cell.textContent?.toLowerCase()).toContain("feasible");
  });

  it("a no-incumbent outcome (no_solution) shows 'No incumbent' — never a raw solver string or the objective:0 sentinel", () => {
    const noSolutionResult = {
      ...baseFields, objective: 0, status: "no_solution" as const, quality: "Stopped on time",
      solutionStatus: "no_solution" as const, terminationReason: "time_limit" as const, achievedGap: null,
    };
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={noSolutionResult} scenarioId={1} modelId="p-median-us" /></ExportProvider></UnitProvider>);
    const cell = screen.getByTestId("cost-summary-value-quality");
    expect(cell).toHaveTextContent("No incumbent");
    expect(cell).not.toHaveTextContent("Stopped on time");
    expect(cell).not.toHaveTextContent("0");
  });

  async function assertUnverifiedInfo(scope: HTMLElement) {
    const btn = within(scope).getByTestId("button-unverified-info");
    expect(btn).toHaveAttribute("aria-label", "Why unverified?");
    expect(btn.className).toContain("min-h-6");
    expect(btn.className).toContain("min-w-6");
    expect(screen.queryByTestId("popover-unverified")).toBeNull();
    btn.focus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByTestId("popover-unverified")).toHaveTextContent(UNVERIFIED_TOOLTIP);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByTestId("popover-unverified")).toBeNull());
  }

  it("a legacy result (no solutionStatus at all) shows a neutral 'Unverified' text — NEVER 'Proven optimal'/'Optimal'", async () => {
    // Genuinely pre-B2 shape: no solutionStatus/terminationReason/achievedGap
    // keys at all (not even explicit null) — matches what a real stored row
    // from before B2 actually looks like on the wire.
    const legacyResult = { ...baseFields, status: "optimal" as const, quality: "Optimal" };
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={legacyResult} scenarioId={1} modelId="p-median-us" /></ExportProvider></UnitProvider>);
    const cell = screen.getByTestId("cost-summary-value-quality");
    expect(cell).toHaveTextContent("Unverified");
    expect(within(cell).getByText("Unverified")).not.toHaveAttribute("title");
    await assertUnverifiedInfo(cell);
    expect(cell).not.toHaveTextContent("Proven optimal");
    expect(cell).not.toHaveTextContent("Optimal");
  });

  it("the compare-mode 'Quality' column also uses the truthful outcome per column, not raw result.quality", () => {
    const provenColumn = scenario({ id: 100, name: "Proven", modelId: "p-median-us", result: { ...result } });
    const gapLimitedColumn = scenario({
      id: 101, name: "Gap-limited", modelId: "p-median-us",
      result: {
        ...result, quality: "Optimal",
        solutionStatus: "feasible" as const, terminationReason: "gap_limit" as const, achievedGap: 0.02,
      },
    });
    render(
      <UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab
        result={provenColumn.result} scenarioId={100} modelId="p-median-us" scenarios={[provenColumn, gapLimitedColumn]}
      /></ExportProvider></UnitProvider>,
    );
    fireEvent.click(compareToggle("cost-summary-compare-toggle-101").querySelector("input")!);
    expect(screen.getByTestId("cost-summary-compare-quality-100")).toHaveTextContent("Proven optimal");
    const gapCell = screen.getByTestId("cost-summary-compare-quality-101");
    expect(gapCell).not.toHaveTextContent("Optimal");
    expect(gapCell.textContent?.toLowerCase()).toContain("feasible");
    expect(gapCell.querySelector("[title]")).toBeNull();
  });

  it("compare-mode 'Unverified' Quality cell has the keyboard-reachable info popover (no native title)", async () => {
    const legacy = scenario({ id: 110, name: "Old", modelId: "p-median-us", result: { ...baseFields, status: "optimal" as const, quality: "Optimal" } });
    const proven = scenario({ id: 111, name: "New", modelId: "p-median-us", result: { ...result } });
    render(
      <UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab
        result={legacy.result} scenarioId={110} modelId="p-median-us" scenarios={[legacy, proven]}
      /></ExportProvider></UnitProvider>,
    );
    fireEvent.click(compareToggle("cost-summary-compare-toggle-111").querySelector("input")!);
    const cell = screen.getByTestId("cost-summary-compare-quality-110");
    expect(cell.querySelector("[title]")).toBeNull();
    await assertUnverifiedInfo(cell);
  });
});

// jade-T14 — Chapter 9 JADE inbound/outbound cost split (single-scenario view)
describe("CostSummaryTab — Chapter 9 JADE inbound/outbound cost split", () => {
  const jadeResult = {
    status: "optimal" as const, objective: 254060828.6157, runTimeSec: 1.2, quality: "Proven optimal",
    solutionStatus: "optimal" as const, terminationReason: "optimality_proven" as const, achievedGap: null,
    edges: [],
    metrics: { weightedAvgDistance: 500, inboundCost: 100000000, outboundCost: 154060828 },
    details: {}, solverUsed: "CBC", infeasibilityReason: null,
  };

  it("shows Inbound cost and Outbound cost rows when the metrics carry them", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={jadeResult} scenarioId={1} modelId="two-echelon-jade-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-value-inbound-cost")).toHaveTextContent("100,000,000");
    expect(screen.getByTestId("cost-summary-value-outbound-cost")).toHaveTextContent("154,060,828");
  });

  it("places Inbound/Outbound cost rows between Objective and Weighted avg. distance", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={jadeResult} scenarioId={1} modelId="two-echelon-jade-us" /></ExportProvider></UnitProvider>);
    // ch4-fixes item 3 — single-scenario now renders the same <table> shell
    // compare mode uses, so the metric labels are the first <td> of each row
    // rather than a <dt>. The ROW ORDER contract this test exists to pin is
    // unchanged.
    // ch9-tc-9 (point 12) — the four solved-at transportation rows now
    // always append for modelId === "two-echelon-jade-us" (gated on modelId,
    // not metric presence), so this fixture's legacy (no transportRates)
    // envelope still grows the row set by four, labelled fallback rows.
    const list = screen.getByTestId("cost-summary-list");
    const labels = [...list.querySelectorAll("tbody tr")].map(tr => tr.querySelector("td")?.textContent);
    expect(labels).toEqual([
      "Objective", "Inbound cost", "Outbound cost", "Weighted avg. distance", "Runtime", "Quality", "Solver",
      "Inbound rate ($/ton-mi)", "Inbound min ($/ton)", "Outbound rate ($/ton-mi)", "Outbound min ($/ton)",
    ]);
  });

  it("does not show Inbound/Outbound cost rows for a model whose envelope omits them (no regression)", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={result} scenarioId={1} modelId="p-median-us" /></ExportProvider></UnitProvider>);
    expect(screen.queryByTestId("cost-summary-value-inbound-cost")).not.toBeInTheDocument();
    expect(screen.queryByTestId("cost-summary-value-outbound-cost")).not.toBeInTheDocument();
  });
});

describe("CostSummaryTab — R6+R8 multi-scenario compare", () => {
  const s1 = scenario({
    id: 1, name: "Baseline", modelId: "p-median-us",
    result: { ...result, objective: 100, metrics: { weightedAvgDistance: 300, bandCoverage: [{ band: 200, percent: 40 }, { band: 400, percent: 80 }], utilizationByNode: [{ warehouseId: "WH1", city: "A", utilization: 50 }, { warehouseId: "WH2", city: "B", utilization: 90 }] }, edges: [{ fromId: "WH1", toId: "C1", flow: 1, distance: 100 }, { fromId: "WH2", toId: "C2", flow: 1, distance: 100 }] },
  });
  const s2 = scenario({
    id: 2, name: "Alt P", modelId: "p-median-us",
    result: { ...result, objective: 120, metrics: { weightedAvgDistance: 250, bandCoverage: [{ band: 200, percent: 60 }, { band: 400, percent: 90 }], utilizationByNode: [{ warehouseId: "WH1", city: "A", utilization: 70 }] }, edges: [{ fromId: "WH1", toId: "C1", flow: 1, distance: 100 }] },
  });
  const unsolved = scenario({ id: 3, name: "Unsolved", modelId: "p-median-us", result: null });
  const stale = scenario({ id: 4, name: "Stale", modelId: "p-median-us", result: { ...result }, stale: true });
  const otherModel = scenario({ id: 5, name: "Other model scenario", modelId: "transport-coal", result: { ...result } });

  it("only enables solved + non-stale scenarios for compare, others show a solve-first hint", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={s1.result} scenarioId={1} modelId="p-median-us" scenarios={[s1, s2, unsolved, stale]} /></ExportProvider></UnitProvider>);
    expect(compareToggle("cost-summary-compare-toggle-3").querySelector("input")).toBeDisabled();
    expect(screen.getByTestId("cost-summary-compare-hint-3")).toHaveTextContent("(solve first)");
    expect(compareToggle("cost-summary-compare-toggle-4").querySelector("input")).toBeDisabled();
    expect(screen.getByTestId("cost-summary-compare-hint-4")).toHaveTextContent("(solve first)");
    expect(compareToggle("cost-summary-compare-toggle-2").querySelector("input")).not.toBeDisabled();
  });

  it("cross-model selection is impossible — scenarios from another model never appear as toggles", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={s1.result} scenarioId={1} modelId="p-median-us" scenarios={[s1, s2, otherModel]} /></ExportProvider></UnitProvider>);
    fireEvent.click(screen.getByTestId("button-toggle-compare"));
    expect(screen.queryByTestId("cost-summary-compare-toggle-5")).not.toBeInTheDocument();
  });

  it("selecting 2 scenarios shows scalar rows (objective/distance/runtime/quality) per column", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={s1.result} scenarioId={1} modelId="p-median-us" scenarios={[s1, s2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("cost-summary-compare-toggle-2").querySelector("input")!);
    expect(screen.getByTestId("cost-summary-compare-table")).toBeInTheDocument();
    expect(screen.getByTestId("cost-summary-compare-objective-1")).toHaveTextContent("100");
    expect(screen.getByTestId("cost-summary-compare-objective-2")).toHaveTextContent("120");
    expect(screen.getByTestId("cost-summary-compare-distance-1")).toHaveTextContent("300");
    expect(screen.getByTestId("cost-summary-compare-distance-2")).toHaveTextContent("250");
    expect(screen.getByTestId("cost-summary-compare-runtime-1")).toHaveTextContent("0.45s");
    expect(screen.getByTestId("cost-summary-compare-quality-2")).toHaveTextContent("Proven optimal");
  });

  it("shows the unit in the weighted-distance row heading, not hardcoded", () => {
    // Every real model is "mi" post-B2-T1, so to prove the heading reflects
    // the model's REPORTED distanceUnit (not a hardcoded "mi"), override the
    // mock with a synthetic "km" model for this test, then restore the
    // default (no afterEach resets this shared mock).
    const defaultImpl = mockUseListModels.getMockImplementation();
    mockUseListModels.mockReturnValue({
      data: [{ id: "two-echelon-gold-au", distanceUnit: "km", capabilities: { supportsP: false, supportsFacilityStatus: false } }],
    });
    try {
      const twoEchelonS1 = withModel(s1, "two-echelon-gold-au");
      const twoEchelonS2 = withModel(s2, "two-echelon-gold-au");
      render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={twoEchelonS1.result} scenarioId={1} modelId="two-echelon-gold-au" scenarios={[twoEchelonS1, twoEchelonS2]} /></ExportProvider></UnitProvider>);
      fireEvent.click(compareToggle("cost-summary-compare-toggle-2").querySelector("input")!);
      expect(screen.getByText("Weighted avg. distance (km)")).toBeInTheDocument();
    } finally {
      mockUseListModels.mockReset();
      if (defaultImpl) mockUseListModels.mockImplementation(defaultImpl);
    }
  });

  it("no aggregate-utilization cell is rendered in compare mode (removed, T3)", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={s1.result} scenarioId={1} modelId="p-median-us" scenarios={[s1, s2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("cost-summary-compare-toggle-2").querySelector("input")!);
    expect(screen.queryByTestId("cost-summary-compare-utilization-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("cost-summary-compare-utilization-2")).not.toBeInTheDocument();
    expect(screen.queryByText("Aggregate utilization")).not.toBeInTheDocument();
  });

  // ── T5 (B5) — open-facility set by city ──────────────────────────────

  it("the city-list row appears immediately after Weighted avg. distance, and the old count row is gone (not duplicated)", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={s1.result} scenarioId={1} modelId="p-median-us" scenarios={[s1, s2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("cost-summary-compare-toggle-2").querySelector("input")!);
    const table = screen.getByTestId("cost-summary-compare-table");
    const rowLabels = [...table.querySelectorAll("tbody tr")].map(tr => tr.querySelector("td")?.textContent);
    const distanceIdx = rowLabels.findIndex(l => l?.startsWith("Weighted avg. distance"));
    const facilitiesIdx = rowLabels.findIndex(l => l === "Open facilities");
    expect(distanceIdx).toBeGreaterThanOrEqual(0);
    expect(facilitiesIdx).toBe(distanceIdx + 1);
    // Old count-row testid must be gone entirely (replaced, not duplicated).
    expect(screen.queryByTestId("cost-summary-compare-open-facilities-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-1")).toBeInTheDocument();
  });

  it("resolves base facility ids to their dataset city names, hyphen-separated from state (T3)", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={s1.result} scenarioId={1} modelId="p-median-us" scenarios={[s1, s2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("cost-summary-compare-toggle-2").querySelector("input")!);
    // s1 opens WH1 (Chicago - IL) + WH2 (Dallas - TX); s2 opens WH1 only.
    expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-1")).toHaveTextContent("Chicago - IL");
    expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-1")).toHaveTextContent("Dallas - TX");
    expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-2")).toHaveTextContent("Chicago - IL");
    expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-2")).not.toHaveTextContent("Dallas - TX");
  });

  it("gates the city-list row independently on supportsFacilityStatus, not supportsP (absent for transport-coal)", () => {
    const t1 = withModel(s1, "transport-coal");
    const t2 = withModel(s2, "transport-coal");
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={t1.result} scenarioId={1} modelId="transport-coal" scenarios={[t1, t2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("cost-summary-compare-toggle-2").querySelector("input")!);
    expect(screen.queryByTestId("cost-summary-compare-open-facilities-cities-1")).not.toBeInTheDocument();
  });

  it("resolves an added p-median warehouse's city from that column's own inputs.addedWarehouses", () => {
    const added = scenario({
      id: 20, name: "Added WH", modelId: "p-median-us",
      inputs: { addedWarehouses: [{ id: "aw-1", city: "Newtown", state: "PA", lat: 0, lng: 0, status: "active", displayCode: "AW1" }] },
      result: { ...result, edges: [{ fromId: "aw-1", toId: "C9", flow: 1, distance: 10 }] },
    });
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={added.result} scenarioId={20} modelId="p-median-us" scenarios={[added, s2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("cost-summary-compare-toggle-2").querySelector("input")!);
    expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-20")).toHaveTextContent("Newtown - PA");
  });

  it("falls back to the raw facility id when it can't be resolved against either the base dataset or added inputs", () => {
    const unknownFacility = scenario({
      id: 40, name: "Unknown facility", modelId: "p-median-us",
      result: { ...result, edges: [{ fromId: "WH-GHOST", toId: "C1", flow: 1, distance: 5 }] },
    });
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={unknownFacility.result} scenarioId={40} modelId="p-median-us" scenarios={[unknownFacility, s2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("cost-summary-compare-toggle-2").querySelector("input")!);
    expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-40")).toHaveTextContent("WH-GHOST");
  });

  it("falls back to the raw facility id before the dataset has resolved (e.g. p-median-brazil, not mocked here)", () => {
    // mockUseGetDataset only has fixture rows for p-median-us/two-echelon;
    // p-median-brazil resolves to `{data: undefined}`, standing in for
    // "dataset not loaded yet" — the row must still render ids, never blank.
    const brazilS1 = withModel(s1, "p-median-brazil");
    const brazilS2 = withModel(s2, "p-median-brazil");
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={brazilS1.result} scenarioId={1} modelId="p-median-brazil" scenarios={[brazilS1, brazilS2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("cost-summary-compare-toggle-2").querySelector("input")!);
    expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-1")).toHaveTextContent("WH1");
  });

  describe("two-echelon-gold-au", () => {
    const g1 = scenario({
      id: 10, name: "Gold A", modelId: "two-echelon-gold-au",
      result: {
        ...result,
        objective: 500,
        metrics: { weightedAvgDistance: 400 },
        edges: [
          { fromId: "MINE1", toId: "REF1", flow: 1, distance: 50, leg: "mine_to_refinery" as const },
          { fromId: "REF1", toId: "C1", flow: 1, distance: 100, leg: "refinery_to_customer" as const },
        ],
      },
    });
    const g2 = scenario({
      id: 11, name: "Gold B", modelId: "two-echelon-gold-au",
      result: {
        ...result,
        objective: 520,
        metrics: { weightedAvgDistance: 420 },
        edges: [
          { fromId: "MINE1", toId: "REF1", flow: 1, distance: 50, leg: "mine_to_refinery" as const },
          { fromId: "REF1", toId: "C2", flow: 1, distance: 90, leg: "refinery_to_customer" as const },
        ],
      },
    });

    it("gets exactly one city-list row (fixed mine excluded) and no aggregate-utilization row", () => {
      render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={g1.result} scenarioId={10} modelId="two-echelon-gold-au" scenarios={[g1, g2]} /></ExportProvider></UnitProvider>);
      fireEvent.click(compareToggle("cost-summary-compare-toggle-11").querySelector("input")!);
      expect(screen.queryAllByText("Open facilities")).toHaveLength(1);
      expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-10")).toHaveTextContent("Daggar Hills - QLD");
      expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-10")).not.toHaveTextContent("Kalgoorlie");
      expect(screen.queryByTestId("cost-summary-compare-utilization-10")).not.toBeInTheDocument();
    });

    it("resolves an added refinery's city from that column's own inputs.addedRefineries", () => {
      const addedRef = scenario({
        id: 30, name: "Added Refinery", modelId: "two-echelon-gold-au",
        inputs: { addedRefineries: [{ id: "aw-2", city: "Toowoomba", state: "QLD", lat: 0, lng: 0, status: "active", displayCode: "AR1" }] },
        result: {
          ...result,
          edges: [
            { fromId: "MINE1", toId: "aw-2", flow: 1, distance: 20, leg: "mine_to_refinery" as const },
            { fromId: "aw-2", toId: "C1", flow: 1, distance: 30, leg: "refinery_to_customer" as const },
          ],
        },
      });
      render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={addedRef.result} scenarioId={30} modelId="two-echelon-gold-au" scenarios={[addedRef, g2]} /></ExportProvider></UnitProvider>);
      fireEvent.click(compareToggle("cost-summary-compare-toggle-11").querySelector("input")!);
      expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-30")).toHaveTextContent("Toowoomba - QLD");
    });
  });

  // Task 7 (§14, ch5-edit-7) — the CostSummaryTab.tsx "Open facilities" row
  // (:492) is gated ENTIRELY on `capabilities.supportsFacilityStatus`, which
  // is now `true` for this model — §14 supersedes §6.1/§7.6's "locked false"
  // framing (verified against solvers/delivery-teaching-us/manifest.json,
  // which declares `supportsFacilityStatus: true`). CostSummaryTab.tsx needed
  // no code change: the row simply starts rendering itself once the
  // capability flips. No `locationById` prop is passed here (delivery has no
  // JADE-style identity map), so the row falls through to
  // `openFacilityCityList`, which resolves ids against `dataset.warehouses` —
  // undefined for delivery-teaching-us in this file's `mockUseGetDataset`
  // (only p-median-us/two-echelon-gold-au are populated) — so it falls back
  // further to the raw edge `fromId`s, sorted.
  describe("delivery-teaching-us", () => {
    const d1 = scenario({
      id: 60, name: "Delivery A", modelId: "delivery-teaching-us",
      result: {
        ...result,
        metrics: { weightedAvgDistance: 422.5511 },
        edges: [
          { fromId: "W1", toId: "C1", flow: 1, distance: 10 },
          { fromId: "W2", toId: "C2", flow: 1, distance: 20 },
        ],
      },
    });
    const d2 = scenario({
      id: 61, name: "Delivery B", modelId: "delivery-teaching-us",
      result: { ...result, metrics: { weightedAvgDistance: 500 }, edges: [{ fromId: "W60", toId: "C3", flow: 1, distance: 30 }] },
    });

    it("the Open facilities row is present in compare mode (supportsFacilityStatus: true)", () => {
      render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={d1.result} scenarioId={60} modelId="delivery-teaching-us" scenarios={[d1, d2]} /></ExportProvider></UnitProvider>);
      fireEvent.click(compareToggle("cost-summary-compare-toggle-61").querySelector("input")!);
      expect(screen.getAllByText("Open facilities")).toHaveLength(1);
      expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-60")).toHaveTextContent("W1, W2");
      expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-61")).toHaveTextContent("W60");
    });
  });

  // jade-T14 — Chapter 9 JADE's open-facility set uses the authoritative
  // metrics.openFacilityIds (incl. a zero-flow open warehouse), not edges.
  describe("two-echelon-jade-us", () => {
    const j1 = scenario({
      id: 50, name: "JADE A", modelId: "two-echelon-jade-us",
      result: {
        ...result,
        objective: 254060828.6157,
        metrics: { weightedAvgDistance: 500, openFacilityIds: ["wh-11", "wh-14"] },
        edges: [
          { fromId: "plant-1", toId: "wh-11", flow: 900, distance: 200, leg: "plant_to_warehouse" as const, productId: "product-1" },
          { fromId: "wh-11", toId: "customer-1", flow: 900, distance: 42.1, leg: "warehouse_to_customer" as const },
          // wh-14 is open (in metrics.openFacilityIds) but has zero outbound
          // edges — it must still appear in the city list.
        ],
      },
    });
    const j2 = scenario({
      id: 51, name: "JADE B", modelId: "two-echelon-jade-us",
      result: { ...result, objective: 260000000, metrics: { weightedAvgDistance: 520, openFacilityIds: ["wh-11"] }, edges: [] },
    });

    // ch4-fixes item 3 — the inbound/outbound split now also renders in
    // COMPARE mode (it was single-scenario-only). Gated on metric PRESENCE
    // across the selection, never on modelId.
    it("shows Inbound/Outbound cost rows in compare mode when the metrics carry them", () => {
      const a = scenario({
        id: 70, name: "JADE cost A", modelId: "two-echelon-jade-us",
        result: { ...result, metrics: { weightedAvgDistance: 500, inboundCost: 100000000, outboundCost: 154060828 }, edges: [] },
      });
      const b = scenario({
        id: 71, name: "JADE cost B", modelId: "two-echelon-jade-us",
        result: { ...result, metrics: { weightedAvgDistance: 520, inboundCost: 99000000, outboundCost: 150000000 }, edges: [] },
      });
      render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={a.result} scenarioId={70} modelId="two-echelon-jade-us" scenarios={[a, b]} /></ExportProvider></UnitProvider>);
      fireEvent.click(compareToggle("cost-summary-compare-toggle-71").querySelector("input")!);
      expect(screen.getByTestId("cost-summary-compare-inbound-70")).toHaveTextContent("100,000,000");
      expect(screen.getByTestId("cost-summary-compare-outbound-70")).toHaveTextContent("154,060,828");
      expect(screen.getByTestId("cost-summary-compare-inbound-71")).toHaveTextContent("99,000,000");
      expect(screen.getByTestId("cost-summary-compare-outbound-71")).toHaveTextContent("150,000,000");
    });

    // A selected scenario missing the metric while a sibling has it renders
    // "—" rather than dropping the whole row for everyone.
    it("renders a placeholder for a compare column whose envelope omits the cost split", () => {
      const withCost = scenario({
        id: 72, name: "with cost", modelId: "two-echelon-jade-us",
        result: { ...result, metrics: { weightedAvgDistance: 500, inboundCost: 100000000, outboundCost: 154060828 }, edges: [] },
      });
      const withoutCost = scenario({
        id: 73, name: "without cost", modelId: "two-echelon-jade-us",
        result: { ...result, metrics: { weightedAvgDistance: 520 }, edges: [] },
      });
      render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={withCost.result} scenarioId={72} modelId="two-echelon-jade-us" scenarios={[withCost, withoutCost]} /></ExportProvider></UnitProvider>);
      fireEvent.click(compareToggle("cost-summary-compare-toggle-73").querySelector("input")!);
      expect(screen.getByTestId("cost-summary-compare-inbound-72")).toHaveTextContent("100,000,000");
      expect(screen.getByTestId("cost-summary-compare-inbound-73")).toHaveTextContent("—");
    });

    it("uses metrics.openFacilityIds (not derived edges), including a zero-flow open warehouse, and excludes the plant", () => {
      render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={j1.result} scenarioId={50} modelId="two-echelon-jade-us" scenarios={[j1, j2]} /></ExportProvider></UnitProvider>);
      fireEvent.click(compareToggle("cost-summary-compare-toggle-51").querySelector("input")!);
      const cities = screen.getByTestId("cost-summary-compare-open-facilities-cities-50");
      expect(cities).not.toHaveTextContent("plant-1");
      // Dataset not mocked for this modelId -> falls back to raw ids (still
      // proves both wh-11 AND the zero-flow wh-14 are present).
      expect(cities).toHaveTextContent("wh-11");
      expect(cities).toHaveTextContent("wh-14");
    });

    // T11 (workspace-fixups-2, item 2, "CostSummary compare is per-scenario"
    // — Codex round-3 P1, CRITICAL). `locationById`'s mere PRESENCE still
    // selects the identity-chip layout (JADE-only, per Workspace.tsx's own
    // gate) but its VALUES are no longer read — a real bug the old
    // single-active-map design had: two compare columns can share an
    // added-facility canonical id while storing DIFFERENT locations/display
    // codes, and looking every column up through one shared map would show
    // one column's data in another column's cell.
    it("resolves the identity-chip layout's values from each column's OWN dataset/inputs, not from locationById's own values", () => {
      render(
        <UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab
          result={j1.result}
          scenarioId={50}
          modelId="two-echelon-jade-us"
          scenarios={[j1, j2]}
          // Deliberately WRONG values — if the component still read this
          // map's contents, the assertions below would see these instead.
          locationById={{ "wh-11": { city: "WRONG-FROM-PROP", state: "XX" }, "wh-14": { city: "ALSO-WRONG", state: "XX" } }}
        /></ExportProvider></UnitProvider>,
      );
      fireEvent.click(compareToggle("cost-summary-compare-toggle-51").querySelector("input")!);
      const cities = screen.getByTestId("cost-summary-compare-open-facilities-cities-50");
      // No dataset mocked for two-echelon-jade-us and j1's `inputs` carries
      // no `addedWarehouses` for wh-11/wh-14 — the per-scenario identity has
      // no entry for either, so both fall back to their raw ids, proving the
      // WRONG values from the `locationById` prop were never used.
      expect(cities).not.toHaveTextContent("WRONG-FROM-PROP");
      expect(cities).not.toHaveTextContent("ALSO-WRONG");
      expect(cities).toHaveTextContent("wh-11");
      expect(cities).toHaveTextContent("wh-14");
    });

    // The literal T11 DoD test: two compare columns sharing an
    // added-facility CANONICAL id, each storing a DIFFERENT location/display
    // code on that id (e.g. cloned scenarios later edited independently) —
    // each column must show its OWN city/state/displayId, never the other
    // column's.
    it("two compare columns sharing an added-facility id show EACH column's own city/state/displayId", () => {
      const jadeA = scenario({
        id: 70, name: "JADE Added A", modelId: "two-echelon-jade-us",
        inputs: { addedWarehouses: [{ id: "aw-shared", city: "Allentown", state: "PA", displayCode: "WH-A", status: "active" }] },
        result: { ...result, metrics: { weightedAvgDistance: 500, openFacilityIds: ["aw-shared"] }, edges: [] },
      });
      const jadeB = scenario({
        id: 71, name: "JADE Added B", modelId: "two-echelon-jade-us",
        inputs: { addedWarehouses: [{ id: "aw-shared", city: "Denver", state: "CO", displayCode: "WH-B", status: "active" }] },
        result: { ...result, metrics: { weightedAvgDistance: 520, openFacilityIds: ["aw-shared"] }, edges: [] },
      });
      render(
        <UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab
          result={jadeA.result}
          scenarioId={70}
          modelId="two-echelon-jade-us"
          scenarios={[jadeA, jadeB]}
          locationById={{}}
        /></ExportProvider></UnitProvider>,
      );
      fireEvent.click(compareToggle("cost-summary-compare-toggle-71").querySelector("input")!);
      const colA = screen.getByTestId("cost-summary-compare-open-facilities-cities-70");
      const colB = screen.getByTestId("cost-summary-compare-open-facilities-cities-71");
      expect(colA).toHaveTextContent("Allentown, PA");
      expect(colA).toHaveTextContent("WH-A");
      expect(colA).not.toHaveTextContent("Denver");
      expect(colB).toHaveTextContent("Denver, CO");
      expect(colB).toHaveTextContent("WH-B");
      expect(colB).not.toHaveTextContent("Allentown");
    });

    it("falls back to the pre-existing city-resolution rendering when locationById is absent (other-model default, no regression)", () => {
      render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={j1.result} scenarioId={50} modelId="two-echelon-jade-us" scenarios={[j1, j2]} /></ExportProvider></UnitProvider>);
      fireEvent.click(compareToggle("cost-summary-compare-toggle-51").querySelector("input")!);
      const cities = screen.getByTestId("cost-summary-compare-open-facilities-cities-50");
      expect(cities).toHaveTextContent("wh-11");
      expect(cities).not.toHaveTextContent("Allentown");
    });
  });

  it("shows exclusive per-band coverage rows (plus overflow) when all selected scenarios share identical bands", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={s1.result} scenarioId={1} modelId="p-median-us" scenarios={[s1, s2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("cost-summary-compare-toggle-2").querySelector("input")!);
    // frozen cumulative s1 [200:40,400:80] -> 40/40/20; s2 [200:60,400:90] -> 60/30/10
    expect(screen.getByTestId("cost-summary-compare-band-200-1")).toHaveTextContent("40%");
    expect(screen.getByTestId("cost-summary-compare-band-200-2")).toHaveTextContent("60%");
    expect(screen.getByTestId("cost-summary-compare-band-400-1")).toHaveTextContent("40%");
    expect(screen.getByTestId("cost-summary-compare-band-400-2")).toHaveTextContent("30%");
    expect(screen.getByTestId("cost-summary-compare-band--1-1")).toHaveTextContent("20%");
    expect(screen.getByTestId("cost-summary-compare-band--1-2")).toHaveTextContent("10%");
    const labels = ["200", "400", "-1"].map(b => screen.getByTestId(`cost-summary-compare-band-${b}-1`).closest("tr")!.querySelector("td")!.textContent);
    expect(labels).toEqual(["≤ 200 mi", "200–400 mi", "> 400 mi"]);
    expect(screen.queryByTestId("cost-summary-compare-bands-note")).not.toBeInTheDocument();
  });

  it("shows a per-scenario note instead of band rows when bands differ", () => {
    const s2DifferentBands: Scenario = {
      ...s2,
      result: { ...s2.result!, metrics: { ...s2.result!.metrics, bandCoverage: [{ band: 500, percent: 60 }] } },
    };
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={s1.result} scenarioId={1} modelId="p-median-us" scenarios={[s1, s2DifferentBands]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("cost-summary-compare-toggle-2").querySelector("input")!);
    expect(screen.queryByTestId("cost-summary-compare-band-200-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("cost-summary-compare-bands-note")).toBeInTheDocument();
  });

  it("disables all toggles with a return-to-latest hint while browsing result history", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={s1.result} scenarioId={1} modelId="p-median-us" scenarios={[s1, s2]} isBrowsingHistory /></ExportProvider></UnitProvider>);
    fireEvent.click(screen.getByTestId("button-toggle-compare"));
    expect(screen.getByTestId("cost-summary-history-hint")).toBeInTheDocument();
    expect(compareToggle("cost-summary-compare-toggle-1").querySelector("input")).toBeDisabled();
    expect(compareToggle("cost-summary-compare-toggle-2").querySelector("input")).toBeDisabled();
  });

  it("1 selected renders the normal single-scenario summary, including Download CSV", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={s1.result} scenarioId={1} modelId="p-median-us" scenarios={[s1, s2]} /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-list")).toBeInTheDocument();
    expect(screen.getByTestId("button-download-cost-summary")).toBeInTheDocument();
    expect(screen.queryByTestId("cost-summary-compare-table")).not.toBeInTheDocument();
  });
});

// C4.14 (D14) — Chen mode-aware objective + incompatible-mode compare restriction.
describe("CostSummaryTab — Chen mode-aware objective + compare restriction (C4.14)", () => {
  const coverageResult = {
    status: "optimal" as const, objective: 66.6667, runTimeSec: 0.3, quality: "optimal",
    edges: [], metrics: { weightedAvgDistance: 812.4, bandCoverage: [] },
    details: { objective: "coverage", coveragePct: 66.6667 }, solverUsed: "CBC", infeasibilityReason: null,
  };
  const minDistanceResult = {
    status: "optimal" as const, objective: 131645389, runTimeSec: 0.4, quality: "optimal",
    edges: [], metrics: { weightedAvgDistance: 640.2, bandCoverage: [] },
    details: { objective: "min_distance" }, solverUsed: "CBC", infeasibilityReason: null,
  };
  const coverageA = scenario({ id: 60, name: "Coverage A", modelId: "max-coverage-us", result: coverageResult });
  const coverageB = scenario({ id: 61, name: "Coverage B", modelId: "max-coverage-us", result: { ...coverageResult, objective: 70.0 } });
  const minDist = scenario({ id: 62, name: "Min-Dist", modelId: "max-coverage-us", result: minDistanceResult });

  it("single-scenario: a coverage solve shows a % objective", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={coverageResult} scenarioId={60} modelId="max-coverage-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-value-objective")).toHaveTextContent("66.67 %");
  });

  it("single-scenario: a min-distance solve shows a demand-mi objective", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={minDistanceResult} scenarioId={62} modelId="max-coverage-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-value-objective")).toHaveTextContent("demand-mi");
  });

  // CH4O-10 (decision 10) — this used to assert the min-distance scenario
  // was DISABLED with a "(different objective)" hint (C4.14/D14). Decision
  // 10 reverses that restriction wholesale: a same-mode AND a
  // different-mode scenario are both now selectable from a coverage
  // anchor, and the mode-hint testid no longer exists at all.
  it("with a coverage anchor selected, both a same-mode and a different-mode (min-distance) scenario are selectable (decision 10)", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={coverageA.result} scenarioId={60} modelId="max-coverage-us" scenarios={[coverageA, coverageB, minDist]} /></ExportProvider></UnitProvider>);
    // Same mode (coverage) — selectable, as before.
    expect(compareToggle("cost-summary-compare-toggle-61").querySelector("input")).not.toBeDisabled();
    // Different mode (min_distance) — ALSO selectable now; no mode hint.
    expect(compareToggle("cost-summary-compare-toggle-62").querySelector("input")).not.toBeDisabled();
    expect(screen.queryByTestId("cost-summary-compare-mode-hint-62")).not.toBeInTheDocument();
    expect(screen.queryByTestId("cost-summary-compare-hint-62")).not.toBeInTheDocument();
  });

  it("two SAME-mode coverage scenarios compare together (mode-aware % in each column)", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={coverageA.result} scenarioId={60} modelId="max-coverage-us" scenarios={[coverageA, coverageB, minDist]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("cost-summary-compare-toggle-61").querySelector("input")!);
    expect(screen.getByTestId("cost-summary-compare-table")).toBeInTheDocument();
    expect(screen.getByTestId("cost-summary-compare-objective-60")).toHaveTextContent("66.67 %");
    expect(screen.getByTestId("cost-summary-compare-objective-61")).toHaveTextContent("70.00 %");
  });

  // CH4O-10 (decision 10) — symmetry check from the other anchor direction:
  // this used to assert coverage scenarios were the ones blocked.
  it("with a min-distance anchor, coverage scenarios are also selectable (symmetry, decision 10)", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={minDist.result} scenarioId={62} modelId="max-coverage-us" scenarios={[minDist, coverageA, coverageB]} /></ExportProvider></UnitProvider>);
    expect(compareToggle("cost-summary-compare-toggle-60").querySelector("input")).not.toBeDisabled();
    expect(screen.queryByTestId("cost-summary-compare-mode-hint-60")).not.toBeInTheDocument();
  });

});

// ch9-tc-9 (point 12) — the four rates a JADE result was SOLVED AT, read from
// the stored result envelope's `metrics.transportRates`, NEVER from the
// scenario's live `inputs` (a stale scenario's inputs no longer match what
// the cached result was solved at — sourcing from inputs would lie). Gated on
// `modelId === "two-echelon-jade-us"`, not metric presence, so an all-legacy
// selection still renders a labelled textbook-default fallback instead of
// silently omitting the whole block.
describe("CostSummaryTab — ch9-tc-9 solved-at transportation rates", () => {
  const rates = { icTransCost: 0.09, icMinTrans: 10, obTransCost: 0.12, obMinTrans: 0 };

  function jadeResult(transportRates?: typeof rates) {
    return {
      status: "optimal" as const, objective: 254060828.6157, runTimeSec: 1.2, quality: "Proven optimal",
      solutionStatus: "optimal" as const, terminationReason: "optimality_proven" as const, achievedGap: null,
      edges: [],
      metrics: { weightedAvgDistance: 500, ...(transportRates ? { transportRates } : {}) },
      details: {}, solverUsed: "CBC", infeasibilityReason: null,
    };
  }

  afterEach(() => {
    // Several tests below flip the persisted display-unit preference;
    // vitest's jsdom environment (and this suite's localStorage) is NOT
    // reset between tests in the same file, so a leaked "km" pref would
    // silently break every test after it that assumes the default "mi".
    window.localStorage.removeItem("nos:display-unit-pref");
  });

  it("shows the rates the result was solved at, in the active display unit", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={jadeResult(rates)} scenarioId={1} modelId="two-echelon-jade-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-rate-ic")).toHaveTextContent("0.09");
    expect(screen.getByTestId("cost-summary-min-ob")).toHaveTextContent("0");
  });

  it("converts rates reciprocally in km mode and leaves minimum charges alone", () => {
    window.localStorage.setItem("nos:display-unit-pref", "km");
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={jadeResult({ ...rates, icTransCost: 0.07 })} scenarioId={1} modelId="two-echelon-jade-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-rate-ic")).toHaveTextContent("0.0435");
    expect(screen.getByTestId("cost-summary-rate-ic")).not.toHaveTextContent("0.1127");
    expect(screen.getByTestId("cost-summary-min-ic")).toHaveTextContent("10");
  });

  it("falls back to the textbook values, labelled, for a legacy JADE result", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={jadeResult(/* no transportRates */)} scenarioId={1} modelId="two-echelon-jade-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-rate-ic")).toHaveTextContent("0.07");
    expect(screen.getByTestId("cost-summary-rate-ic")).toHaveTextContent("textbook default");
  });

  it("renders no rate rows at all for a non-JADE model", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={result} scenarioId={1} modelId="p-median-us" /></ExportProvider></UnitProvider>);
    expect(screen.queryByTestId("cost-summary-rate-ic")).not.toBeInTheDocument();
  });

  it("gives each Compare column its OWN result's rates", () => {
    const c1 = scenario({ id: 1, name: "C1", modelId: "two-echelon-jade-us", result: jadeResult({ ...rates, icTransCost: 0.07 }) });
    const c2 = scenario({ id: 2, name: "C2", modelId: "two-echelon-jade-us", result: jadeResult({ ...rates, icTransCost: 0.09 }) });
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={c1.result} scenarioId={1} modelId="two-echelon-jade-us" scenarios={[c1, c2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("cost-summary-compare-toggle-2").querySelector("input")!);
    expect(screen.getByTestId("cost-summary-compare-rate-ic-1")).toHaveTextContent("0.07");
    expect(screen.getByTestId("cost-summary-compare-rate-ic-2")).toHaveTextContent("0.09");
  });

  it("shows a Compare delta caused only by minimum charges", () => {
    const c1 = scenario({ id: 1, name: "C1", modelId: "two-echelon-jade-us", result: jadeResult({ ...rates, icMinTrans: 10, obMinTrans: 10 }) });
    const c2 = scenario({ id: 2, name: "C2", modelId: "two-echelon-jade-us", result: jadeResult({ ...rates, icMinTrans: 25, obMinTrans: 0 }) });
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={c1.result} scenarioId={1} modelId="two-echelon-jade-us" scenarios={[c1, c2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("cost-summary-compare-toggle-2").querySelector("input")!);
    expect(screen.getByTestId("cost-summary-compare-min-ic-1")).toHaveTextContent("10");
    expect(screen.getByTestId("cost-summary-compare-min-ic-2")).toHaveTextContent("25");
    expect(screen.getByTestId("cost-summary-compare-min-ob-1")).toHaveTextContent("10");
    expect(screen.getByTestId("cost-summary-compare-min-ob-2")).toHaveTextContent("0");
  });

  it("labels a legacy column's fallback instead of showing a bare dash", () => {
    const c1 = scenario({ id: 1, name: "C1", modelId: "two-echelon-jade-us", result: jadeResult(/* legacy */) });
    const c2 = scenario({ id: 2, name: "C2", modelId: "two-echelon-jade-us", result: jadeResult({ ...rates, icTransCost: 0.09 }) });
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={c1.result} scenarioId={1} modelId="two-echelon-jade-us" scenarios={[c1, c2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("cost-summary-compare-toggle-2").querySelector("input")!);
    expect(screen.getByTestId("cost-summary-compare-rate-ic-1")).toHaveTextContent("textbook default");
    expect(screen.getByTestId("cost-summary-compare-min-ic-1")).toHaveTextContent("textbook default");
    expect(screen.getByTestId("cost-summary-compare-min-ob-1")).toHaveTextContent("textbook default");
    expect(screen.getByTestId("cost-summary-compare-rate-ic-2")).toHaveTextContent("0.09");
  });

  it("shows the rows for an all-legacy JADE selection (modelId gating, not presence gating)", () => {
    const c1 = scenario({ id: 1, name: "C1", modelId: "two-echelon-jade-us", result: jadeResult(/* legacy */) });
    const c2 = scenario({ id: 2, name: "C2", modelId: "two-echelon-jade-us", result: jadeResult(/* legacy */) });
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={c1.result} scenarioId={1} modelId="two-echelon-jade-us" scenarios={[c1, c2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("cost-summary-compare-toggle-2").querySelector("input")!);
    expect(screen.getByTestId("cost-summary-compare-rate-ic-1")).toBeInTheDocument();
    expect(screen.getByTestId("cost-summary-compare-min-ic-1")).toBeInTheDocument();
  });

  it("does not invent a rate unit while the canonical manifest unit is unresolved", () => {
    // GET /api/models hasn't resolved (or has no entry for this modelId) —
    // the JADE row set still renders (gated on modelId, not on the manifest
    // entry), but the rate value falls back to the shared "—" placeholder and
    // the unit suffix is omitted rather than guessed.
    const defaultImpl = mockUseListModels.getMockImplementation();
    mockUseListModels.mockReturnValue({ data: [] });
    try {
      render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={jadeResult(rates)} scenarioId={1} modelId="two-echelon-jade-us" /></ExportProvider></UnitProvider>);
      expect(screen.queryByText(/\$\/ton-mi|\$\/ton-km/)).not.toBeInTheDocument();
      expect(screen.getByTestId("cost-summary-rate-ic")).toHaveTextContent("—");
    } finally {
      mockUseListModels.mockReset();
      if (defaultImpl) mockUseListModels.mockImplementation(defaultImpl);
    }
  });
});

// CH4OS (spec §6.2/§6.3) — infeasible max-coverage results never show a fake 0;
// Model 1's max coverable demand is shown whenever the envelope carries it.
describe("Solution Summary — CH4OS sequential results", () => {
  const model1 = { openWarehouseIds: ["DAL", "LA", "PIT"], coveredDemand: 54946145, coveragePct: 70.42, weightedAvgDistance: 394.6, optimal: true };
  const infeasibleResult = {
    ...optimalResult,
    status: "infeasible" as const, solutionStatus: "infeasible" as const, terminationReason: "infeasible" as const,
    objective: 0, edges: [],
    metrics: { weightedAvgDistance: 0, bandCoverage: [], utilizationByNode: [] },
    details: { openWarehouseIds: [], assignments: [], objective: "min_distance", coverageFloorDemand: 500100100, maxCoverableDemand: 54946145, model1 },
  } as unknown as SolveResult;
  const sequentialResult = {
    ...optimalResult,
    objective: 30269639699,
    metrics: { ...optimalResult.metrics, weightedAvgDistance: 387.9 },
    details: { objective: "min_distance", coveragePct: 70.42, coveredDemand: 54946145, highServiceDistMi: 450, maxCoverableDemand: 54946145, model1 },
  } as unknown as SolveResult;

  it("an infeasible max-coverage result renders No incumbent / — and never a 0", () => {
    renderTab({ result: infeasibleResult, modelId: "max-coverage-us" });
    expect(screen.getByTestId("cost-summary-value-objective")).toHaveTextContent("No incumbent");
    expect(screen.getByTestId("cost-summary-coverage-pct")).toHaveTextContent("—");
    expect(screen.getByTestId("cost-summary-covered-demand")).toHaveTextContent("—");
    expect(screen.getByTestId("cost-summary-value-avg-distance-to-customers")).toHaveTextContent("—");
    for (const id of ["cost-summary-value-objective", "cost-summary-coverage-pct", "cost-summary-covered-demand", "cost-summary-value-avg-distance-to-customers"]) {
      expect(screen.getByTestId(id).textContent).not.toMatch(/^0(\.0+)?( |$)/);
    }
  });

  it("still shows Model 1's max coverable demand and the alert on an infeasible result", () => {
    renderTab({ result: infeasibleResult, modelId: "max-coverage-us" });
    expect(screen.getByTestId("cost-summary-max-coverable-demand")).toHaveTextContent("54,946,145");
    expect(screen.getByText("Max coverable demand (Model 1)")).toBeInTheDocument();
    expect(screen.getByTestId("floor-exceeds-max-alert")).toHaveTextContent("avg distance 394.6 mi");
  });

  it("a sequential optimal result keeps every coverage row and adds the max-coverable row", () => {
    renderTab({ result: sequentialResult, modelId: "max-coverage-us" });
    expect(screen.getByTestId("cost-summary-coverage-pct")).toHaveTextContent("70.42 %");
    expect(screen.getByTestId("cost-summary-max-coverable-demand")).toHaveTextContent("54,946,145");
    expect(screen.queryByTestId("floor-exceeds-max-alert")).not.toBeInTheDocument();
  });

  it("labels it 'Best coverable demand found' when Model 1 was not proven optimal", () => {
    const notProven = { ...sequentialResult, details: { ...(sequentialResult.details as object), model1: { ...model1, optimal: false } } } as unknown as SolveResult;
    renderTab({ result: notProven, modelId: "max-coverage-us" });
    expect(screen.getByText("Best coverable demand found (Model 1)")).toBeInTheDocument();
    expect(screen.queryByText("Max coverable demand (Model 1)")).not.toBeInTheDocument();
  });

  it("Compare: the infeasible column reads No incumbent / —; the max-coverable column is blank where absent", () => {
    const infeasibleScenario = scenario({ id: 70, name: "Too high", modelId: "max-coverage-us", result: infeasibleResult });
    const plainScenario = scenario({
      id: 71, name: "Model 1", modelId: "max-coverage-us",
      result: { ...optimalResult, details: { objective: "coverage", coveragePct: 70.42, coveredDemand: 54946145, highServiceDistMi: 450 } } as unknown as SolveResult,
    });
    renderTab({ scenarios: [infeasibleScenario, plainScenario], modelId: "max-coverage-us" });
    fireEvent.click(compareToggle(`cost-summary-compare-toggle-${plainScenario.id}`).querySelector("input")!);
    expect(screen.getByTestId(`cost-summary-compare-objective-${infeasibleScenario.id}`)).toHaveTextContent("No incumbent");
    expect(screen.getByTestId(`cost-summary-compare-distance-${infeasibleScenario.id}`)).toHaveTextContent("—");
    expect(screen.getByTestId(`cost-summary-compare-coverage-pct-${infeasibleScenario.id}`)).toHaveTextContent("—");
    expect(screen.getByTestId(`cost-summary-compare-max-coverable-demand-${infeasibleScenario.id}`)).toHaveTextContent("54,946,145");
    expect(screen.getByTestId(`cost-summary-compare-max-coverable-demand-${plainScenario.id}`)).toHaveTextContent("");
    expect(screen.getByTestId(`cost-summary-compare-max-coverable-demand-${plainScenario.id}`).textContent).toBe("");
  });

  it("Compare: a not-proven Model 1 max is marked 'best found', never presented as the maximum (spec §5)", () => {
    const notProven = { ...sequentialResult, details: { ...(sequentialResult.details as object), model1: { ...model1, optimal: false } } } as unknown as SolveResult;
    const provenScenario = scenario({ id: 72, name: "Proven", modelId: "max-coverage-us", result: sequentialResult });
    const notProvenScenario = scenario({ id: 73, name: "Not proven", modelId: "max-coverage-us", result: notProven });
    renderTab({ scenarios: [provenScenario, notProvenScenario], modelId: "max-coverage-us" });
    fireEvent.click(compareToggle(`cost-summary-compare-toggle-${notProvenScenario.id}`).querySelector("input")!);
    expect(screen.getByTestId(`cost-summary-compare-max-coverable-demand-${notProvenScenario.id}`).textContent).toBe("54,946,145 (best found)");
    expect(screen.getByTestId(`cost-summary-compare-max-coverable-demand-${provenScenario.id}`).textContent).toBe("54,946,145");
  });

  it("leaves a non-Chapter-4 infeasible result's rendering untouched (spec §11)", () => {
    renderTab({ result: { ...infeasibleResult, details: {} } as unknown as SolveResult, modelId: "p-median-us" });
    expect(screen.getByTestId("cost-summary-value-objective")).not.toHaveTextContent("No incumbent");
  });
});

// SCU-1.3 (spec B1.3) — Solution Summary bar: no titles; a primary-green
// "Compare Scenario" button toggles the (hidden by default) picker; Download
// CSV sits right in both modes; compare mode downloads the comparison table,
// built from the same row model the table renders.
describe("Solution Summary bar (SCU-1.3)", () => {
  const s1 = scenario({
    id: 1, name: "Baseline", modelId: "p-median-us",
    result: { ...result, objective: 100, metrics: { weightedAvgDistance: 300, bandCoverage: [{ band: 200, percent: 40 }, { band: 400, percent: 80 }] }, edges: [{ fromId: "WH1", toId: "C1", flow: 1, distance: 100 }, { fromId: "WH2", toId: "C2", flow: 1, distance: 100 }] },
  });
  const s2 = scenario({
    id: 2, name: "Alt P", modelId: "p-median-us",
    result: { ...result, objective: 120, metrics: { weightedAvgDistance: 250, bandCoverage: [{ band: 200, percent: 60 }, { band: 400, percent: 90 }] }, edges: [{ fromId: "WH1", toId: "C1", flow: 1, distance: 100 }] },
  });

  function enterCompare() {
    fireEvent.click(screen.getByTestId("button-toggle-compare"));
    fireEvent.click(screen.getByTestId("cost-summary-compare-toggle-2").querySelector("input")!);
    expect(screen.getByTestId("cost-summary-compare-table")).toBeInTheDocument();
  }

  it("renders no 'Solution Summary' title in either mode", () => {
    renderTab({ scenarios: [s1, s2], modelId: "p-median-us" });
    expect(screen.queryByText(/Solution Summary/)).not.toBeInTheDocument();
    enterCompare();
    expect(screen.queryByText(/Solution Summary/)).not.toBeInTheDocument();
  });

  it("hides the picker by default; the outline Compare Scenario button shows and hides it", () => {
    renderTab({ scenarios: [s1, s2], modelId: "p-median-us" });
    const toggle = screen.getByTestId("button-toggle-compare");
    expect(toggle).toHaveTextContent("Compare Scenario");
    expect(toggle.className).not.toContain("bg-primary"); // DU-2.5 Q4: outline variant, the header Run Optimizer is the one filled primary
    expect(toggle.className).toContain("border");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("cost-summary-compare-toggles")).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("cost-summary-compare-toggles")).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.queryByTestId("cost-summary-compare-toggles")).not.toBeInTheDocument();
  });

  it("puts the toggle on the left and Download CSV on the right of one bar, in single mode", () => {
    renderTab({ scenarios: [s1, s2], modelId: "p-median-us" });
    const bar = screen.getByTestId("cost-summary-bar");
    expect(bar).toHaveClass("justify-between");
    expect(bar.firstElementChild).toBe(screen.getByTestId("button-toggle-compare"));
    expect(bar.lastElementChild).toBe(screen.getByTestId("button-download-cost-summary"));
  });

  it("QFX-R1: a failing compare export toasts instead of an unhandled rejection", async () => {
    vi.spyOn(clientCsv, "downloadAs").mockRejectedValue(new Error("boom"));
    const toastSpy = vi.spyOn(useToast, "toast").mockImplementation((() => ({})) as never);
    renderTab({ scenarios: [s1, s2], modelId: "p-median-us" });
    enterCompare();
    chooseDownload("button-download-cost-summary", "button-download-cost-summary-xlsx");
    await vi.waitFor(() => expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ title: "Export failed", variant: "destructive" })));
  });

  it("in compare mode, Download CSV (right of the bar) downloads the comparison table as cost-summary-compare.csv", () => {
    const spy = vi.spyOn(clientCsv, "downloadAs").mockResolvedValue(undefined);
    renderTab({ scenarios: [s1, s2], modelId: "p-median-us" });
    enterCompare();
    const bar = screen.getByTestId("cost-summary-bar");
    expect(bar.lastElementChild).toBe(screen.getByTestId("button-download-cost-summary"));
    chooseDownload("button-download-cost-summary", "button-download-cost-summary-csv");
    // Facilities: the CSV carries the SAME label text the table cell shows
    // (review fold 1) — read from the rendered cell, then pinned concretely
    // against the mocked dataset (WH1 Chicago IL, WH2 Dallas TX).
    const fac = (id: number) => screen.getByTestId(`cost-summary-compare-open-facilities-cities-${id}`).textContent!;
    expect(fac(1)).toBe("Chicago - IL, Dallas - TX");
    expect(fac(2)).toBe("Chicago - IL");
    // Raw numbers, on-screen row order, units in the labels; bands are the
    // exclusive rows (s1 40/40/20, s2 60/30/10).
    expect(spy).toHaveBeenCalledWith("cost-summary-compare", "csv", [
      "metric,Baseline,Alt P",
      "Objective,100,120",
      "Weighted avg. distance (mi),300,250",
      ["Open facilities", fac(1), fac(2)].map(clientCsv.csvCell).join(","),
      "Runtime (s),0.45,0.45",
      "Quality,Proven optimal,Proven optimal",
      "≤ 200 mi (%),40,60",
      "200–400 mi (%),40,30",
      "> 400 mi (%),20,10",
    ].join("\n"));
    spy.mockRestore();
  });

  it("compare CSV: an optional row one scenario lacks is an empty cell; differing band sets export no band rows", () => {
    const spy = vi.spyOn(clientCsv, "downloadAs").mockResolvedValue(undefined);
    const s2Mixed = scenario({
      ...s2,
      result: { ...s2.result!, metrics: { ...s2.result!.metrics, inboundCost: 5, bandCoverage: [{ band: 500, percent: 60 }] } },
    });
    renderTab({ scenarios: [s1, s2Mixed], modelId: "p-median-us" });
    enterCompare();
    expect(screen.getByTestId("cost-summary-compare-bands-note")).toBeInTheDocument();
    chooseDownload("button-download-cost-summary", "button-download-cost-summary-csv");
    const fac = (id: number) => screen.getByTestId(`cost-summary-compare-open-facilities-cities-${id}`).textContent!;
    expect(spy).toHaveBeenCalledWith("cost-summary-compare", "csv", [
      "metric,Baseline,Alt P",
      "Objective,100,120",
      "Inbound cost,,5",
      "Weighted avg. distance (mi),300,250",
      ["Open facilities", fac(1), fac(2)].map(clientCsv.csvCell).join(","),
      "Runtime (s),0.45,0.45",
      "Quality,Proven optimal,Proven optimal",
    ].join("\n"));
    spy.mockRestore();
  });

  it("compare CSV: band rows are omitted (no duplicate '— (%)' labels) while the distance unit is unresolved", () => {
    const spy = vi.spyOn(clientCsv, "downloadAs").mockResolvedValue(undefined);
    const defaultImpl = mockUseListModels.getMockImplementation();
    mockUseListModels.mockReturnValue({ data: [] }); // manifest not loaded -> unit unresolved
    try {
      renderTab({ scenarios: [s1, s2], modelId: "p-median-us" });
      enterCompare();
      expect(screen.getByTestId("cost-summary-compare-band-200-1")).toBeInTheDocument();
      chooseDownload("button-download-cost-summary", "button-download-cost-summary-csv");
      const csv = spy.mock.calls[0][2] as string;
      expect(csv).not.toContain("— (%)");
      expect(csv).not.toContain("(%)");
    } finally {
      mockUseListModels.mockReset();
      if (defaultImpl) mockUseListModels.mockImplementation(defaultImpl);
      spy.mockRestore();
    }
  });

  // Review fold 1 — contract: the CSV IS the table's row model. Same row
  // count, same order (each CSV metric label starts with the table's row
  // label; units/(%)/(s) are appended), and every text-valued cell is the
  // on-screen text verbatim.
  it("compare CSV rows are the compare table's rows, in order, with identical text cells", () => {
    const spy = vi.spyOn(clientCsv, "downloadAs").mockResolvedValue(undefined);
    renderTab({ scenarios: [s1, s2], modelId: "p-median-us" });
    enterCompare();
    chooseDownload("button-download-cost-summary", "button-download-cost-summary-csv");
    const csv = spy.mock.calls[0][2] as string;
    const dataRows = csv.split("\n").slice(1);
    const tableRows = [...screen.getByTestId("cost-summary-compare-table").querySelectorAll("tbody tr")];
    expect(dataRows).toHaveLength(tableRows.length);
    tableRows.forEach((tr, i) => {
      const label = tr.querySelector("td")!.textContent!;
      expect(dataRows[i].replace(/^"/, "").startsWith(label), `row ${i}: ${label}`).toBe(true);
    });
    for (const key of ["open-facilities-cities", "quality"]) {
      for (const id of [1, 2]) {
        expect(csv).toContain(clientCsv.csvCell(screen.getByTestId(`cost-summary-compare-${key}-${id}`).textContent!));
      }
    }
    spy.mockRestore();
  });
});


// SCU-2.P3.7 (spec B2.1/B2.2/B2.4, matrix §2a "CostSummary single") — the
// single-scenario Solution Summary on DataTable.
describe("CostSummaryTab single on DataTable — testid map (SCU-2.P3.7)", () => {
  const wrap = (ui: React.ReactElement) => render(<UnitProvider><ExportProvider value={makeExportProviderValue()}>{ui}</ExportProvider></UnitProvider>);

  it("cost-summary-list is the <table>; cost-summary-single-column is its value <th>; value cells keep their literal testids", () => {
    wrap(<CostSummaryTab result={result} scenarioId={1} />);
    const table = screen.getByTestId("cost-summary-list");
    expect(table.tagName).toBe("TABLE");
    const head = screen.getByTestId("cost-summary-single-column");
    expect(head.tagName).toBe("TH");
    expect(head).toHaveTextContent("Current");
    expect(head).toHaveClass("text-right");
    for (const id of ["cost-summary-value-objective", "cost-summary-value-weighted-avg-distance", "cost-summary-value-runtime", "cost-summary-value-quality", "cost-summary-value-solver"]) {
      const td = screen.getByTestId(id);
      expect(td.tagName).toBe("TD");
      expect(table).toContainElement(td);
    }
    // metric label first, value second, in one row
    const firstRow = table.querySelector("tbody tr")!;
    expect(firstRow.querySelector("td")!.textContent).toBe("Objective");
  });

  it("emits cost-summary-empty for no result and keeps the bar's Compare toggle", () => {
    wrap(<CostSummaryTab result={null} scenarioId={1} />);
    expect(screen.getByTestId("cost-summary-empty")).toBeInTheDocument();
  });

  it("Download ▾ offers CSV and JSON through the server costSummary export", () => {
    const spy = vi.spyOn(exportEntity, "downloadEntityExport").mockResolvedValue();
    wrap(<CostSummaryTab result={result} scenarioId={1} />);
    chooseDownload("button-download-cost-summary", "button-download-cost-summary-json");
    expect(spy).toHaveBeenCalledWith(1, "costSummary", "json", { unit: "mi" });
    spy.mockRestore();
  });

  it("no 'Solution Summary' title (B1.3 kept) and no filter menu", () => {
    wrap(<CostSummaryTab result={result} scenarioId={1} />);
    expect(screen.queryByText(/Solution Summary/)).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-filter-menu-trigger")).toBeNull();
  });

  it("JADE: inbound/outbound + the four rate rows keep their literal testids; 11 metric rows still get NO filter menu (spec B2.2 exception)", () => {
    const jade = scenario({ id: 1, name: "JADE", modelId: "two-echelon-jade-us", result: { ...result, metrics: { weightedAvgDistance: 300, inboundCost: 5, outboundCost: 7 } } });
    renderTab({ scenarios: [jade], modelId: "two-echelon-jade-us" });
    const table = screen.getByTestId("cost-summary-list");
    for (const id of ["cost-summary-value-inbound-cost", "cost-summary-value-outbound-cost", "cost-summary-rate-ic", "cost-summary-min-ic", "cost-summary-rate-ob", "cost-summary-min-ob"]) {
      expect(table).toContainElement(screen.getByTestId(id));
    }
    expect(table.querySelectorAll("tbody tr")).toHaveLength(11);
    expect(screen.queryByTestId("button-filter-menu-trigger")).toBeNull();
  });

  it("max-coverage: the coverage rows keep their explicit testids", () => {
    const mc = scenario({
      id: 1, name: "MC", modelId: "max-coverage-us",
      result: { ...result, details: { coveragePct: 70.42, coveredDemand: 1000, highServiceDistMi: 300, maxCoverableDemand: 1200, model1: { optimal: true } } },
    });
    renderTab({ scenarios: [mc], modelId: "max-coverage-us" });
    for (const id of ["cost-summary-high-service-cutoff", "cost-summary-coverage-pct", "cost-summary-covered-demand", "cost-summary-max-coverable-demand"]) {
      expect(screen.getByTestId("cost-summary-list")).toContainElement(screen.getByTestId(id));
    }
    expect(screen.getByTestId("cost-summary-coverage-pct")).toHaveTextContent("70.42 %");
  });
});


// SCU-2.P3.8 (spec B2.1/B2.2/B2.4, matrix §2a "CostSummary compare") — the
// compare table on DataTable: every testid in the instance map, label + cells
// in one <tr>, right-aligned value columns, footer bands note, CSV + JSON.
describe("CostSummaryTab compare on DataTable — testid map (SCU-2.P3.8)", () => {
  const s1 = scenario({
    id: 1, name: "Baseline", modelId: "p-median-us",
    result: { ...result, objective: 100, metrics: { weightedAvgDistance: 300, bandCoverage: [{ band: 200, percent: 40 }, { band: 400, percent: 80 }] }, edges: [{ fromId: "WH1", toId: "C1", flow: 1, distance: 100 }] },
  });
  const s2 = scenario({
    id: 2, name: "Alt P", modelId: "p-median-us",
    result: { ...result, objective: 120, metrics: { weightedAvgDistance: 250, bandCoverage: [{ band: 200, percent: 60 }, { band: 400, percent: 90 }] }, edges: [{ fromId: "WH1", toId: "C1", flow: 1, distance: 100 }] },
  });
  function enterCompare(scenarios: Scenario[] = [s1, s2]) {
    renderTab({ scenarios, modelId: "p-median-us" });
    fireEvent.click(screen.getByTestId("button-toggle-compare"));
    fireEvent.click(screen.getByTestId("cost-summary-compare-toggle-2").querySelector("input")!);
  }

  it("wrapper, column <th>s and every always-present row's cells keep their literal testids", () => {
    enterCompare();
    const wrap = screen.getByTestId("cost-summary-compare-table");
    for (const id of [1, 2]) {
      const th = within(wrap).getByTestId(`cost-summary-compare-column-${id}`);
      expect(th.tagName).toBe("TH");
      expect(th).toHaveClass("text-right");
      for (const key of ["objective", "distance", "open-facilities-cities", "runtime", "quality", "band-200", "band-400", "band--1"]) {
        expect(within(wrap).getByTestId(`cost-summary-compare-${key}-${id}`).tagName).toBe("TD");
      }
    }
    expect(within(wrap).getByTestId("cost-summary-compare-column-2")).toHaveTextContent("Alt P");
  });

  it("the JADE/Chen chip layout (locationById present) nests cost-summary-compare-open-facility-{id}-{facility} spans in the cell", () => {
    rtlRender(
      <UnitProvider>
        <ExportProvider value={makeExportProviderValue()}>
          <CostSummaryTab result={s1.result} scenarioId={1} modelId="p-median-us" scenarios={[s1, s2]} locationById={{}} />
        </ExportProvider>
      </UnitProvider>,
    );
    fireEvent.click(screen.getByTestId("button-toggle-compare"));
    fireEvent.click(screen.getByTestId("cost-summary-compare-toggle-2").querySelector("input")!);
    for (const id of [1, 2]) {
      const span = screen.getByTestId(`cost-summary-compare-open-facility-${id}-WH1`);
      expect(span.tagName).toBe("SPAN");
      expect(screen.getByTestId(`cost-summary-compare-open-facilities-cities-${id}`)).toContainElement(span);
    }
  });

  it("each metric label and its scenario cells share one <tr> (two-echelon.spec.ts:185 tr:has contract)", () => {
    enterCompare();
    const tr = screen.getByTestId("cost-summary-compare-objective-1").closest("tr")!;
    expect(tr.querySelector("td")!.textContent).toBe("Objective");
    expect(tr).toContainElement(screen.getByTestId("cost-summary-compare-objective-2"));
  });

  it("differing band sets: the bands note renders below the table inside the wrapper", () => {
    enterCompare([s1, scenario({ ...s2, result: { ...s2.result!, metrics: { ...s2.result!.metrics, bandCoverage: [{ band: 500, percent: 60 }] } } })]);
    const note = screen.getByTestId("cost-summary-compare-bands-note");
    expect(screen.getByTestId("cost-summary-compare-table")).toContainElement(note);
    expect(screen.getByRole("table").compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("Download ▾ JSON: { entity, unit, rows } built from the SAME row model as the CSV", () => {
    const spy = vi.spyOn(clientCsv, "downloadAs").mockResolvedValue(undefined);
    enterCompare();
    chooseDownload("button-download-cost-summary", "button-download-cost-summary-csv");
    chooseDownload("button-download-cost-summary", "button-download-cost-summary-json");
    const [csvCall, jsonCall] = spy.mock.calls;
    expect(jsonCall[0]).toBe("cost-summary-compare");
    expect(jsonCall[1]).toBe("json");
    const doc = jsonCall[2] as { entity: string; unit: string; rows: unknown[] };
    expect(doc.entity).toBe("costSummaryCompare");
    expect(doc.unit).toBe("mi");
    const csvLines = (csvCall[2] as string).split("\n").slice(1);
    expect(doc.rows).toHaveLength(csvLines.length);
    expect(doc.rows[0]).toEqual({
      metric: "Objective",
      values: [{ scenarioId: 1, scenario: "Baseline", value: 100 }, { scenarioId: 2, scenario: "Alt P", value: 120 }],
    });
    spy.mockRestore();
  });

  it("JADE compare: inbound/outbound and the four rate rows keep their per-scenario testids; no filter menu", () => {
    const j = (id: number, name: string) =>
      scenario({ id, name, modelId: "two-echelon-jade-us", result: { ...result, metrics: { weightedAvgDistance: 300, inboundCost: id, outboundCost: id * 2 } } });
    renderTab({ scenarios: [j(1, "A"), j(2, "B")], modelId: "two-echelon-jade-us" });
    fireEvent.click(screen.getByTestId("button-toggle-compare"));
    fireEvent.click(screen.getByTestId("cost-summary-compare-toggle-2").querySelector("input")!);
    for (const key of ["inbound", "outbound", "rate-ic", "min-ic", "rate-ob", "min-ob"]) {
      for (const id of [1, 2]) expect(screen.getByTestId(`cost-summary-compare-${key}-${id}`).tagName).toBe("TD");
    }
    // > 10 metric rows, still never a filter menu (spec B2.2 exception, user decision 2026-10-17)
    expect(screen.getByTestId("cost-summary-compare-table").querySelectorAll("tbody tr").length).toBeGreaterThan(10);
    expect(screen.queryByTestId("button-filter-menu-trigger")).toBeNull();
  });

  it("max-coverage compare: the coverage rows keep their per-scenario testids", () => {
    const m = (id: number) =>
      scenario({
        id, name: `M${id}`, modelId: "max-coverage-us",
        result: { ...result, details: { coveragePct: 70, coveredDemand: 1000, highServiceDistMi: 300, maxCoverableDemand: 1200, model1: { optimal: true } } },
      });
    renderTab({ scenarios: [m(1), m(2)], modelId: "max-coverage-us" });
    fireEvent.click(screen.getByTestId("button-toggle-compare"));
    fireEvent.click(screen.getByTestId("cost-summary-compare-toggle-2").querySelector("input")!);
    for (const key of ["high-service-cutoff", "coverage-pct", "covered-demand", "max-coverable-demand"]) {
      for (const id of [1, 2]) expect(screen.getByTestId(`cost-summary-compare-${key}-${id}`).tagName).toBe("TD");
    }
  });

  it("QFX-4: cost-summary metric tables are not sortable (no header sort buttons)", () => {
    const { container } = renderTab({ result: optimalResult, modelId: "p-median-us" });
    // Every sortable column sets aria-sort (even "none" while unsorted), so zero th[aria-sort] means no sortable column.
    expect(container.querySelectorAll("th[aria-sort]")).toHaveLength(0);
  });
});

// QFX-5 — Chapter 5's single-scenario summary shows % of demand within each
// distance band (+ overflow), built by the SAME helpers as Compare's band rows.
// solve.py freezes CUMULATIVE bandCoverage for delivery; the rows are exclusive.
describe("CostSummaryTab — Chapter 5 band rows (QFX-5)", () => {
  const wrap = (ui: React.ReactElement) =>
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}>{ui}</ExportProvider></UnitProvider>);
  const ch5 = (bandCoverage: Array<{ band: number; percent: number }>) => ({
    ...result,
    details: { objective: "base" },
    metrics: { weightedAvgDistance: 422.5511, bandCoverage },
  });
  // cumulative 40.5 / 80.25 / 95 / 100 -> exclusive 40.5 / 39.75 / 14.75 / 5 / overflow 0
  const r1 = ch5([{ band: 400, percent: 40.5 }, { band: 800, percent: 80.25 }, { band: 1200, percent: 95 }, { band: 1600, percent: 100 }]);
  // -> 50 / 40 / 10 / 0 / 0
  const r2 = ch5([{ band: 400, percent: 50 }, { band: 800, percent: 90 }, { band: 1200, percent: 100 }, { band: 1600, percent: 100 }]);
  // -> 10 / 10 / 10 / 10 / overflow 60
  const r3 = ch5([{ band: 400, percent: 10 }, { band: 800, percent: 20 }, { band: 1200, percent: 30 }, { band: 1600, percent: 40 }]);
  const BANDS = [400, 800, 1200, 1600, -1];
  const d1 = scenario({ id: 60, name: "Delivery A", modelId: "delivery-teaching-us", result: r1 });
  const d2 = scenario({ id: 61, name: "Delivery B", modelId: "delivery-teaching-us", result: r2 });
  const d3 = scenario({ id: 62, name: "Delivery C", modelId: "delivery-teaching-us", result: r3 });
  const labelOf = (el: HTMLElement) => el.closest("tr")!.querySelector("td")!.textContent;

  it("single view: one exclusive % row per band plus overflow, labelled like Compare", () => {
    wrap(<CostSummaryTab result={r1} scenarioId={60} modelId="delivery-teaching-us" />);
    expect(BANDS.map(b => screen.getByTestId(`cost-summary-band-${b}`).textContent)).toEqual(["40.5%", "39.75%", "14.75%", "5%", "0%"]);
    expect(BANDS.map(b => labelOf(screen.getByTestId(`cost-summary-band-${b}`)))).toEqual([
      "≤ 400 mi", "400–800 mi", "800–1,200 mi", "1,200–1,600 mi", "> 1,600 mi",
    ]);
    // raw cumulative values are never shown
    expect(screen.queryByText("80.25%")).not.toBeInTheDocument();
  });

  it("single view rows equal Compare's column for the same result", () => {
    wrap(<CostSummaryTab result={r1} scenarioId={60} modelId="delivery-teaching-us" />);
    const single = BANDS.map(b => {
      const el = screen.getByTestId(`cost-summary-band-${b}`);
      return [labelOf(el), el.textContent];
    });
    cleanup();
    wrap(<CostSummaryTab result={r1} scenarioId={60} modelId="delivery-teaching-us" scenarios={[d1, d2]} />);
    fireEvent.click(compareToggle("cost-summary-compare-toggle-61").querySelector("input")!);
    const compare = BANDS.map(b => {
      const el = screen.getByTestId(`cost-summary-compare-band-${b}-60`);
      return [labelOf(el), el.textContent];
    });
    expect(single).toEqual(compare);
  });

  it("no band rows for a Ch.5 result without bandCoverage, nor for another model's single view", () => {
    wrap(<CostSummaryTab result={{ ...r1, metrics: { weightedAvgDistance: 422.5511 } }} scenarioId={60} modelId="delivery-teaching-us" />);
    expect(document.querySelector('[data-testid^="cost-summary-band-"]')).toBeNull();
    cleanup();
    wrap(<CostSummaryTab result={{ ...result, metrics: { weightedAvgDistance: 1, bandCoverage: [{ band: 200, percent: 40 }] } }} scenarioId={1} modelId="p-median-us" />);
    expect(screen.queryByTestId("cost-summary-band-200")).not.toBeInTheDocument();
  });

  // Spec: "verify Compare renders Ch.5 band rows for 2+ shared-band scenarios".
  // Pins existing behaviour (Compare's band block is gated on shared bands only,
  // never modelId) — expected to pass before AND after this task.
  it("Compare of three shared-band Ch.5 scenarios shows the band rows per column", () => {
    wrap(<CostSummaryTab result={r1} scenarioId={60} modelId="delivery-teaching-us" scenarios={[d1, d2, d3]} />);
    fireEvent.click(compareToggle("cost-summary-compare-toggle-61").querySelector("input")!);
    fireEvent.click(compareToggle("cost-summary-compare-toggle-62").querySelector("input")!);
    const col = (id: number) => BANDS.map(b => screen.getByTestId(`cost-summary-compare-band-${b}-${id}`).textContent);
    expect(col(60)).toEqual(["40.5%", "39.75%", "14.75%", "5%", "0%"]);
    expect(col(61)).toEqual(["50%", "40%", "10%", "0%", "0%"]);
    expect(col(62)).toEqual(["10%", "10%", "10%", "10%", "60%"]);
    expect(screen.queryByTestId("cost-summary-compare-bands-note")).not.toBeInTheDocument();
  });

  it("Compare of Ch.5 scenarios with differing boundaries keeps today's behaviour (rows omitted, note shown)", () => {
    const dOther = scenario({ id: 63, name: "Delivery D", modelId: "delivery-teaching-us", result: ch5([{ band: 500, percent: 70 }]) });
    wrap(<CostSummaryTab result={r1} scenarioId={60} modelId="delivery-teaching-us" scenarios={[d1, dOther]} />);
    fireEvent.click(compareToggle("cost-summary-compare-toggle-63").querySelector("input")!);
    expect(screen.queryByTestId("cost-summary-compare-band-400-60")).not.toBeInTheDocument();
    expect(screen.getByTestId("cost-summary-compare-bands-note")).toBeInTheDocument();
  });
});
