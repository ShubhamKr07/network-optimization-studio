import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { UnitProvider } from "@/contexts/UnitContext";

// chen-bands-units, Part D — components rendered inside this tree now read the
// display-unit preference via useDisplayUnit(), which throws without a
// provider. main.tsx already wraps the real app (T10); these tests render the
// component directly, so they need the same ancestor. RTL's `wrapper` option is
// used rather than a wrapping element so `rerender` keeps the provider too.
const render = (
  ui: Parameters<typeof rtlRender>[0],
  options?: Parameters<typeof rtlRender>[1],
) => rtlRender(ui, { wrapper: UnitProvider, ...options });


// MPR-5 — state and navigation at the Workspace level (O3 stale results stay viewable, F8 name check,
// F24 skip link, F31 first run). Fixtures mirror Workspace.StaleOutputs.test.tsx.
// (header comment inherited:) A3.2 — Stale-state consumption at the Workspace level: `hasSolvedRun`
// (A0.1, `result != null`) is necessary but not sufficient — a scenario can
// have a non-null `result` and still be `stale` (X1.1). The correct
// "outputs are fresh and viewable" condition is `result != null &&
// !stale`, and it must drive BOTH the sidebar's Outputs greying AND the
// Output Map tab's content (blanked instead of
// OutputMapTab's real content). Kept in its own file (own fixtures/mocks,
// dynamic `vi.fn()` hook mocks so scenario data can change between
// assertions within one test) rather than appended to Workspace.test.tsx
// (whose shared fixture always carries `result: null`) or
// Workspace.OutputMap.test.tsx (whose shared fixture always carries
// `stale: false`).

vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));

vi.mock("wouter", () => ({
  useSearch: vi.fn(() => "?scenario=1"),
  useLocation: () => ["/chapter-3", vi.fn()],
}));

const mockQueryClient = { invalidateQueries: vi.fn() };
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: vi.fn(() => mockQueryClient),
}));

const pmedianInputs = {
  p: 1,
  distanceBands: [250, 500, 750],
  capacityMode: "none",
  uniformCapacity: null,
  warehouseOverrides: [{ id: "CHI", status: "forced_open" }],
  customerOverrides: [],
  gap: 0,
  timeLimitSec: 120,
};

const solvedResult = {
  status: "optimal" as const,
  objective: 12345,
  runTimeSec: 0.5,
  quality: "Optimal",
  edges: [{ fromId: "CHI", toId: "C1", flow: 100, distance: 900 }],
  metrics: { weightedAvgDistance: 900, bandCoverage: [], utilizationByNode: [] },
  details: { openWarehouseIds: ["CHI"], assignments: [] },
  solverUsed: "CBC (PuLP)",
  infeasibilityReason: null,
};

const baseScenario = {
  id: 1,
  name: "3 Warehouses",
  modelId: "p-median-us",
  inputs: pmedianInputs,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

const unsolvedScenario = { ...baseScenario, result: null, stale: false };
const staleSolvedScenario = { ...baseScenario, result: solvedResult, stale: true };
const freshSolvedScenario = { ...baseScenario, result: solvedResult, stale: false };

const dataset = {
  warehouses: [{ id: "CHI", city: "Chicago", state: "IL", lat: 41.88, lng: -87.62 }],
  customers: [{ id: "C1", city: "New York", state: "NY", lat: 40.71, lng: -74.0, demand: 100 }],
};

const mockUpdateScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockSolveScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };

vi.mock("@workspace/api-client-react", () => ({
  useGetCurrentAuthUser: vi.fn(() => ({ data: { user: null } })), // IPD1.11: WatBotPanel mounts CohortPrivacyBanner
  useListScenarios: vi.fn(),
  useGetScenario: vi.fn(),
  useGetDataset: vi.fn(() => ({ data: dataset })),
  useUpdateScenario: vi.fn(() => mockUpdateScenario),
  // chen-bands-units, T14 - field-scoped distanceBands PATCH. Minimal mock;
  // only Workspace.test.tsx asserts on its call args (Save-bands routing).
  useUpdateDistanceBands: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useUpdateInboundDistanceBands: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useSolveScenario: vi.fn(() => mockSolveScenario),
  useFetchRoadDistances: vi.fn(() => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false })),
  useCreateScenario: vi.fn(() => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })),
  useCloneScenario: vi.fn(() => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })),
  useDeleteScenario: vi.fn(() => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })),
  useResetScenarioToBaseline: vi.fn(() => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })),
  useGetSolveJob: vi.fn(() => ({ data: undefined })),
  // Bundle 6 T2 fix — Input Map now auto-opens on mount (one-shot seed), so
  // PMedianInputMap renders unconditionally and calls
  // useSupportsAddedCustomerExclusion, which unconditionally reads
  // `.capabilities` off this mock; a bare id/countryBounds entry (never
  // exercised before, since Input Map was never rendered by default) crashes.
  useGetWatBotStatus: vi.fn(() => ({ data: { available: true, studentRemaining: 50, studentResetAt: null, projectCapReached: false } })),
  useCreateWatBotConversation: vi.fn(() => ({ mutateAsync: vi.fn() })),
  getGetWatBotStatusQueryKey: vi.fn(() => ["watbot-status"]),
  useListModels: vi.fn(() => ({
    data: [
      {
        id: "p-median-us",
        distanceUnit: "mi",
        countryBounds: { sw: [24, -125], ne: [50, -66] },
        capabilities: {
          supportsP: true,
          capacityModes: ["none", "uniform", "per_wh"],
          demandEditable: true,
          outputGrids: ["openWarehouses", "assignments", "costSummary", "serviceStats"],
          supportsFacilityStatus: true,
          supportsReferenceDistances: true,
          supportsAddedCustomerExclusion: true,
        },
      },
    ],
  })),
  getGetScenarioQueryKey: vi.fn((id: number) => ["scenarios", id]),
  getListScenariosQueryKey: vi.fn(() => ["scenarios"]),
  getGetSolveJobQueryKey: vi.fn((scenarioId: number, jobId: number) => ["solve-jobs", scenarioId, jobId]),
  useLogoutUser: vi.fn(() => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })),
  getGetCurrentAuthUserQueryKey: vi.fn(() => ["getCurrentAuthUser"]),
  getGetDatasetQueryKey: vi.fn(() => ["dataset"]),
  usePrecheckScenario: vi.fn(() => ({ data: { ok: true, errors: [] } })),
  getPrecheckScenarioQueryKey: vi.fn((id: number) => ["precheck", id]),
  getGetScenarioDistanceTableQueryKey: vi.fn((id: number, params?: unknown) => ["distance-table", id, params]),
}));

import { Workspace } from "@/pages/Workspace";
import { useGetScenario, useListScenarios, useGetSolveJob, useListModels } from "@workspace/api-client-react";

const mockUseGetScenario = vi.mocked(useGetScenario);
const mockUseListScenarios = vi.mocked(useListScenarios);
const mockUseGetSolveJob = vi.mocked(useGetSolveJob);

function mockScenarios(list: Array<typeof baseScenario & { result: unknown; stale: boolean }>) {
  mockUseGetScenario.mockReturnValue({ data: list[0] } as unknown as ReturnType<typeof useGetScenario>);
  mockUseListScenarios.mockReturnValue({ data: list } as unknown as ReturnType<typeof useListScenarios>);
}

function renderWorkspace(modelId: "p-median-us" | "super-model" = "p-median-us") {
  return render(<Workspace modelId={modelId} userEmail="student@example.com" />);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockUseGetSolveJob.mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useGetSolveJob>);
});

describe("Workspace — MPR-5 state and navigation", () => {
  it("keeps stale results viewable, with a red Objective box and no banner (O3, MQF-1)", () => {
    mockScenarios([{ ...baseScenario, result: solvedResult, stale: true }]);
    renderWorkspace();
    const map = screen.getByTestId("sidebar-output-output-map");
    expect(map).not.toBeDisabled();
    expect(screen.getByTestId("sidebar-results-stale-tag")).toBeInTheDocument();
    fireEvent.click(map);
    expect(screen.getByTestId("output-map-tab")).toBeInTheDocument();
    expect(screen.getByTestId("objective-box")).toHaveClass("bg-destructive/10");
    expect(screen.queryByTestId("stale-output-banner")).not.toBeInTheDocument();
  });

  it("a stale non-map output view (Compare) keeps the banner with the last solve's P and a working Run Optimizer (MQF-1b)", () => {
    mockScenarios([{ ...baseScenario, result: solvedResult, stale: true }]);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-output-compare"));
    // MUX-2: the locked Compare notice is also role="status" (one solved scenario), so address the banner by testid.
    expect(screen.getByTestId("stale-output-banner")).toHaveTextContent("Your inputs changed after this result.");
    expect(screen.getByTestId("stale-output-banner")).toHaveTextContent("(P 1)");
    expect(screen.getByTestId("compare-tab")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-stale-banner-run-optimizer"));
    expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1);
  });

  it("a fresh result shows no banner on a non-map view (MQF-1b)", () => {
    mockScenarios([{ ...baseScenario, result: solvedResult, stale: false }]);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-output-compare"));
    expect(screen.queryByTestId("stale-output-banner")).not.toBeInTheDocument();
  });

  it("shows a normal Objective box and no stale tag on a fresh result", () => {
    mockScenarios([{ ...baseScenario, result: solvedResult, stale: false }]);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-output-output-map"));
    expect(screen.getByTestId("objective-box")).not.toHaveClass("bg-destructive/10");
    expect(screen.queryByTestId("sidebar-results-stale-tag")).not.toBeInTheDocument();
  });

  it("disables results until the scenario has any run", () => {
    mockScenarios([{ ...baseScenario, result: null, stale: false }]);
    renderWorkspace();
    expect(screen.getByTestId("sidebar-output-output-map")).toHaveAttribute("aria-describedby", expect.stringContaining("sidebar-reason-")); // MPF-10
  });

  it("flags a name that disagrees with P (F8) and its Rename action starts the sidebar rename", () => {
    mockScenarios([{ ...baseScenario, name: "Baseline P=3", inputs: { ...pmedianInputs, p: 4 }, result: null, stale: false }]);
    renderWorkspace();
    expect(screen.getByTestId("name-mismatch-notice")).toHaveTextContent("name says P=3, but its settings say P 4");
    fireEvent.click(screen.getByTestId("button-name-mismatch-rename"));
    expect(screen.getByTestId("input-rename-scenario-1")).toBeInTheDocument();
  });

  it("shows no notice when the name agrees with P or names none", () => {
    mockScenarios([{ ...baseScenario, name: "Baseline P=4", inputs: { ...pmedianInputs, p: 4 }, result: null, stale: false }]);
    renderWorkspace();
    expect(screen.queryByTestId("name-mismatch-notice")).not.toBeInTheDocument();
  });

  it("makes the skip link the first focusable element and points it at the content region (F24)", () => {
    mockScenarios([{ ...baseScenario, result: null, stale: false }]);
    renderWorkspace();
    const first = document.querySelector<HTMLElement>("a[href], button, input, [tabindex='0']");
    expect(first).toBe(screen.getByTestId("link-skip-to-content"));
    expect(document.getElementById("tab-content-region")).toBe(screen.getByTestId("tab-content-region"));
  });

  it("contains the tab content's z-index stack so map overlays (z-50) cannot paint over the sidebar flyout (MMO-5b)", () => {
    mockScenarios([{ ...baseScenario, result: null, stale: false }]);
    renderWorkspace();
    expect(screen.getByTestId("tab-content-region")).toHaveClass("isolate");
  });

  it("shows the chapter's first-run layout, with numbered steps, when there is no scenario (F31)", () => {
    mockUseGetScenario.mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [] } as unknown as ReturnType<typeof useListScenarios>);
    renderWorkspace();
    expect(screen.getByRole("heading", { name: /where AL's Athletics should keep its warehouses/ })).toBeInTheDocument();
    expect(screen.getByTestId("first-run-steps").querySelectorAll("li")).toHaveLength(3);
    expect(screen.getByTestId("button-create-first-scenario")).toBeInTheDocument();
    // This fixture's manifest has no tutor questions, so no Ask WatBot chip.
    expect(screen.queryByTestId("button-first-run-ask-watbot")).not.toBeInTheDocument();
  });

  it("offers an Ask WatBot chip that opens the panel when the model has a starter question (F31)", async () => {
    const base = vi.mocked(useListModels)().data as Array<Record<string, unknown>>;
    vi.mocked(useListModels).mockReturnValue({
      data: [{ ...base[0], tutor: { fixedQuestions: [{ id: "q1", text: "Why these warehouses?", tab: null }] } }],
    } as unknown as ReturnType<typeof useListModels>);
    mockUseGetScenario.mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [] } as unknown as ReturnType<typeof useListScenarios>);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-first-run-ask-watbot"));
    await waitFor(() => expect(screen.getByTestId("watbot-panel")).toBeInTheDocument());
    // MUX-3: the Ask chip still opens the panel; closing returns focus to the chip, not a (header) button.
    fireEvent.click(screen.getByRole("button", { name: "Close WatBot panel" }));
    expect(screen.getByTestId("button-first-run-ask-watbot")).toHaveFocus();
  });

  it("F29: one h1 (the chapter title) and a <main> landmark that the skip link targets", () => {
    mockScenarios([{ ...baseScenario, result: null, stale: false }]);
    renderWorkspace();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toBe(screen.getByTestId("workspace-chapter-title"));
    expect(screen.getByRole("main")).toBe(document.getElementById("tab-content-region"));
    expect(screen.getByTestId("link-skip-to-content")).toHaveAttribute("href", "#tab-content-region");
  });

  it("F2: Escape closes WatBot and returns focus to the opener", async () => {
    mockScenarios([{ ...baseScenario, result: null, stale: false }]);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-watbot"));
    const input = await screen.findByRole("textbox", { name: "Ask WatBot" });
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("watbot-panel")).not.toBeInTheDocument());
    expect(screen.getByTestId("button-watbot")).toHaveFocus();
  });

  // O14 — the labeled sidebar stays open down to 1024px; the rail is the default only below it.
  describe("sidebar default by width (O14)", () => {
    const original = window.matchMedia;
    const atWidth = (w: number) => {
      window.matchMedia = ((q: string) => {
        const max = Number(/max-width:\s*(\d+)px/.exec(q)?.[1] ?? Infinity);
        return { matches: w <= max, media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as MediaQueryList;
      }) as typeof window.matchMedia;
    };
    afterEach(() => { window.matchMedia = original; });

    it.each([[1440, "false"], [1180, "false"], [1024, "false"], [1023, "true"], [768, "true"]])("at %ipx the sidebar's data-collapsed is %s", (w, collapsed) => {
      atWidth(w);
      mockScenarios([{ ...baseScenario, result: null, stale: false }]);
      renderWorkspace();
      expect(screen.getByTestId("sidebar-tree")).toHaveAttribute("data-collapsed", collapsed);
    });
  });
});
describe("Workspace — MUX-3 WatBot launcher placement", () => {
  const launcherInside = (id: string) => within(screen.getByTestId(id)).queryByTestId("button-watbot");
  it("is not in the header; it sits on the Input Map and Output Map only", () => {
    mockScenarios([{ ...baseScenario, result: solvedResult, stale: false }]);
    renderWorkspace();
    expect(screen.getByTestId("button-watbot").closest("header")).toBeNull();   // Input Map (default view)
    expect(launcherInside("input-map-tab")).not.toBeNull();
    fireEvent.click(screen.getByTestId("sidebar-output-output-map"));
    expect(launcherInside("output-map-tab")).not.toBeNull();
    fireEvent.click(screen.getByTestId("sidebar-input-warehouses"));
    expect(screen.queryByTestId("button-watbot")).toBeNull();
    fireEvent.click(screen.getByTestId("sidebar-output-compare"));
    expect(screen.queryByTestId("button-watbot")).toBeNull();
  });

  it("opens and closes the panel, aria-pressed follows, and closing on a map returns focus to the launcher", () => {
    mockScenarios([{ ...baseScenario, result: null, stale: false }]);
    renderWorkspace();
    const btn = screen.getByTestId("button-watbot");
    expect(btn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(btn);
    expect(screen.getByTestId("watbot-panel")).toBeInTheDocument();
    expect(btn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Close WatBot panel" }));
    expect(btn).toHaveFocus();
    fireEvent.click(btn); fireEvent.click(btn);
    expect(screen.queryByTestId("watbot-panel")).toBeNull();
  });
});
