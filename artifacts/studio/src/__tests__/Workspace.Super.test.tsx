import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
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


// jade-T15.5 — Workspace-level integration coverage for the Chapter 9 JADE
// (two-echelon-jade-us) fast-follow flip: the tab registry (Plants,
// Capability Matrix, alongside the reused Warehouses/Customers/Distances/
// Optimization Parameters components), the effective-row projection built
// for the Input Map + Capability Matrix (Gate 6.5 — base ⊕ overrides ∪
// added), and Save reconciliation (the server's normalizeAddedEntityDistances-
// augmented `inputs` must be adopted so a newly-estimated distance row
// persists and the scenario isn't immediately re-flagged dirty). Mirrors
// Workspace.TwoEchelon.test.tsx's own structure for its sibling fast-follow
// task. Full tab-mount/gating coverage (every Inputs/Outputs entry opens
// real content, not a placeholder) lives in Workspace.TabCoverage.test.tsx's
// own two-echelon-jade-us describe block — not duplicated here.

vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));

const { mockNavigate, mockRoadMutate } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockRoadMutate: vi.fn((_v: unknown, o?: { onSuccess?: (r: unknown) => void }) => o?.onSuccess?.({ fetched: 8, alreadyCached: 0, unroutable: 0, remaining: 0, unroutablePairs: [] })),
}));
vi.mock("wouter", () => ({
  useSearch: vi.fn(() => "?scenario=1"),
  useLocation: () => ["/super-model", mockNavigate],
}));

const mockQueryClient = { invalidateQueries: vi.fn(), setQueryData: vi.fn(), fetchQuery: vi.fn(() => Promise.resolve({ ok: true, errors: [] })) };
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: vi.fn(() => mockQueryClient),
  // RRT-2: a Super result always asks the road-routes endpoint (never stamped); this suite has no such endpoint.
  useQuery: vi.fn(() => ({ data: undefined, isError: false })),
}));


import fs from "node:fs";
import path from "node:path";
const sample = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../public/samples/super-model-sample.json"), "utf8"));
const scenario = {
  id: 1, name: "Super base", modelId: "super-model", inputs: sample, result: null, stale: false,
  createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
};
const dataset = { warehouses: [], customers: [], plants: [], products: [] };

const mockUpdateScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockCreateScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockUseGetScenario = vi.fn(() => ({ data: scenario }));
const mockUseListScenarios = vi.fn(() => ({ data: [scenario] }));
const mockUseGetDataset = vi.fn(() => ({ data: dataset }));

// DU-6.2 (D15) — debounce 0 so RTL waits with `waitFor` on real timers; the 1 s value is pinned in autosave.test.ts.
vi.mock("@/lib/autosave", async importOriginal => ({ ...(await importOriginal<typeof import("@/lib/autosave")>()), AUTOSAVE_DEBOUNCE_MS: 0 }));
vi.mock("@workspace/api-client-react", () => ({
  useListScenarios: () => mockUseListScenarios(),
  useGetScenario: () => mockUseGetScenario(),
  useGetDataset: () => mockUseGetDataset(),
  useUpdateScenario: vi.fn(() => mockUpdateScenario),
  // DU-6.2 — the autosave queue writes through the generated plain functions (default: echo the sent body).
  updateScenario: vi.fn(async (id: number, body: { inputs: unknown }) => ({ id, inputs: body.inputs })),
  updateDistanceBands: vi.fn(async (id: number, body: { distanceBands: number[] }) => ({ id, inputs: { distanceBands: body.distanceBands } })),
  updateInboundDistanceBands: vi.fn(async (id: number) => ({ id, inputs: {} })),
  // chen-bands-units, T14 - field-scoped distanceBands PATCH. Minimal mock;
  // only Workspace.test.tsx asserts on its call args (Save-bands routing).
  useUpdateDistanceBands: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useUpdateInboundDistanceBands: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useSolveScenario: vi.fn(() => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })),
  useCreateScenario: vi.fn(() => mockCreateScenario),
  useCloneScenario: vi.fn(() => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })),
  useDeleteScenario: vi.fn(() => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })),
  useGetSolveJob: vi.fn(() => ({ data: undefined })),
  useGetReferenceDistances: vi.fn(() => ({ data: undefined })),
  getGetReferenceDistancesQueryKey: vi.fn((id: string) => ["reference-distances", id]),
  useGetWatBotStatus: vi.fn(() => ({ data: { available: true, studentRemaining: 50, studentResetAt: null, projectCapReached: false } })),
  useCreateWatBotConversation: vi.fn(() => ({ mutateAsync: vi.fn() })),
  getGetWatBotStatusQueryKey: vi.fn(() => ["watbot-status"]),
  useListModels: vi.fn(() => ({
    data: [
      {
        id: "super-model",
        countryBounds: { sw: [25.78, -122.69], ne: [47.61, -71.05] },
        distanceUnit: "mi",
        capabilities: {
          supportsP: true,
          capacityModes: [],
          demandEditable: false,
          outputGrids: ["openWarehouses", "assignments", "flows", "costSummary", "serviceStats"],
          supportsFacilityStatus: true,
        },
      },
    ],
  })),
  getGetScenarioQueryKey: vi.fn((id: number) => ["scenarios", id]),
  getListScenariosQueryKey: vi.fn(() => ["scenarios"]),
  getGetSolveJobQueryKey: vi.fn((scenarioId: number, jobId: number) => ["solve-jobs", scenarioId, jobId]),
  getGetDatasetQueryKey: vi.fn(() => ["dataset"]),
  useFetchRoadDistances: vi.fn(() => ({ mutate: mockRoadMutate, reset: vi.fn(), isPending: false, isError: false })),
  RoadDistancesErrorCode: { road_distances_unavailable: "road_distances_unavailable", road_distances_quota: "road_distances_quota",
    road_distances_failed: "road_distances_failed", road_distances_unroutable: "road_distances_unroutable", road_distances_busy: "road_distances_busy" },
  useImportScenarioNetwork: vi.fn(() => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, isError: false })),
  exportScenarioNetwork: vi.fn(),
  usePrecheckScenario: vi.fn(() => ({ data: { ok: true, errors: [] } })),
  getPrecheckScenarioQueryKey: vi.fn((id: number) => ["precheck", id]),
  getGetScenarioDistanceTableQueryKey: vi.fn((id: number, params?: unknown) => ["distance-table", id, params]),
  useLogoutUser: vi.fn(() => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })),
  getGetCurrentAuthUserQueryKey: vi.fn(() => ["getCurrentAuthUser"]),
}));

// SM-9 — spy on the props Workspace hands the Output Map (real component still renders).
const mapProps = vi.hoisted(() => ({ current: null as null | { warehouseStatuses: { warehouseId: string; status: string }[]; dataset: { products?: { id: string; name: string }[] } } }));
vi.mock("@/components/workspace/tabs/OutputMapTab", async importOriginal => {
  const real = await importOriginal<typeof import("@/components/workspace/tabs/OutputMapTab")>();
  return { ...real, OutputMapTab: (p: React.ComponentProps<typeof real.OutputMapTab>) => { mapProps.current = p as never; return <real.OutputMapTab {...p} />; } };
});

import { Workspace, SUPER_ACTIONS_BESIDE_FILTER_TABS, SUPER_TABLE_MENU_TABS } from "@/pages/Workspace";
import { updateScenario as patchScenario, updateDistanceBands as patchBands, updateInboundDistanceBands as patchInbound } from "@workspace/api-client-react";
const mockPatchScenario = vi.mocked(patchScenario);
const mockPatchBands = vi.mocked(patchBands);
const mockPatchInbound = vi.mocked(patchInbound);
import { usePrecheckScenario, useSolveScenario, useListModels } from "@workspace/api-client-react";

function renderWorkspace() {
  return render(<Workspace modelId="super-model" userEmail="student@example.com" />);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockUpdateScenario.mutate.mockReset();
  mockUseGetScenario.mockReturnValue({ data: scenario } as unknown as ReturnType<typeof mockUseGetScenario>);
  mockUseListScenarios.mockReturnValue({ data: [scenario] } as unknown as ReturnType<typeof mockUseListScenarios>);
  mockUseGetDataset.mockReturnValue({ data: dataset } as unknown as ReturnType<typeof mockUseGetDataset>);
});

const rowCount = (table: string) => document.querySelectorAll(`[data-testid^="super-row-${table}-"]`).length;

describe("Workspace — super-model input tabs (SM-7)", () => {
  it("renders the ten sidebar input entries", () => {
    renderWorkspace();
    for (const id of ["input-map", "products", "plants", "warehouses", "customers", "plantProducts", "demand", "distances", "transportCosts", "optimization-parameters"]) {
      expect(screen.getByTestId(`sidebar-input-${id}`)).toBeInTheDocument();
    }
  });

  it("MPR-2: plantProducts tab shows the sample's 16 stored rows as a 4-plant x 4-product grid", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-plantProducts"));
    expect(rowCount("plantProducts")).toBe(4);
    expect(screen.getAllByTestId(/^super-capability-plant-\d+-product-\d+$/)).toHaveLength(16);
    expect(screen.getByTestId("super-capability-plant-1-product-1")).toHaveValue("210,000,000");
    expect(screen.getByTestId("super-capability-plant-1-product-2")).toHaveValue("0");
  });
  it("MPR-2: demand tab shows the sample's 400 stored rows as a 100-customer grid", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-demand"));
    expect(screen.getByTestId("super-demand-customer-1-product-1")).toHaveValue("32,007.5");
  });

  it("deleting product-1 states the referencing count and cascades on confirm", () => {
    renderWorkspace();
    const refs = sample.plantProducts.filter((r: { productId: string }) => r.productId === "product-1").length
      + sample.demand.filter((r: { productId: string }) => r.productId === "product-1").length;
    fireEvent.click(screen.getByTestId("sidebar-input-products"));
    fireEvent.click(screen.getByTestId("super-products-product-1-delete"));
    expect(screen.getByTestId("super-delete-count")).toHaveTextContent(`This also deletes ${refs} referencing row(s).`);
    fireEvent.click(screen.getByTestId("super-delete-confirm-button"));
    expect(rowCount("products")).toBe(3);
    fireEvent.click(screen.getByTestId("sidebar-input-plantProducts"));
    // The grid keeps its 4 plants; the deleted product's column and its stored rows are gone (12 left).
    expect(rowCount("plantProducts")).toBe(4);
    expect(screen.queryByTestId("super-capability-plant-1-product-1")).toBeNull();
    expect(screen.getAllByTestId(/^super-capability-plant-\d+-product-\d+$/)).toHaveLength(12);
    fireEvent.click(screen.getByTestId("sidebar-input-demand"));
    expect(screen.queryByTestId("super-demand-customer-1-product-1")).toBeNull();
    expect(screen.getByTestId("super-demand-customer-1-product-2")).toBeInTheDocument();
  });

  it("SM2-2: deleting a customer on the map uses the cascade confirmation with its row count, and the edit autosaves", async () => {
    const { container } = renderWorkspace();
    const refs = sample.demand.filter((r: { customerId: string }) => r.customerId === "customer-1").length
      + sample.distanceOverrides.filter((r: { toId: string }) => r.toId === "customer-1").length;
    const cs = container.querySelectorAll('[data-testid="input-map-tab"] .leaflet-marker-icon.cs-marker');
    fireEvent.contextMenu(cs[0]);
    fireEvent.click(screen.getByTestId("map-action-delete"));   // one click: the D3 dialog is the only confirmation
    expect(screen.getByTestId("super-delete-count")).toHaveTextContent(`This also deletes ${refs} referencing row(s).`);
    fireEvent.click(screen.getByTestId("super-delete-confirm-button"));
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("button-save")).not.toBeInTheDocument();
  });

  it("Optimization Parameters has no band editor, and the autosave sends no distanceBands", async () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    expect(screen.queryByTestId("distance-bands-editor")).not.toBeInTheDocument();
    expect(document.querySelector('[data-testid*="band"]')).toBeNull();
    // make the draft dirty: it autosaves
    fireEvent.click(screen.getByTestId("sidebar-input-products"));
    fireEvent.change(screen.getByTestId("super-products-product-1-name"), { target: { value: "Renamed" } });
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalled());
    const [, body] = mockPatchScenario.mock.calls[0];
    expect(body.inputs).not.toHaveProperty("distanceBands");
    expect((body.inputs as { products: { name: string }[] }).products[0].name).toBe("Renamed");
  });

  it("SM2-10: the autosave never sends roadDistances (server-written; at the caps it would exceed the body limit)", async () => {
    const withRoad = { ...scenario, inputs: { ...sample, distanceMethod: "road", roadDistances: { fetchedAt: "2026-10-23T00:00:00.000Z", profile: "driving-hgv", coords: {}, pairs: [] } } };
    mockUseGetScenario.mockReturnValue({ data: withRoad } as unknown as ReturnType<typeof mockUseGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [withRoad] } as unknown as ReturnType<typeof mockUseListScenarios>);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-products"));
    fireEvent.change(screen.getByTestId("super-products-product-1-name"), { target: { value: "Renamed" } });
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalled());
    const [, body] = mockPatchScenario.mock.calls[0];
    expect(body.inputs).not.toHaveProperty("roadDistances");
    expect((body.inputs as { distanceMethod: string }).distanceMethod).toBe("road");
  });

  it("SM2-10: method road shows the fetch action; with an edit pending it opens only once the autosave has landed (DU-6.2)", async () => {
    const road = { ...scenario, inputs: { ...sample, distanceMethod: "road" } };
    mockUseGetScenario.mockReturnValue({ data: road } as unknown as ReturnType<typeof mockUseGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [road] } as unknown as ReturnType<typeof mockUseListScenarios>);
    let landWrite: () => void = () => undefined;
    mockPatchScenario.mockImplementationOnce(
      (_id, body) => new Promise(resolve => { landWrite = () => resolve({ ...road, inputs: body.inputs } as never); }),
    );
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-distances"));
    expect(screen.getByTestId("super-road-fetch")).not.toBeDisabled();
    fireEvent.click(screen.getByTestId("sidebar-input-products"));
    fireEvent.change(screen.getByTestId("super-products-product-1-name"), { target: { value: "X" } });
    fireEvent.click(screen.getByTestId("sidebar-input-distances"));
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId("super-road-fetch"));
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByTestId("super-road-privacy")).not.toBeInTheDocument();   // waiting on the write
    await act(async () => { landWrite(); });
    expect(await screen.findByTestId("super-road-privacy")).toBeInTheDocument();
  });

  it("SM2-10: the fetch action is unavailable while browsing an older result (history view)", () => {
    const base = JSON.parse(fs.readFileSync(path.resolve(__dirname, "fixtures/superResult.json"), "utf8"));
    const road = { ...scenario, inputs: { ...sample, distanceMethod: "road" }, result: { ...base } };
    mockUseGetScenario.mockReturnValue({ data: road } as unknown as ReturnType<typeof mockUseGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [road] } as unknown as ReturnType<typeof mockUseListScenarios>);
    const { rerender } = renderWorkspace();
    const next = { ...road, result: { ...base } };   // new result reference: history appends
    mockUseGetScenario.mockReturnValue({ data: next } as unknown as ReturnType<typeof mockUseGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [next] } as unknown as ReturnType<typeof mockUseListScenarios>);
    rerender(<Workspace modelId="super-model" userEmail="student@example.com" />);
    fireEvent.click(screen.getByTestId("sidebar-input-distances"));
    expect(screen.getByTestId("super-road-fetch")).not.toBeDisabled();
    fireEvent.click(screen.getByTestId("button-result-back"));
    expect(screen.getByTestId("super-road-fetch")).toBeDisabled();
  });

  it("SM2-10: opening the fetch action shows the privacy notice", () => {
    const road = { ...scenario, inputs: { ...sample, distanceMethod: "road" } };
    mockUseGetScenario.mockReturnValue({ data: road } as unknown as ReturnType<typeof mockUseGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [road] } as unknown as ReturnType<typeof mockUseListScenarios>);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-distances"));
    fireEvent.click(screen.getByTestId("super-road-fetch"));
    expect(screen.getByTestId("super-road-privacy")).toHaveTextContent("OpenRouteService");
  });

  it("ROAD-3: a successful fetch refetches the scenario and its precheck (the server cache changed, not the row)", () => {
    const road = { ...scenario, inputs: { ...sample, distanceMethod: "road" } };
    mockUseGetScenario.mockReturnValue({ data: road } as unknown as ReturnType<typeof mockUseGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [road] } as unknown as ReturnType<typeof mockUseListScenarios>);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-distances"));
    fireEvent.click(screen.getByTestId("super-road-fetch"));
    fireEvent.click(screen.getByTestId("super-road-confirm"));
    expect(mockRoadMutate).toHaveBeenCalledWith({ scenarioId: road.id }, expect.anything());
    expect(mockQueryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["precheck", road.id] });
    expect(mockQueryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["scenarios", road.id] });
    expect(mockUpdateScenario.mutate).not.toHaveBeenCalled();   // no scenario write, no local resync
  });

  it("RRT-4: after a reload the D-18 form shows from the precheck list alone (no fetch, no Run)", () => {
    const road = { ...scenario, inputs: { ...sample, distanceMethod: "road" } };
    mockUseGetScenario.mockReturnValue({ data: road } as unknown as ReturnType<typeof mockUseGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [road] } as unknown as ReturnType<typeof mockUseListScenarios>);
    const pair = { fromId: sample.warehouses[0].id, toId: sample.customers[0].id, leg: "warehouse_to_customer" };
    vi.mocked(usePrecheckScenario).mockReturnValue({ data: { ok: false, errors: [], roadUnroutable: [pair] } } as never);
    try {
      mockRoadMutate.mockClear();
      renderWorkspace();
      fireEvent.click(screen.getByTestId("sidebar-input-distances"));
      expect(screen.getByTestId("road-unroutable")).toHaveTextContent("No road route exists for 1 pair");
      expect(screen.getByTestId(`unroutable-row-${pair.fromId}-${pair.toId}`)).toBeInTheDocument();
      expect(mockRoadMutate).not.toHaveBeenCalled();
    } finally {
      vi.mocked(usePrecheckScenario).mockReturnValue({ data: { ok: true, errors: [] } } as never);
    }
  });

  it("SM-8: solved scenario opens the output map and a city-labelled open-warehouses grid built from inputs", () => {
    const solved = { ...scenario, result: JSON.parse(fs.readFileSync(path.resolve(__dirname, "fixtures/superResult.json"), "utf8")) };
    mockUseGetScenario.mockReturnValue({ data: solved } as unknown as ReturnType<typeof mockUseGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [solved] } as unknown as ReturnType<typeof mockUseListScenarios>);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-output-output-map"));
    expect(screen.getByTestId("output-map-tab")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("sidebar-output-open-warehouses"));
    expect(screen.getByText(/Phoenix/)).toBeInTheDocument();
  });

  it("DU-3.F2: the Output Map dataset carries the scenario's products (popups name them, not ids)", () => {
    const solved = { ...scenario, result: JSON.parse(fs.readFileSync(path.resolve(__dirname, "fixtures/superResult.json"), "utf8")) };
    mockUseGetScenario.mockReturnValue({ data: solved } as unknown as ReturnType<typeof mockUseGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [solved] } as unknown as ReturnType<typeof mockUseListScenarios>);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-output-output-map"));
    expect(sample.products.length).toBeGreaterThan(0);
    expect(mapProps.current!.dataset.products).toEqual(sample.products.map((p: { id: string; name: string }) => ({ id: p.id, name: p.name })));
  });

  it("SM-9: Output Map styles forced_open / inactive warehouses from the super warehouse rows", () => {
    const inputs = { ...sample, warehouses: sample.warehouses.map((w: { id: string }, i: number) => (i === 1 ? { ...w, status: "inactive" } : w)) };
    const solved = { ...scenario, inputs, result: JSON.parse(fs.readFileSync(path.resolve(__dirname, "fixtures/superResult.json"), "utf8")) };
    mockUseGetScenario.mockReturnValue({ data: solved } as unknown as ReturnType<typeof mockUseGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [solved] } as unknown as ReturnType<typeof mockUseListScenarios>);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-output-output-map"));
    const statuses = mapProps.current!.warehouseStatuses;
    expect(statuses).toContainEqual({ warehouseId: "wh-11", status: "forced_open" });
    expect(statuses).toContainEqual({ warehouseId: inputs.warehouses[1].id, status: "inactive" });
    expect(statuses.every(s => s.status !== "active")).toBe(true);
  });

  it("MPR-10b F10: every super input tab has ONE Data menu (network actions inside), in a stable place: the table's toolbar, or the toolbar row", () => {
    renderWorkspace();
    for (const id of ["super-header-import", "super-header-export", "super-header-export-csv", "super-header-export-xlsx", "super-toolbar-export"]) {
      expect(screen.queryByTestId(id)).toBeNull();
    }
    const IN_TABLE = [...SUPER_ACTIONS_BESIDE_FILTER_TABS, ...SUPER_TABLE_MENU_TABS];
    for (const tab of ["input-map", "products", "plants", "warehouses", "customers", "plantProducts", "demand", "distances", "transportCosts", "optimization-parameters"]) {
      fireEvent.click(screen.getByTestId(`sidebar-input-${tab}`));
      expect(screen.getAllByTestId("super-data-menu"), `${tab}: exactly one Data menu`).toHaveLength(1);
      expect(screen.queryByTestId("button-save"), `${tab} has no Save`).toBeNull();
      const inTable = IN_TABLE.includes(tab);
      expect(screen.queryByTestId("workspace-toolbar-row") !== null, `${tab} toolbar row`).toBe(!inTable);
      // the menu carries Import network + Export on every tab
      fireEvent.click(screen.getByTestId("super-data-menu"));
      expect(screen.getByTestId("super-toolbar-import"), tab).toBeInTheDocument();
      expect(screen.getByTestId("super-toolbar-export-csv"), tab).toBeInTheDocument();
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    }
    expect(screen.getByTestId("super-readiness-ok")).toBeInTheDocument();   // last tab is Optimization Parameters (SM-9, unchanged)
  });

  it("QFX-1: each Export ▾ item calls the unchanged handler (same network fetch, same file per format)", async () => {
    const { exportScenarioNetwork } = await import("@workspace/api-client-react");
    vi.mocked(exportScenarioNetwork).mockResolvedValue(sample as never);
    // jsdom has no URL.createObjectURL: assign stubs (restored in finally), spyOn cannot wrap a missing method.
    const origCreate = URL.createObjectURL, origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = () => "blob:x";
    URL.revokeObjectURL = () => {};
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    renderWorkspace();
    for (const f of ["json", "csv", "xlsx"]) {
      fireEvent.click(screen.getByTestId("super-data-menu"));
      fireEvent.click(screen.getByTestId(`super-toolbar-export-${f}`));
    }
    await waitFor(() => expect([...names].sort()).toEqual(["super-model-network-1.json", "super-model-network-1.xlsx", "super-model-network-1.zip"]));
    expect(vi.mocked(exportScenarioNetwork).mock.calls).toEqual([[1, { format: "json" }], [1, { format: "json" }], [1, { format: "json" }]]);
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    vi.restoreAllMocks();
  });

  it("QFX-1: while browsing history Import network is hidden and Export ▾ stays usable", () => {
    const base = JSON.parse(fs.readFileSync(path.resolve(__dirname, "fixtures/superResult.json"), "utf8"));
    const solved = { ...scenario, result: { ...base } };
    mockUseGetScenario.mockReturnValue({ data: solved } as unknown as ReturnType<typeof mockUseGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [solved] } as unknown as ReturnType<typeof mockUseListScenarios>);
    const { rerender } = renderWorkspace();
    const next = { ...solved, result: { ...base } };   // new result reference: history appends (as in SM2-10 above)
    mockUseGetScenario.mockReturnValue({ data: next } as unknown as ReturnType<typeof mockUseGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [next] } as unknown as ReturnType<typeof mockUseListScenarios>);
    rerender(<Workspace modelId="super-model" userEmail="student@example.com" />);
    fireEvent.click(screen.getByTestId("sidebar-input-products"));
    fireEvent.click(screen.getByTestId("super-data-menu"));
    expect(screen.getByTestId("super-toolbar-import")).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    fireEvent.click(screen.getByTestId("button-result-back"));
    fireEvent.click(screen.getByTestId("super-data-menu"));
    expect(screen.queryByTestId("super-toolbar-import")).toBeNull();
    // User decision C2 (2026-10-24): Export stays while browsing history; it exports the latest SAVED network.
    expect(screen.getByTestId("super-toolbar-export-csv")).toBeEnabled();
  });

  it("SM-9: an empty scenario shows the empty state on every input tab", () => {
    const empty = { ...scenario, inputs: { ...sample, products: [], plants: [], warehouses: [], customers: [], plantProducts: [], demand: [], distanceOverrides: [] } };
    mockUseGetScenario.mockReturnValue({ data: empty } as unknown as ReturnType<typeof mockUseGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [empty] } as unknown as ReturnType<typeof mockUseListScenarios>);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-customers"));
    expect(screen.getByTestId("super-download-sample")).toBeInTheDocument();
    expect(screen.getByTestId("super-download-template")).toBeInTheDocument();
  });

  it("SM-13: an empty scenario opens on the import prompt with no sidebar click", () => {
    const empty = { ...scenario, inputs: { ...sample, products: [], plants: [], warehouses: [], customers: [], plantProducts: [], demand: [], distanceOverrides: [] } };
    mockUseGetScenario.mockReturnValue({ data: empty } as unknown as ReturnType<typeof mockUseGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [empty] } as unknown as ReturnType<typeof mockUseListScenarios>);
    renderWorkspace();
    expect(screen.getByTestId("super-open-import")).toBeInTheDocument();
  });

  it("SM2-1: a non-empty scenario opens on the Input Map", () => {
    renderWorkspace();
    expect(screen.getByTestId("super-map-toolbar")).toBeInTheDocument();
  });
  it("SM2-1: an empty scenario's Input Map shows the map, not the import prompt", () => {
    const empty = { ...scenario, inputs: { ...sample, products: [], plants: [], warehouses: [], customers: [], plantProducts: [], demand: [], distanceOverrides: [] } };
    mockUseGetScenario.mockReturnValue({ data: empty } as unknown as ReturnType<typeof mockUseGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [empty] } as unknown as ReturnType<typeof mockUseListScenarios>);
    renderWorkspace();
    expect(screen.getByTestId("super-open-import")).toBeInTheDocument(); // SM-13 unchanged
    fireEvent.click(screen.getByTestId("sidebar-input-input-map"));
    expect(screen.getByTestId("super-map-toolbar")).toBeInTheDocument();
    expect(screen.queryByTestId("super-empty-state")).not.toBeInTheDocument();
  });
  it("SM2-1: a successful import switches to the Input Map", async () => {
    const { useImportScenarioNetwork } = await import("@workspace/api-client-react");
    vi.mocked(useImportScenarioNetwork).mockReturnValue({
      mutate: (_v: unknown, o: { onSuccess: (r: { scenario: typeof scenario }) => void }) => o.onSuccess({ scenario }),
      reset: vi.fn(), isPending: false, isError: false,
    } as never);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-products"));
    fireEvent.click(screen.getByTestId("super-data-menu"));
    fireEvent.click(screen.getByTestId("super-toolbar-import"));
    fireEvent.click(screen.getByTestId("super-import-mode-merge"));
    fireEvent.change(screen.getByTestId("super-import-file"), { target: { files: [new File(["{}"], "n.json", { type: "application/json" })] } });
    await waitFor(() => expect(screen.getByTestId("super-import-confirm")).not.toBeDisabled());
    fireEvent.click(screen.getByTestId("super-import-confirm"));
    await waitFor(() => expect(screen.getByTestId("super-map-toolbar")).toBeInTheDocument());
  });

  it("SM-9: Replace still needs the overwrite confirmation when every row was deleted locally but not saved", async () => {
    // A tiny SAVED scenario (one row per entity table) keeps this to ~4 UI deletions; the
    // behaviour under test (saved rows exist, local draft is empty) does not depend on size.
    const tiny = {
      ...scenario,
      inputs: {
        ...sample,
        products: sample.products.slice(0, 1), plants: sample.plants.slice(0, 1),
        warehouses: sample.warehouses.slice(0, 1), customers: sample.customers.slice(0, 1),
        plantProducts: [], demand: [], distanceOverrides: [],
      },
    };
    mockUseGetScenario.mockReturnValue({ data: tiny } as unknown as ReturnType<typeof mockUseGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [tiny] } as unknown as ReturnType<typeof mockUseListScenarios>);
    renderWorkspace();
    for (const table of ["products", "plants", "warehouses", "customers"]) {
      fireEvent.click(screen.getByTestId(`sidebar-input-${table}`));
      let btn: Element | null;
      while ((btn = document.querySelector(`[data-testid^="super-${table}-"][data-testid$="-delete"]`))) {
        fireEvent.click(btn);
        fireEvent.click(screen.getByTestId("super-delete-confirm-button"));
      }
    }
    // local draft is now empty (empty-state panel is shown) but the SAVED scenario still has rows
    expect(screen.getByTestId("super-empty-state")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("super-data-menu"));
    fireEvent.click(screen.getByTestId("super-toolbar-import"));
    fireEvent.click(screen.getByTestId("super-import-mode-replace"));
    fireEvent.change(screen.getByTestId("super-import-file"), { target: { files: [new File(["{}"], "n.json", { type: "application/json" })] } });
    await waitFor(() => expect(screen.getByTestId("super-import-confirm")).not.toBeDisabled());
    fireEvent.click(screen.getByTestId("super-import-confirm"));
    expect(screen.getByTestId("super-import-confirm-overwrite")).toBeInTheDocument();
  });
  it("QFX-6: Add plant appends a row to the draft, and it is in the autosave payload", async () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-plants"));
    expect(screen.queryByTestId("button-save")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("super-plants-add"));
    expect(screen.getByTestId("super-add-id")).toHaveValue("PL-1");
    fireEvent.change(screen.getByTestId("super-add-lat"), { target: { value: "40.5" } });
    fireEvent.change(screen.getByTestId("super-add-lng"), { target: { value: "-90.25" } });
    fireEvent.click(screen.getByTestId("super-add-confirm"));
    expect(screen.getByTestId("super-row-plants-PL-1")).toBeInTheDocument();
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const [, body] = mockPatchScenario.mock.calls[0];
    const plants = (body.inputs as { plants: unknown[] }).plants;
    expect(plants).toHaveLength(sample.plants.length + 1);
    expect(plants.at(-1)).toEqual({ id: "PL-1", lat: 40.5, lng: -90.25 });
  });
});

describe("Workspace — super per-table upload writes only the draft (QFX-2b, L1)", () => {
  it("Merge adds the row to the draft: no network import, and the autosave PATCH sends it", async () => {
    const { useImportScenarioNetwork } = await import("@workspace/api-client-react");
    const importMutate = vi.fn();
    vi.mocked(useImportScenarioNetwork).mockReturnValue({ mutate: importMutate, reset: vi.fn(), isPending: false, isError: false } as never);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-products"));
    fireEvent.click(screen.getByTestId("super-data-menu"));
    fireEvent.click(screen.getByTestId("super-products-upload-csv"));
    fireEvent.change(screen.getByTestId("super-upload-file-products"), { target: { files: [new File(["id,name\nproduct-9,Nine\n"], "p.csv", { type: "text/csv" })] } });
    fireEvent.click(await screen.findByTestId("super-upload-merge"));
    expect(screen.getByTestId("super-row-products-product-9")).toBeInTheDocument();
    expect(importMutate).not.toHaveBeenCalled();
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const [, body] = mockPatchScenario.mock.calls[0];
    expect((body.inputs as { products: { id: string }[] }).products.map((p: { id: string }) => p.id)).toEqual([...sample.products.map((p: { id: string }) => p.id), "product-9"]);
  });
});

// QFX-3 (decision L2) — super readiness blocks BOTH Solve buttons through the
// single shared solveBlockedReason, but only while the draft is CLEAN (precheck
// describes the saved row). Loading/failed precheck never blocks.
describe("Workspace — super-model Solve readiness (QFX-3, L2)", () => {
  const BLOCK = "Fix the readiness issues before solving:";
  const mockSolve = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
  const withErrors = () =>
    vi.mocked(usePrecheckScenario).mockReturnValue({
      data: { ok: false, errors: [{ code: "noPlants", message: "No plants" }, { code: "zeroDemand", message: "Zero demand" }] },
    } as never);

  beforeEach(() => {
    mockSolve.mutate.mockReset();
    vi.mocked(useSolveScenario).mockReturnValue(mockSolve as never);
  });
  afterEach(() => {
    vi.mocked(usePrecheckScenario).mockReturnValue({ data: { ok: true, errors: [] } } as never);
  });

  it("ready precheck: Run optimizer enqueues directly, no dialog", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    expect(screen.getByTestId("super-readiness-ok")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    expect(document.querySelector('[data-testid^="solve-dialog-"]')).toBeNull();
    expect(mockSolve.mutate).toHaveBeenCalledTimes(1);
    expect(mockSolve.mutate.mock.calls[0][0]).toEqual({ scenarioId: 1 });
  });

  it("clean draft + precheck errors: Run optimizer is disabled with the block message (title and described-by) and the FIRST error", () => {
    withErrors();
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    expect(screen.getByTestId("super-readiness-error-0")).toHaveTextContent("No plants");
    expect(screen.getByTestId("button-run-optimizer")).toBeDisabled();
    expect(screen.getByTestId("button-run-optimizer")).toHaveAttribute("title", expect.stringContaining(`${BLOCK} No plants`));
    expect(screen.getByTestId("run-optimizer-reason")).toHaveTextContent(`${BLOCK} No plants`);
    expect(screen.getByTestId("run-optimizer-reason")).not.toHaveTextContent("Zero demand");
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    expect(mockSolve.mutate).not.toHaveBeenCalled();
  });

  it("pending write: precheck errors do NOT block; Solve flushes the autosave first (handleSolve)", async () => {
    withErrors();
    // The write stays in flight until released, so the precheck (which describes the SAVED row) is not yet current.
    let landWrite: () => void = () => undefined;
    mockPatchScenario.mockImplementationOnce(
      (_id, body) => new Promise(resolve => { landWrite = () => resolve({ ...scenario, inputs: body.inputs } as never); }),
    );
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-products"));
    fireEvent.change(screen.getByTestId("super-products-product-1-name"), { target: { value: "Renamed" } });
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("run-optimizer-reason")).not.toBeInTheDocument();
    expect(screen.getByTestId("button-run-optimizer")).toBeEnabled();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    expect(mockSolve.mutate).not.toHaveBeenCalled();
    await act(async () => { landWrite(); });
    await waitFor(() => expect(mockSolve.mutate).toHaveBeenCalledTimes(1));
    expect((mockPatchScenario.mock.calls[0][1].inputs as { products: { name: string }[] }).products[0].name).toBe("Renamed");
    expect(mockPatchScenario.mock.invocationCallOrder[0]).toBeLessThan(mockSolve.mutate.mock.invocationCallOrder[0]);
  });

  it("precheck still loading (no data): does not block", () => {
    vi.mocked(usePrecheckScenario).mockReturnValue({ data: undefined } as never);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    expect(screen.getByTestId("button-run-optimizer")).toBeEnabled();
    expect(screen.queryByTestId("run-optimizer-reason")).not.toBeInTheDocument();
  });
});

describe("Workspace — empty super scenario Run reason (MPF-9, N2)", () => {
  it("says to import a network (never a P-vs-0-candidates message) and its action opens the import", () => {
    const empty = {
      ...scenario,
      inputs: { ...sample, products: [], plants: [], warehouses: [], customers: [], plantProducts: [], demand: [], distanceOverrides: [] },
    };
    mockUseGetScenario.mockReturnValue({ data: empty } as unknown as ReturnType<typeof mockUseGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [empty] } as unknown as ReturnType<typeof mockUseListScenarios>);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    const reason = screen.getByTestId("run-optimizer-reason");
    expect(reason).toHaveTextContent("Import a network to run the optimizer");
    expect(reason).not.toHaveTextContent(/can't exceed/);
    expect(screen.getByTestId("button-run-optimizer")).toBeDisabled();
    fireEvent.click(screen.getByTestId("run-reason-import"));
    expect(screen.getByTestId("super-import-file")).toBeInTheDocument();
  });
});

describe("MUX-15 N10 first-run Import a File", () => {
  it("opens the import dialog and creates no scenario (the dialog creates it on Import)", () => {
    mockUseGetScenario.mockReturnValue({ data: undefined } as never);
    mockUseListScenarios.mockReturnValue({ data: [] } as never);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-import-first-file"));
    expect(screen.getByTestId("super-import-file")).toBeInTheDocument();
    expect(mockCreateScenario.mutate).not.toHaveBeenCalled();
    expect(mockCreateScenario.mutateAsync).not.toHaveBeenCalled();
  });
});

// ROAD-4 (R-11) — Super is on the same fetch-on-Run path; its Road readiness errors are resolved by Run, not blockers.
describe("Workspace — super-model Road readiness and fetch on Run (ROAD-4)", () => {
  const mockSolve = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
  const road = { ...scenario, inputs: { ...sample, distanceMethod: "road" } };
  const original = vi.mocked(useListModels).getMockImplementation()!;
  beforeEach(() => {
    mockSolve.mutate.mockReset();
    vi.mocked(useSolveScenario).mockReturnValue(mockSolve as never);
    vi.mocked(useListModels).mockImplementation(() => ({ data: [{ ...(original() as { data: object[] }).data[0], capabilities: { ...(original() as { data: { capabilities: object }[] }).data[0].capabilities, supportsRoadDistances: true } }] }) as never);
    mockUseGetScenario.mockReturnValue({ data: road } as never);
    mockUseListScenarios.mockReturnValue({ data: [road] } as never);
  });
  afterEach(() => {
    vi.mocked(useListModels).mockImplementation(original);
    vi.mocked(usePrecheckScenario).mockReturnValue({ data: { ok: true, errors: [] } } as never);
  });

  it("only road:true precheck errors: Run stays enabled", () => {
    vi.mocked(usePrecheckScenario).mockReturnValue({ data: { ok: false, errors: [{ code: "completeness", road: true, message: "Road distances are missing for 2 pairs. Fetch road distances first." }] } } as never);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    expect(screen.getByTestId("button-run-optimizer")).toBeEnabled();
    expect(screen.queryByTestId("run-optimizer-reason")).not.toBeInTheDocument();
  });

  it("a non-road error still blocks (QFX-3 unchanged) and is the one named, even after a road error", () => {
    vi.mocked(usePrecheckScenario).mockReturnValue({ data: { ok: false, errors: [
      { code: "completeness", road: true, message: "Road distances are missing for 2 pairs." }, { code: "noPlants", message: "No plants" },
    ] } } as never);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    expect(screen.getByTestId("button-run-optimizer")).toBeDisabled();
    expect(screen.getByTestId("run-optimizer-reason")).toHaveTextContent("Fix the readiness issues before solving: No plants");
  });

  it("Run with Road and unroutable pairs: no enqueue, the Distances tab opens with the form, and Save closes the form", () => {
    mockRoadMutate.mockImplementationOnce((_v, o) => o?.onSuccess?.({ fetched: 0, alreadyCached: 4, unroutable: 0, remaining: 0, unroutablePairs: [{ fromId: "P1", toId: "W1" }] }));
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    expect(mockSolve.mutate).not.toHaveBeenCalled();
    expect(screen.getByTestId("super-distances-tab")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("unroutable-input-P1-W1"), { target: { value: "310" } });
    fireEvent.click(screen.getByTestId("unroutable-save"));
    expect(screen.queryByTestId("unroutable-pairs-form")).toBeNull();
  });
});
