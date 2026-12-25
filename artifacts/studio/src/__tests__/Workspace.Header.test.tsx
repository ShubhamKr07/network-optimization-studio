import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent } from "@testing-library/react";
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


// MPR-4a — header behaviour: Run optimizer is dialog-free. Own file (own fixtures,
// dynamic hook mocks) like Workspace.StaleOutputs.test.tsx; MPR-4b extends it.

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
}));

import { Workspace } from "@/pages/Workspace";
import { useGetScenario, useListScenarios, useGetSolveJob } from "@workspace/api-client-react";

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
    // (MPR-4b: the scenario chip shows "Solving…" here.)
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
    expect(screen.getByTestId("run-pointer")).toHaveTextContent("Ready? Use Run optimizer at the top right, or press ⌘ ↵.");
  });
});
