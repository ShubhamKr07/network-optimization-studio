import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor } from "@testing-library/react";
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


// Phase 3.2, Task 5 — sweeps EVERY sidebar tab (all Inputs entries,
// including the new Input Map, plus every Outputs entry the model's real
// capabilities.outputGrids allows) for the three models that render through
// Workspace.tsx (p-median-us, transport-coal, two-echelon-gold-au;
// p-median-brazil is deliberately excluded — it has no per-row dataset
// endpoint at all, see Workspace.tsx's own `inputEntriesForModel`/
// `renderTabContent` comments, so its Inputs tabs are placeholders by
// design, not something this sweep should assert real content for).
//
// Reuses Workspace.test.tsx's established mocking pattern verbatim (mock
// `@workspace/api-client-react` at the generated-hooks level, mock
// `wouter`/`@tanstack/react-query` the same way) rather than inventing a new
// one — see that file's own header comments for the reasoning.
//
// The per-model sidebar-entry lists below mirror Workspace.tsx's own
// (unexported) `inputEntriesForModel()`/`OUTPUT_ENTRIES` + the
// entity->capability map inside `renderTabContent()` — if either changes,
// keep these lists in sync (there is no exported single source of truth to
// import from instead).

vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));

const { mockNavigate } = vi.hoisted(() => ({ mockNavigate: vi.fn() }));
vi.mock("wouter", () => ({
  useSearch: vi.fn(() => "?scenario=1"),
  useLocation: () => ["/chapter-3", mockNavigate],
}));

const mockQueryClient = { invalidateQueries: vi.fn(), setQueryData: vi.fn() };
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: vi.fn(() => mockQueryClient),
}));

// react-leaflet — lightweight mock, same convention InputMapTab.test.tsx/
// NetworkMap.test.tsx already use. This sweep only needs every map-bearing
// tab (Input Map, Output Map) to mount without crashing under jsdom, not to
// exercise Leaflet's own interactive behavior (already covered by those
// dedicated component tests).
vi.mock("react-leaflet", async () => {
  const actual = await vi.importActual<typeof import("react-leaflet")>("react-leaflet");
  return {
    ...actual,
    // SBR-3 — InvalidateOnResize observes the map's container and calls
    // invalidateSize; a two-method stub makes it throw from inside an effect.
    useMap: () => ({
      setView: vi.fn(),
      fitBounds: vi.fn(),
      getSize: () => ({ x: 0, y: 0 }),
      getContainer: () => document.createElement("div"),
      invalidateSize: vi.fn(),
      // DU-3.4 — MapOverlayEvents subscribes to tooltip/popup events.
      on: vi.fn(),
      off: vi.fn(),
    }),
    useMapEvents: () => null,
    ZoomControl: () => null, // MMO-2: the real control needs a real MapContainer context
    MapContainer: ({ children }: { children: React.ReactNode }) => (
      <div data-testid="mock-map-container">{children}</div>
    ),
    TileLayer: () => null,
    Marker: () => null,
    CircleMarker: () => null,
    Polyline: () => null,
    Tooltip: () => null,
    Pane: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  };
});

const mockUpdateScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockSolveScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockCreateScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockCloneScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockDeleteScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockLogoutUser = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };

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
  // chen-bands-units, T14 - field-scoped distanceBands PATCH. Minimal mock;
  // only Workspace.test.tsx asserts on its call args (Save-bands routing).
  useUpdateDistanceBands: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useUpdateInboundDistanceBands: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useSolveScenario: vi.fn(() => mockSolveScenario),
  useFetchRoadDistances: vi.fn(() => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false })),
  useCreateScenario: vi.fn(() => mockCreateScenario),
  useCloneScenario: vi.fn(() => mockCloneScenario),
  useDeleteScenario: vi.fn(() => mockDeleteScenario),
  useGetSolveJob: vi.fn(() => ({ data: undefined })),
  // T9 (B2.2-T7 mock gap) — this sweep opens the Distances tab for
  // p-median-us, which now calls useGetReferenceDistances unconditionally.
  useGetReferenceDistances: vi.fn(() => ({ data: undefined })),
  getGetReferenceDistancesQueryKey: vi.fn((id: string) => ["reference-distances", id]),
  useGetScenarioDistanceTable: vi.fn(() => ({ data: { pairs: [], missing: 0 } })),
  getGetScenarioDistanceTableQueryKey: vi.fn((id: number, params?: unknown) => ["distance-table", id, params]),
  // Task 11 — DeliveryCostsTab now calls useGetReferenceCosts unconditionally
  // (Rules of Hooks), mirroring useGetReferenceDistances's own mock above.
  useGetReferenceCosts: vi.fn(() => ({ data: undefined })),
  getGetReferenceCostsQueryKey: vi.fn((id: string) => ["reference-costs", id]),
  useGetWatBotStatus: vi.fn(() => ({ data: { available: true, studentRemaining: 50, studentResetAt: null, projectCapReached: false } })),
  useCreateWatBotConversation: vi.fn(() => ({ mutateAsync: vi.fn() })),
  getGetWatBotStatusQueryKey: vi.fn(() => ["watbot-status"]),
  useListModels: vi.fn(),
  usePrecheckScenario: vi.fn(() => ({ data: { ok: true, errors: [] } })),
  getGetScenarioQueryKey: vi.fn((id: number) => ["scenarios", id]),
  getListScenariosQueryKey: vi.fn(() => ["scenarios"]),
  getGetSolveJobQueryKey: vi.fn((scenarioId: number, jobId: number) => ["solve-jobs", scenarioId, jobId]),
  useLogoutUser: vi.fn(() => mockLogoutUser),
  getGetCurrentAuthUserQueryKey: vi.fn(() => ["getCurrentAuthUser"]),
  getGetDatasetQueryKey: vi.fn(() => ["dataset"]),
  getPrecheckScenarioQueryKey: vi.fn((id: number) => ["precheck", id]),
}));

import { Workspace, inputEntriesForModel, SUPER_ACTIONS_BESIDE_FILTER_TABS, SUPER_TABLE_MENU_TABS } from "@/pages/Workspace";
import { updateScenario as patchScenario, updateDistanceBands as patchBands, updateInboundDistanceBands as patchInbound } from "@workspace/api-client-react";
const mockPatchScenario = vi.mocked(patchScenario);
const mockPatchBands = vi.mocked(patchBands);
const mockPatchInbound = vi.mocked(patchInbound);
import { TABLE_TABS } from "@/components/data-table/tableRegistry";
import { useGetScenario, useListScenarios, useGetDataset, useListModels } from "@workspace/api-client-react";

const mockUseGetScenario = vi.mocked(useGetScenario);
const mockUseListScenarios = vi.mocked(useListScenarios);
const mockUseGetDataset = vi.mocked(useGetDataset);
const mockUseListModels = vi.mocked(useListModels);

beforeEach(() => {
  vi.clearAllMocks();
  mockUpdateScenario.mutate.mockReset();
  mockSolveScenario.mutate.mockReset();
  mockCreateScenario.mutate.mockReset();
  mockCloneScenario.mutate.mockReset();
  mockDeleteScenario.mutate.mockReset();
  mockLogoutUser.mutate.mockReset();
});

interface TabCoverageEntry {
  /** matches SidebarTree's `data-testid={\`sidebar-${input|output}-${entry.id}\`}` */
  sidebarId: string;
  /** the real tab's own stable root testid to assert on, once opened */
  tabTestId: string;
}

const OPTIMIZATION_PARAMETERS: TabCoverageEntry = {
  sidebarId: "optimization-parameters",
  tabTestId: "optimization-parameters-tab",
};
const INPUT_MAP: TabCoverageEntry = { sidebarId: "input-map", tabTestId: "input-map-tab" };
const OUTPUT_MAP: TabCoverageEntry = { sidebarId: "output-map", tabTestId: "output-map-tab" };

// The 4 output-grid tabs have no single wrapping div with a stable testid of
// their own (unlike the input tabs) — each one's "Download CSV" button IS
// the one testid guaranteed present whenever `result` is non-null,
// regardless of how many rows that grid has (confirmed by reading
// OpenWarehousesTab.tsx/AssignmentsTab.tsx/FlowsTab.tsx/CostSummaryTab.tsx/
// ServiceStatsTab.tsx directly), so it's the most reliable "real content
// mounted" signal available for this sweep.
const OPEN_WAREHOUSES: TabCoverageEntry = { sidebarId: "open-warehouses", tabTestId: "button-download-open-warehouses" };
const CUSTOMER_ASSIGNMENTS: TabCoverageEntry = { sidebarId: "customer-assignments", tabTestId: "button-download-assignments" };
const FLOWS: TabCoverageEntry = { sidebarId: "flows", tabTestId: "button-download-flows" };
const COST_SUMMARY: TabCoverageEntry = { sidebarId: "cost-summary", tabTestId: "button-download-cost-summary" };
// MPR-6 — Compare scenarios is its own result view (always lists wherever costSummary does).
const COMPARE: TabCoverageEntry = { sidebarId: "compare", tabTestId: "compare-tab" };
const SERVICE_STATS: TabCoverageEntry = { sidebarId: "service-stats", tabTestId: "button-download-service-stats" };

// MPR-3b (DU-6.2, D19) — there is no Save on any input tab: edits autosave. This replaces the WQF-C2 "where does Save
// render" check, and the old inputMapSaveWiring.test.ts, whose bug class (an inert or doubled Save) cannot exist now.
function runTabCoverage(inputs: TabCoverageEntry[], outputs: TabCoverageEntry[], modelId?: string) {
  for (const { sidebarId, tabTestId } of inputs) {
    fireEvent.click(screen.getByTestId(`sidebar-input-${sidebarId}`));
    expect(screen.getByTestId(tabTestId)).toBeInTheDocument();
    expect(screen.queryByTestId("tab-content-placeholder")).not.toBeInTheDocument();
    if (modelId) expect(screen.queryByTestId("button-save"), `${modelId}/${sidebarId}`).not.toBeInTheDocument();
  }
  for (const { sidebarId, tabTestId } of outputs) {
    fireEvent.click(screen.getByTestId(`sidebar-output-${sidebarId}`));
    expect(screen.getByTestId(tabTestId)).toBeInTheDocument();
    expect(screen.queryByTestId("tab-content-placeholder")).not.toBeInTheDocument();
  }
}

// The input tabs that mount a DataTable, per model (WQF-C2's former SAVE_BESIDE_FILTER_TABS, now owned by this test).
const TABLE_TABS_BY_MODEL: Record<string, readonly string[]> = {
  "p-median-us": ["customers", "warehouses", "distances"],
  "p-median-brazil": ["customers", "warehouses", "distances"],
  "max-coverage-us": ["customers", "warehouses", "distances"],
  "delivery-teaching-us": ["customers", "warehouses", "deliveryCosts"],
  "transport-coal": ["mines", "stations", "laneCosts"],
  "two-echelon-gold-au": ["refineries", "customers", "distances"],
  "two-echelon-jade-us": ["plants", "capability-matrix", "warehouses", "customers", "distances", "transportCosts"],
  "super-model": ["products", "plants", "warehouses", "customers", "plantProducts", "demand", "transportCosts"],
};

// MPR-2 (spec §4.6) — a table tab that skips the registry would also skip tableStandard.test.ts. The Super Model's
// own tables register as `super-<id>` (its Plants/Customers/Warehouses are not the JADE/p-median tabs); Transportation
// Costs is the one shared tab.
describe("Workspace tab coverage — table registry", () => {
  const OUTPUT_TABLE_TABS = ["open-warehouses", "customer-assignments", "flows", "cost-summary", "service-stats"]; // compare reuses the cost-summary-compare table (not a registered tab of its own)
  it("every table tab id is in TABLE_TABS", () => {
    const registered = new Set(TABLE_TABS.map(t => t.tab));
    for (const [modelId, tabs] of Object.entries(TABLE_TABS_BY_MODEL))
      for (const id of tabs) {
        const tab = modelId === "super-model" && id !== "transportCosts" ? `super-${id}` : id;
        expect(registered.has(tab), `${modelId}/${id} -> ${tab}`).toBe(true);
      }
    for (const id of OUTPUT_TABLE_TABS) expect(registered.has(id), id).toBe(true);
  });
});

// MPR-10c: P is bounded by the candidate count; these per-model fixtures carry only a few warehouses, so the
// Run tests pad them (real datasets have 26-33+ candidates).
const padCandidates = <D extends { warehouses: object[] }>(d: D): D => ({
  ...d,
  warehouses: [...d.warehouses, ...Array.from({ length: 40 }, (_, i) => ({ id: `FILL${i}`, city: `Filler ${i}`, state: "ZZ", lat: 40, lng: -90 }))],
});

// MPR-4a — Run optimizer starts a solve (no dialog) for this model. A draft that
// the autosave has to write first (a load-time-normalised one) still reaches the enqueue once the write lands.
async function assertTabSolveStartsSolve(scenarioId: number) {
  fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
  fireEvent.click(screen.getByTestId("button-run-optimizer"));
  expect(document.querySelector('[data-testid^="solve-dialog-"]')).toBeNull();
  await waitFor(() => expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1));
  expect(mockSolveScenario.mutate.mock.calls[0][0]).toEqual({ scenarioId });
}

// ── p-median-us ──────────────────────────────────────────────────────────
describe("Workspace tab coverage — p-median-us", () => {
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

  const solvedScenario = {
    id: 1,
    name: "3 Warehouses",
    modelId: "p-median-us",
    inputs: pmedianInputs,
    result: {
      status: "optimal" as const,
      objective: 29873735731,
      runTimeSec: 0.45,
      quality: "Proven optimal",
      edges: [{ fromId: "CHI", toId: "C1", flow: 100, distance: 42.1, band: 0 }],
      metrics: {
        weightedAvgDistance: 42.1,
        utilizationByNode: [{ warehouseId: "CHI", city: "Chicago", utilization: 0.5 }],
        bandCoverage: [{ band: 200, percent: 100 }],
      },
      details: {},
      solverUsed: "CBC",
      infeasibilityReason: null,
    },
    stale: false,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };

  const dataset = {
  // MPR-10c: P is bounded by the candidate count, so the shared fixture carries enough candidates for the P values these tests use.
  warehouses: [{ id: "CHI", city: "Chicago", state: "IL", lat: 41.88, lng: -87.62 }, ...Array.from({ length: 9 }, (_, i) => ({ id: `FILL${i}`, city: `Filler ${i}`, state: "IL", lat: 40 + i / 10, lng: -88 })) ],
    customers: [{ id: "C1", city: "New York", state: "NY", lat: 40.71, lng: -74.0, demand: 100 }],
  };

  beforeEach(() => {
    mockUseListScenarios.mockReturnValue({ data: [solvedScenario] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: solvedScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseGetDataset.mockReturnValue({ data: dataset } as unknown as ReturnType<typeof useGetDataset>);
    mockUseListModels.mockReturnValue({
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
          },
        },
      ],
    } as unknown as ReturnType<typeof useListModels>);
  });

  it("every Inputs entry (incl. Input Map) and every allowed Outputs entry opens its real content, not a placeholder", () => {
    render(<Workspace modelId="p-median-us" userEmail="student@example.com" />);

    runTabCoverage(
      [
        INPUT_MAP,
        { sidebarId: "customers", tabTestId: "customers-tab" },
        { sidebarId: "warehouses", tabTestId: "warehouses-tab" },
        { sidebarId: "distances", tabTestId: "distances-tab" },
        OPTIMIZATION_PARAMETERS,
      ],
      [
        OUTPUT_MAP,
        OPEN_WAREHOUSES,
        CUSTOMER_ASSIGNMENTS,
        COST_SUMMARY,
        COMPARE,
        SERVICE_STATS,
        // "flows" deliberately NOT included — not in this model's
        // outputGrids capability, so (T9, B2) its sidebar entry doesn't
        // even render (covered by Workspace.test.tsx's own B2 gating tests
        // already; re-asserting the negative here would just duplicate that
        // coverage).
      ],
      "p-median-us",
    );
  });

  it("QFX-3: the Optimization Parameters tab's Solve starts a solve with no dialog", async () => {
    render(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    await assertTabSolveStartsSolve(solvedScenario.id);
  });
});

// ── transport-coal ───────────────────────────────────────────────────────
describe("Workspace tab coverage — transport-coal", () => {
  const transportInputs = {
    distanceBands: [500, 1000, 1500, 2000],
    gap: 0,
    timeLimitSec: 120,
    capacityFactor: 1.0,
    singleSource: false,
    capacityInactive: false,
    mineCapacities: {},
    stationDemands: {},
    addedMines: [],
    addedStations: [],
    laneCostOverrides: [],
  };

  const solvedScenario = {
    id: 8,
    name: "Coal Base Case",
    modelId: "transport-coal",
    inputs: transportInputs,
    result: {
      status: "optimal" as const,
      objective: 123456,
      runTimeSec: 0.12,
      quality: "Proven optimal",
      edges: [{ fromId: "KY", toId: "CHI", flow: 500, distance: 300 }],
      metrics: {
        weightedAvgDistance: 300,
        utilizationByNode: [{ warehouseId: "KY", city: "Louisville", utilization: 0.7 }],
        bandCoverage: [{ band: 500, percent: 100 }],
      },
      details: {},
      solverUsed: "CBC",
      infeasibilityReason: null,
    },
    stale: false,
    createdAt: "2026-01-02T00:00:00Z",
    updatedAt: "2026-01-02T00:00:00Z",
  };

  const dataset = {
    warehouses: [{ id: "KY", city: "Louisville", state: "KY", lat: 38.25, lng: -85.76 }],
    customers: [{ id: "CHI", city: "Chicago", state: "IL", lat: 41.88, lng: -87.62, demand: 900000 }],
  };

  beforeEach(() => {
    mockUseListScenarios.mockReturnValue({ data: [solvedScenario] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: solvedScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseGetDataset.mockReturnValue({ data: dataset } as unknown as ReturnType<typeof useGetDataset>);
    mockUseListModels.mockReturnValue({
      data: [
        {
          id: "transport-coal",
          distanceUnit: "mi",
          countryBounds: { sw: [29.76, -122.42], ne: [47.61, -73.61] },
          capabilities: {
            supportsP: false,
            capacityModes: ["per_mine"],
            demandEditable: true,
            outputGrids: ["flows", "costSummary", "serviceStats"],
          },
        },
      ],
    } as unknown as ReturnType<typeof useListModels>);
  });

  it("every Inputs entry (incl. Input Map) and every allowed Outputs entry opens its real content, not a placeholder", () => {
    render(<Workspace modelId="transport-coal" userEmail="student@example.com" />);

    runTabCoverage(
      [
        INPUT_MAP,
        { sidebarId: "mines", tabTestId: "mines-tab" },
        { sidebarId: "stations", tabTestId: "stations-tab" },
        { sidebarId: "laneCosts", tabTestId: "lanecosts-tab" },
        OPTIMIZATION_PARAMETERS,
      ],
      [
        OUTPUT_MAP,
        FLOWS,
        COST_SUMMARY,
        COMPARE,
        SERVICE_STATS,
        // "open-warehouses"/"customer-assignments" deliberately NOT
        // included — transport-coal has no facility-location concept, so
        // neither is in its outputGrids capability (Flows IS this model's
        // assignment view).
      ],
      "transport-coal",
    );
  });
  // SCU-2.P3.4 (G-3) — Workspace now passes the canonical unit to FlowsTab, so
  // transport-coal's Flows distances render under a unit header.
  it("Flows receives the canonical distance unit: the header names it and the distance renders (SCU-2.P3.4)", () => {
    render(<Workspace modelId="transport-coal" userEmail="student@example.com" />);
    fireEvent.click(screen.getByTestId("sidebar-output-flows"));
    expect(screen.getByRole("columnheader", { name: "Distance (mi)" })).toBeInTheDocument();
    expect(screen.getByTestId("flow-row-KY-CHI")).toHaveTextContent("300");
  });

  it("QFX-3: the Optimization Parameters tab's Solve starts a solve with no dialog", async () => {
    render(<Workspace modelId="transport-coal" userEmail="student@example.com" />);
    await assertTabSolveStartsSolve(solvedScenario.id);
  });
});

// ── two-echelon-gold-au ──────────────────────────────────────────────────
describe("Workspace tab coverage — two-echelon-gold-au", () => {
  const twoEchelonInputs = {
    bomRatio: 1.1,
    refineryOverrides: [],
    customerOverrides: [],
    distanceBands: [500, 1000, 1500, 2000, 2600],
    gap: 0,
    timeLimitSec: 120,
  };

  const solvedScenario = {
    id: 12,
    name: "Base case",
    modelId: "two-echelon-gold-au",
    inputs: twoEchelonInputs,
    result: {
      status: "optimal" as const,
      objective: 386576.99,
      runTimeSec: 0.3,
      quality: "Proven optimal",
      edges: [
        { fromId: "kalgoorlie", toId: "daggar_hills", flow: 100, distance: 50, leg: "mine_to_refinery" as const },
        { fromId: "daggar_hills", toId: "sydney", flow: 80, distance: 2381.79, leg: "refinery_to_customer" as const },
      ],
      metrics: {
        weightedAvgDistance: 687.6,
        utilizationByNode: [{ warehouseId: "daggar_hills", city: "Daggar Hills", utilization: 0.9 }],
        bandCoverage: [{ band: 500, percent: 100 }],
        avgDistanceByLeg: [
          { leg: "mine_to_refinery", avgDistance: 50, totalFlow: 100 },
          { leg: "refinery_to_customer", avgDistance: 2381.79, totalFlow: 80 },
        ],
      },
      details: {},
      solverUsed: "CBC",
      infeasibilityReason: null,
    },
    stale: false,
    createdAt: "2026-01-03T00:00:00Z",
    updatedAt: "2026-01-03T00:00:00Z",
  };

  const dataset = {
    warehouses: [
      { id: "kalgoorlie", city: "Kalgoorlie", state: "WA", lat: -30.7, lng: 121.4, kind: "mine" as const },
      { id: "cunnamulla", city: "Cunnamulla", state: "QLD", lat: -28.07, lng: 145.68, kind: "facility" as const },
      { id: "daggar_hills", city: "Daggar Hills", state: "QLD", lat: -25.0, lng: 145.0, kind: "facility" as const },
    ],
    customers: [{ id: "sydney", city: "Sydney", state: "NSW", lat: -33.87, lng: 151.2, demand: 100000 }],
  };

  beforeEach(() => {
    mockUseListScenarios.mockReturnValue({ data: [solvedScenario] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: solvedScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseGetDataset.mockReturnValue({ data: dataset } as unknown as ReturnType<typeof useGetDataset>);
    mockUseListModels.mockReturnValue({
      data: [
        {
          id: "two-echelon-gold-au",
          distanceUnit: "mi",
          countryBounds: { sw: [-38.5, 113.0], ne: [-16.0, 154.5] },
          capabilities: {
            supportsP: false,
            capacityModes: [],
            demandEditable: true,
            outputGrids: ["openWarehouses", "flows", "assignments", "costSummary", "serviceStats"],
          },
        },
      ],
    } as unknown as ReturnType<typeof useListModels>);
  });

  it("every Inputs entry (incl. Input Map) and every allowed Outputs entry opens its real content, not a placeholder", () => {
    render(<Workspace modelId="two-echelon-gold-au" userEmail="student@example.com" />);

    runTabCoverage(
      [
        INPUT_MAP,
        { sidebarId: "refineries", tabTestId: "refineries-tab" },
        { sidebarId: "customers", tabTestId: "customers-tab" },
        { sidebarId: "distances", tabTestId: "legdistances-tab" },
        OPTIMIZATION_PARAMETERS,
      ],
      [
        OUTPUT_MAP,
        OPEN_WAREHOUSES,
        FLOWS,
        CUSTOMER_ASSIGNMENTS,
        COST_SUMMARY,
        COMPARE,
        SERVICE_STATS,
        // two-echelon-gold-au is the one model whose outputGrids includes
        // all 5 grid entries — its Edge.leg values map 1:1 onto both
        // Flows (mine_to_refinery) and Customer Assignments
        // (refinery_to_customer), per C6.1's own design note.
      ],
      "two-echelon-gold-au",
    );
  });

  it("QFX-3: the Optimization Parameters tab's Solve starts a solve with no dialog", async () => {
    render(<Workspace modelId="two-echelon-gold-au" userEmail="student@example.com" />);
    await assertTabSolveStartsSolve(solvedScenario.id);
  });
});

// ── two-echelon-jade-us (jade-T15.5) ─────────────────────────────────────
describe("Workspace tab coverage — two-echelon-jade-us", () => {
  const jadeInputs = {
    p: 2,
    distanceBands: [200, 400, 800, 1600],
    gap: 0,
    timeLimitSec: 120,
    warehouseOverrides: [{ id: "wh-11", status: "forced_open" }],
    customerOverrides: [],
    plantProductCapability: [],
    addedPlants: [],
    addedWarehouses: [],
    addedCustomers: [],
    distanceOverrides: [],
  };

  const solvedScenario = {
    id: 20,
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
      metrics: {
        weightedAvgDistance: 150,
        utilizationByNode: [],
        bandCoverage: [{ band: 200, percent: 100 }],
        openFacilityIds: ["wh-11"],
      },
      details: {},
      solverUsed: "CBC",
      infeasibilityReason: null,
    },
    stale: false,
    createdAt: "2026-01-04T00:00:00Z",
    updatedAt: "2026-01-04T00:00:00Z",
  };

  const dataset = {
    warehouses: [{ id: "wh-11", name: "Phoenix", city: "Phoenix", state: "AZ", lat: 33.45, lng: -112.07 }],
    customers: [{ id: "customer-1", name: "Los Angeles", city: "Los Angeles", state: "CA", lat: 34.05, lng: -118.24, demand: 100, demands: { "product-1": 100 } }],
    plants: [{ id: "plant-1", name: "Plant 1", city: "Ashland", state: "KY", lat: 38.45, lng: -82.67 }],
    products: [
      { id: "product-1", name: "Product 1" },
      { id: "product-2", name: "Product 2" },
      { id: "product-3", name: "Product 3" },
      { id: "product-4", name: "Product 4" },
    ],
    plantProductCapabilities: [{ plantId: "plant-1", productId: "product-1", capacity: 210000000 }],
  };

  beforeEach(() => {
    mockUseListScenarios.mockReturnValue({ data: [solvedScenario] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: solvedScenario } as unknown as ReturnType<typeof useGetScenario>);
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
            supportsReferenceDistances: true,
            supportsAddedCustomerExclusion: true,
            supportsPlantProductCapability: true,
          },
        },
      ],
    } as unknown as ReturnType<typeof useListModels>);
  });

  it("every Inputs entry (incl. Input Map, Plants, Capability Matrix) and every allowed Outputs entry opens its real content, not a placeholder", () => {
    render(<Workspace modelId="two-echelon-jade-us" userEmail="student@example.com" />);

    runTabCoverage(
      [
        INPUT_MAP,
        { sidebarId: "plants", tabTestId: "plants-tab" },
        { sidebarId: "capability-matrix", tabTestId: "capability-matrix-tab" },
        { sidebarId: "warehouses", tabTestId: "warehouses-tab" },
        { sidebarId: "customers", tabTestId: "customers-tab" },
        { sidebarId: "distances", tabTestId: "jade-distances-tab" },
        // ch9-tc-7 — Transportation Costs tab, two-echelon-jade-us only.
        { sidebarId: "transportCosts", tabTestId: "transport-costs-tab" },
        OPTIMIZATION_PARAMETERS,
      ],
      [
        OUTPUT_MAP,
        OPEN_WAREHOUSES,
        // jade-INT (#4/#5) — JADE renders its OWN JadeAssignmentsTab/
        // JadeFlowsTab (spec §5's "no regression to shared tabs"), not the
        // shared AssignmentsTab/FlowsTab CUSTOMER_ASSIGNMENTS/FLOWS
        // constants above assert on — asserting on each component's own
        // stable root testid instead (JadeFlowsTab has no single top-level
        // download button; its two inner-tab downloads are per-leg).
        { sidebarId: "customer-assignments", tabTestId: "jade-assignments-tab" },
        { sidebarId: "flows", tabTestId: "jade-flows-tab" },
        COST_SUMMARY,
        COMPARE,
        SERVICE_STATS,
        // two-echelon-jade-us is the SECOND model whose outputGrids
        // includes all 5 grid entries (like two-echelon-gold-au) — its
        // plant_to_warehouse/warehouse_to_customer legs map 1:1 onto Flows/
        // Customer Assignments respectively.
      ],
      "two-echelon-jade-us",
    );
  });

  it("QFX-3: the Optimization Parameters tab's Solve starts a solve with no dialog", async () => {
    mockUseGetDataset.mockReturnValue({ data: padCandidates(dataset) } as unknown as ReturnType<typeof useGetDataset>);
    render(<Workspace modelId="two-echelon-jade-us" userEmail="student@example.com" />);
    await assertTabSolveStartsSolve(solvedScenario.id);
  });
});

// ── p-median-brazil (jade-INT, Workspace fixups bundle item 4) ────────────
// Deliberately excluded from the original A5.2 sweep (no per-row dataset
// endpoint at the time — see this file's own header comment), but T5
// (Bundle 2) later gave it a real GET /dataset endpoint + full grid tabs, so
// its own coverage belongs here now rather than being folded into the
// p-median-us case above (Codex round-2 review — "both must execute", not
// just the combined label as evidence).
describe("Workspace tab coverage — p-median-brazil", () => {
  const brazilInputs = {
    p: 7,
    distanceBands: [500, 1000, 2000, 4000],
    capacityMode: "uniform",
    uniformCapacity: 20000000,
    warehouseOverrides: [],
    customerOverrides: [],
    addedWarehouses: [],
    addedCustomers: [],
    distanceOverrides: [],
    gap: 0,
    timeLimitSec: 120,
    singleSource: true,
  };

  const solvedScenario = {
    id: 30,
    name: "Base case",
    modelId: "p-median-brazil",
    inputs: brazilInputs,
    result: {
      status: "optimal" as const,
      objective: 12345,
      runTimeSec: 0.5,
      quality: "Optimal",
      edges: [{ fromId: "WH-ANP", toId: "REG-SP", flow: 100, distance: 900 }],
      metrics: { weightedAvgDistance: 900, bandCoverage: [], utilizationByNode: [] },
      details: {},
      solverUsed: "CBC (PuLP)",
      infeasibilityReason: null,
    },
    stale: false,
    createdAt: "2026-01-03T00:00:00Z",
    updatedAt: "2026-01-03T00:00:00Z",
  };

  const dataset = {
    warehouses: [{ id: "WH-ANP", city: "Anápolis", state: "ANP", lat: -16.33, lng: -48.95 }],
    customers: [{ id: "REG-SP", city: "São Paulo", state: "SP", lat: -23.55, lng: -46.63, demand: 5000000 }],
  };

  beforeEach(() => {
    mockUseListScenarios.mockReturnValue({ data: [solvedScenario] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: solvedScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseGetDataset.mockReturnValue({ data: dataset } as unknown as ReturnType<typeof useGetDataset>);
    mockUseListModels.mockReturnValue({
      data: [
        {
          id: "p-median-brazil",
          distanceUnit: "mi",
          countryBounds: { sw: [-30, -68], ne: [0, -35] },
          capabilities: {
            supportsP: true,
            capacityModes: ["uniform"],
            demandEditable: false,
            outputGrids: ["openWarehouses", "assignments", "costSummary", "serviceStats"],
            supportsFacilityStatus: true,
          },
        },
      ],
    } as unknown as ReturnType<typeof useListModels>);
  });

  it("every Inputs entry (incl. Input Map) and every allowed Outputs entry opens its real content, not a placeholder", () => {
    render(<Workspace modelId="p-median-brazil" userEmail="student@example.com" />);

    runTabCoverage(
      [
        INPUT_MAP,
        { sidebarId: "customers", tabTestId: "customers-tab" },
        { sidebarId: "warehouses", tabTestId: "warehouses-tab" },
        { sidebarId: "distances", tabTestId: "distances-tab" },
        OPTIMIZATION_PARAMETERS,
      ],
      [
        OUTPUT_MAP,
        OPEN_WAREHOUSES,
        CUSTOMER_ASSIGNMENTS,
        COST_SUMMARY,
        COMPARE,
        SERVICE_STATS,
      ],
      "p-median-brazil",
    );
  });

  it("QFX-3: the Optimization Parameters tab's Solve starts a solve with no dialog", async () => {
    mockUseGetDataset.mockReturnValue({ data: padCandidates(dataset) } as unknown as ReturnType<typeof useGetDataset>);
    render(<Workspace modelId="p-median-brazil" userEmail="student@example.com" />);
    await assertTabSolveStartsSolve(solvedScenario.id);
  });
});

// ── max-coverage-us (jade-INT, Workspace fixups bundle item 4) ─────────
// Chapter 4 — reuses p-median-us's "pmedian" Input Map
// mode and WarehousesTab/CustomersTab (C4.13). Absent from the original
// sweep entirely (added after C4.13) — new coverage, not a modification.
describe("Workspace tab coverage — max-coverage-us", () => {
  const maxCoverageInputs = {
    objective: "coverage",
    p: 3,
    highServiceDistMi: 600,
    maxDistMi: 5000,
    avgServiceDistCapMi: 1000,
    coverageFloorDemand: 0,
    gap: 0,
    timeLimitSec: 120,
    capacityMode: "none",
    distanceBands: [600, 5000],
    warehouseOverrides: [],
    customerOverrides: [],
    addedWarehouses: [],
    addedCustomers: [],
    distanceOverrides: [],
  };

  const solvedScenario = {
    id: 40,
    name: "Chen coverage",
    modelId: "max-coverage-us",
    inputs: maxCoverageInputs,
    result: {
      status: "optimal" as const,
      objective: 66.6667,
      runTimeSec: 0.3,
      quality: "optimal",
      edges: [{ fromId: "wh-cn-1", toId: "cs-cn-1", flow: 100, distance: 300 }],
      metrics: { weightedAvgDistance: 300, bandCoverage: [{ band: 600, percent: 66 }] },
      details: { objective: "coverage", coveragePct: 66.6667, coveredDemand: 100, uncoveredPct: 33.3333 },
      solverUsed: "CBC",
      infeasibilityReason: null,
    },
    stale: false,
    createdAt: "2026-01-04T00:00:00Z",
    updatedAt: "2026-01-04T00:00:00Z",
  };

  // Deliberately blank `state` — Chen's real dataset shape (a China dataset
  // with no state field) — so `hasStateColumn` genuinely resolves `false`.
  const dataset = {
    warehouses: [{ id: "wh-cn-1", city: "Shenzhen", state: "", lat: 22.54, lng: 114.06 }],
    customers: [{ id: "cs-cn-1", city: "Guangzhou", state: "", lat: 23.13, lng: 113.26, demand: 500 }],
  };

  beforeEach(() => {
    mockUseListScenarios.mockReturnValue({ data: [solvedScenario] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: solvedScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseGetDataset.mockReturnValue({ data: dataset } as unknown as ReturnType<typeof useGetDataset>);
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
  });

  it("every Inputs entry (incl. Input Map) and every allowed Outputs entry opens its real content, not a placeholder", () => {
    render(<Workspace modelId="max-coverage-us" userEmail="student@example.com" />);

    runTabCoverage(
      [
        INPUT_MAP,
        { sidebarId: "customers", tabTestId: "customers-tab" },
        { sidebarId: "warehouses", tabTestId: "warehouses-tab" },
        { sidebarId: "distances", tabTestId: "distances-tab" },
        OPTIMIZATION_PARAMETERS,
      ],
      [
        OUTPUT_MAP,
        OPEN_WAREHOUSES,
        CUSTOMER_ASSIGNMENTS,
        COST_SUMMARY,
        COMPARE,
        SERVICE_STATS,
      ],
      "max-coverage-us",
    );
  });

  it("QFX-3: the Optimization Parameters tab's Solve starts a solve with no dialog", async () => {
    mockUseGetDataset.mockReturnValue({ data: padCandidates(dataset) } as unknown as ReturnType<typeof useGetDataset>);
    render(<Workspace modelId="max-coverage-us" userEmail="student@example.com" />);
    await assertTabSolveStartsSolve(solvedScenario.id);
  });
});

// ── delivery-teaching-us (Chapter 5, Task 11; §14 editable inputs, ch5-edit-5) ──
// This model's sidebar has five Inputs entries (Input Map, Warehouses,
// Customers, Delivery Costs, Optimization Parameters — §14 made customer
// demand/exclusion and warehouse status editable, joining the previously-only
// editable Delivery Costs surface) and no "flows" output (outputGrids has
// four entries, no "flows" — transport-only). This sweep proves every one of
// those declared tabs opens real content (decision 10's "three outputs,
// placed", spec §6.1's four output grids) and that no sixth input tab leaks
// in.
describe("Workspace tab coverage — delivery-teaching-us", () => {
  const deliveryInputs = {
    p: 3,
    distanceBands: [400, 800, 1200, 1600],
    gap: 0,
    timeLimitSec: 120,
    costAdjustEnabled: false,
    distanceThreshold: 800,
    costPerMile: 1,
    costPerMileOver: 10,
    laneCostOverrides: [],
    warehouseOverrides: [],
    customerOverrides: [],
  };

  const solvedScenario = {
    id: 50,
    name: "Delivery base case",
    modelId: "delivery-teaching-us",
    inputs: deliveryInputs,
    result: {
      status: "optimal" as const,
      objective: 12345.6,
      runTimeSec: 0.2,
      quality: "Proven optimal",
      edges: [{ fromId: "W1", toId: "C1", flow: 100, distance: 42.1, band: 0 }],
      metrics: {
        weightedAvgDistance: 42.1,
        utilizationByNode: [{ warehouseId: "W1", city: "Springfield", utilization: 0.5 }],
        bandCoverage: [{ band: 400, percent: 100 }],
      },
      details: {},
      solverUsed: "CBC",
      infeasibilityReason: null,
    },
    stale: false,
    createdAt: "2026-01-05T00:00:00Z",
    updatedAt: "2026-01-05T00:00:00Z",
  };

  const dataset = {
    warehouses: [{ id: "W1", city: "Springfield", state: "IL", lat: 39.78, lng: -89.64 }],
    customers: [{ id: "C1", city: "Chicago", state: "IL", lat: 41.88, lng: -87.63, demand: 100 }],
  };

  beforeEach(() => {
    mockUseListScenarios.mockReturnValue({ data: [solvedScenario] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: solvedScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseGetDataset.mockReturnValue({ data: dataset } as unknown as ReturnType<typeof useGetDataset>);
    mockUseListModels.mockReturnValue({
      data: [
        {
          id: "delivery-teaching-us",
          distanceUnit: "mi",
          countryBounds: { sw: [24, -125], ne: [50, -66] },
          capabilities: {
            supportsP: true,
            capacityModes: [],
            // ch5-edit-5 (§14) — the manifest now declares both true; a
            // stale `false` fixture here would silently keep testing the
            // pre-§14 world (found by audit, not the brief).
            demandEditable: true,
            outputGrids: ["openWarehouses", "assignments", "costSummary", "serviceStats"],
            supportsFacilityStatus: true,
            supportsReferenceDistances: false,
            supportsReferenceCosts: true,
            supportsAddedCustomerExclusion: false,
          },
        },
      ],
    } as unknown as ReturnType<typeof useListModels>);
  });

  it("every Inputs entry (incl. Input Map, Warehouses, Customers and Delivery Costs) and every allowed Outputs entry opens its real content, not a placeholder — and no Flows tab exists", () => {
    render(<Workspace modelId="delivery-teaching-us" userEmail="student@example.com" />);

    runTabCoverage(
      [
        INPUT_MAP,
        { sidebarId: "warehouses", tabTestId: "warehouses-tab" },
        { sidebarId: "customers", tabTestId: "customers-tab" },
        { sidebarId: "deliveryCosts", tabTestId: "delivery-costs-tab" },
        OPTIMIZATION_PARAMETERS,
      ],
      [
        OUTPUT_MAP,
        OPEN_WAREHOUSES,
        CUSTOMER_ASSIGNMENTS,
        COST_SUMMARY,
        COMPARE,
        SERVICE_STATS,
      ],
      "delivery-teaching-us",
    );

    expect(screen.queryByTestId("sidebar-output-flows")).not.toBeInTheDocument();
  });

  it("QFX-3: the Optimization Parameters tab's Solve starts a solve with no dialog", async () => {
    mockUseGetDataset.mockReturnValue({ data: padCandidates(dataset) } as unknown as ReturnType<typeof useGetDataset>);
    render(<Workspace modelId="delivery-teaching-us" userEmail="student@example.com" />);
    await assertTabSolveStartsSolve(solvedScenario.id);
  });
});

// CH4O-7 — Task 6 of model-integration-precheck.md's registration point 12:
// an explicit case for max-coverage-us rather than inheriting the
// p-median-us/p-median-brazil fallthrough tail. The list happens to be
// identical today, but omission would silently grant this model whatever
// the tail grants next, with no test to catch the drift.
it("gives max-coverage-us an explicit tab list rather than the p-median fallthrough", () => {
  expect(inputEntriesForModel("max-coverage-us").map(e => e.id)).toEqual([
    "input-map", "customers", "warehouses", "distances", "optimization-parameters",
  ]);
});

// SM-3 — super-model has its own explicit tab list (never the p-median
// fallthrough). this pins the nine labels.
describe("Workspace tab coverage — super-model", () => {
  it("lists exactly the ten Super Model input tabs, Input Map first", () => {
    expect(inputEntriesForModel("super-model").map(e => e.label)).toEqual([
      "Input Map", "Products", "Plants", "Warehouses", "Customers", "Plant Capability",
      "Demand", "Distances", "Transportation Costs", "Optimization Parameters",
    ]);
  });
});

it("every TABLE_TABS_BY_MODEL entry names a real sidebar tab of its model (31 pairs)", () => {
  for (const [model, tabs] of Object.entries(TABLE_TABS_BY_MODEL)) {
    const ids = inputEntriesForModel(model as Parameters<typeof inputEntriesForModel>[0]).map(e => e.id);
    for (const t of tabs) expect(ids, `${model}/${t}`).toContain(t);
  }
  expect(Object.values(TABLE_TABS_BY_MODEL).flat()).toHaveLength(31);
});

it("OQ7 / MPR-10b: every Super Data-menu table tab is a real Super sidebar tab (1 slot + 7 table menu)", () => {
  const ids = inputEntriesForModel("super-model").map(e => e.id);
  for (const t of [...SUPER_ACTIONS_BESIDE_FILTER_TABS, ...SUPER_TABLE_MENU_TABS]) expect(ids, t).toContain(t);
  expect(SUPER_ACTIONS_BESIDE_FILTER_TABS).toHaveLength(1);
  expect(SUPER_TABLE_MENU_TABS).toHaveLength(7);
});
