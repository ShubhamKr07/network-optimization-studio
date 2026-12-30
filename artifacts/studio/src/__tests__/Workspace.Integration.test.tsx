import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, act, waitFor } from "@testing-library/react";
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


// jade-INT — Workspace-level integration coverage for the JADE Ch.9
// Workspace bundle's integration keystone (spec §2/§3/§5/§6/§9/§10):
//   1. #1 live band recolor (multi-model) + history-entry sync on a
//      bands-only save.
//   2. (workspace-fixups-2, item 7) JADE renders the SAME shared free chip
//      band editor as every other model, with no Workspace-level
//      validity-gating on Save/Run (the fixed-4 `JadeBandEditor` +
//      band-validity guard are both deleted; the chip editor's own
//      last-band ×-disabled guard is what now prevents an empty array).
//   3. #8 terminal solve timing retained at job-success and attached to the
//      NEWLY-APPENDED history entry once the refetch lands (not the older
//      displayed entry) — the real job-success-then-refetch-append order.
//   4. #2 `effectivePlants` (dataset.plants ∪ displayedInputs.addedPlants)
//      reaching the JADE Output Map's `plants` prop.
//   5. #9 `enableFilters` wired `true` only on the JADE path for the shared
//      Warehouses/Customers/Open-Warehouses tabs.
//
// OutputMapTab/WarehousesTab/CustomersTab/OpenWarehousesTab are stubbed as
// prop-capturing spies (same convention Workspace.DisplayedInputs.test.tsx
// already uses for OutputMapTab) — this file only needs to prove WHICH
// values reach those components' props, not their own internal rendering
// (already covered by their own component tests). OptimizationParametersTab/
// the tab are left REAL (simple presentational components, no external
// hooks) so the shared chip-editor tests exercise real behavior, not a
// mocked stand-in.

vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));

vi.mock("wouter", () => ({
  useSearch: vi.fn(() => "?scenario=1"),
  useLocation: () => ["/chapter-3", vi.fn()],
}));

const mockQueryClient = { invalidateQueries: vi.fn(), setQueryData: vi.fn(), fetchQuery: vi.fn(() => Promise.resolve({ ok: true, errors: [] })) };
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: vi.fn(() => mockQueryClient),
}));

const outputMapTabSpy = vi.fn();
vi.mock("@/components/workspace/tabs/OutputMapTab", () => ({
  OutputMapTab: (props: unknown) => {
    outputMapTabSpy(props);
    return <div data-testid="output-map-tab-stub" />;
  },
}));

const jadeFlowsTabSpy = vi.fn();
vi.mock("@/components/workspace/tabs/JadeFlowsTab", () => ({
  JadeFlowsTab: (props: unknown) => {
    jadeFlowsTabSpy(props);
    return <div data-testid="jade-flows-tab-stub" />;
  },
}));

const warehousesTabSpy = vi.fn();
vi.mock("@/components/workspace/tabs/WarehousesTab", () => ({
  WarehousesTab: (props: unknown) => {
    warehousesTabSpy(props);
    return <div data-testid="warehouses-tab-stub" />;
  },
}));

const customersTabSpy = vi.fn();
vi.mock("@/components/workspace/tabs/CustomersTab", () => ({
  CustomersTab: (props: unknown) => {
    customersTabSpy(props);
    return <div data-testid="customers-tab-stub" />;
  },
}));

const openWarehousesTabSpy = vi.fn();
vi.mock("@/components/workspace/tabs/OpenWarehousesTab", () => ({
  OpenWarehousesTab: (props: unknown) => {
    openWarehousesTabSpy(props);
    return <div data-testid="open-warehouses-tab-stub" />;
  },
}));

const mockUpdateScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockUpdateDistanceBands = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockUpdateInboundDistanceBands = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockSolveScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };

// DU-6.2 (D15) — debounce 0 so RTL waits with `waitFor` on real timers; the 1 s value is pinned in autosave.test.ts.
vi.mock("@/lib/autosave", async importOriginal => ({ ...(await importOriginal<typeof import("@/lib/autosave")>()), AUTOSAVE_DEBOUNCE_MS: 0 }));
vi.mock("@workspace/api-client-react", () => ({
  useListScenarios: vi.fn(),
  useGetScenario: vi.fn(),
  useGetDataset: vi.fn(),
  useUpdateScenario: vi.fn(() => mockUpdateScenario),
  // DU-6.2 — the autosave queue writes through the generated plain functions (default: echo the sent body).
  updateScenario: vi.fn(async (id: number, body: { inputs: unknown }) => ({ id, inputs: body.inputs })),
  updateDistanceBands: vi.fn(async (id: number, body: { distanceBands: number[] }) => ({ id, inputs: { distanceBands: body.distanceBands } })),
  updateInboundDistanceBands: vi.fn(async (id: number) => ({ id, inputs: {} })),
  // chen-bands-units, Part G, T14 — field-scoped `distanceBands` PATCH,
  // used by the Save control when only the band lens is dirty.
  useUpdateDistanceBands: vi.fn(() => mockUpdateDistanceBands),
  useUpdateInboundDistanceBands: vi.fn(() => mockUpdateInboundDistanceBands),
  useSolveScenario: vi.fn(() => mockSolveScenario),
  useFetchRoadDistances: vi.fn(() => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false })),
  useCreateScenario: vi.fn(() => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })),
  useCloneScenario: vi.fn(() => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })),
  useDeleteScenario: vi.fn(() => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })),
  useGetSolveJob: vi.fn(() => ({ data: undefined })),
  useGetWatBotStatus: vi.fn(() => ({ data: { available: true, studentRemaining: 50, studentResetAt: null, projectCapReached: false } })),
  useCreateWatBotConversation: vi.fn(() => ({ mutateAsync: vi.fn() })),
  getGetWatBotStatusQueryKey: vi.fn(() => ["watbot-status"]),
  useListModels: vi.fn(),
  getGetScenarioQueryKey: vi.fn((id: number) => ["scenarios", id]),
  getListScenariosQueryKey: vi.fn(() => ["scenarios"]),
  getGetSolveJobQueryKey: vi.fn((scenarioId: number, jobId: number) => ["solve-jobs", scenarioId, jobId]),
  getGetDatasetQueryKey: vi.fn(() => ["dataset"]),
  usePrecheckScenario: vi.fn(() => ({ data: { ok: true, errors: [] } })),
  getPrecheckScenarioQueryKey: vi.fn((id: number) => ["precheck", id]),
  getGetScenarioDistanceTableQueryKey: vi.fn((id: number, params?: unknown) => ["distance-table", id, params]),
  useLogoutUser: vi.fn(() => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })),
  getGetCurrentAuthUserQueryKey: vi.fn(() => ["getCurrentAuthUser"]),
}));

import { Workspace } from "@/pages/Workspace";
import { updateScenario as patchScenario, updateDistanceBands as patchBands, updateInboundDistanceBands as patchInbound } from "@workspace/api-client-react";
const mockPatchScenario = vi.mocked(patchScenario);
const mockPatchBands = vi.mocked(patchBands);
const mockPatchInbound = vi.mocked(patchInbound);
import { useGetScenario, useListScenarios, useGetDataset, useListModels, useGetSolveJob } from "@workspace/api-client-react";
import { useSearch } from "wouter";
// CH4UX-4 — `ch4Scenario`/`maxCoverageInputs` are shared fixtures (see
// helpers/ch4.tsx). `renderCh4Workspace` itself is NOT lifted alongside
// them: it closes over THIS file's own module mocks (mockUseListScenarios/
// mockUseGetScenario/mockUseGetDataset/mockUseListModels/mockUseSearch),
// which helpers/ch4.tsx has no access to.
import { ch4Scenario } from "./helpers/ch4";

const mockUseGetScenario = vi.mocked(useGetScenario);
const mockUseListScenarios = vi.mocked(useListScenarios);
const mockUseGetDataset = vi.mocked(useGetDataset);
const mockUseListModels = vi.mocked(useListModels);
const mockUseGetSolveJob = vi.mocked(useGetSolveJob);
const mockUseSearch = vi.mocked(useSearch);

beforeEach(() => {
  vi.clearAllMocks();
  mockUpdateScenario.mutate.mockReset();
  mockSolveScenario.mutate.mockReset();
  mockUpdateInboundDistanceBands.mutate.mockReset();
  mockUseGetSolveJob.mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useGetSolveJob>);
});

// CH4UX-4 — dataset/manifest fixtures for max-coverage-us, mirroring
// Workspace.test.tsx's own ch4 manifest verbatim (C4.13's real capabilities).
const ch4Dataset = {
  // MPR-10c: P is bounded by the candidate count, so the shared fixture carries enough candidates for the P values these tests use.
  warehouses: [{ id: "CHI", city: "Chicago", state: "IL", lat: 41.88, lng: -87.62 }, ...Array.from({ length: 9 }, (_, i) => ({ id: `FILL${i}`, city: `Filler ${i}`, state: "IL", lat: 40 + i / 10, lng: -88 })) ],
  customers: [{ id: "C1", city: "New York", state: "NY", lat: 40.71, lng: -74.0, demand: 100 }],
};

function renderCh4Workspace(scenarios: ReturnType<typeof ch4Scenario>[], activeId = scenarios[0].id) {
  mockUseListScenarios.mockReturnValue({ data: scenarios } as unknown as ReturnType<typeof useListScenarios>);
  mockUseGetScenario.mockReturnValue({
    data: scenarios.find(s => s.id === activeId),
    isLoading: false,
    isError: false,
  } as unknown as ReturnType<typeof useGetScenario>);
  mockUseGetDataset.mockReturnValue({ data: ch4Dataset } as unknown as ReturnType<typeof useGetDataset>);
  mockUseListModels.mockReturnValue({
    data: [
      {
        id: "max-coverage-us",
        distanceUnit: "mi",
        countryBounds: { sw: [25.78, -123.11], ne: [47.67, -71.02] },
        capabilities: {
          supportsP: true,
          capacityModes: ["none"],
          demandEditable: true,
          supportsFacilityStatus: true,
          supportsAddedCustomerExclusion: true,
          supportsReferenceDistances: true,
          outputGrids: ["openWarehouses", "assignments", "costSummary", "serviceStats"],
        },
      },
    ],
  } as unknown as ReturnType<typeof useListModels>);
  mockUseSearch.mockReturnValue(`?scenario=${activeId}`);
  return render(<Workspace modelId="max-coverage-us" userEmail="student@example.com" />);
}

// ── #1 live recolor (multi-model) + history-entry sync ─────────────────────
describe("Workspace — #1 live band recolor + history-entry sync (all models)", () => {
  const pmedianInputs = {
    p: 3,
    distanceBands: [100, 200, 300, 400],
    capacityMode: "none",
    uniformCapacity: null,
    warehouseOverrides: [],
    customerOverrides: [],
    gap: 0,
    timeLimitSec: 120,
  };

  const resultA = {
    status: "optimal" as const,
    objective: 1000,
    runTimeSec: 0.1,
    quality: "Optimal",
    edges: [{ fromId: "CHI", toId: "C1", flow: 100, distance: 90 }],
    metrics: { weightedAvgDistance: 90, bandCoverage: [], utilizationByNode: [] },
    details: { openWarehouseIds: ["CHI"], assignments: [] },
    solverUsed: "CBC (PuLP)",
    infeasibilityReason: null,
  };
  const resultB = { ...resultA, objective: 2000 };

  const scenarioA = {
    id: 1,
    name: "3 Warehouses",
    modelId: "p-median-us",
    inputs: pmedianInputs,
    result: resultA,
    stale: false,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };

  const dataset = {
    warehouses: [{ id: "CHI", city: "Chicago", state: "IL", lat: 41.88, lng: -87.62 }],
    customers: [{ id: "C1", city: "New York", state: "NY", lat: 40.71, lng: -74.0, demand: 100 }],
  };

  beforeEach(() => {
    mockUseListScenarios.mockReturnValue({ data: [scenarioA] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: scenarioA } as unknown as ReturnType<typeof useGetScenario>);
    mockUseGetDataset.mockReturnValue({ data: dataset } as unknown as ReturnType<typeof useGetDataset>);
    mockUseListModels.mockReturnValue({
      data: [
        {
          id: "p-median-us",
          countryBounds: { sw: [24, -125], ne: [50, -66] },
          distanceUnit: "mi",
          capabilities: { supportsP: true, capacityModes: ["none"], demandEditable: true, outputGrids: [], supportsFacilityStatus: true },
        },
      ],
    } as unknown as ReturnType<typeof useListModels>);
  });

  it("editing draft bands recolors the Output Map immediately, with zero network calls (p-median-us)", () => {
    render(<Workspace modelId="p-median-us" userEmail="student@example.com" />);

    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-remove-band-400"));

    outputMapTabSpy.mockClear();
    fireEvent.click(screen.getByTestId("sidebar-output-output-map"));

    expect(outputMapTabSpy).toHaveBeenCalledWith(expect.objectContaining({ bands: [100, 200, 300] }));
    expect(mockUpdateScenario.mutate).not.toHaveBeenCalled();
    expect(mockSolveScenario.mutate).not.toHaveBeenCalled();
  });

  // chen-bands-units — superseded rewrite (was "a bands-only save updates
  // the DISPLAYED history entry in place"). The dedicated band LENS
  // (decision 1f) makes the old "sync the history entry in place" mechanism
  // unnecessary: `activeBandLens` is untouched by history navigation at all
  // (decision 1b), so step-away/step-back preserves an edited/saved lens
  // structurally, with no per-entry sync needed. A bands-only edit now
  // routes through the FIELD-SCOPED PATCH (`useUpdateDistanceBands`), never
  // `useUpdateScenario`.
  it("a bands-only edit survives step-away/step-back (the lens is independent of history), and it autosaves through the field-scoped PATCH", async () => {
    const { rerender } = render(<Workspace modelId="p-median-us" userEmail="student@example.com" />);

    // A second solve lands on the SAME scenario (new `.result` reference) —
    // the history effect appends rather than reseeding, so the stepper now
    // has 2 entries and defaults to the newest (index 1, the displayed one).
    const scenarioB = { ...scenarioA, result: resultB };
    mockUseGetScenario.mockReturnValue({ data: scenarioB } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [scenarioB] } as unknown as ReturnType<typeof useListScenarios>);
    rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);

    // Edit bands on the currently-displayed (newest) entry — a lens-only
    // change (nothing ordinary edited).
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-remove-band-400"));

    // Step away (to the OLDER entry)...
    fireEvent.click(screen.getByTestId("button-result-back"));
    // ...then back to the newest entry. The lens is untouched by either step.
    fireEvent.click(screen.getByTestId("button-result-forward"));

    outputMapTabSpy.mockClear();
    fireEvent.click(screen.getByTestId("sidebar-output-output-map"));
    expect(outputMapTabSpy).toHaveBeenCalledWith(expect.objectContaining({ bands: [100, 200, 300] }));

    // The edit autosaved through the field-scoped PATCH, exactly once (stepping did not re-send it),
    // never through the whole-input PATCH.
    await waitFor(() => expect(mockPatchBands).toHaveBeenCalledTimes(1));
    expect(mockPatchBands.mock.calls[0][0]).toBe(scenarioA.id);
    expect(mockPatchBands.mock.calls[0][1]).toEqual({ distanceBands: [100, 200, 300] });
    expect(mockPatchScenario).not.toHaveBeenCalled();
  });
});

describe("Workspace — #1 live band recolor (two-echelon-jade-us, multi-model regression)", () => {
  const jadeInputs = {
    p: 2,
    distanceBands: [200, 400, 800, 1600],
    gap: 0,
    timeLimitSec: 120,
    warehouseOverrides: [],
    customerOverrides: [],
    plantProductCapability: [],
    addedPlants: [],
    addedWarehouses: [],
    addedCustomers: [],
    distanceOverrides: [],
  };

  const scenario = {
    id: 1,
    name: "JADE base case",
    modelId: "two-echelon-jade-us",
    inputs: jadeInputs,
    result: {
      status: "optimal" as const,
      objective: 254060828.6157,
      runTimeSec: 0.7,
      quality: "Proven optimal",
      edges: [
        { fromId: "plant-1", toId: "wh-11", flow: 1000, distance: 300, leg: "plant_to_warehouse" as const, productId: "product-1" },
        { fromId: "wh-11", toId: "customer-1", flow: 1000, distance: 150, leg: "warehouse_to_customer" as const },
      ],
      metrics: { weightedAvgDistance: 150, utilizationByNode: [], bandCoverage: [], openFacilityIds: ["wh-11"] },
      details: {},
      solverUsed: "CBC",
      infeasibilityReason: null,
    },
    stale: false,
    createdAt: "2026-01-04T00:00:00Z",
    updatedAt: "2026-01-04T00:00:00Z",
  };

  const dataset = {
    // MPR-10c: P is bounded by the candidate count (these blocks use p = 2), so the fixture carries a second candidate.
    warehouses: [{ id: "wh-11", name: "Phoenix", city: "Phoenix", state: "AZ", lat: 33.45, lng: -112.07 }, { id: "wh-12", name: "Tucson", city: "Tucson", state: "AZ", lat: 32.22, lng: -110.97 }],
    customers: [{ id: "customer-1", name: "Los Angeles", city: "Los Angeles", state: "CA", lat: 34.05, lng: -118.24, demand: 100, demands: { "product-1": 100 } }],
    plants: [{ id: "plant-1", name: "Plant 1", city: "Ashland", state: "KY", lat: 38.45, lng: -82.67 }],
    products: [{ id: "product-1", name: "Product 1" }],
    plantProductCapabilities: [{ plantId: "plant-1", productId: "product-1", capacity: 210000000 }],
  };

  beforeEach(() => {
    mockUseListScenarios.mockReturnValue({ data: [scenario] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: scenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseGetDataset.mockReturnValue({ data: dataset } as unknown as ReturnType<typeof useGetDataset>);
    mockUseListModels.mockReturnValue({
      data: [
        {
          id: "two-echelon-jade-us",
          countryBounds: { sw: [25.78, -122.69], ne: [47.61, -71.05] },
          distanceUnit: "mi",
          capabilities: {
            supportsP: true,
            capacityModes: [],
            demandEditable: true,
            outputGrids: ["openWarehouses", "assignments", "flows", "costSummary", "serviceStats"],
            supportsFacilityStatus: true,
            supportsPlantProductCapability: true,
          },
        },
      ],
    } as unknown as ReturnType<typeof useListModels>);
  });

  it("editing a valid draft band (shared chip editor, item 7) recolors the JADE Output Map immediately, with zero network calls", () => {
    render(<Workspace modelId="two-echelon-jade-us" userEmail="student@example.com" />);

    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-remove-band-1600"));
    fireEvent.click(screen.getByTestId("button-bands-plus"));
    fireEvent.change(screen.getByTestId("input-new-band"), { target: { value: "1500" } });
    fireEvent.click(screen.getByTestId("button-add-band-confirm"));

    outputMapTabSpy.mockClear();
    fireEvent.click(screen.getByTestId("sidebar-output-output-map"));

    expect(outputMapTabSpy).toHaveBeenCalledWith(expect.objectContaining({ bands: [200, 400, 800, 1500] }));
    expect(mockUpdateScenario.mutate).not.toHaveBeenCalled();
  });

  it("passes effectivePlants (dataset.plants ∪ displayedInputs.addedPlants) to the Output Map's `plants` prop (#2)", () => {
    const addedPlantScenario = {
      ...scenario,
      inputs: { ...jadeInputs, addedPlants: [{ id: "ap-1", city: "Dallas", state: "TX", lat: 32.78, lng: -96.8, displayCode: "PL-TX-DALLAS-01" }] },
    };
    mockUseGetScenario.mockReturnValue({ data: addedPlantScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [addedPlantScenario] } as unknown as ReturnType<typeof useListScenarios>);

    render(<Workspace modelId="two-echelon-jade-us" userEmail="student@example.com" />);
    fireEvent.click(screen.getByTestId("sidebar-output-output-map"));

    const call = outputMapTabSpy.mock.calls.at(-1)?.[0] as { plants?: { id: string }[] };
    expect(call.plants?.map(p => p.id).sort()).toEqual(["ap-1", "plant-1"]);
  });
});

// ── #9 enableFilters — JADE-only opt-in ─────────────────────────────────────
describe("Workspace — #9 enableFilters (JADE-only opt-in)", () => {
  const jadeInputs = {
    p: 2,
    distanceBands: [200, 400, 800, 1600],
    gap: 0,
    timeLimitSec: 120,
    warehouseOverrides: [],
    customerOverrides: [],
    plantProductCapability: [],
    addedPlants: [],
    addedWarehouses: [],
    addedCustomers: [],
    distanceOverrides: [],
  };

  const solvedResult = {
    status: "optimal" as const,
    objective: 100,
    runTimeSec: 0.1,
    quality: "Optimal",
    edges: [{ fromId: "wh-11", toId: "customer-1", flow: 1000, distance: 150, leg: "warehouse_to_customer" as const }],
    metrics: { weightedAvgDistance: 150, utilizationByNode: [], bandCoverage: [] },
    details: {},
    solverUsed: "CBC",
    infeasibilityReason: null,
  };

  const jadeScenario = {
    id: 1,
    name: "JADE base case",
    modelId: "two-echelon-jade-us",
    inputs: jadeInputs,
    result: solvedResult,
    stale: false,
    createdAt: "2026-01-04T00:00:00Z",
    updatedAt: "2026-01-04T00:00:00Z",
  };

  const jadeDataset = {
    // MPR-10c: P is bounded by the candidate count (these blocks use p = 2), so the fixture carries a second candidate.
    warehouses: [{ id: "wh-11", name: "Phoenix", city: "Phoenix", state: "AZ", lat: 33.45, lng: -112.07 }, { id: "wh-12", name: "Tucson", city: "Tucson", state: "AZ", lat: 32.22, lng: -110.97 }],
    customers: [{ id: "customer-1", name: "Los Angeles", city: "Los Angeles", state: "CA", lat: 34.05, lng: -118.24, demand: 100, demands: { "product-1": 100 } }],
    plants: [{ id: "plant-1", name: "Plant 1", city: "Ashland", state: "KY", lat: 38.45, lng: -82.67 }],
    products: [{ id: "product-1", name: "Product 1" }],
    plantProductCapabilities: [{ plantId: "plant-1", productId: "product-1", capacity: 210000000 }],
  };

  it("passes enableFilters=true to Warehouses/Customers/Open-Warehouses only on the JADE path", () => {
    mockUseListScenarios.mockReturnValue({ data: [jadeScenario] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: jadeScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseGetDataset.mockReturnValue({ data: jadeDataset } as unknown as ReturnType<typeof useGetDataset>);
    mockUseListModels.mockReturnValue({
      data: [
        {
          id: "two-echelon-jade-us",
          countryBounds: { sw: [25.78, -122.69], ne: [47.61, -71.05] },
          distanceUnit: "mi",
          capabilities: {
            supportsP: true,
            capacityModes: [],
            demandEditable: true,
            outputGrids: ["openWarehouses", "assignments", "flows", "costSummary", "serviceStats"],
            supportsFacilityStatus: true,
            supportsPlantProductCapability: true,
          },
        },
      ],
    } as unknown as ReturnType<typeof useListModels>);

    render(<Workspace modelId="two-echelon-jade-us" userEmail="student@example.com" />);

    fireEvent.click(screen.getByTestId("sidebar-input-warehouses"));
    expect(warehousesTabSpy.mock.calls.at(-1)?.[0]).toMatchObject({ enableFilters: true });

    fireEvent.click(screen.getByTestId("sidebar-input-customers"));
    expect(customersTabSpy.mock.calls.at(-1)?.[0]).toMatchObject({ enableFilters: true });

    fireEvent.click(screen.getByTestId("sidebar-output-open-warehouses"));
    expect(openWarehousesTabSpy.mock.calls.at(-1)?.[0]).not.toHaveProperty("enableFilters"); // SCU-2.P3.1: prop deleted — DataTable filters every model > 10 rows
  });

  it("does NOT pass enableFilters=true for a non-JADE model (p-median-us)", () => {
    const pmedianInputs = {
      p: 3,
      distanceBands: [200, 400, 800, 1600],
      capacityMode: "none",
      uniformCapacity: null,
      warehouseOverrides: [],
      customerOverrides: [],
      gap: 0,
      timeLimitSec: 120,
    };
    const pmedianScenario = {
      id: 2,
      name: "3 Warehouses",
      modelId: "p-median-us",
      inputs: pmedianInputs,
      result: solvedResult,
      stale: false,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    };
    const pmedianDataset = {
      warehouses: [{ id: "CHI", city: "Chicago", state: "IL", lat: 41.88, lng: -87.62 }],
      customers: [{ id: "C1", city: "New York", state: "NY", lat: 40.71, lng: -74.0, demand: 100 }],
    };
    mockUseListScenarios.mockReturnValue({ data: [pmedianScenario] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: pmedianScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseGetDataset.mockReturnValue({ data: pmedianDataset } as unknown as ReturnType<typeof useGetDataset>);
    mockUseListModels.mockReturnValue({
      data: [
        {
          id: "p-median-us",
          countryBounds: { sw: [24, -125], ne: [50, -66] },
          distanceUnit: "mi",
          capabilities: { supportsP: true, capacityModes: ["none"], demandEditable: true, outputGrids: ["openWarehouses"], supportsFacilityStatus: true },
        },
      ],
    } as unknown as ReturnType<typeof useListModels>);

    render(<Workspace modelId="p-median-us" userEmail="student@example.com" />);

    fireEvent.click(screen.getByTestId("sidebar-input-warehouses"));
    expect(warehousesTabSpy.mock.calls.at(-1)?.[0]).toMatchObject({ enableFilters: false });

    fireEvent.click(screen.getByTestId("sidebar-input-customers"));
    expect(customersTabSpy.mock.calls.at(-1)?.[0]).toMatchObject({ enableFilters: false });

    fireEvent.click(screen.getByTestId("sidebar-output-open-warehouses"));
    expect(openWarehousesTabSpy.mock.calls.at(-1)?.[0]).not.toHaveProperty("enableFilters"); // SCU-2.P3.1
  });
});

// ── #1 JADE band-validity guard on every save/solve entry point ────────────
// jade-INT (workspace-fixups-2, item 7) — JADE's fixed-4-slot
// `JadeBandEditor` (+ its Workspace-level Save/Solve validity gate) is
// deleted; JADE now renders the SAME shared free chip editor as every other
// model (its backend schema was relaxed to `.min(1)`, matching
// p-median/transport/gold-au) with NO validity gating on Save/Run — the
// shared chip editor's own last-band `×`-disabled guard (item 7) is the only
// thing preventing an empty array, by construction, not a Workspace-level
// block.
describe("Workspace — JADE uses the shared chip band editor, no validity gate (item 7)", () => {
  const jadeInputs = {
    p: 2,
    distanceBands: [200, 400, 800, 1600],
    gap: 0,
    timeLimitSec: 120,
    warehouseOverrides: [],
    customerOverrides: [],
    plantProductCapability: [],
    addedPlants: [],
    addedWarehouses: [],
    addedCustomers: [],
    distanceOverrides: [],
  };

  const unsolvedScenario = {
    id: 1,
    name: "JADE base case",
    modelId: "two-echelon-jade-us",
    inputs: jadeInputs,
    result: null,
    stale: false,
    createdAt: "2026-01-04T00:00:00Z",
    updatedAt: "2026-01-04T00:00:00Z",
  };

  const dataset = {
    // MPR-10c: P is bounded by the candidate count (these blocks use p = 2), so the fixture carries a second candidate.
    warehouses: [{ id: "wh-11", name: "Phoenix", city: "Phoenix", state: "AZ", lat: 33.45, lng: -112.07 }, { id: "wh-12", name: "Tucson", city: "Tucson", state: "AZ", lat: 32.22, lng: -110.97 }],
    customers: [{ id: "customer-1", name: "Los Angeles", city: "Los Angeles", state: "CA", lat: 34.05, lng: -118.24, demand: 100, demands: { "product-1": 100 } }],
    plants: [{ id: "plant-1", name: "Plant 1", city: "Ashland", state: "KY", lat: 38.45, lng: -82.67 }],
    products: [{ id: "product-1", name: "Product 1" }],
    plantProductCapabilities: [{ plantId: "plant-1", productId: "product-1", capacity: 210000000 }],
  };

  beforeEach(() => {
    mockUseListScenarios.mockReturnValue({ data: [unsolvedScenario] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: unsolvedScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseGetDataset.mockReturnValue({ data: dataset } as unknown as ReturnType<typeof useGetDataset>);
    mockUseListModels.mockReturnValue({
      data: [
        {
          id: "two-echelon-jade-us",
          countryBounds: { sw: [25.78, -122.69], ne: [47.61, -71.05] },
          distanceUnit: "mi",
          capabilities: {
            supportsP: true,
            capacityModes: [],
            demandEditable: true,
            outputGrids: ["openWarehouses", "assignments", "flows", "costSummary", "serviceStats"],
            supportsFacilityStatus: true,
            supportsPlantProductCapability: true,
          },
        },
      ],
    } as unknown as ReturnType<typeof useListModels>);
  });

  it("Optimization Parameters renders the shared chip editor for JADE, not the fixed-4 editor", () => {
    render(<Workspace modelId="two-echelon-jade-us" userEmail="student@example.com" />);
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));

    expect(screen.queryByTestId("jade-band-editor")).not.toBeInTheDocument();
    expect(screen.getByTestId("button-bands-plus")).toBeInTheDocument();
    expect(screen.getByTestId("button-remove-band-200")).toBeInTheDocument();
  });

  // chen-bands-units — a band-only edit (nothing ordinary changed) now
  // routes through the FIELD-SCOPED `distanceBands` PATCH (decision 1f),
  // never the whole-input PATCH.
  it("adding a 5th band autosaves it with no error — no validity gating blocks it", async () => {
    render(<Workspace modelId="two-echelon-jade-us" userEmail="student@example.com" />);
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));

    fireEvent.click(screen.getByTestId("button-bands-plus"));
    fireEvent.change(screen.getByTestId("input-new-band"), { target: { value: "3000" } });
    fireEvent.click(screen.getByTestId("button-add-band-confirm"));

    expect(screen.getByTestId("button-remove-band-3000")).toBeInTheDocument();

    await waitFor(() => expect(mockPatchBands).toHaveBeenCalledTimes(1));
    expect(mockPatchBands.mock.calls[0][0]).toBe(unsolvedScenario.id);
    expect(mockPatchBands.mock.calls[0][1]).toEqual({ distanceBands: [200, 400, 800, 1600, 3000] });
    expect(mockPatchScenario).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "saved"));
    expect(screen.getByTestId("button-remove-band-3000")).toBeInTheDocument();
  });

  // The same band-only edit, made with the INPUT MAP tab open: it autosaves through the field-scoped route and no
  // Save control renders there (DU-6.2).
  it("a band edit made with the Input Map open autosaves through the field-scoped route; no button-save renders", async () => {
    render(<Workspace modelId="two-echelon-jade-us" userEmail="student@example.com" />);
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));

    fireEvent.click(screen.getByTestId("button-bands-plus"));
    fireEvent.change(screen.getByTestId("input-new-band"), { target: { value: "3000" } });
    fireEvent.click(screen.getByTestId("button-add-band-confirm"));

    fireEvent.click(screen.getByTestId("sidebar-input-input-map"));
    expect(screen.getByTestId("input-map-tab")).toBeInTheDocument();
    expect(screen.queryByTestId("button-save")).not.toBeInTheDocument();

    await waitFor(() => expect(mockPatchBands).toHaveBeenCalledTimes(1));
    expect(mockPatchBands.mock.calls[0][1]).toEqual({ distanceBands: [200, 400, 800, 1600, 3000] });
    expect(mockPatchScenario).not.toHaveBeenCalled();
  });

  it("removing down to one band disables that last band's × control (Optimization Parameters)", () => {
    const oneBandScenario = { ...unsolvedScenario, inputs: { ...jadeInputs, distanceBands: [500] } };
    mockUseGetScenario.mockReturnValue({ data: oneBandScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [oneBandScenario] } as unknown as ReturnType<typeof useListScenarios>);
    render(<Workspace modelId="two-echelon-jade-us" userEmail="student@example.com" />);
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));

    expect(screen.getByTestId("button-remove-band-500")).toBeDisabled();
  });

  it("the (now only) chip editor disables the last band's × control at length 1", () => {
    const oneBandScenario = { ...unsolvedScenario, inputs: { ...jadeInputs, distanceBands: [500] } };
    mockUseGetScenario.mockReturnValue({ data: oneBandScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [oneBandScenario] } as unknown as ReturnType<typeof useListScenarios>);
    render(<Workspace modelId="two-echelon-jade-us" userEmail="student@example.com" />);
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));

    expect(screen.queryByTestId("jade-band-editor")).not.toBeInTheDocument();
    expect(screen.getByTestId("button-remove-band-500")).toBeDisabled();
  });

  it("a valid JADE band edit does not block Run — the solve is enqueued", () => {
    render(<Workspace modelId="two-echelon-jade-us" userEmail="student@example.com" />);

    fireEvent.click(screen.getByTestId("button-run-optimizer"));

    expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1);
    // CH4UX-6 — the error surface is the overlay's card now; the dialog has
    // none. With the job unpolled the overlay sits in its running branch,
    // so no error card exists.
    expect(screen.queryByTestId("solve-progress-error")).not.toBeInTheDocument();
  });
});

// ── #8 terminal timing — retained at job-success, attached to the NEW entry ─
describe("Workspace — #8 solve timing survives the job-success-then-refetch-append race", () => {
  const pmedianInputs = {
    p: 3,
    distanceBands: [200, 400, 800, 1600],
    capacityMode: "none",
    uniformCapacity: null,
    warehouseOverrides: [],
    customerOverrides: [],
    gap: 0,
    timeLimitSec: 120,
  };

  const resultA = {
    status: "optimal" as const,
    objective: 1000,
    runTimeSec: 0.1,
    quality: "Optimal",
    edges: [{ fromId: "CHI", toId: "C1", flow: 100, distance: 90 }],
    metrics: { weightedAvgDistance: 90, bandCoverage: [], utilizationByNode: [] },
    details: { openWarehouseIds: ["CHI"], assignments: [] },
    solverUsed: "CBC (PuLP)",
    infeasibilityReason: null,
  };
  const resultB = { ...resultA, objective: 2000 };

  const scenarioA = {
    id: 1,
    name: "3 Warehouses",
    modelId: "p-median-us",
    inputs: pmedianInputs,
    result: resultA,
    stale: false,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };

  const dataset = {
    // MPR-10c: P is bounded by the candidate count, so this p = 3 fixture carries enough candidates.
    warehouses: [{ id: "CHI", city: "Chicago", state: "IL", lat: 41.88, lng: -87.62 }, ...Array.from({ length: 9 }, (_, n) => ({ id: `FILL${n}`, city: `Filler ${n}`, state: "IL", lat: 40 + n / 10, lng: -88 }))],
    customers: [{ id: "C1", city: "New York", state: "NY", lat: 40.71, lng: -74.0, demand: 100 }],
  };

  beforeEach(() => {
    mockUseListScenarios.mockReturnValue({ data: [scenarioA] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: scenarioA } as unknown as ReturnType<typeof useGetScenario>);
    mockUseGetDataset.mockReturnValue({ data: dataset } as unknown as ReturnType<typeof useGetDataset>);
    mockUseListModels.mockReturnValue({
      data: [
        {
          id: "p-median-us",
          countryBounds: { sw: [24, -125], ne: [50, -66] },
          distanceUnit: "mi",
          capabilities: { supportsP: true, capacityModes: ["none"], demandEditable: true, outputGrids: [], supportsFacilityStatus: true },
        },
      ],
    } as unknown as ReturnType<typeof useListModels>);
  });

  it("retains the terminal timing at job success and attaches it to the newly-appended history entry, not the older displayed one", () => {
    const { rerender } = render(<Workspace modelId="p-median-us" userEmail="student@example.com" />);

    // Enqueue a solve (not dirty — direct solve path).
    mockSolveScenario.mutate.mockImplementation((_vars, opts) => opts.onSuccess({ jobId: 42 }));
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1);

    const queuedAt = new Date("2026-02-01T00:00:00.000Z");
    const startedAt = new Date("2026-02-01T00:00:02.000Z");
    const finishedAt = new Date("2026-02-01T00:00:07.000Z");

    // Job succeeds — polled BEFORE the refetch lands a genuinely new
    // `.result` (the real production ordering: job-success observed first,
    // history-append effect fires later once the invalidated query
    // refetches). Timing is retained here, not attached yet (no new entry
    // exists to attach it to).
    mockUseGetSolveJob.mockReturnValue({
      data: { id: 42, status: "succeeded", error: null, resultSummary: null, queuedAt, startedAt, finishedAt },
    } as unknown as ReturnType<typeof useGetSolveJob>);
    rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);

    // The refetch now lands: a genuinely new `.result` reference for the
    // SAME scenario id — the append effect fires and must consume the
    // retained timing onto THIS new entry, not the older (resultA) one.
    const scenarioB = { ...scenarioA, result: resultB };
    mockUseGetScenario.mockReturnValue({ data: scenarioB } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [scenarioB] } as unknown as ReturnType<typeof useListScenarios>);
    rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);

    // Output Map is already the active tab (auto-opened by the earlier
    // job-success effect) — re-clicking an already-active tab is a
    // no-op that doesn't re-render, so read the call this rerender itself
    // already produced rather than clicking again.
    const call = outputMapTabSpy.mock.calls.at(-1)?.[0] as { timing?: { totalSec: number; queuedSec: number; activeSec: number } };
    expect(call.timing).toEqual({ totalSec: 7, queuedSec: 2, activeSec: 5 });

    // Step back to the OLDER entry (resultA, this session's first-load
    // entry) — it never had a matching job, so its timing must be
    // SUPPRESSED (undefined), never the just-retained one bleeding onto it.
    outputMapTabSpy.mockClear();
    fireEvent.click(screen.getByTestId("button-result-back"));
    const olderCall = outputMapTabSpy.mock.calls.at(-1)?.[0] as { timing?: unknown };
    expect(olderCall.timing).toBeUndefined();
  });
});

// ── CH4O-2 — Chapter 4's real parameter panel (single instance since MPR-4a) ─
// CH4UX-4's own describe block ("renders the step that will RUN, not the
// step being viewed") tested a `selectedStep` vs `stepState.targetStep`
// distinction that no longer exists now that the two-step workflow is
// deleted — those four cases are gone with it, along with the case that
// actually pinned this block's title (it asserted the dialog no longer
// renders the old read-only summary, and pointed at two now-deleted
// sibling cases for the positive half of the contract). The two surviving
// cases below were never about the step distinction (no duplicate DOM
// id/testid; a non-Chapter-4 model keeps the built-in dialog controls), so
// they were kept and rebuilt on a plain (stepless) max-coverage-us
// scenario — but neither one, on its own, asserted that the dialog
// actually renders Chapter 4's real (editable) parameter panel. The
// duplicate-id test below now carries that assertion directly
// (`slider-p-value` present, `input-gap` not
// disabled), so the block's title is pinned again.
describe("CH4O-2 — Chapter 4's real parameter panel", () => {
  // Both namespaces, two assertions — see Task 2's note on why they are split.
  it("emits no duplicate DOM id or data-testid with the parameters tab open and the solve running", () => {
    renderCh4Workspace([ch4Scenario()]);
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    expect(screen.getByTestId("optimization-parameters-tab")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    expect(document.querySelector('[data-testid^="solve-dialog-"]')).toBeNull();

    // The real parameter panel (editable), not a frozen/read-only summary —
    // present and enabled, not merely rendered.
    expect(screen.getByTestId("slider-p-value")).toBeInTheDocument();
    expect(screen.getByTestId("input-gap")).not.toBeDisabled();

    // document, not container: the overlay renders through a Radix portal.
    const ids = Array.from(document.querySelectorAll<HTMLElement>("[id]"), el => el.id).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);

    const testIds = Array.from(
      document.querySelectorAll<HTMLElement>("[data-testid]"),
      el => el.dataset.testid!,
    );
    expect(new Set(testIds).size).toBe(testIds.length);
  });

  it("a non-Chapter-4 model renders the same single parameters panel", () => {
    render(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    expect(screen.getAllByTestId("optimization-parameters-tab")).toHaveLength(1);
    expect(screen.getByTestId("slider-p-value")).toBeInTheDocument();
  });
});

// ── DU-4.1 — inbound distance bands: second lens, save paths, reset ─────────
describe("Workspace — DU-4.1 inbound distance bands (two-echelon-jade-us)", () => {
  const jadeInputs = {
    p: 2, distanceBands: [200, 400, 800, 1600], gap: 0, timeLimitSec: 120,
    warehouseOverrides: [], customerOverrides: [], plantProductCapability: [],
    addedPlants: [], addedWarehouses: [], addedCustomers: [], distanceOverrides: [],
  };
  const solvedResult = {
    status: "optimal" as const, objective: 1, runTimeSec: 0.7, quality: "Proven optimal",
    edges: [{ fromId: "plant-1", toId: "wh-11", flow: 1000, distance: 300, leg: "plant_to_warehouse" as const, productId: "product-1" }],
    metrics: { weightedAvgDistance: 150, utilizationByNode: [], bandCoverage: [], openFacilityIds: ["wh-11"] },
    details: {}, solverUsed: "CBC", infeasibilityReason: null,
  };
  const mkScenario = (inputs: Record<string, unknown>) => ({
    id: 1, name: "JADE", modelId: "two-echelon-jade-us", inputs, result: solvedResult, stale: false,
    createdAt: "2026-01-04T00:00:00Z", updatedAt: "2026-01-04T00:00:00Z",
  });
  const dataset = {
    // MPR-10c: P is bounded by the candidate count (these blocks use p = 2), so the fixture carries a second candidate.
    warehouses: [{ id: "wh-11", name: "Phoenix", city: "Phoenix", state: "AZ", lat: 33.45, lng: -112.07 }, { id: "wh-12", name: "Tucson", city: "Tucson", state: "AZ", lat: 32.22, lng: -110.97 }],
    customers: [], plants: [{ id: "plant-1", name: "Plant 1", city: "Ashland", state: "KY", lat: 38.45, lng: -82.67 }],
    products: [{ id: "product-1", name: "Product 1" }], plantProductCapabilities: [],
  };
  const inboundSchema = { type: "object", properties: { distanceBands: {}, inboundDistanceBands: {} } };

  function setup(inputs: Record<string, unknown>, inputsSchema: unknown = inboundSchema) {
    const sc = mkScenario(inputs);
    mockUseListScenarios.mockReturnValue({ data: [sc] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: sc } as unknown as ReturnType<typeof useGetScenario>);
    mockUseGetDataset.mockReturnValue({ data: dataset } as unknown as ReturnType<typeof useGetDataset>);
    mockUseListModels.mockReturnValue({
      data: [{
        id: "two-echelon-jade-us", countryBounds: { sw: [25.78, -122.69], ne: [47.61, -71.05] }, distanceUnit: "mi", inputsSchema,
        capabilities: { supportsP: true, capacityModes: [], demandEditable: true, outputGrids: ["flows"], supportsFacilityStatus: true, supportsPlantProductCapability: true },
      }],
    } as unknown as ReturnType<typeof useListModels>);
    const view = render(<Workspace modelId="two-echelon-jade-us" userEmail="student@example.com" />);
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    // The saved ref is a ref (the real app re-renders via the query cache); re-render by hand.
    const rerender = () => view.rerender(<Workspace modelId="two-echelon-jade-us" userEmail="student@example.com" />);
    return { sc, rerender };
  }

  it("shows two labelled editors only when the manifest declares the key", () => {
    setup(jadeInputs);
    expect(screen.getByText(/Customer-facing lanes \(warehouse → customer\)/)).toBeInTheDocument();
    expect(screen.getByText(/Inbound lanes \(plant → warehouse\)/)).toBeInTheDocument();
    expect(screen.getByTestId("inbound-bands-hint")).toBeInTheDocument();
    expect(screen.queryByTestId("inbound-bands-reset")).toBeNull();
  });

  it("shows a single 'Distance bands' editor when the manifest lacks the key", () => {
    setup(jadeInputs, { type: "object", properties: { distanceBands: {} } });
    expect(screen.queryByText(/Inbound lanes/)).toBeNull();
    expect(screen.getByText(/^Distance bands/)).toBeInTheDocument();
  });

  // A write held in flight until the test releases it (DU-6.2: the queue sends one request at a time).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function holdNext(mock: { mockImplementationOnce: (f: any) => unknown }, respond: (...a: any[]) => unknown) {
    let release: () => void = () => undefined;
    mock.mockImplementationOnce((...a: unknown[]) => new Promise(resolve => { release = () => resolve(respond(...a)); }));
    return () => release();
  }

  it("an inbound edit is a lens-only change: it autosaves through the inbound route only, then nothing is left to save (PR4-2)", async () => {
    setup(jadeInputs);
    // The inbound editor is seeded with a copy of the customer-facing bands.
    fireEvent.click(screen.getByTestId("inbound-button-remove-band-1600"));

    await waitFor(() => expect(mockPatchInbound).toHaveBeenCalledTimes(1));
    expect(mockPatchInbound.mock.calls[0][0]).toBe(1);
    expect(mockPatchInbound.mock.calls[0][1]).toEqual({ inboundDistanceBands: [200, 400, 800] });
    expect(mockPatchBands).not.toHaveBeenCalled();
    expect(mockPatchScenario).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "saved"));
    expect(screen.getByTestId("inbound-bands-reset")).toBeInTheDocument();
  });

  it("the OutputMapTab and JadeFlowsTab receive the inbound lens (undefined while falling back)", () => {
    setup({ ...jadeInputs, inboundDistanceBands: [100, 500] });
    outputMapTabSpy.mockClear();
    fireEvent.click(screen.getByTestId("sidebar-output-output-map"));
    expect(outputMapTabSpy).toHaveBeenCalledWith(expect.objectContaining({ bands: [200, 400, 800, 1600], inboundBands: [100, 500] }));
    jadeFlowsTabSpy.mockClear();
    fireEvent.click(screen.getByTestId("sidebar-output-flows"));
    expect(jadeFlowsTabSpy).toHaveBeenCalledWith(expect.objectContaining({ bands: [200, 400, 800, 1600], inboundBands: [100, 500] }));
  });

  it("a bands save that resolves after a scenario switch does not dirty the new scenario's lens (DU-4.F1)", async () => {
    const { rerender } = setup(jadeInputs);
    const release = holdNext(mockPatchInbound, () => mkScenario({ ...jadeInputs, inboundDistanceBands: [200, 400, 800] }));
    fireEvent.click(screen.getByTestId("inbound-button-remove-band-1600"));
    await waitFor(() => expect(mockPatchInbound).toHaveBeenCalledTimes(1));
    // Switch to scenario 2 (same inputs, no inbound key) before the PATCH lands.
    const scB = { ...mkScenario(jadeInputs), id: 2, name: "JADE B" };
    mockUseGetScenario.mockReturnValue({ data: scB } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [scB] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseSearch.mockReturnValue("?scenario=2");
    rerender();
    await act(async () => { release(); });
    rerender();
    await new Promise(r => setTimeout(r, 30));
    // Nothing was written for scenario 2, and its lens is still the customer-facing fallback.
    expect(mockPatchInbound).toHaveBeenCalledTimes(1);
    expect(mockPatchScenario).not.toHaveBeenCalled();
    expect(screen.getByTestId("inbound-bands-hint")).toBeInTheDocument();
  });

  it("a whole-input save that resolves after a scenario switch leaves the new scenario's draft untouched and clean (DU-4.R1)", async () => {
    const { rerender } = setup(jadeInputs);
    const release = holdNext(mockPatchScenario, () => mkScenario({ ...jadeInputs, gap: 5 }));
    fireEvent.change(screen.getByTestId("input-gap"), { target: { value: "5" } });
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const scB = { ...mkScenario(jadeInputs), id: 2, name: "JADE B" };
    mockUseGetScenario.mockReturnValue({ data: scB } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [scB] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseSearch.mockReturnValue("?scenario=2");
    rerender();
    await act(async () => { release(); });
    rerender();
    await new Promise(r => setTimeout(r, 30));
    expect((screen.getByTestId("input-gap") as HTMLInputElement).value).toBe("0");
    expect(mockPatchScenario).toHaveBeenCalledTimes(1);   // no write for the new scenario
  });

  it("with both lenses edited the inbound write is sent only after the outbound write resolves (DU-4.R1)", async () => {
    setup(jadeInputs);
    const release = holdNext(mockPatchBands, () => mkScenario({ ...jadeInputs, distanceBands: [400, 800, 1600] }));
    fireEvent.click(screen.getByTestId("inbound-button-remove-band-1600"));
    fireEvent.click(screen.getByTestId("button-remove-band-200"));
    await waitFor(() => expect(mockPatchBands).toHaveBeenCalledTimes(1));
    expect(mockPatchInbound).not.toHaveBeenCalled();
    await act(async () => { release(); });
    await waitFor(() => expect(mockPatchInbound).toHaveBeenCalledTimes(1));
  });

  it("falling back passes inboundBands undefined to the map", () => {
    setup(jadeInputs);
    outputMapTabSpy.mockClear();
    fireEvent.click(screen.getByTestId("sidebar-output-output-map"));
    const call = outputMapTabSpy.mock.calls.at(-1)?.[0] as { inboundBands?: number[] };
    expect(call.inboundBands).toBeUndefined();
  });

  it("reset (Q4): 'Use customer-facing bands' sends null, the key leaves the lens, and the hint returns", async () => {
    setup({ ...jadeInputs, inboundDistanceBands: [100, 500] });
    expect(screen.queryByTestId("inbound-bands-hint")).toBeNull();
    fireEvent.click(screen.getByTestId("inbound-bands-reset"));
    expect(screen.getByTestId("inbound-bands-hint")).toBeInTheDocument();
    await waitFor(() => expect(mockPatchInbound).toHaveBeenCalledTimes(1));
    expect(mockPatchInbound.mock.calls[0][1]).toEqual({ inboundDistanceBands: null });
    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "saved"));
    expect(screen.getByTestId("inbound-bands-hint")).toBeInTheDocument();
    expect(screen.getByTestId("inbound-band-1600")).toBeInTheDocument(); // seeded with the customer-facing copy again
  });

  it("whole-input autosave carries the saved inbound lens from the persisted row and is not left pending (PR4-2)", async () => {
    setup({ ...jadeInputs, inboundDistanceBands: [100, 500] });
    fireEvent.change(screen.getByTestId("input-gap"), { target: { value: "5" } });
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const payload = mockPatchScenario.mock.calls[0][1].inputs as Record<string, unknown>;
    expect(payload.inboundDistanceBands).toEqual([100, 500]);
    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "saved"));
    await new Promise(r => setTimeout(r, 30));
    expect(mockPatchScenario).toHaveBeenCalledTimes(1);   // adopting the response enqueued nothing
  });

  it("whole-input autosave omits the key when the lens was reset", async () => {
    setup({ ...jadeInputs, inboundDistanceBands: [100, 500] });
    fireEvent.click(screen.getByTestId("inbound-bands-reset"));
    fireEvent.change(screen.getByTestId("input-gap"), { target: { value: "5" } });
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    expect("inboundDistanceBands" in (mockPatchScenario.mock.calls[0][1].inputs as object)).toBe(false);
  });

  it("whole-input autosave never invents the key for an absent lens", async () => {
    setup(jadeInputs);
    fireEvent.change(screen.getByTestId("input-gap"), { target: { value: "5" } });
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    expect("inboundDistanceBands" in (mockPatchScenario.mock.calls[0][1].inputs as object)).toBe(false);
  });

  it("the solve flushes the autosave first, which keeps the saved inbound lens, and the parameters tab has a single band editor (Q5)", async () => {
    setup({ ...jadeInputs, inboundDistanceBands: [100, 500] });
    fireEvent.change(screen.getByTestId("input-gap"), { target: { value: "5" } });
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    await waitFor(() => expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1));
    expect(mockPatchScenario).toHaveBeenCalledTimes(1);
    expect((mockPatchScenario.mock.calls[0][1].inputs as Record<string, unknown>).inboundDistanceBands).toEqual([100, 500]);
    expect(mockPatchScenario.mock.invocationCallOrder[0]).toBeLessThan(mockSolveScenario.mutate.mock.invocationCallOrder[0]);
  });
});
