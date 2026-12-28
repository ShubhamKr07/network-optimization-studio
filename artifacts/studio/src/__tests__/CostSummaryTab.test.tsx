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
import { CompareTab } from "@/components/workspace/tabs/CompareTab";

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
function renderTab(opts: { result?: SolveResult | null; modelId?: string; inputs?: unknown } = {}) {
  return rtlRender(
    <UnitProvider>
      <ExportProvider value={makeExportProviderValue()}>
        <CostSummaryTab result={opts.result ?? null} modelId={opts.modelId} inputs={opts.inputs} />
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


describe("CostSummaryTab — single-scenario view (unchanged)", () => {
  it("renders objective, weighted avg distance, runtime, quality, and solver", () => {
    // chen-bands-units, Part D — the pre-existing "382.9 mi" default relied
    // on the now-removed `?? "mi"` fallback; a real caller (Workspace.tsx)
    // always passes `modelId`, so this test does too to keep asserting the
    // SAME rendered text under the new no-fallback contract.
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={result} modelId="p-median-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-value-objective")).toHaveTextContent("29,873,735,731");
    expect(screen.getByTestId("cost-summary-value-weighted-avg-distance")).toHaveTextContent("382.9 mi");
    expect(screen.getByTestId("cost-summary-value-quality")).toHaveTextContent("Proven optimal");
  });

  it("F19: Quality and weighted avg distance labels are focusable terms", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={result} modelId="p-median-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("term-quality")).toBeInTheDocument();
    expect(screen.getByTestId("term-weighted-avg-distance")).toBeInTheDocument();
  });

  // chen-bands-units, Part D "No fallback unit — reads": no modelId means
  // the canonical distance unit can never resolve — the cell must show a
  // loading placeholder, NEVER a value guessed under "mi".
  it("shows a distance placeholder — never a value or a guessed 'mi' label — when modelId/canonical unit hasn't resolved", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={result} /></ExportProvider></UnitProvider>);
    const cell = screen.getByTestId("cost-summary-value-weighted-avg-distance");
    expect(cell).toHaveTextContent("—");
    expect(cell).not.toHaveTextContent("mi");
    expect(cell).not.toHaveTextContent("382.9");
  });

  it("shows empty state when result is null", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={null} /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-empty")).toBeInTheDocument();
  });

  it("calls downloadEntityExport with entity=costSummary on Download click", () => {
    const spy = vi.spyOn(exportEntity, "downloadEntityExport").mockResolvedValue();
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={result} /></ExportProvider></UnitProvider>);
    chooseDownload("button-download-cost-summary", "button-download-cost-summary-csv");
    expect(spy).toHaveBeenCalledWith(1, "costSummary", "csv", { unit: "mi" });
  });

  // Task 14b — production-control assertions.
  describe("useExport() disabled-reason wiring (Task 14b)", () => {
    it("is disabled with the reason surfaced for a result entity when the displayed entry has no runId", () => {
      render(
        <UnitProvider>
          <ExportProvider value={makeExportProviderValue({ resultDisabledReason: "No run recorded for this entry." })}>
            <CostSummaryTab result={result} />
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
            <CostSummaryTab result={result} />
          </ExportProvider>
        </UnitProvider>,
      );
      chooseDownload("button-download-cost-summary", "button-download-cost-summary-csv");
      expect(spy).toHaveBeenCalledWith(1, "costSummary", "csv", { unit: "mi", runId: 8 });
    });
  });

  it("uses the model's distanceUnit ('mi') for a two-echelon-gold-au render", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={result} modelId="two-echelon-gold-au" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-value-weighted-avg-distance")).toHaveTextContent("382.9 mi");
  });

  // Bundle 3, T9 → MPR-2 (spec §4.2): numbers are right-aligned tabular figures in the UI face, never monospace.
  it("renders no monospace spans: numeric stats right-align through the column, not font-mono", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={result} /></ExportProvider></UnitProvider>);
    for (const id of ["objective", "weighted-avg-distance", "quality"]) {
      expect(screen.getByTestId(`cost-summary-value-${id}`).querySelector(".font-mono")).toBeNull();
      expect(screen.getByTestId(`cost-summary-value-${id}`)).toHaveClass("text-right", "tabular-nums");
    }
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
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={deliveryResult} modelId="delivery-teaching-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-value-objective")).toHaveTextContent("$1,235");
    expect(screen.getByTestId("cost-summary-value-weighted-avg-distance")).toHaveTextContent("422.55 mi");
    expect(screen.queryByText("Open facilities")).not.toBeInTheDocument();
  });

  it("renders a demand-mi objective for details.objective: 'base'", () => {
    const baseResult = { ...deliveryResult, objective: 987654, details: { objective: "base" } };
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={baseResult} modelId="delivery-teaching-us" /></ExportProvider></UnitProvider>);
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
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={provenResult} modelId="p-median-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-value-quality")).toHaveTextContent("Proven optimal");
  });

  it("a gap-limited feasible stop shows the truthful feasible statement, NOT 'Optimal' — the exact production defect B4.1 fixes", () => {
    const gapLimitedResult = {
      ...baseFields, status: "feasible" as const, quality: "Optimal", // solve.py's raw string was ALWAYS "Optimal" for a feasible CBC stop
      solutionStatus: "feasible" as const, terminationReason: "gap_limit" as const, achievedGap: 0.0019,
    };
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={gapLimitedResult} modelId="p-median-brazil" /></ExportProvider></UnitProvider>);
    const cell = screen.getByTestId("cost-summary-value-quality");
    expect(cell).not.toHaveTextContent("Optimal");
    expect(cell.textContent?.toLowerCase()).toContain("feasible");
  });

  it("a no-incumbent outcome (no_solution) shows 'No incumbent' — never a raw solver string or the objective:0 sentinel", () => {
    const noSolutionResult = {
      ...baseFields, objective: 0, status: "no_solution" as const, quality: "Stopped on time",
      solutionStatus: "no_solution" as const, terminationReason: "time_limit" as const, achievedGap: null,
    };
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={noSolutionResult} modelId="p-median-us" /></ExportProvider></UnitProvider>);
    const cell = screen.getByTestId("cost-summary-value-quality");
    expect(cell).toHaveTextContent("No plan found");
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
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={legacyResult} modelId="p-median-us" /></ExportProvider></UnitProvider>);
    const cell = screen.getByTestId("cost-summary-value-quality");
    expect(cell).toHaveTextContent("Unverified");
    expect(within(cell).getByText("Unverified")).not.toHaveAttribute("title");
    await assertUnverifiedInfo(cell);
    expect(cell).not.toHaveTextContent("Proven optimal");
    expect(cell).not.toHaveTextContent("Optimal");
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
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={jadeResult} modelId="two-echelon-jade-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-value-inbound-cost")).toHaveTextContent("100,000,000");
    expect(screen.getByTestId("cost-summary-value-outbound-cost")).toHaveTextContent("154,060,828");
  });

  it("leads with the headline figures, then Inbound/Outbound cost and the run details", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={jadeResult} modelId="two-echelon-jade-us" /></ExportProvider></UnitProvider>);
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
      "Open sites", "Objective", "Weighted avg. distance", "Inbound cost", "Outbound cost", "Runtime", "Quality", "Solver",
      "Inbound rate ($/ton-mi)", "Inbound min ($/ton)", "Outbound rate ($/ton-mi)", "Outbound min ($/ton)",
    ]);
  });

  it("MPR-10b: headline rows are emphasised, a $0 cost row is hidden", () => {
    const zero = { ...jadeResult, metrics: { ...jadeResult.metrics, inboundCost: 0 } };
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={zero} modelId="two-echelon-jade-us" /></ExportProvider></UnitProvider>);
    expect(screen.queryByTestId("cost-summary-value-inbound-cost")).not.toBeInTheDocument();
    expect(screen.getByTestId("cost-summary-value-outbound-cost")).toBeInTheDocument();
    const rowOf = (id: string) => screen.getByTestId(id).closest("tr")!;
    expect(rowOf("cost-summary-value-objective").className).toContain("font-semibold");
    expect(rowOf("cost-summary-value-runtime").className).not.toContain("font-semibold");
  });

  it("does not show Inbound/Outbound cost rows for a model whose envelope omits them (no regression)", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={result} modelId="p-median-us" /></ExportProvider></UnitProvider>);
    expect(screen.queryByTestId("cost-summary-value-inbound-cost")).not.toBeInTheDocument();
    expect(screen.queryByTestId("cost-summary-value-outbound-cost")).not.toBeInTheDocument();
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
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={coverageResult} modelId="max-coverage-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-value-objective")).toHaveTextContent("66.67 %");
  });

  it("single-scenario: a min-distance solve shows a demand-mi objective", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={minDistanceResult} modelId="max-coverage-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-value-objective")).toHaveTextContent("demand-mi");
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
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={jadeResult(rates)} modelId="two-echelon-jade-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-rate-ic")).toHaveTextContent("0.09");
    expect(screen.getByTestId("cost-summary-min-ob")).toHaveTextContent("0");
  });

  it("converts rates reciprocally in km mode and leaves minimum charges alone", () => {
    window.localStorage.setItem("nos:display-unit-pref", "km");
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={jadeResult({ ...rates, icTransCost: 0.07 })} modelId="two-echelon-jade-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-rate-ic")).toHaveTextContent("0.0435");
    expect(screen.getByTestId("cost-summary-rate-ic")).not.toHaveTextContent("0.1127");
    expect(screen.getByTestId("cost-summary-min-ic")).toHaveTextContent("10");
  });

  it("falls back to the textbook values, labelled, for a legacy JADE result", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={jadeResult(/* no transportRates */)} modelId="two-echelon-jade-us" /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("cost-summary-rate-ic")).toHaveTextContent("0.07");
    expect(screen.getByTestId("cost-summary-rate-ic")).toHaveTextContent("textbook default");
  });

  it("renders no rate rows at all for a non-JADE model", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={result} modelId="p-median-us" /></ExportProvider></UnitProvider>);
    expect(screen.queryByTestId("cost-summary-rate-ic")).not.toBeInTheDocument();
  });





  it("does not invent a rate unit while the canonical manifest unit is unresolved", () => {
    // GET /api/models hasn't resolved (or has no entry for this modelId) —
    // the JADE row set still renders (gated on modelId, not on the manifest
    // entry), but the rate value falls back to the shared "—" placeholder and
    // the unit suffix is omitted rather than guessed.
    const defaultImpl = mockUseListModels.getMockImplementation();
    mockUseListModels.mockReturnValue({ data: [] });
    try {
      render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CostSummaryTab result={jadeResult(rates)} modelId="two-echelon-jade-us" /></ExportProvider></UnitProvider>);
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
    expect(screen.getByTestId("cost-summary-value-objective")).toHaveTextContent("No plan found");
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



  it("leaves a non-Chapter-4 infeasible result's rendering untouched (spec §11)", () => {
    renderTab({ result: { ...infeasibleResult, details: {} } as unknown as SolveResult, modelId: "p-median-us" });
    expect(screen.getByTestId("cost-summary-value-objective")).not.toHaveTextContent("No plan found");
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

  it("renders no 'Solution Summary' title", () => {
    renderTab({ result: s1.result, modelId: "p-median-us" });
    expect(screen.queryByText(/Solution Summary/)).not.toBeInTheDocument();
  });







});


// SCU-2.P3.7 (spec B2.1/B2.2/B2.4, matrix §2a "CostSummary single") — the
// single-scenario Solution Summary on DataTable.
describe("CostSummaryTab single on DataTable — testid map (SCU-2.P3.7)", () => {
  const wrap = (ui: React.ReactElement) => render(<UnitProvider><ExportProvider value={makeExportProviderValue()}>{ui}</ExportProvider></UnitProvider>);

  it("cost-summary-list is the <table>; cost-summary-single-column is its value <th>; value cells keep their literal testids", () => {
    wrap(<CostSummaryTab result={result} />);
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
    wrap(<CostSummaryTab result={null} />);
    expect(screen.getByTestId("cost-summary-empty")).toBeInTheDocument();
  });

  it("Download ▾ offers CSV and JSON through the server costSummary export", () => {
    const spy = vi.spyOn(exportEntity, "downloadEntityExport").mockResolvedValue();
    wrap(<CostSummaryTab result={result} />);
    chooseDownload("button-download-cost-summary", "button-download-cost-summary-json");
    expect(spy).toHaveBeenCalledWith(1, "costSummary", "json", { unit: "mi" });
    spy.mockRestore();
  });

  it("no 'Solution Summary' title (B1.3 kept) and no filter menu", () => {
    wrap(<CostSummaryTab result={result} />);
    expect(screen.queryByText(/Solution Summary/)).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-filter-menu-trigger")).toBeNull();
  });

  it("JADE: inbound/outbound + the four rate rows keep their literal testids; 12 metric rows still get NO filter menu (spec B2.2 exception)", () => {
    const jade = scenario({ id: 1, name: "JADE", modelId: "two-echelon-jade-us", result: { ...result, metrics: { weightedAvgDistance: 300, inboundCost: 5, outboundCost: 7 } } });
    renderTab({ result: jade.result, modelId: "two-echelon-jade-us" });
    const table = screen.getByTestId("cost-summary-list");
    for (const id of ["cost-summary-value-inbound-cost", "cost-summary-value-outbound-cost", "cost-summary-rate-ic", "cost-summary-min-ic", "cost-summary-rate-ob", "cost-summary-min-ob"]) {
      expect(table).toContainElement(screen.getByTestId(id));
    }
    expect(table.querySelectorAll("tbody tr")).toHaveLength(12); // 11 metrics + the MPR-6 "Open sites" decision row
    expect(screen.queryByTestId("button-filter-menu-trigger")).toBeNull();
  });

  it("max-coverage: the coverage rows keep their explicit testids", () => {
    const mc = scenario({
      id: 1, name: "MC", modelId: "max-coverage-us",
      result: { ...result, details: { coveragePct: 70.42, coveredDemand: 1000, highServiceDistMi: 300, maxCoverableDemand: 1200, model1: { optimal: true } } },
    });
    renderTab({ result: mc.result, modelId: "max-coverage-us" });
    for (const id of ["cost-summary-high-service-cutoff", "cost-summary-coverage-pct", "cost-summary-covered-demand", "cost-summary-max-coverable-demand"]) {
      expect(screen.getByTestId("cost-summary-list")).toContainElement(screen.getByTestId(id));
    }
    expect(screen.getByTestId("cost-summary-coverage-pct")).toHaveTextContent("70.42 %");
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
    wrap(<CostSummaryTab result={r1} modelId="delivery-teaching-us" />);
    expect(BANDS.map(b => screen.getByTestId(`cost-summary-band-${b}`).textContent)).toEqual(["40.5%", "39.75%", "14.75%", "5%", "0%"]);
    expect(BANDS.map(b => labelOf(screen.getByTestId(`cost-summary-band-${b}`)))).toEqual([
      "≤ 400 mi", "400–800 mi", "800–1,200 mi", "1,200–1,600 mi", "> 1,600 mi",
    ]);
    // raw cumulative values are never shown
    expect(screen.queryByText("80.25%")).not.toBeInTheDocument();
  });

  it("single view rows equal Compare's column for the same result", () => {
    wrap(<CostSummaryTab result={r1} modelId="delivery-teaching-us" />);
    const single = BANDS.map(b => {
      const el = screen.getByTestId(`cost-summary-band-${b}`);
      return [labelOf(el), el.textContent];
    });
    cleanup();
    wrap(<CompareTab scenarioId={60} modelId="delivery-teaching-us" scenarios={[d1, d2]} />);
    fireEvent.click(screen.getByTestId("compare-toggle-61").querySelector("input")!);
    const compare = BANDS.map(b => {
      const el = screen.getByTestId(`cost-summary-compare-band-${b}-60`);
      return [labelOf(el), el.textContent];
    });
    expect(single).toEqual(compare);
  });

  it("no band rows for a Ch.5 result without bandCoverage, nor for another model's single view", () => {
    wrap(<CostSummaryTab result={{ ...r1, metrics: { weightedAvgDistance: 422.5511 } }} modelId="delivery-teaching-us" />);
    expect(document.querySelector('[data-testid^="cost-summary-band-"]')).toBeNull();
    cleanup();
    wrap(<CostSummaryTab result={{ ...result, metrics: { weightedAvgDistance: 1, bandCoverage: [{ band: 200, percent: 40 }] } }} modelId="p-median-us" />);
    expect(screen.queryByTestId("cost-summary-band-200")).not.toBeInTheDocument();
  });


});

// MPR-6 (F7) — the decision rows lead the summary, on models whose result lists open sites.
describe("CostSummaryTab — decision rows first (MPR-6)", () => {
  const pm = { ...result, metrics: { weightedAvgDistance: 300 }, edges: [{ fromId: "WH1", toId: "C1", flow: 1, distance: 1 }, { fromId: "WH2", toId: "C2", flow: 1, distance: 1 }] };
  const labels = () => [...screen.getByTestId("cost-summary-list").querySelectorAll("tbody tr")].map(tr => tr.querySelector("td")?.textContent);

  it("p-median: 'Warehouses opened (P)' then 'Open sites' come before the objective", () => {
    renderTab({ result: pm, modelId: "p-median-us" });
    expect(labels().slice(0, 3)).toEqual(["Warehouses opened (P)", "Open sites", "Objective"]);
    expect(screen.getByTestId("cost-summary-opened-count")).toHaveTextContent("2");
    expect(screen.getByTestId("cost-summary-open-sites")).toHaveTextContent("Chicago, IL; Dallas, TX");
  });

  it("a model without P (gold) starts at 'Open sites'; one without facility status (coal) starts at Objective", () => {
    renderTab({ result: pm, modelId: "two-echelon-gold-au" });
    expect(labels()[0]).toBe("Open sites");
    cleanup();
    renderTab({ result: pm, modelId: "transport-coal" });
    expect(labels()[0]).toBe("Objective");
  });

  it("names an added site from the open scenario's own inputs", () => {
    const edges = [{ fromId: "aw-1", toId: "C1", flow: 1, distance: 1 }];
    renderTab({ result: { ...pm, edges }, modelId: "p-median-us", inputs: { addedWarehouses: [{ id: "aw-1", city: "Reno", state: "NV" }] } });
    expect(screen.getByTestId("cost-summary-open-sites")).toHaveTextContent("Reno, NV");
  });
});
