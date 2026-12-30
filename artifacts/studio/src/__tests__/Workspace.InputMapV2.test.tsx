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


// T8 (Input Map v2) — Workspace-level integration: mode dispatch (p-median-us
// gets the real map, transport-coal/two-echelon-gold-au keep the Task-4
// legacy pin map, p-median-brazil gets the placeholder) and the Save
// reconciliation/estimate-toast flow (Step 4 of the brief). Mirrors
// Workspace.test.tsx's own mocking convention exactly (mock at the
// generated-hooks level) — kept as a separate file rather than appended to
// that already-large one, matching this repo's established per-concern
// Workspace.*.test.tsx split (Workspace.Brazil/TransportCoal/TwoEchelon/
// OutputMap/StaleOutputs/TabCoverage.test.tsx).

const { mockToast } = vi.hoisted(() => ({ mockToast: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ toast: mockToast }));

const { mockNavigate } = vi.hoisted(() => ({ mockNavigate: vi.fn() }));
vi.mock("wouter", () => ({
  useSearch: vi.fn(() => "?scenario=1"),
  useLocation: () => ["/chapter-3", mockNavigate],
}));

const mockQueryClient = { invalidateQueries: vi.fn(), setQueryData: vi.fn(), fetchQuery: vi.fn() };
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: vi.fn(() => mockQueryClient),
}));

const pmedianInputs = {
  p: 3,
  distanceBands: [200, 400, 800, 1600],
  capacityMode: "none" as const,
  uniformCapacity: null,
  warehouseOverrides: [],
  customerOverrides: [],
  addedWarehouses: [] as { id: string; city: string; state: string; lat: number; lng: number; capacity: number | null; status: string; displayCode?: string }[],
  addedCustomers: [] as unknown[],
  distanceOverrides: [] as { fromId: string; toId: string; distance: number; estimated?: boolean }[],
  gap: 0,
  timeLimitSec: 120,
};

const scenario = {
  id: 1,
  name: "3 Warehouses",
  modelId: "p-median-us",
  inputs: pmedianInputs,
  result: null,
  stale: false,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

const dataset = {
  warehouses: [{ id: "CHI", city: "Chicago", state: "IL", lat: 41.88, lng: -87.62 }],
  customers: [{ id: "C1", city: "New York", state: "NY", lat: 40.71, lng: -74.0, demand: 100 }],
};

const mockUpdateScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockSolveScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockCreateScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockCloneScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockDeleteScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockLogoutUser = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };

// DU-6.2 (D15) — debounce 0 so RTL waits with `waitFor` on real timers; the 1 s value is pinned in autosave.test.ts.
vi.mock("@/lib/autosave", async importOriginal => ({ ...(await importOriginal<typeof import("@/lib/autosave")>()), AUTOSAVE_DEBOUNCE_MS: 0 }));
vi.mock("@workspace/api-client-react", () => ({
  useListScenarios: vi.fn(() => ({ data: [scenario] })),
  useGetScenario: vi.fn(() => ({ data: scenario })),
  useGetDataset: vi.fn(() => ({ data: dataset })),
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
  // T9 (B2.2-T7 mock gap) — see Workspace.test.tsx's own comment on this
  // same mock addition.
  useGetReferenceDistances: vi.fn(() => ({ data: undefined })),
  getGetReferenceDistancesQueryKey: vi.fn((id: string) => ["reference-distances", id]),
  useGetScenarioDistanceTable: vi.fn(() => ({ data: { pairs: [], missing: 0 } })),
  getGetScenarioDistanceTableQueryKey: vi.fn((id: number, params?: unknown) => ["distance-table", id, params]),
  useGetWatBotStatus: vi.fn(() => ({ data: { available: true, studentRemaining: 50, studentResetAt: null, projectCapReached: false } })),
  useCreateWatBotConversation: vi.fn(() => ({ mutateAsync: vi.fn() })),
  getGetWatBotStatusQueryKey: vi.fn(() => ["watbot-status"]),
  useListModels: vi.fn(() => ({
    data: [
      {
        id: "p-median-us",
        distanceUnit: "mi",
        countryBounds: { sw: [24, -125], ne: [50, -66] },
        capabilities: { supportsP: true, capacityModes: ["none", "uniform", "per_wh"], demandEditable: true, outputGrids: ["openWarehouses", "assignments", "costSummary", "serviceStats"] },
      },
    ],
  })),
  usePrecheckScenario: vi.fn(() => ({ data: { ok: true, errors: [] } })),
  precheckScenario: vi.fn(() => Promise.resolve({ ok: true, errors: [] })),
  getGetScenarioQueryKey: vi.fn((id: number) => ["scenarios", id]),
  getListScenariosQueryKey: vi.fn(() => ["scenarios"]),
  getGetSolveJobQueryKey: vi.fn((scenarioId: number, jobId: number) => ["solve-jobs", scenarioId, jobId]),
  getPrecheckScenarioQueryKey: vi.fn((id: number) => ["precheck", id]),
  useLogoutUser: vi.fn(() => mockLogoutUser),
  getGetCurrentAuthUserQueryKey: vi.fn(() => ["getCurrentAuthUser"]),
  getGetDatasetQueryKey: vi.fn(() => ["dataset"]),
}));

import { Workspace } from "@/pages/Workspace";
import { updateScenario as patchScenario, updateDistanceBands as patchBands, updateInboundDistanceBands as patchInbound } from "@workspace/api-client-react";
const mockPatchScenario = vi.mocked(patchScenario);
const mockPatchBands = vi.mocked(patchBands);
const mockPatchInbound = vi.mocked(patchInbound);
import { useGetScenario, useListScenarios } from "@workspace/api-client-react";

const mockUseGetScenario = vi.mocked(useGetScenario);
const mockUseListScenarios = vi.mocked(useListScenarios);

function renderWorkspace() {
  return render(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockUpdateScenario.mutate.mockReset();
  mockUpdateScenario.isPending = false;
});

describe("Workspace — Input Map v2 mode dispatch (T8)", () => {
  it("p-median-us gets the real pmedian map surface (toolbar + legend), not the legacy placement toggle", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-input-map"));
    expect(screen.getByTestId("pmedian-map-toolbar")).toBeInTheDocument();
    expect(screen.getByTestId("map-legend")).toBeInTheDocument();
    expect(screen.queryByTestId("input-map-placement-toggle")).not.toBeInTheDocument();
  });

  it("shows no Save anywhere on the Input Map tab for p-median-us (DU-6.2): edits autosave", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-input-map"));
    expect(screen.queryByTestId("button-save")).not.toBeInTheDocument();
    expect(screen.queryByTestId("text-unsaved-changes")).not.toBeInTheDocument();
  });

  // Every editable tab (Warehouses here) is Save-less too — the Layers-row relocation (R4) is gone with Save itself.
  it("other editable tabs (Warehouses) show no Save either", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-warehouses"));

    expect(screen.queryByTestId("pmedian-map-toolbar")).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-save")).not.toBeInTheDocument();
  });
});

// The server's response to the autosave write: T1's normalizer filled in an estimated distance for the new warehouse.
function mockNormalizerResponse() {
  mockPatchScenario.mockImplementationOnce(async (_id, body) => {
    const sent = body.inputs as typeof pmedianInputs;
    const newId = sent.addedWarehouses[0].id;
    return {
      ...scenario,
      inputs: {
        ...pmedianInputs,
        addedWarehouses: sent.addedWarehouses,
        distanceOverrides: [{ fromId: newId, toId: "C1", distance: 321.5, estimated: true }],
      },
    } as never;
  });
}

function addWarehouseViaMap() {
  const mapEl = document.querySelector(".leaflet-container") as HTMLElement;
  fireEvent.contextMenu(mapEl, { clientX: 30, clientY: 30 });
  fireEvent.click(screen.getByTestId("map-add-menu-wh"));
  expect(screen.getByTestId("create-entity-dialog")).toBeInTheDocument();
  fireEvent.click(screen.getByTestId("create-entity-submit"));
}

describe("Workspace — Input Map v2 autosave reconciliation + estimate toast (T8)", () => {
  it("creating a warehouse via the map autosaves it, adopts the RESPONSE inputs (no second write) and toasts the count of newly-estimated distances for that entity", async () => {
    mockNormalizerResponse();
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-input-map"));
    addWarehouseViaMap();

    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const [, saveBody] = mockPatchScenario.mock.calls[0];
    const sentAddedWarehouses = (saveBody.inputs as typeof pmedianInputs).addedWarehouses;
    expect(sentAddedWarehouses).toHaveLength(1);
    const newId = sentAddedWarehouses[0].id;
    const newDisplayCode = sentAddedWarehouses[0].displayCode ?? newId;
    expect(newId).toMatch(/^aw-/);

    // Adopts the response inputs — nothing left to save, so no second write.
    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "saved"));
    await new Promise(r => setTimeout(r, 30));
    expect(mockPatchScenario).toHaveBeenCalledTimes(1);

    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ description: `1 distance estimated for ${newDisplayCode} — review.` }),
      ),
    );
  });

  it("opening the map and a UI-only toggle writes nothing and toasts no estimate message", async () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-input-map"));
    fireEvent.click(screen.getByTestId("toggle-layer-show-inactive")); // a UI-only toggle, not an inputs edit
    await new Promise(r => setTimeout(r, 30));
    expect(mockPatchScenario).not.toHaveBeenCalled();
    expect(screen.queryByTestId("autosave-status")).not.toBeInTheDocument();
    expect(mockToast).not.toHaveBeenCalled();
  });

  // T10 — bridges this file's own "adopts the RESPONSE inputs" assertion with DistancesTab's own already-tested
  // "Estimated chip" rendering: that the exact distanceOverrides row the autosave ack adopts is what DistancesTab
  // (Workspace.tsx's real prop wiring, not a hand-built fixture) goes on to render with the chip.
  it("after the autosave adopts an estimated-distance response, switching to the Distances tab shows Source Estimated on that row", async () => {
    mockNormalizerResponse();
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-input-map"));
    addWarehouseViaMap();

    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const [, saveBody] = mockPatchScenario.mock.calls[0];
    const newId = (saveBody.inputs as typeof pmedianInputs).addedWarehouses[0].id;
    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "saved"));

    fireEvent.click(screen.getByTestId("sidebar-input-distances"));
    expect(screen.getByTestId("distances-tab")).toBeInTheDocument();
    expect(screen.getByTestId(`row-distance-${newId}-C1`)).toHaveTextContent("Estimated");
  });
});

// T9 (A3 projection) — `pmedianMapCustomers`'s added-row `excluded` flag
// used to be hardcoded `false`; now derived from the added customer's own
// `status` field (T1/T8's AddedCustomerInput.status). This function is
// shared verbatim by two-echelon-gold-au's own Input Map customers render
// (Workspace.tsx's `customers={pmedianMapCustomers(...)}` call site for
// mode="twoEchelon"), so this single p-median-us test covers both models'
// projection logic — no separate two-echelon test needed for the SAME
// shared function (see Workspace.tsx's own comment on this reuse).
describe("Workspace — Input Map v2 added-customer excluded projection (T9, A3)", () => {
  it("an added customer with status:'excluded' renders dimmed (cs-excluded class) on the Input Map, not the old hardcoded false", () => {
    const scenarioWithExcludedAdded = {
      ...scenario,
      inputs: {
        ...pmedianInputs,
        addedCustomers: [
          {
            id: "aw-cs-1",
            displayCode: "CS-NV-RENO-01",
            city: "Reno",
            state: "NV",
            lat: 39.5,
            lng: -119.8,
            demand: 50,
            status: "excluded" as const,
          },
        ],
      },
    };
    mockUseGetScenario.mockReturnValue({ data: scenarioWithExcludedAdded } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [scenarioWithExcludedAdded] } as unknown as ReturnType<typeof useListScenarios>);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-input-map"));

    const excludedMarker = document.querySelector(".cs-excluded");
    expect(excludedMarker).not.toBeNull();
  });

  it("an added customer with the default/omitted status (active) does NOT render dimmed", () => {
    const scenarioWithActiveAdded = {
      ...scenario,
      inputs: {
        ...pmedianInputs,
        addedCustomers: [
          {
            id: "aw-cs-2",
            displayCode: "CS-NV-RENO-01",
            city: "Reno",
            state: "NV",
            lat: 39.5,
            lng: -119.8,
            demand: 50,
          },
        ],
      },
    };
    mockUseGetScenario.mockReturnValue({ data: scenarioWithActiveAdded } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [scenarioWithActiveAdded] } as unknown as ReturnType<typeof useListScenarios>);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-input-map"));

    expect(document.querySelector(".cs-excluded")).toBeNull();
  });
});
