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


vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));

const { mockNavigate, grids } = vi.hoisted(() => ({ mockNavigate: vi.fn(), grids: { current: [] as string[] } }));
vi.mock("wouter", () => ({
  useSearch: vi.fn(() => "?scenario=1"),
  useLocation: () => ["/super-model", mockNavigate],
}));

const mockQueryClient = { invalidateQueries: vi.fn(), setQueryData: vi.fn(), fetchQuery: vi.fn(() => Promise.resolve({ ok: true, errors: [] })) };
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: vi.fn(() => mockQueryClient),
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
          outputGrids: grids.current,
          supportsFacilityStatus: true,
        },
      },
    ],
  })),
  getGetScenarioQueryKey: vi.fn((id: number) => ["scenarios", id]),
  getListScenariosQueryKey: vi.fn(() => ["scenarios"]),
  getGetSolveJobQueryKey: vi.fn((scenarioId: number, jobId: number) => ["solve-jobs", scenarioId, jobId]),
  getGetDatasetQueryKey: vi.fn(() => ["dataset"]),
  useFetchScenarioRoadDistances: vi.fn(() => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, isError: false })),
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


import { Workspace } from "@/pages/Workspace";
import { getBandColor } from "@/lib/bandPalette";
import { OVERFLOW_BAND } from "@/lib/bands";
import { superServiceLevels } from "@/components/workspace/super/SuperResultTabs";

const solved = { ...scenario, result: JSON.parse(fs.readFileSync(path.resolve(__dirname, "fixtures/superResultP3.json"), "utf8")) };
const A = solved.result.details.assignments as { flow: number; distanceMi: number }[];

function renderSolved() {
  mockUseGetScenario.mockReturnValue({ data: solved } as unknown as ReturnType<typeof mockUseGetScenario>);
  mockUseListScenarios.mockReturnValue({ data: [solved] } as unknown as ReturnType<typeof mockUseListScenarios>);
  return render(<Workspace modelId="super-model" userEmail="student@example.com" />);
}
const pick = (filter: string, value: string) => {
  fireEvent.click(screen.getByTestId("button-filter-menu-trigger"));
  fireEvent.click(screen.getByTestId(`checkbox-filter-${filter}-${value}`));
};

afterEach(() => { grids.current = []; });

describe("MPR-8a: Super Model result tabs (committed real P=3 solve)", () => {
  it("dormant: a manifest without the grids shows no Flows, Customer assignments or Service levels entry", () => {
    grids.current = ["openWarehouses", "costSummary"]; // solvers/super-model/manifest.json today
    renderSolved();
    for (const id of ["flows", "customer-assignments", "service-stats"]) expect(screen.queryByTestId(`sidebar-output-${id}`)).not.toBeInTheDocument();
    expect(screen.getByTestId("sidebar-output-open-warehouses")).toBeInTheDocument();
  });

  it("the fixture is the P=3 shape: 12 plant->warehouse edges, 100 warehouse->customer, 400 assignments", () => {
    const edges = solved.result.edges as { leg: string }[];
    expect(edges.filter(e => e.leg === "plant_to_warehouse")).toHaveLength(12);
    expect(edges.filter(e => e.leg === "warehouse_to_customer")).toHaveLength(100);
    expect(A).toHaveLength(400);
  });

  it("Flows: leg filter gives 12 Plant -> warehouse rows and 100 Warehouse -> customer rows, the latter 'All products'", () => {
    grids.current = ["openWarehouses", "costSummary", "flows", "assignments", "serviceStats"];
    renderSolved();
    fireEvent.click(screen.getByTestId("sidebar-output-flows"));
    expect(screen.getByTestId("text-flows-count")).toHaveTextContent("112 flows");
    pick("leg", "Plant → warehouse");
    expect(screen.getByTestId("text-flows-count")).toHaveTextContent("12 of 112 flows");
    fireEvent.click(screen.getByTestId("checkbox-filter-leg-Plant → warehouse"));
    fireEvent.click(screen.getByTestId("checkbox-filter-leg-Warehouse → customer"));
    expect(screen.getByTestId("text-flows-count")).toHaveTextContent("100 of 112 flows");
    fireEvent.click(screen.getByTestId("checkbox-filter-product-All products"));
    expect(screen.getByTestId("text-flows-count")).toHaveTextContent("100 of 112 flows");
    expect(screen.getAllByText("All products").length).toBeGreaterThan(0);
  });

  it("Customer assignments: 400 rows, and the 'Family 1' product filter leaves 100", () => {
    grids.current = ["openWarehouses", "costSummary", "flows", "assignments", "serviceStats"];
    renderSolved();
    fireEvent.click(screen.getByTestId("sidebar-output-customer-assignments"));
    expect(screen.getByTestId("text-assignments-count")).toHaveTextContent("400 customer–products");
    pick("product", "Family 1");
    expect(screen.getByTestId("text-assignments-count")).toHaveTextContent("100 of 400 customer–products");
  });

  it("F25: the Service levels bars use the band colours, in the order of their distances", () => {
    grids.current = ["openWarehouses", "costSummary", "flows", "assignments", "serviceStats"];
    renderSolved();
    fireEvent.click(screen.getByTestId("sidebar-output-service-stats"));
    const rows = screen.getAllByTestId(/^service-levels-band-(\d+|over)$/);
    expect(rows.length).toBeGreaterThan(1);
    rows.forEach((row, i) => {
      const fill = row.querySelector("[data-band-fill]") as HTMLElement;
      expect(fill.style.backgroundColor).toBe(getBandColor(i === rows.length - 1 ? OVERFLOW_BAND : i));
    });
  });

  it("Service levels: exclusive bands carry the flow share from the assignments and sum to 100", () => {
    grids.current = ["openWarehouses", "costSummary", "flows", "assignments", "serviceStats"];
    renderSolved();
    fireEvent.click(screen.getByTestId("sidebar-output-service-stats"));
    // Hand-computed from the committed fixture (flow in (200,400] / total flow = 26.9426%).
    const total = A.reduce((s, a) => s + a.flow, 0);
    const in200to400 = A.filter(a => a.distanceMi > 200 && a.distanceMi <= 400).reduce((s, a) => s + a.flow, 0) / total * 100;
    expect(in200to400).toBeCloseTo(26.9426, 3);
    const pcts = ["200", "400", "800", "1600", "over"].map(k => screen.getByTestId(`service-levels-band-${k}-value`).textContent);
    expect(pcts).toEqual(["25%", "27%", "31%", "17%", "0%"]);
    expect(pcts.reduce((s, p) => s + parseInt(p!, 10), 0)).toBe(100);
    expect(screen.getByTestId("service-levels-band-400")).toHaveTextContent("200–400 mi");
    expect(screen.getByTestId("service-levels-band-over")).toHaveTextContent("> 1,600 mi");
    expect(screen.getByTestId("service-levels-summary")).toHaveTextContent("Average plant → warehouse: 957 mi");
    expect(screen.getByTestId("service-levels-farthest")).toHaveTextContent("1,315 mi");
  });

  it("superServiceLevels: a distance of exactly 200 lands in the first band, 200.5 in the second, >1600 overflows", () => {
    const a = (distanceMi: number, flow: number) => ({ customerId: "c", warehouseId: "w", productId: "p", flow, distanceMi });
    const { shares } = superServiceLevels([a(200, 25), a(200.5, 25), a(1600, 25), a(1601, 25)]);
    expect(shares.map(r => r.percent)).toEqual([25, 25, 0, 25, 25]);
    expect(shares[4].band).toBe(OVERFLOW_BAND);
    expect(shares.reduce((s, r) => s + r.percent, 0)).toBe(100);
  });

  it("Service levels: 'distance bands' carries the same term tooltip as the other models", () => {
    grids.current = ["openWarehouses", "costSummary", "flows", "assignments", "serviceStats"];
    renderSolved();
    fireEvent.click(screen.getByTestId("sidebar-output-service-stats"));
    expect(screen.getByTestId("term-distance-band")).toHaveTextContent("distance bands");
  });
});
