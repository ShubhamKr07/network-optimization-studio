import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { UnitProvider } from "@/contexts/UnitContext";
import { toast as mockToast } from "@/hooks/use-toast";

// chen-bands-units, Part D — components rendered inside this tree now read the
// display-unit preference via useDisplayUnit(), which throws without a
// provider. main.tsx already wraps the real app (T10); these tests render the
// component directly, so they need the same ancestor. RTL's `wrapper` option is
// used rather than a wrapping element so `rerender` keeps the provider too.
const render = (
  ui: Parameters<typeof rtlRender>[0],
  options?: Parameters<typeof rtlRender>[1],
) => rtlRender(ui, { wrapper: UnitProvider, ...options });


// MPR-4a — header behaviour: Run optimizer is dialog-free. Own file (own fixtures,
// dynamic hook mocks) like Workspace.StaleOutputs.test.tsx; MPR-4b extends it.

vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));

vi.mock("wouter", () => ({
  useSearch: vi.fn(() => "?scenario=1"),
  useLocation: () => ["/chapter-3", vi.fn()],
}));

const mockQueryClient = { invalidateQueries: vi.fn(), setQueryData: vi.fn(), removeQueries: vi.fn() };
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

const baseScenario = {
  id: 1,
  name: "3 Warehouses",
  modelId: "p-median-us",
  inputs: pmedianInputs,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

const unsolvedScenario = { ...baseScenario, result: null, stale: false };

const dataset = {
  warehouses: [{ id: "CHI", city: "Chicago", state: "IL", lat: 41.88, lng: -87.62 }],
  customers: [{ id: "C1", city: "New York", state: "NY", lat: 40.71, lng: -74.0, demand: 100 }],
};

const mockUpdateScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockSolveScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockDeleteScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };

vi.mock("@workspace/api-client-react", () => ({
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
  useDeleteScenario: vi.fn(() => mockDeleteScenario),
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
  // MPR-11 N3 — the kept-working success path reads the refreshed row through the plain getter.
  getScenario: vi.fn(),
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

import { toast } from "@/hooks/use-toast";
import { Workspace } from "@/pages/Workspace";
import { useGetScenario, useListScenarios, useGetSolveJob, getScenario as fetchScenario } from "@workspace/api-client-react";
import { useSearch } from "wouter";
const mockFetchScenario = vi.mocked(fetchScenario);
const mockUseSearch = vi.mocked(useSearch);

const mockUseGetScenario = vi.mocked(useGetScenario);
const mockUseListScenarios = vi.mocked(useListScenarios);
const mockUseGetSolveJob = vi.mocked(useGetSolveJob);

function mockScenario(scenario: typeof unsolvedScenario) {
  mockUseGetScenario.mockReturnValue({ data: scenario } as unknown as ReturnType<typeof useGetScenario>);
  mockUseListScenarios.mockReturnValue({ data: [scenario] } as unknown as ReturnType<typeof useListScenarios>);
}

function renderWorkspace() {
  return render(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockUseSearch.mockReturnValue("?scenario=1");
  mockUseGetSolveJob.mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useGetSolveJob>);
});


const failedJob = (jobId: number) =>
  (jobId
    ? { data: { id: 77, status: "failed", errorMessage: "Solver ran out of time.", queuedAt: "2026-01-01T00:00:00Z", startedAt: "2026-01-01T00:00:01Z", finishedAt: "2026-01-01T00:00:04Z" } }
    : { data: undefined }) as unknown as ReturnType<typeof useGetSolveJob>;

describe("Workspace header — dialog-free Run optimizer (MPR-4a)", () => {
  it("with no scenario: disabled with title 'Create a scenario first'", () => {
    mockUseGetScenario.mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [] } as unknown as ReturnType<typeof useListScenarios>);
    renderWorkspace();
    const run = screen.getByTestId("button-run-optimizer");
    expect(run).toBeDisabled();
    expect(run).toHaveAttribute("title", "Create a scenario first");
    expect(run).toHaveAttribute("aria-describedby", "run-optimizer-reason");
    expect(screen.getByTestId("run-optimizer-reason")).toHaveTextContent("Create a scenario first");
  });

  it("with a scenario: starts the solve directly (POST /solve) and never renders a solve-dialog-* element", () => {
    mockScenario(unsolvedScenario);
    renderWorkspace();
    const run = screen.getByTestId("button-run-optimizer");
    expect(run).toBeEnabled();
    expect(run).not.toHaveAttribute("title");
    fireEvent.click(run);
    expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1);
    expect(mockSolveScenario.mutate.mock.calls[0][0]).toEqual({ scenarioId: 1 });
    expect(document.querySelector('[data-testid^="solve-dialog-"]')).toBeNull();
    expect(screen.getByTestId("solve-progress-overlay")).toBeInTheDocument();
  });

  it("Keep working closes the overlay while the solve keeps running", () => {
    mockScenario(unsolvedScenario);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    fireEvent.click(screen.getByTestId("solve-progress-keep-working"));
    expect(screen.queryByTestId("solve-progress-overlay")).toBeNull();
    expect(screen.getByTestId("button-run-optimizer")).toBeDisabled();
    expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("scenario-chip-solving")).toHaveTextContent(/^Solving… \d+ s$/);
  });

  it("a failure after Keep working brings the overlay's error card back", () => {
    mockScenario(unsolvedScenario);
    mockSolveScenario.mutate.mockImplementation((_v: unknown, opts: { onSuccess: (j: { jobId: number }) => void }) => opts.onSuccess({ jobId: 77 }));
    const view = renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    fireEvent.click(screen.getByTestId("solve-progress-keep-working"));
    expect(screen.queryByTestId("solve-progress-overlay")).toBeNull();
    mockUseGetSolveJob.mockImplementation(((_s: number, jobId: number) => failedJob(jobId)) as never);
    view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    expect(screen.getByTestId("solve-progress-error")).toHaveTextContent("Solver ran out of time.");
  });

  it("the overlay's 'Adjust & re-solve' opens Optimization Parameters", () => {
    mockScenario(unsolvedScenario);
    mockSolveScenario.mutate.mockImplementation((_v: unknown, opts: { onSuccess: (j: { jobId: number }) => void }) => opts.onSuccess({ jobId: 77 }));
    mockUseGetSolveJob.mockImplementation(((_s: number, jobId: number) => failedJob(jobId)) as never);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    fireEvent.click(screen.getByTestId("solve-progress-adjust"));
    expect(screen.getByTestId("optimization-parameters-tab")).toBeInTheDocument();
    expect(screen.queryByTestId("solve-progress-overlay")).toBeNull();
    expect(screen.getByTestId("run-pointer")).toHaveTextContent("Ready? Use Run Optimizer at the top right, or press Ctrl ↵.");
  });
});

describe("Workspace header — settings, chip, shortcuts (MPR-4b)", () => {
  it("moves unit and theme into a gear popover that the gear toggles", async () => {
    mockScenario(unsolvedScenario);
    renderWorkspace();
    expect(screen.queryByRole("group", { name: "Distance units" })).toBeNull();
    const gear = screen.getByRole("button", { name: "Display settings: units and theme" });
    await userEvent.click(gear);
    expect(screen.getByRole("group", { name: "Distance units" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Theme" })).toBeTruthy();
    expect(screen.getByText("Applies to every model. Auto uses each model's own unit.")).toBeTruthy();
    await userEvent.click(gear);
    expect(screen.queryByRole("group", { name: "Distance units" })).toBeNull();
  });

  it("the chip shows the scenario name and P, and the subtitle is 13px", () => {
    mockScenario(unsolvedScenario);
    renderWorkspace();
    expect(screen.getByTestId("scenario-chip-name")).toHaveTextContent("3 Warehouses");
    expect(screen.getByTestId("scenario-chip-p")).toHaveTextContent("P 1");
    expect(screen.getByTestId("workspace-chapter-subtitle").className).toContain("text-[13px]");
  });

  it("shows Save this run only while viewing an older run", () => {
    const resultA = { status: "optimal" as const, objective: 1, runTimeSec: 0.1, quality: "Proven optimal", edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null };
    mockSolveScenario.mutate.mockImplementation((_v: unknown, opts: { onSuccess: (j: { jobId: number }) => void }) => opts.onSuccess({ jobId: 7 }));
    mockUseGetSolveJob.mockImplementation(((_s: number, jobId: number) => (jobId ? { data: { id: 7, status: "succeeded" } } : { data: undefined })) as never);
    mockScenario(unsolvedScenario);
    const view = renderWorkspace();
    const solveAgain = (objective: number) => {
      fireEvent.click(screen.getByTestId("button-run-optimizer"));
      mockScenario({ ...unsolvedScenario, result: { ...resultA, objective }, stale: false } as never);
      view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    };
    solveAgain(1);
    expect(screen.queryByTestId("button-result-back")).toBeNull(); // one run: no stepper
    solveAgain(2);
    expect(screen.queryByTestId("button-save-as-scenario")).toBeNull(); // latest run
    // MPR-10b (F9): the position is labelled, grouped and explained.
    expect(screen.getByTestId("text-result-history-latest")).toHaveTextContent("latest");
    expect(screen.getByRole("group", { name: "Runs of this scenario" })).toHaveAttribute("title", expect.stringContaining("this session"));
    fireEvent.click(screen.getByTestId("button-result-back"));
    expect(screen.getByTestId("text-result-history-latest")).toHaveTextContent("earlier run");
    expect(within(screen.getByTestId("older-run-banner")).getByTestId("button-save-as-scenario")).toHaveTextContent("Save This Run As a New Scenario");
    expect(within(screen.getByRole("group", { name: "Runs of this scenario" })).queryByTestId("button-save-as-scenario")).toBeNull();
  });

  it("N7: stepping back shows the viewed run's P in the chip, and the strip does not repeat the older-run banner", () => {
    const result = { status: "optimal" as const, objective: 1, runTimeSec: 0.1, quality: "Proven optimal", edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null };
    mockSolveScenario.mutate.mockImplementation((_v: unknown, opts: { onSuccess: (j: { jobId: number }) => void }) => opts.onSuccess({ jobId: 7 }));
    mockUseGetSolveJob.mockImplementation(((_s: number, jobId: number) => (jobId ? { data: { id: 7, status: "succeeded" } } : { data: undefined })) as never);
    mockScenario(unsolvedScenario);
    const view = renderWorkspace();
    const solveAt = (p: number, objective: number) => {
      fireEvent.click(screen.getByTestId("button-run-optimizer"));
      mockScenario({ ...unsolvedScenario, inputs: { ...pmedianInputs, p }, result: { ...result, objective }, stale: false } as never);
      view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    };
    solveAt(1, 1);
    solveAt(3, 2);
    expect(screen.getByTestId("scenario-chip-p")).toHaveTextContent("P 3");
    fireEvent.click(screen.getByTestId("button-result-back"));
    expect(screen.getByTestId("scenario-chip-p")).toHaveTextContent("P 1");
    // one visible message: the banner owns it, the strip keeps a screen-reader copy only
    const strip = screen.getByTestId("run-optimizer-reason");
    expect(strip.querySelector(".sr-only")).not.toBeNull();
    expect(screen.getByTestId("older-run-banner")).toHaveTextContent("You're viewing run 1 of 2");
  });

  it("a refetch that returns a NEW object for the same result is not a second run (MPR-10c F5)", () => {
    const mk = () => ({ status: "optimal" as const, objective: 1, runTimeSec: 0.1, quality: "Proven optimal", edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null });
    const solved = (result: ReturnType<typeof mk>, solvedAt: string) => ({ ...unsolvedScenario, result, solvedAt, resultRunId: 5, stale: false }) as never;
    mockScenario(solved(mk(), "2026-01-01T00:00:01Z"));
    const view = renderWorkspace();
    mockScenario(solved(mk(), "2026-01-01T00:00:01Z")); // distinct object, same run
    view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    expect(screen.queryByTestId("button-result-back")).toBeNull();
    expect(screen.queryByTestId("text-result-history-latest")).toBeNull();
  });

  it("a reused-result solve (same result, newer solvedAt) IS a new run (MPR-10c F5)", () => {
    const result = { status: "optimal" as const, objective: 1, runTimeSec: 0.1, quality: "Proven optimal", edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null };
    const solved = (solvedAt: string, runId: number) => ({ ...unsolvedScenario, result, solvedAt, resultRunId: runId, stale: false }) as never;
    mockScenario(solved("2026-01-01T00:00:01Z", 5));
    const view = renderWorkspace();
    mockScenario(solved("2026-01-01T00:00:09Z", 6));
    view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    expect(screen.getByTestId("text-result-history-latest")).toHaveTextContent("latest");
  });

  it("Cmd/Ctrl+Enter runs the optimizer; ignored while Run is disabled", () => {
    mockScenario(unsolvedScenario);
    renderWorkspace();
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1);
    // the solve is now in flight, so Run is disabled
    expect(screen.getByTestId("button-run-optimizer")).toBeDisabled();
    fireEvent.keyDown(window, { key: "Enter", metaKey: true });
    expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1);
  });

  it("Cmd/Ctrl+Enter with no scenario does nothing", () => {
    mockUseGetScenario.mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [] } as unknown as ReturnType<typeof useListScenarios>);
    renderWorkspace();
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    expect(mockSolveScenario.mutate).not.toHaveBeenCalled();
  });

  it("the create dialog labels its input and words the help by P support", async () => {
    mockScenario(unsolvedScenario);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-create-scenario"));
    expect(screen.getByLabelText("Scenario name")).toBe(screen.getByTestId("input-new-scenario-name"));
    expect(screen.getByText("Change P and other settings later under Optimization parameters.")).toBeTruthy();
  });

  it("toasts once per completed solve, even when two solves return deep-equal results", () => {
    const result = { status: "optimal" as const, objective: 1, runTimeSec: 0.1, quality: "Proven optimal", terminationReason: "optimality_proven", achievedGap: 0, solutionStatus: "optimal", edges: [], metrics: {}, details: { openWarehouseIds: ["CHI"] }, solverUsed: "CBC", infeasibilityReason: null };
    let nextJob = 7;
    mockSolveScenario.mutate.mockImplementation((_v: unknown, opts: { onSuccess: (j: { jobId: number }) => void }) => opts.onSuccess({ jobId: nextJob }));
    mockUseGetSolveJob.mockImplementation(((_s: number, jobId: number) => (jobId ? { data: { id: jobId, status: "succeeded" } } : { data: undefined })) as never);
    mockScenario(unsolvedScenario);
    const view = renderWorkspace();
    const solveOnce = (jobId: number, solvedAt: string) => {
      nextJob = jobId;
      fireEvent.click(screen.getByTestId("button-run-optimizer"));
      // a fresh row object each time but the SAME result reference (React Query structural sharing on the server cache-hit path)
      mockScenario({ ...unsolvedScenario, result, solvedAt, resultRunId: jobId, stale: false } as never);
      view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    };
    solveOnce(7, "2026-01-01T00:00:01Z");
    expect(vi.mocked(toast)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toast).mock.calls[0][0]).toEqual({ title: "Solved · Proven optimal · 1 warehouse open" });
    solveOnce(8, "2026-01-01T00:00:09Z");
    expect(vi.mocked(toast)).toHaveBeenCalledTimes(2);
  });

  it("toasts the truthful no-plan wording, not 'Solved · … 0 warehouses open', for an infeasible result (MPR-9b F3)", () => {
    const result = { status: "infeasible" as const, objective: 0, runTimeSec: 0.1, quality: "Infeasible", terminationReason: "infeasible", achievedGap: null, solutionStatus: "infeasible", edges: [], metrics: {}, details: { openWarehouseIds: [] }, solverUsed: "CBC", infeasibilityReason: null };
    mockSolveScenario.mutate.mockImplementation((_v: unknown, opts: { onSuccess: (j: { jobId: number }) => void }) => opts.onSuccess({ jobId: 9 }));
    mockUseGetSolveJob.mockImplementation(((_s: number, jobId: number) => (jobId ? { data: { id: jobId, status: "succeeded" } } : { data: undefined })) as never);
    mockScenario(unsolvedScenario);
    const view = renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    mockScenario({ ...unsolvedScenario, result, solvedAt: "2026-01-01T00:00:01Z", resultRunId: 9, stale: false } as never);
    view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    expect(vi.mocked(toast)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toast).mock.calls[0][0]).toEqual({ title: "No plan meets these settings" });
  });
});


describe("Workspace header — P bound, no-plan recovery, draft blocking (MPR-10c)", () => {
  const openParams = () => fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
  const withP = (p: number, extra: Record<string, unknown> = {}) =>
    ({ ...unsolvedScenario, inputs: { ...pmedianInputs, p, ...extra }, result: null, stale: false });

  it("F1: P above the candidate count blocks Run, says so, and bounds the slider and quick-picks", () => {
    mockScenario(withP(5, { warehouseOverrides: [] }) as never);
    renderWorkspace();
    const run = screen.getByTestId("button-run-optimizer");
    expect(run).toBeDisabled();
    expect(screen.getByTestId("run-optimizer-reason")).toHaveTextContent("P can't exceed 1 candidate.");
    openParams();
    expect(screen.getByTestId("slider-p-value").querySelector('[role="slider"]')).toHaveAttribute("aria-valuemax", "1");
    expect(screen.getByTestId("text-p-problem")).toHaveTextContent("P can't exceed 1 candidate.");
    expect(screen.queryByTestId("run-pointer")).toBeNull();
    for (const n of [2, 3, 4, 5, 6, 7]) expect(screen.queryByTestId(`button-p-quick-${n}`)).toBeNull();
  });

  it("F1: forced-open sites above P block Run too", () => {
    mockScenario(withP(1, { warehouseOverrides: [{ id: "CHI", status: "forced_open" }, { id: "DAL", status: "forced_open" }] }) as never);
    renderWorkspace();
    expect(screen.getByTestId("button-run-optimizer")).toBeDisabled();
    expect(screen.getByTestId("run-optimizer-reason")).toHaveTextContent("2 sites are forced open, more than P (1).");
  });

  it("F2: an infeasible result names the cause and 'Change settings' opens Optimization Parameters; no map, no 'No plan found' chip", () => {
    const result = { status: "infeasible" as const, objective: 0, runTimeSec: 0.1, quality: "Infeasible", terminationReason: "infeasible", achievedGap: null, solutionStatus: "infeasible", edges: [], metrics: {}, details: { openWarehouseIds: [] }, solverUsed: "CBC", infeasibilityReason: "Model is infeasible" };
    mockScenario({ ...withP(5, { warehouseOverrides: [] }), result, solvedAt: "2026-01-01T00:00:01Z", resultRunId: 9 } as never);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-output-output-map"));
    expect(screen.getByTestId("output-map-narrative-summary")).toHaveTextContent(/^No plan meets these settings\.$/);
    expect(screen.getByTestId("result-card-cause")).toHaveTextContent("P is 5, but only 1 candidate can open.");
    expect(screen.queryByTestId("result-card-quality")).toBeNull();
    expect(screen.queryByTestId("output-map-toggles")).toBeNull();
    fireEvent.click(screen.getByTestId("button-change-settings"));
    expect(screen.getByTestId("optimization-parameters-tab")).toBeInTheDocument();
  });

  // MPF-9 (N3): the same no-plan card on every result tab, never a table of zeros.
  it.each(["cost-summary", "service-stats", "open-warehouses", "customer-assignments", "flows", "compare"])(
    "N3: the %s tab shows the no-plan card with the cause and Change settings",
    entity => {
      const result = { status: "infeasible" as const, objective: 0, runTimeSec: 0.1, quality: "Infeasible", terminationReason: "infeasible", achievedGap: null, solutionStatus: "infeasible", edges: [], metrics: {}, details: { openWarehouseIds: [] }, solverUsed: "CBC", infeasibilityReason: "Model is infeasible" };
      mockScenario({ ...withP(5, { warehouseOverrides: [] }), result, solvedAt: "2026-01-01T00:00:01Z", resultRunId: 9 } as never);
      renderWorkspace();
      const entry = screen.queryByTestId(`sidebar-output-${entity}`);
      if (!entry) return; // this model's manifest does not list the grid
      fireEvent.click(entry);
      expect(screen.getByTestId("no-plan-card")).toHaveTextContent("No plan meets these settings");
      expect(screen.getByTestId("no-plan-card-cause")).toHaveTextContent("P is 5, but only 1 candidate can open.");
      fireEvent.click(screen.getByTestId("button-change-settings"));
      expect(screen.getByTestId("optimization-parameters-tab")).toBeInTheDocument();
    },
  );

  it("MPF-9c: the no-plan card on Cost Summary keeps the floor-exceeds-max explanation", () => {
    const details = { openWarehouseIds: [], coverageFloorDemand: 500, maxCoverableDemand: 400, model1: { openWarehouseIds: ["DAL", "LA"], coveredDemand: 400, coveragePct: 80, weightedAvgDistance: 300, optimal: true } };
    const result = { status: "infeasible" as const, objective: 0, runTimeSec: 0.1, quality: "Infeasible", terminationReason: "infeasible", achievedGap: null, solutionStatus: "infeasible", edges: [], metrics: {}, details, solverUsed: "CBC", infeasibilityReason: "Model is infeasible" };
    mockScenario({ ...withP(5, { warehouseOverrides: [] }), result, solvedAt: "2026-01-01T00:00:01Z", resultRunId: 9 } as never);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-output-cost-summary"));
    expect(screen.getByTestId("no-plan-card").querySelector("[data-testid=floor-exceeds-max-alert]")).toHaveTextContent("Coverage floor 500 exceeds the maximum coverable demand 400.");
    expect(screen.getByTestId("floor-exceeds-max-alert")).toHaveTextContent("sites DAL, LA");
  });

  it("F4: an invalid Max time draft blocks Run with its reason and hides the Ready pointer until corrected", () => {
    mockScenario(withP(1) as never);
    renderWorkspace();
    expect(screen.getByTestId("button-run-optimizer")).toBeEnabled();
    openParams();
    expect(screen.getByTestId("run-pointer")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("input-time-limit"), { target: { value: "0" } });
    expect(screen.getByTestId("button-run-optimizer")).toBeDisabled();
    expect(screen.getByTestId("run-optimizer-reason")).toHaveTextContent("Max time (seconds): Enter a whole number of seconds from 5 to 600.");
    expect(screen.queryByTestId("run-pointer")).toBeNull();
    expect(screen.getByTestId("run-blocked-draft")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("input-time-limit"), { target: { value: "60" } });
    expect(screen.getByTestId("button-run-optimizer")).toBeEnabled();
    expect(screen.getByTestId("run-pointer")).toBeInTheDocument();
  });
});


// MPR-11 SF1 / N2 / N3 — a solve belongs to the scenario that started it.
describe("Workspace — solve tied to its scenario (MPR-11)", () => {
  const scenarioA = { ...unsolvedScenario };
  const scenarioB = { ...unsolvedScenario, id: 2, name: "Other scenario" };
  const jobFor = (status: string) => ({ id: 77, status, error: null, errorCode: null, errorMessage: null, resultSummary: null, queuedAt: "2026-01-01T00:00:00Z", startedAt: "2026-01-01T00:00:01Z", finishedAt: status === "running" ? null : "2026-01-01T00:00:04Z" });
  // The route filters by scenarioId: job 77 belongs to scenario 1, any other scenario 404s.
  // Stable references (a fresh object per render would re-run the poll effect forever).
  const serverPoll = (status: string) => {
    const ok = { data: jobFor(status) }, notFound = { data: undefined, isError: true }, idle = { data: undefined };
    mockUseGetSolveJob.mockImplementation(((sid: number, jid: number) => (jid ? (sid === 1 ? ok : notFound) : idle)) as never);
  };
  const rerenderView = (v: ReturnType<typeof renderWorkspace>) => v.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
  const switchToB = (v: ReturnType<typeof renderWorkspace>) => {
    mockUseSearch.mockReturnValue("?scenario=2");
    mockUseGetScenario.mockReturnValue({ data: scenarioB } as never);
    mockUseListScenarios.mockReturnValue({ data: [scenarioA, scenarioB] } as never);
    mockFetchScenario.mockResolvedValue({ ...scenarioA, resultRunId: 77, solvedAt: "2026-01-01T00:00:04Z" } as never);
    rerenderView(v);
  };
  function keepWorking() {
    mockUseListScenarios.mockReturnValue({ data: [scenarioA, scenarioB] } as never);
    mockUseGetScenario.mockReturnValue({ data: scenarioA } as never);
    mockSolveScenario.mutate.mockImplementation((_v: unknown, opts: { onSuccess: (j: { jobId: number }) => void }) => opts.onSuccess({ jobId: 77 }));
    serverPoll("running");
    const v = renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    fireEvent.click(screen.getByTestId("solve-progress-keep-working"));
    return v;
  }

  it("SF1: Keep working, then switching scenario, polls the ORIGINAL scenario and shows no failure card or chip on B", () => {
    const v = keepWorking();
    expect(screen.getByTestId("scenario-chip-solving")).toBeInTheDocument();
    switchToB(v);
    expect(mockUseGetSolveJob).toHaveBeenLastCalledWith(1, 77, expect.anything());
    expect(screen.queryByTestId("solve-progress-error")).toBeNull();
    expect(screen.queryByTestId("scenario-chip-solving")).toBeNull();
    expect(screen.getByTestId("button-run-optimizer")).toBeDisabled(); // one solve at a time
  });

  it("SF1: A's success after the switch refreshes A (not B) and does not open B's Output Map", async () => {
    const v = keepWorking();
    switchToB(v);
    serverPoll("succeeded");
    mockQueryClient.invalidateQueries.mockClear();
    rerenderView(v);
    const keys = () => mockQueryClient.invalidateQueries.mock.calls.map(c => JSON.stringify((c[0] as { queryKey: unknown }).queryKey));
    await waitFor(() => expect(keys()).toContain(JSON.stringify(["scenarios", 1])));
    expect(keys()).not.toContain(JSON.stringify(["scenarios", 2]));
    expect(screen.queryByTestId("solve-progress-error")).toBeNull();
    expect(screen.queryByTestId("output-map-tab")).toBeNull();
  });

  it("SF1: save-this-run is disabled while a solve is running", () => {
    const result = { status: "optimal" as const, objective: 1, runTimeSec: 0.1, quality: "Proven optimal", edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null };
    mockSolveScenario.mutate.mockImplementation((_v: unknown, opts: { onSuccess: (j: { jobId: number }) => void }) => opts.onSuccess({ jobId: 7 }));
    mockUseGetSolveJob.mockImplementation(((_s: number, jobId: number) => (jobId ? { data: { id: 7, status: "succeeded" } } : { data: undefined })) as never);
    mockScenario(unsolvedScenario);
    const v = renderWorkspace();
    for (const objective of [1, 2]) {
      fireEvent.click(screen.getByTestId("button-run-optimizer"));
      mockScenario({ ...unsolvedScenario, result: { ...result, objective }, stale: false } as never);
      rerenderView(v);
    }
    mockSolveScenario.mutate.mockImplementation(() => undefined); // third solve: enqueued, still running
    mockUseGetSolveJob.mockReturnValue({ data: undefined } as never);
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    fireEvent.click(screen.getByTestId("solve-progress-keep-working"));
    fireEvent.click(screen.getByTestId("button-result-back"));
    expect(screen.getByTestId("button-save-as-scenario")).toBeDisabled();
  });

  it("SF1: deleting the solving scenario ends the poll quietly (no failure card)", async () => {
    const v = keepWorking();
    mockDeleteScenario.mutate.mockImplementation((_v: unknown, opts: { onSuccess: () => void }) => opts.onSuccess());
    // the row is gone, so the server 404s the job too
    const notFound = { data: undefined, isError: true }, idle = { data: undefined };
    mockUseGetSolveJob.mockImplementation(((_s: number, jid: number) => (jid ? notFound : idle)) as never);
    await userEvent.click(screen.getByTestId("button-scenario-menu-1"));
    await userEvent.click(screen.getByTestId("button-delete-scenario-1"));
    fireEvent.click(screen.getByTestId("button-confirm-delete-1"));
    mockUseListScenarios.mockReturnValue({ data: [scenarioB] } as never);
    switchToB(v);
    expect(screen.queryByTestId("solve-progress-error")).toBeNull();
    expect(screen.getByTestId("button-run-optimizer")).toBeEnabled();
  });

  const noPlan = { status: "infeasible" as const, objective: 0, runTimeSec: 0.1, quality: "Infeasible", terminationReason: "infeasible", achievedGap: null, solutionStatus: "infeasible", edges: [], metrics: {}, details: { openWarehouseIds: [] }, solverUsed: "CBC", infeasibilityReason: "Model is infeasible" };
  it("N2: a stale scenario never derives the no-plan cause from the edited P", () => {
    mockScenario({ ...unsolvedScenario, inputs: { ...pmedianInputs, p: 5, warehouseOverrides: [] }, result: noPlan, solvedAt: "2026-01-01T00:00:01Z", resultRunId: 9, stale: true } as never);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-output-output-map"));
    expect(screen.getByTestId("result-card-cause")).not.toHaveTextContent("P is 5");
    expect(screen.getByTestId("result-card-cause")).toHaveTextContent("These settings can't all be met");
  });

  it("N3: a solve superseded by edits during Keep working shows a notice and does not open the Output Map", async () => {
    const v = keepWorking();
    mockFetchScenario.mockResolvedValue({ ...scenarioA, resultRunId: 5 } as never); // the job's run was never published
    serverPoll("succeeded");
    rerenderView(v);
    await waitFor(() => expect(vi.mocked(toast)).toHaveBeenCalledWith(expect.objectContaining({
      title: "Your edits arrived during the solve, so this run was discarded. Run again to see results with your changes.",
    })));
    expect(screen.queryByTestId("output-map-tab")).toBeNull();
  });

  it("N3: a published kept-working solve still opens the Output Map", async () => {
    const v = keepWorking();
    const result = { status: "optimal" as const, objective: 1, runTimeSec: 0.1, quality: "Proven optimal", edges: [], metrics: {}, details: { openWarehouseIds: [] }, solverUsed: "CBC", infeasibilityReason: null };
    const solved = { ...scenarioA, result, resultRunId: 77, solvedAt: "2026-01-01T00:00:04Z", stale: false };
    mockFetchScenario.mockResolvedValue(solved as never);
    mockUseGetScenario.mockReturnValue({ data: solved } as never);
    serverPoll("succeeded");
    rerenderView(v);
    await waitFor(() => expect(mockFetchScenario).toHaveBeenCalledWith(1));
    expect(await screen.findByTestId("output-map-tab")).toBeInTheDocument();
    expect(vi.mocked(toast)).not.toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringContaining("discarded") }));
  });
});

// MPR-11 N1 — source-reading guard: the autosave diff effect must refuse inputs while a past run is on screen.
describe("Workspace autosave diff effect (MPR-11 N1)", () => {
  it("does not enqueue whole-input writes while browsing history", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(__dirname, "../pages/Workspace.tsx"), "utf8");
    const effect = src.slice(src.indexOf("const q = queueFor(currentScenario.id);\n    const record"), src.indexOf("edit(\"inputs\", buildWholeInputPayload()"));
    expect(effect.length).toBeGreaterThan(100); // non-vacuity: found the effect body
    expect(effect).toContain("!browsingHistoryRef.current");
  });
});

describe("Workspace header — Run status and solve surfaces (MPF-1)", () => {
  const netErr = () => Object.assign(new Error("fetch failed"), { name: "NetworkError" });

  it("F8/F10: after Keep working, Run shows a visible reason with the solve's age", () => {
    mockScenario(unsolvedScenario);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    fireEvent.click(screen.getByTestId("solve-progress-keep-working"));
    const reason = screen.getByTestId("run-optimizer-reason");
    expect(reason).toHaveTextContent(/^Solving… \(started \d+ s ago\)/);
    expect(reason.className).not.toContain("sr-only");
    expect(screen.getByTestId("button-run-optimizer")).toHaveAttribute("aria-describedby", "run-optimizer-reason");
  });

  it("F10: the chip's Solving indicator reopens the progress overlay", () => {
    mockScenario(unsolvedScenario);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    fireEvent.click(screen.getByTestId("solve-progress-keep-working"));
    expect(screen.queryByTestId("solve-progress-overlay")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show solve progress" }));
    expect(screen.getByTestId("solve-progress-overlay")).toBeInTheDocument();
  });

  it("F8: browsing an earlier run says why Run is off (visible, not only title)", () => {
    const resultA = { status: "optimal" as const, objective: 1, runTimeSec: 0.1, quality: "Proven optimal", edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null };
    mockSolveScenario.mutate.mockImplementation((_v: unknown, opts: { onSuccess: (j: { jobId: number }) => void }) => opts.onSuccess({ jobId: 7 }));
    mockUseGetSolveJob.mockImplementation(((_s: number, jobId: number) => (jobId ? { data: { id: 7, status: "succeeded" } } : { data: undefined })) as never);
    mockScenario(unsolvedScenario);
    const view = renderWorkspace();
    for (const objective of [1, 2]) {
      fireEvent.click(screen.getByTestId("button-run-optimizer"));
      mockScenario({ ...unsolvedScenario, result: { ...resultA, objective }, stale: false } as never);
      view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    }
    fireEvent.click(screen.getByTestId("button-result-back"));
    expect(screen.getByTestId("run-optimizer-reason")).toHaveTextContent("You're viewing an earlier run.");
    expect(screen.getByTestId("run-optimizer-reason").className).not.toContain("sr-only");
  });

  it("F9: a connectivity failure is ONE surface (the card, no toast) with Try again and no Adjust", () => {
    mockScenario(unsolvedScenario);
    mockSolveScenario.mutate.mockImplementation((_v: unknown, opts: { onError: (e: unknown) => void }) => opts.onError(netErr()));
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    expect(screen.getByTestId("solve-progress-error")).toHaveTextContent("Couldn't reach the server");
    expect(screen.getByTestId("solve-progress-try-again")).toBeInTheDocument();
    expect(screen.queryByTestId("solve-progress-adjust")).toBeNull();
    expect(vi.mocked(mockToast)).not.toHaveBeenCalled();
  });

  it("F9: Try again runs the optimizer again", () => {
    mockScenario(unsolvedScenario);
    mockSolveScenario.mutate
      .mockImplementationOnce((_v: unknown, opts: { onError: (e: unknown) => void }) => opts.onError(netErr()))
      .mockImplementation(() => {});
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    fireEvent.click(screen.getByTestId("solve-progress-try-again"));
    expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("solve-progress-phase")).toBeInTheDocument();
  });

  it("F9: a solver failure keeps Adjust & re-solve and its toast (unchanged)", () => {
    mockScenario(unsolvedScenario);
    mockSolveScenario.mutate.mockImplementation((_v: unknown, opts: { onSuccess: (j: { jobId: number }) => void }) => opts.onSuccess({ jobId: 77 }));
    mockUseGetSolveJob.mockImplementation(((_s: number, jobId: number) => failedJob(jobId)) as never);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    expect(screen.getByTestId("solve-progress-adjust")).toBeInTheDocument();
    expect(screen.queryByTestId("solve-progress-try-again")).toBeNull();
    expect(vi.mocked(mockToast)).toHaveBeenCalledWith(expect.objectContaining({ title: "Solve failed" }));
  });
});
