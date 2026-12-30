import { render as rtlRender, screen, fireEvent, cleanup, within, waitFor } from "@testing-library/react";
import { WatBotAskContext } from "@/components/workspace/watbot/AskChip";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, afterEach } from "vitest";
import * as exportEntity from "@/lib/exportEntity";
import * as clientCsv from "@/lib/clientCsv";
import * as useToast from "@/hooks/use-toast";
import { chooseDownload } from "@/__tests__/helpers/downloadMenu";
import type { Scenario, SolveResult } from "@workspace/api-client-react";
import { COMPARE_NEEDS_TWO } from "@/lib/compareGate";
import { UnitProvider } from "@/contexts/UnitContext";
import { ExportProvider } from "@/contexts/ExportContext";
import { makeExportProviderValue } from "@/__tests__/helpers/renderWithExportProvider";

// SCN chen-bands-units, Task 14b — CostSummaryTab now calls useExport()
// unconditionally. Every one of this file's ~37 call sites was updated
// in-place to inline `<UnitProvider><ExportProvider value={...}>` around its
// own `<CompareTab .../>` (no `rerender()` calls anywhere in this file,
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
    // declares `supportsFacilityStatus: true`. The Open sites row is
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
import { CompareTab, compareEligibility } from "@/components/workspace/tabs/CompareTab";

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

// MPR-6 — the picker is always visible in the Compare view; the old
// `compare-toggle-N` label testids are now `compare-toggle-N`.
function compareToggle(testId: string): HTMLElement {
  return screen.getByTestId(testId.replace("compare-toggle-", "compare-toggle-"));
}

// CH4O-10 — `result` above IS this file's pre-existing "optimal,
// non-Chapter-4" fixture; aliased under the brief's own name so the task-10
// fixtures below read against the same vocabulary the brief specifies.
const optimalResult = result;

// CH4O-10 — shared render helper for the task-10 test blocks below. Mirrors
// every pre-existing call site's `<UnitProvider><ExportProvider ...>` wrap
// (never a second, redundant provider layer). When `scenarios` is supplied
// without an explicit `result`/`scenarioId`, defaults to the FIRST scenario
// (it becomes the pinned current column) — matching how every real call site
// (Workspace.tsx) derives these from the active scenario.
function renderTab(opts: {
  modelId?: string;
  scenarioId?: number;
  scenarios?: Scenario[];
} = {}) {
  const scenarios = opts.scenarios ?? [];
  const scenarioId = opts.scenarioId ?? scenarios[0]?.id ?? 1;
  return rtlRender(
    <UnitProvider>
      <ExportProvider value={makeExportProviderValue()}>
        <CompareTab scenarioId={scenarioId} modelId={opts.modelId} scenarios={scenarios} />
      </ExportProvider>
    </UnitProvider>,
  );
}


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
    const checkbox = compareToggle(`compare-toggle-${minDistanceScenario.id}`).querySelector("input")!;
    expect(checkbox).toBeEnabled();
    fireEvent.click(checkbox);
    expect(screen.getByTestId(`cost-summary-compare-objective-${minDistanceScenario.id}`)).toBeInTheDocument();
    expect(screen.getByTestId(`cost-summary-compare-objective-${coverageScenario.id}`)).toBeInTheDocument();
  });

  it("renders each scenario's OWN coverage values in compare", () => {
    renderTab({ scenarios: [coverageScenario, minDistanceScenario], modelId: "max-coverage-us" });
    fireEvent.click(compareToggle(`compare-toggle-${minDistanceScenario.id}`).querySelector("input")!);
    // Deliberately different numbers: a row reading the wrong scenario's
    // details would pass against identical fixtures.
    expect(screen.getByTestId(`cost-summary-compare-covered-demand-${coverageScenario.id}`)).toHaveTextContent("53,385,024");
    expect(screen.getByTestId(`cost-summary-compare-covered-demand-${minDistanceScenario.id}`)).toHaveTextContent("41,000,000");
  });

  it("leaves non-Chapter-4 compare behaviour unchanged", () => {
    renderTab({ scenarios: [pmedianA, pmedianB], modelId: "p-median-us" });
    expect(compareToggle(`compare-toggle-${pmedianB.id}`).querySelector("input")).toBeEnabled();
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
      <UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab
        scenarioId={100} modelId="p-median-us" scenarios={[provenColumn, gapLimitedColumn]}
      /></ExportProvider></UnitProvider>,
    );
    fireEvent.click(compareToggle("compare-toggle-101").querySelector("input")!);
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
      <UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab
        scenarioId={110} modelId="p-median-us" scenarios={[legacy, proven]}
      /></ExportProvider></UnitProvider>,
    );
    fireEvent.click(compareToggle("compare-toggle-111").querySelector("input")!);
    const cell = screen.getByTestId("cost-summary-compare-quality-110");
    expect(cell.querySelector("[title]")).toBeNull();
    await assertUnverifiedInfo(cell);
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

  const infeasible = scenario({ id: 6, name: "No plan", modelId: "p-median-us", result: { ...result, status: "infeasible", solutionStatus: "infeasible" } as never });

  it("F11: each ineligible scenario says WHY, and an infeasible one is not offered", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="p-median-us" scenarios={[s1, s2, unsolved, stale, infeasible]} /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("compare-hint-3")).toHaveTextContent("(not solved yet)");
    expect(screen.getByTestId("compare-hint-4")).toHaveTextContent("(inputs changed, run again)");
    expect(screen.getByTestId("compare-hint-6")).toHaveTextContent("(no plan to compare)");
    for (const id of [3, 4, 6]) expect(compareToggle(`compare-toggle-${id}`).querySelector("input")).toBeDisabled();
    expect(compareToggle("compare-toggle-2").querySelector("input")).not.toBeDisabled();
  });

  it("compareEligibility covers the four states", () => {
    expect(compareEligibility(unsolved)).toEqual({ eligible: false, hint: "(not solved yet)" });
    expect(compareEligibility(stale)).toEqual({ eligible: false, hint: "(inputs changed, run again)" });
    expect(compareEligibility(infeasible)).toEqual({ eligible: false, hint: "(no plan to compare)" });
    expect(compareEligibility(s2)).toEqual({ eligible: true, hint: null });
  });

  it("F19: the metric column carries a Quality term", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="p-median-us" scenarios={[s1, s2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(within(compareToggle("compare-toggle-2")).getByRole("checkbox"));
    expect(screen.getAllByTestId("term-quality").length).toBeGreaterThan(0);
  });

  it("cross-model selection is impossible — scenarios from another model never appear as toggles", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="p-median-us" scenarios={[s1, s2, otherModel]} /></ExportProvider></UnitProvider>);
    expect(screen.queryByTestId("compare-toggle-5")).not.toBeInTheDocument();
  });

  it("selecting 2 scenarios shows scalar rows (objective/distance/runtime/quality) per column", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="p-median-us" scenarios={[s1, s2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("compare-toggle-2").querySelector("input")!);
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
      render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="two-echelon-gold-au" scenarios={[twoEchelonS1, twoEchelonS2]} /></ExportProvider></UnitProvider>);
      fireEvent.click(compareToggle("compare-toggle-2").querySelector("input")!);
      expect(screen.getByText("Weighted avg. distance (km)")).toBeInTheDocument();
    } finally {
      mockUseListModels.mockReset();
      if (defaultImpl) mockUseListModels.mockImplementation(defaultImpl);
    }
  });

  it("no aggregate-utilization cell is rendered in compare mode (removed, T3)", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="p-median-us" scenarios={[s1, s2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("compare-toggle-2").querySelector("input")!);
    expect(screen.queryByTestId("cost-summary-compare-utilization-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("cost-summary-compare-utilization-2")).not.toBeInTheDocument();
    expect(screen.queryByText("Aggregate utilization")).not.toBeInTheDocument();
  });

  // ── T5 (B5) — open-facility set by city ──────────────────────────────

  it("MPR-6: the decision rows lead — Warehouses opened (P), then Open sites — and the old count-row testid stays gone", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="p-median-us" scenarios={[s1, s2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("compare-toggle-2").querySelector("input")!);
    const table = screen.getByTestId("cost-summary-compare-table");
    const rowLabels = [...table.querySelectorAll("tbody tr")].map(tr => tr.querySelector("td")?.textContent);
    expect(rowLabels.slice(0, 3)).toEqual(["Warehouses opened (P)", "Open sites", "Objective"]);
    expect(screen.queryByTestId("cost-summary-compare-open-facilities-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-1")).toBeInTheDocument();
  });

  it("resolves base facility ids to their dataset city names, hyphen-separated from state (T3)", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="p-median-us" scenarios={[s1, s2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("compare-toggle-2").querySelector("input")!);
    // s1 opens WH1 (Chicago, IL) + WH2 (Dallas, TX); s2 opens WH1 only.
    expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-1")).toHaveTextContent("Chicago, IL");
    expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-1")).toHaveTextContent("Dallas, TX");
    expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-2")).toHaveTextContent("Chicago, IL");
    // s2 does not open Dallas: it shows as a struck-through DROPPED chip, never as one of its own sites.
    const dropped = within(screen.getByTestId("cost-summary-compare-open-facilities-cities-2")).getByText("Dallas, TX").closest("[data-diff]");
    expect(dropped).toHaveAttribute("data-diff", "dropped");
  });

  it("gates the city-list row independently on supportsFacilityStatus, not supportsP (absent for transport-coal)", () => {
    const t1 = withModel(s1, "transport-coal");
    const t2 = withModel(s2, "transport-coal");
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="transport-coal" scenarios={[t1, t2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("compare-toggle-2").querySelector("input")!);
    expect(screen.queryByTestId("cost-summary-compare-open-facilities-cities-1")).not.toBeInTheDocument();
  });

  it("resolves an added p-median warehouse's city from that column's own inputs.addedWarehouses", () => {
    const added = scenario({
      id: 20, name: "Added WH", modelId: "p-median-us",
      inputs: { addedWarehouses: [{ id: "aw-1", city: "Newtown", state: "PA", lat: 0, lng: 0, status: "active", displayCode: "AW1" }] },
      result: { ...result, edges: [{ fromId: "aw-1", toId: "C9", flow: 1, distance: 10 }] },
    });
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={20} modelId="p-median-us" scenarios={[added, s2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("compare-toggle-2").querySelector("input")!);
    expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-20")).toHaveTextContent("Newtown, PA");
  });

  it("falls back to the raw facility id when it can't be resolved against either the base dataset or added inputs", () => {
    const unknownFacility = scenario({
      id: 40, name: "Unknown facility", modelId: "p-median-us",
      result: { ...result, edges: [{ fromId: "WH-GHOST", toId: "C1", flow: 1, distance: 5 }] },
    });
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={40} modelId="p-median-us" scenarios={[unknownFacility, s2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("compare-toggle-2").querySelector("input")!);
    expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-40")).toHaveTextContent("WH-GHOST");
  });

  it("falls back to the raw facility id before the dataset has resolved (e.g. p-median-brazil, not mocked here)", () => {
    // mockUseGetDataset only has fixture rows for p-median-us/two-echelon;
    // p-median-brazil resolves to `{data: undefined}`, standing in for
    // "dataset not loaded yet" — the row must still render ids, never blank.
    const brazilS1 = withModel(s1, "p-median-brazil");
    const brazilS2 = withModel(s2, "p-median-brazil");
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="p-median-brazil" scenarios={[brazilS1, brazilS2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("compare-toggle-2").querySelector("input")!);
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
      render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={10} modelId="two-echelon-gold-au" scenarios={[g1, g2]} /></ExportProvider></UnitProvider>);
      fireEvent.click(compareToggle("compare-toggle-11").querySelector("input")!);
      expect(screen.queryAllByText("Open sites")).toHaveLength(1);
      expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-10")).toHaveTextContent("Daggar Hills, QLD");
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
      render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={30} modelId="two-echelon-gold-au" scenarios={[addedRef, g2]} /></ExportProvider></UnitProvider>);
      fireEvent.click(compareToggle("compare-toggle-11").querySelector("input")!);
      expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-30")).toHaveTextContent("Toowoomba, QLD");
    });
  });

  // Task 7 (§14, ch5-edit-7) — the CostSummaryTab.tsx "Open sites" row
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

    it("the Open sites row is present in compare mode (supportsFacilityStatus: true)", () => {
      render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={60} modelId="delivery-teaching-us" scenarios={[d1, d2]} /></ExportProvider></UnitProvider>);
      fireEvent.click(compareToggle("compare-toggle-61").querySelector("input")!);
      expect(screen.getAllByText("Open sites")).toHaveLength(1);
      expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-60")).toHaveTextContent(/W1.*W2/);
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
      render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={70} modelId="two-echelon-jade-us" scenarios={[a, b]} /></ExportProvider></UnitProvider>);
      fireEvent.click(compareToggle("compare-toggle-71").querySelector("input")!);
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
      render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={72} modelId="two-echelon-jade-us" scenarios={[withCost, withoutCost]} /></ExportProvider></UnitProvider>);
      fireEvent.click(compareToggle("compare-toggle-73").querySelector("input")!);
      expect(screen.getByTestId("cost-summary-compare-inbound-72")).toHaveTextContent("100,000,000");
      expect(screen.getByTestId("cost-summary-compare-inbound-73")).toHaveTextContent("—");
    });

    it("uses metrics.openFacilityIds (not derived edges), including a zero-flow open warehouse, and excludes the plant", () => {
      render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={50} modelId="two-echelon-jade-us" scenarios={[j1, j2]} /></ExportProvider></UnitProvider>);
      fireEvent.click(compareToggle("compare-toggle-51").querySelector("input")!);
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
        <UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab
         
          scenarioId={50}
          modelId="two-echelon-jade-us"
          scenarios={[j1, j2]}
          // Deliberately WRONG values — if the component still read this
          // map's contents, the assertions below would see these instead.
          locationById={{ "wh-11": { city: "WRONG-FROM-PROP", state: "XX" }, "wh-14": { city: "ALSO-WRONG", state: "XX" } }}
        /></ExportProvider></UnitProvider>,
      );
      fireEvent.click(compareToggle("compare-toggle-51").querySelector("input")!);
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
        <UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab
         
          scenarioId={70}
          modelId="two-echelon-jade-us"
          scenarios={[jadeA, jadeB]}
          locationById={{}}
        /></ExportProvider></UnitProvider>,
      );
      fireEvent.click(compareToggle("compare-toggle-71").querySelector("input")!);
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
      render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={50} modelId="two-echelon-jade-us" scenarios={[j1, j2]} /></ExportProvider></UnitProvider>);
      fireEvent.click(compareToggle("compare-toggle-51").querySelector("input")!);
      const cities = screen.getByTestId("cost-summary-compare-open-facilities-cities-50");
      expect(cities).toHaveTextContent("wh-11");
      expect(cities).not.toHaveTextContent("Allentown");
    });
  });

  it("shows exclusive per-band coverage rows (plus overflow) when all selected scenarios share identical bands", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="p-median-us" scenarios={[s1, s2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("compare-toggle-2").querySelector("input")!);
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
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="p-median-us" scenarios={[s1, s2DifferentBands]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("compare-toggle-2").querySelector("input")!);
    expect(screen.queryByTestId("cost-summary-compare-band-200-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("cost-summary-compare-bands-note")).toBeInTheDocument();
  });

  it("disables all toggles with a return-to-latest hint while browsing result history", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="p-median-us" scenarios={[s1, s2]} isBrowsingHistory /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("compare-history-hint")).toBeInTheDocument();
    expect(compareToggle("compare-toggle-1").querySelector("input")).toBeDisabled();
    expect(compareToggle("compare-toggle-2").querySelector("input")).toBeDisabled();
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



  // CH4O-10 (decision 10) — this used to assert the min-distance scenario
  // was DISABLED with a "(different objective)" hint (C4.14/D14). Decision
  // 10 reverses that restriction wholesale: a same-mode AND a
  // different-mode scenario are both now selectable from a coverage
  // anchor, and the mode-hint testid no longer exists at all.
  it("with a coverage anchor selected, both a same-mode and a different-mode (min-distance) scenario are selectable (decision 10)", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={60} modelId="max-coverage-us" scenarios={[coverageA, coverageB, minDist]} /></ExportProvider></UnitProvider>);
    // Same mode (coverage) — selectable, as before.
    expect(compareToggle("compare-toggle-61").querySelector("input")).not.toBeDisabled();
    // Different mode (min_distance) — ALSO selectable now; no mode hint.
    expect(compareToggle("compare-toggle-62").querySelector("input")).not.toBeDisabled();
    expect(screen.queryByTestId("cost-summary-compare-mode-hint-62")).not.toBeInTheDocument();
    expect(screen.queryByTestId("compare-hint-62")).not.toBeInTheDocument();
  });

  it("two SAME-mode coverage scenarios compare together (mode-aware % in each column)", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={60} modelId="max-coverage-us" scenarios={[coverageA, coverageB, minDist]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("compare-toggle-61").querySelector("input")!);
    expect(screen.getByTestId("cost-summary-compare-table")).toBeInTheDocument();
    expect(screen.getByTestId("cost-summary-compare-objective-60")).toHaveTextContent("66.67 %");
    expect(screen.getByTestId("cost-summary-compare-objective-61")).toHaveTextContent("70.00 %");
  });

  // CH4O-10 (decision 10) — symmetry check from the other anchor direction:
  // this used to assert coverage scenarios were the ones blocked.
  it("with a min-distance anchor, coverage scenarios are also selectable (symmetry, decision 10)", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={62} modelId="max-coverage-us" scenarios={[minDist, coverageA, coverageB]} /></ExportProvider></UnitProvider>);
    expect(compareToggle("compare-toggle-60").querySelector("input")).not.toBeDisabled();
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





  it("gives each Compare column its OWN result's rates", () => {
    const c1 = scenario({ id: 1, name: "C1", modelId: "two-echelon-jade-us", result: jadeResult({ ...rates, icTransCost: 0.07 }) });
    const c2 = scenario({ id: 2, name: "C2", modelId: "two-echelon-jade-us", result: jadeResult({ ...rates, icTransCost: 0.09 }) });
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="two-echelon-jade-us" scenarios={[c1, c2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("compare-toggle-2").querySelector("input")!);
    expect(screen.getByTestId("cost-summary-compare-rate-ic-1")).toHaveTextContent("0.07");
    expect(screen.getByTestId("cost-summary-compare-rate-ic-2")).toHaveTextContent("0.09");
  });

  it("shows a Compare delta caused only by minimum charges", () => {
    const c1 = scenario({ id: 1, name: "C1", modelId: "two-echelon-jade-us", result: jadeResult({ ...rates, icMinTrans: 10, obMinTrans: 10 }) });
    const c2 = scenario({ id: 2, name: "C2", modelId: "two-echelon-jade-us", result: jadeResult({ ...rates, icMinTrans: 25, obMinTrans: 0 }) });
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="two-echelon-jade-us" scenarios={[c1, c2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("compare-toggle-2").querySelector("input")!);
    expect(screen.getByTestId("cost-summary-compare-min-ic-1")).toHaveTextContent("10");
    expect(screen.getByTestId("cost-summary-compare-min-ic-2")).toHaveTextContent("25");
    expect(screen.getByTestId("cost-summary-compare-min-ob-1")).toHaveTextContent("10");
    expect(screen.getByTestId("cost-summary-compare-min-ob-2")).toHaveTextContent("0");
  });

  it("labels a legacy column's fallback instead of showing a bare dash", () => {
    const c1 = scenario({ id: 1, name: "C1", modelId: "two-echelon-jade-us", result: jadeResult(/* legacy */) });
    const c2 = scenario({ id: 2, name: "C2", modelId: "two-echelon-jade-us", result: jadeResult({ ...rates, icTransCost: 0.09 }) });
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="two-echelon-jade-us" scenarios={[c1, c2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("compare-toggle-2").querySelector("input")!);
    expect(screen.getByTestId("cost-summary-compare-rate-ic-1")).toHaveTextContent("textbook default");
    expect(screen.getByTestId("cost-summary-compare-min-ic-1")).toHaveTextContent("textbook default");
    expect(screen.getByTestId("cost-summary-compare-min-ob-1")).toHaveTextContent("textbook default");
    expect(screen.getByTestId("cost-summary-compare-rate-ic-2")).toHaveTextContent("0.09");
  });

  it("shows the rows for an all-legacy JADE selection (modelId gating, not presence gating)", () => {
    const c1 = scenario({ id: 1, name: "C1", modelId: "two-echelon-jade-us", result: jadeResult(/* legacy */) });
    const c2 = scenario({ id: 2, name: "C2", modelId: "two-echelon-jade-us", result: jadeResult(/* legacy */) });
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="two-echelon-jade-us" scenarios={[c1, c2]} /></ExportProvider></UnitProvider>);
    fireEvent.click(compareToggle("compare-toggle-2").querySelector("input")!);
    expect(screen.getByTestId("cost-summary-compare-rate-ic-1")).toBeInTheDocument();
    expect(screen.getByTestId("cost-summary-compare-min-ic-1")).toBeInTheDocument();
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





  it("Compare: the infeasible column reads No plan found / —; the max-coverable column is blank where absent", () => {
    const infeasibleScenario = scenario({ id: 70, name: "Too high", modelId: "max-coverage-us", result: infeasibleResult });
    const plainScenario = scenario({
      id: 71, name: "Model 1", modelId: "max-coverage-us",
      result: { ...optimalResult, details: { objective: "coverage", coveragePct: 70.42, coveredDemand: 54946145, highServiceDistMi: 450 } } as unknown as SolveResult,
    });
    renderTab({ scenarios: [infeasibleScenario, plainScenario], modelId: "max-coverage-us" });
    fireEvent.click(compareToggle(`compare-toggle-${plainScenario.id}`).querySelector("input")!);
    expect(screen.getByTestId(`cost-summary-compare-objective-${infeasibleScenario.id}`)).toHaveTextContent("No plan found");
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
    fireEvent.click(compareToggle(`compare-toggle-${notProvenScenario.id}`).querySelector("input")!);
    expect(screen.getByTestId(`cost-summary-compare-max-coverable-demand-${notProvenScenario.id}`).textContent).toBe("54,946,145 (best found)");
    expect(screen.getByTestId(`cost-summary-compare-max-coverable-demand-${provenScenario.id}`).textContent).toBe("54,946,145");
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
    fireEvent.click(screen.getByTestId("compare-toggle-2").querySelector("input")!);
    expect(screen.getByTestId("cost-summary-compare-table")).toBeInTheDocument();
  }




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
    expect(screen.getByTestId("compare-bar").lastElementChild).toBe(screen.getByTestId("button-download-cost-summary"));
    chooseDownload("button-download-cost-summary", "button-download-cost-summary-csv");
    // Facilities: the CSV carries the SAME label text the table cell shows
    // (review fold 1) — read from the rendered cell, then pinned concretely
    // against the mocked dataset (WH1 Chicago IL, WH2 Dallas TX).
    const fac = (id: number) => (id === 1 ? "Chicago, IL; Dallas, TX" : "Chicago, IL");
    // Raw numbers, on-screen row order, units in the labels; bands are the
    // exclusive rows (s1 40/40/20, s2 60/30/10).
    expect(spy).toHaveBeenCalledWith("cost-summary-compare", "csv", [
      "metric,Baseline,Alt P",
      "Warehouses opened (P),2,1",
      ["Open sites", fac(1), fac(2)].map(clientCsv.csvCell).join(","),
      "Objective,100,120",
      "Weighted avg. distance (mi),300,250",
      "Runtime (s),0.45,0.45",
      "reused,no,no",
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
    const fac = (id: number) => (id === 1 ? "Chicago, IL; Dallas, TX" : "Chicago, IL");
    expect(spy).toHaveBeenCalledWith("cost-summary-compare", "csv", [
      "metric,Baseline,Alt P",
      "Warehouses opened (P),2,1",
      ["Open sites", fac(1), fac(2)].map(clientCsv.csvCell).join(","),
      "Objective,100,120",
      "Inbound cost,,5",
      "Weighted avg. distance (mi),300,250",
      "Runtime (s),0.45,0.45",
      "reused,no,no",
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
    // O13 — the CSV carries one extra, csv-only row: `reused`.
    expect(dataRows.filter(r => !r.startsWith("reused,"))).toHaveLength(tableRows.length);
    const shown = dataRows.filter(r => !r.startsWith("reused,"));
    tableRows.forEach((tr, i) => {
      const label = tr.querySelector("td")!.textContent!;
      expect(shown[i].replace(/^"/, "").startsWith(label), `row ${i}: ${label}`).toBe(true);
    });
    // (Open sites is exempt: a column's cell also shows the sites it DROPPED vs the current one, which the CSV never carries.)
    for (const key of ["quality"]) {
      for (const id of [1, 2]) {
        expect(csv).toContain(clientCsv.csvCell(screen.getByTestId(`cost-summary-compare-${key}-${id}`).textContent!));
      }
    }
    spy.mockRestore();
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
    fireEvent.click(screen.getByTestId("compare-toggle-2").querySelector("input")!);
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
          <CompareTab scenarioId={1} modelId="p-median-us" scenarios={[s1, s2]} locationById={{}} />
        </ExportProvider>
      </UnitProvider>,
    );
    fireEvent.click(screen.getByTestId("compare-toggle-2").querySelector("input")!);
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
    const doc = jsonCall[2] as { entity: string; unit: string; rows: Array<{ metric: string }> };
    expect(doc.entity).toBe("costSummaryCompare");
    expect(doc.unit).toBe("mi");
    const csvLines = (csvCall[2] as string).split("\n").slice(1);
    expect(doc.rows).toHaveLength(csvLines.length);
    expect(doc.rows.find(r => r.metric === "Objective")).toEqual({
      metric: "Objective",
      values: [{ scenarioId: 1, scenario: "Baseline", value: 100 }, { scenarioId: 2, scenario: "Alt P", value: 120 }],
    });
    spy.mockRestore();
  });

  it("JADE compare: inbound/outbound and the four rate rows keep their per-scenario testids; no filter menu", () => {
    const j = (id: number, name: string) =>
      scenario({ id, name, modelId: "two-echelon-jade-us", result: { ...result, metrics: { weightedAvgDistance: 300, inboundCost: id, outboundCost: id * 2 } } });
    renderTab({ scenarios: [j(1, "A"), j(2, "B")], modelId: "two-echelon-jade-us" });
    fireEvent.click(screen.getByTestId("compare-toggle-2").querySelector("input")!);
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
    fireEvent.click(screen.getByTestId("compare-toggle-2").querySelector("input")!);
    for (const key of ["high-service-cutoff", "coverage-pct", "covered-demand", "max-coverable-demand"]) {
      for (const id of [1, 2]) expect(screen.getByTestId(`cost-summary-compare-${key}-${id}`).tagName).toBe("TD");
    }
  });

  it("QFX-4: cost-summary metric tables are not sortable (no header sort buttons)", () => {
    const { container } = renderTab({ scenarios: [scenario({ id: 1, result: optimalResult }), scenario({ id: 2, result: optimalResult })], modelId: "p-median-us" });
    expect(screen.getByTestId("cost-summary-compare-table")).toBeInTheDocument(); // non-vacuous: the table is really there
    // Every sortable column sets aria-sort (even "none" while unsorted), so zero th[aria-sort] means no sortable column.
    expect(container.querySelectorAll("th[aria-sort]")).toHaveLength(0);
  });
});



// MPR-6 (F7, F12, O13) — the Compare view's own contract.
describe("CompareTab — pinned current, diffs, deltas, reused (MPR-6)", () => {
  const edges = (...ids: string[]) => ids.map((id, i) => ({ fromId: id, toId: `C${i}`, flow: 1, distance: 10 }));
  const current = scenario({
    id: 1, name: "Baseline", modelId: "p-median-us",
    result: { ...result, objective: 29873735731, metrics: { weightedAvgDistance: 300 }, edges: edges("WH1", "WH2") },
  });
  const alt = scenario({
    id: 2, name: "Alt", modelId: "p-median-us",
    result: { ...result, objective: 24199449769, runTimeSec: 7.1, reused: true, metrics: { weightedAvgDistance: 250 }, edges: edges("WH1", "WH3") },
  });
  const unsolved = scenario({ id: 3, name: "Unsolved", modelId: "p-median-us", result: null });

  it("MPR-10b F12: a lone scenario gets a how-to-add prompt instead of a one-column table", () => {
    renderTab({ scenarios: [current], modelId: "p-median-us" });
    expect(screen.getByTestId("compare-locked-notice")).toHaveTextContent(COMPARE_NEEDS_TWO);
    expect(screen.getByTestId("compare-locked-notice")).toHaveTextContent("Duplicate");
    expect(screen.queryByTestId("cost-summary-compare-table")).not.toBeInTheDocument();
  });

  it("MUX-2: two scenarios but only one solved is still locked; the notice takes focus (N14) and Tab leaves it quickly", async () => {
    renderTab({ scenarios: [current, unsolved], modelId: "p-median-us" });
    const notice = screen.getByTestId("compare-locked-notice");
    expect(notice).toHaveTextContent(COMPARE_NEEDS_TWO);
    expect(notice).toHaveAttribute("role", "status");
    expect(notice).toHaveAttribute("tabindex", "-1");
    expect(notice).toHaveFocus();
    await userEvent.tab();
    expect(notice).not.toHaveFocus();
  });

  it("MPR-10b F12: two bandless scenarios show no band-mismatch footnote", () => {
    const noBands = (sc: typeof current) => ({ ...sc, result: { ...sc.result!, metrics: { ...sc.result!.metrics, bandCoverage: [] } } });
    renderTab({ scenarios: [noBands(current), noBands(alt)], modelId: "p-median-us" });
    fireEvent.click(within(screen.getByTestId("compare-toggle-2")).getByRole("checkbox"));
    expect(screen.getByTestId("cost-summary-compare-column-2")).toBeInTheDocument();
    expect(screen.queryByTestId("cost-summary-compare-bands-note")).not.toBeInTheDocument();
  });

  it("pins the current scenario: checked, disabled and labelled 'current'; others stay togglable", () => {
    renderTab({ scenarios: [current, alt, unsolved], modelId: "p-median-us" });
    const own = within(screen.getByTestId("compare-toggle-1")).getByRole("checkbox") as HTMLInputElement;
    expect(own.checked).toBe(true);
    expect(own.disabled).toBe(true);
    expect(screen.getByTestId("compare-current-1")).toHaveTextContent("current");
    expect(within(screen.getByTestId("compare-toggle-2")).getByRole("checkbox")).not.toBeDisabled();
    expect(within(screen.getByTestId("compare-toggle-3")).getByRole("checkbox")).toBeDisabled();
  });

  it("current column comes first even when picked last", () => {
    renderTab({ scenarios: [current, alt], modelId: "p-median-us" });
    fireEvent.click(within(screen.getByTestId("compare-toggle-2")).getByRole("checkbox"));
    const heads = ["cost-summary-compare-column-1", "cost-summary-compare-column-2"].map(id => screen.getByTestId(id));
    expect(heads[0]).toHaveTextContent("Baseline (current)");
    expect(heads[0].compareDocumentPosition(heads[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("marks sites a column adds and drops against the current one", () => {
    renderTab({ scenarios: [current, alt], modelId: "p-median-us" });
    fireEvent.click(within(screen.getByTestId("compare-toggle-2")).getByRole("checkbox"));
    const cell = screen.getByTestId("cost-summary-compare-open-facilities-cities-2");
    expect(cell.querySelector('[data-diff="added"]')).toHaveTextContent("WH3");
    expect(cell.querySelector('[data-diff="dropped"]')).toHaveTextContent("Dallas, TX");
    expect(cell.querySelector('[data-diff="dropped"]')!.className).toContain("line-through");
    // the current column itself is never marked
    expect(screen.getByTestId("cost-summary-compare-open-facilities-cities-1").querySelector("[data-diff]")).toBeNull();
  });

  it("shows the objective delta against the current scenario as a percentage, and none on the current column", () => {
    renderTab({ scenarios: [current, alt], modelId: "p-median-us" });
    fireEvent.click(within(screen.getByTestId("compare-toggle-2")).getByRole("checkbox"));
    expect(screen.getByTestId("cost-summary-compare-delta-2")).toHaveTextContent("(-19.0%)");
    expect(screen.queryByTestId("cost-summary-compare-delta-1")).not.toBeInTheDocument();
  });

  it("O13/D-9: a reused result reads plain words; the CSV keeps runtime numeric and carries a separate yes/no reused row", () => {
    const spy = vi.spyOn(clientCsv, "downloadAs").mockResolvedValue(undefined);
    renderTab({ scenarios: [current, alt], modelId: "p-median-us" });
    fireEvent.click(within(screen.getByTestId("compare-toggle-2")).getByRole("checkbox"));
    expect(screen.getByTestId("cost-summary-compare-runtime-2")).toHaveTextContent("7.1 s, same inputs as an earlier run, result reused");
    expect(screen.getByTestId("cost-summary-compare-runtime-1")).not.toHaveTextContent("reused");
    chooseDownload("button-download-cost-summary", "button-download-cost-summary-csv");
    const lines = (spy.mock.calls[0][2] as string).split("\n");
    expect(lines).toContain("Runtime (s),0.45,7.1");
    expect(lines).toContain("reused,no,yes");
    spy.mockRestore();
  });

  it("offers 'Ask WatBot to explain the difference' only with 2+ columns, and asks about the compared scenarios", () => {
    const onAsk = vi.fn();
    render(<WatBotAskContext.Provider value={onAsk}><UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="p-median-us" scenarios={[current, alt]} /></ExportProvider></UnitProvider></WatBotAskContext.Provider>);
    expect(screen.queryByTestId("button-ask-compare")).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId("compare-toggle-2")).getByRole("checkbox"));
    fireEvent.click(screen.getByTestId("button-ask-compare"));
    expect(onAsk).toHaveBeenCalledWith(expect.stringContaining("Baseline"), expect.any(HTMLElement));
    expect(onAsk).toHaveBeenCalledWith(expect.stringContaining("Alt"), expect.any(HTMLElement));
  });

  it("while browsing result history the toggles are disabled and a return-to-latest hint shows", () => {
    render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="p-median-us" scenarios={[current, alt]} isBrowsingHistory /></ExportProvider></UnitProvider>);
    expect(screen.getByTestId("compare-history-hint")).toBeInTheDocument();
    expect(within(screen.getByTestId("compare-toggle-2")).getByRole("checkbox")).toBeDisabled();
  });
});

describe("CompareTab — Chapter 5 band rows (QFX-5)", () => {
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

  // Spec: "verify Compare renders Ch.5 band rows for 2+ shared-band scenarios".
  // Pins existing behaviour (Compare's band block is gated on shared bands only,
  // never modelId) — expected to pass before AND after this task.
  it("Compare of three shared-band Ch.5 scenarios shows the band rows per column", () => {
    wrap(<CompareTab scenarioId={60} modelId="delivery-teaching-us" scenarios={[d1, d2, d3]} />);
    fireEvent.click(compareToggle("compare-toggle-61").querySelector("input")!);
    fireEvent.click(compareToggle("compare-toggle-62").querySelector("input")!);
    const col = (id: number) => BANDS.map(b => screen.getByTestId(`cost-summary-compare-band-${b}-${id}`).textContent);
    expect(col(60)).toEqual(["40.5%", "39.75%", "14.75%", "5%", "0%"]);
    expect(col(61)).toEqual(["50%", "40%", "10%", "0%", "0%"]);
    expect(col(62)).toEqual(["10%", "10%", "10%", "10%", "60%"]);
    expect(screen.queryByTestId("cost-summary-compare-bands-note")).not.toBeInTheDocument();
  });

  it("Compare of Ch.5 scenarios with differing boundaries keeps today's behaviour (rows omitted, note shown)", () => {
    const dOther = scenario({ id: 63, name: "Delivery D", modelId: "delivery-teaching-us", result: ch5([{ band: 500, percent: 70 }]) });
    wrap(<CompareTab scenarioId={60} modelId="delivery-teaching-us" scenarios={[d1, dOther]} />);
    fireEvent.click(compareToggle("compare-toggle-63").querySelector("input")!);
    expect(screen.queryByTestId("cost-summary-compare-band-400-60")).not.toBeInTheDocument();
    expect(screen.getByTestId("cost-summary-compare-bands-note")).toBeInTheDocument();
  });
});

// MUX-10 (spec 7.6) — Compare names each column's distance method, read from the result's stamp.
describe("MUX-10 Compare across distance methods", () => {
  const original = mockUseListModels.getMockImplementation()!;
  afterEach(() => mockUseListModels.mockImplementation(original));
  const withMethods = () => mockUseListModels.mockImplementation(() => ({
    data: [{ id: "p-median-us", distanceUnit: "mi", capabilities: { supportsP: true, supportsFacilityStatus: true, distanceMethods: ["textbook", "haversine"] } }],
  }) as never);
  const stamped = (id: number, name: string, distanceMethod?: string) =>
    scenario({ id, name, inputs: { distanceMethod: "textbook" }, result: { ...result, details: distanceMethod ? { distanceMethod } : {} } as SolveResult });
  const open = (a: Scenario, b: Scenario) => {
    renderTab({ scenarios: [a, b], modelId: "p-median-us" });
    fireEvent.click(screen.getByTestId("compare-toggle-2").querySelector("input")!);
  };

  it("(e) different methods: the row shows both labels from the stamp and the note renders", () => {
    withMethods();
    open(stamped(1, "A", "textbook"), stamped(2, "B", "haversine"));
    expect(screen.getByTestId("cost-summary-compare-distance-method-1")).toHaveTextContent("Textbook");
    expect(screen.getByTestId("cost-summary-compare-distance-method-2")).toHaveTextContent("Haversine");
    expect(screen.getByTestId("cost-summary-compare-methods-note")).toHaveTextContent(
      "Selected scenarios use different distance methods, so their objectives are not directly comparable.");
  });

  it("(e) same method: the row shows, the note does not; an unstamped (pre-MUX-9) result reads Textbook", () => {
    withMethods();
    open(stamped(1, "A", "textbook"), stamped(2, "B"));
    expect(screen.getByTestId("cost-summary-compare-distance-method-2")).toHaveTextContent("Textbook");
    expect(screen.queryByTestId("cost-summary-compare-methods-note")).not.toBeInTheDocument();
  });

  it("(e) the row follows the stamp, never the scenario's current inputs", () => {
    withMethods();
    const a = { ...stamped(1, "A", "textbook"), inputs: { distanceMethod: "haversine" } } as Scenario;
    open(a, stamped(2, "B", "textbook"));
    expect(screen.getByTestId("cost-summary-compare-distance-method-1")).toHaveTextContent("Textbook");
  });

  it("(e) the CSV and JSON carry the row", () => {
    withMethods();
    const spy = vi.spyOn(clientCsv, "downloadAs").mockResolvedValue(undefined);
    open(stamped(1, "A", "textbook"), stamped(2, "B", "haversine"));
    chooseDownload("button-download-cost-summary", "button-download-cost-summary-csv");
    expect(spy.mock.calls[0][2]).toContain("Distance method,Textbook,Haversine (straight-line)");
    chooseDownload("button-download-cost-summary", "button-download-cost-summary-json");
    const doc = spy.mock.calls[1][2] as { rows: Array<{ metric: string; values: Array<{ value: unknown }> }> };
    expect(doc.rows.find(r => r.metric === "Distance method")!.values.map(v => v.value)).toEqual(["Textbook", "Haversine (straight-line)"]);
    spy.mockRestore();
  });

  it("ROAD (e) Road vs Textbook: both labels from the stamp (not the inputs), the note renders, CSV and JSON carry them", () => {
    withMethods();
    const spy = vi.spyOn(clientCsv, "downloadAs").mockResolvedValue(undefined);
    const roadRun = { ...stamped(1, "A", "road"), inputs: { distanceMethod: "textbook" } } as Scenario;   // inputs changed after the solve
    open(roadRun, stamped(2, "B", "textbook"));
    expect(screen.getByTestId("cost-summary-compare-distance-method-1")).toHaveTextContent("Road (truck routes)");
    expect(screen.getByTestId("cost-summary-compare-distance-method-2")).toHaveTextContent("Textbook");
    expect(screen.getByTestId("cost-summary-compare-methods-note")).toBeInTheDocument();
    chooseDownload("button-download-cost-summary", "button-download-cost-summary-csv");
    expect(spy.mock.calls[0][2]).toContain("Distance method,Road (truck routes),Textbook");
    spy.mockRestore();
  });

  it("a model without the capability gets no row", () => {
    open(stamped(1, "A", "textbook"), stamped(2, "B", "haversine"));
    expect(screen.queryByTestId("cost-summary-compare-distance-method-1")).not.toBeInTheDocument();
  });
});

describe("MUX-15 N9 Compare label column and picker alignment", () => {
  const a = scenario({ id: 201, name: "PM A", modelId: "p-median-us", result: { ...result } });
  const b = scenario({ id: 202, name: "PM B", modelId: "p-median-us", result: { ...result, objective: 999 } });

  it("the metric label cells are left-aligned and at least 240px wide (15rem), so labels do not wrap", () => {
    renderTab({ scenarios: [a, b], modelId: "p-median-us" });
    fireEvent.click(compareToggle("compare-toggle-202").querySelector("input")!);
    const labelCell = screen.getByText("Warehouses opened (P)").closest("td")!;
    expect(labelCell).toHaveClass("text-left", "min-w-60");
    expect(labelCell.className).toContain("whitespace-nowrap");
  });

  it("the picker's checkbox rows sit on one aligned grid with 24px rows", () => {
    renderTab({ scenarios: [a, b], modelId: "p-median-us" });
    const grid = screen.getByTestId("compare-picker-grid");
    expect(grid).toHaveClass("grid");
    for (const id of [201, 202]) expect(compareToggle(`compare-toggle-${id}`)).toHaveClass("min-h-6");
  });
});
