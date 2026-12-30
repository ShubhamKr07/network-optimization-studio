import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent } from "@testing-library/react";
import { UnitProvider } from "@/contexts/UnitContext";

const render = (ui: Parameters<typeof rtlRender>[0]) => rtlRender(ui, { wrapper: UnitProvider });

// MPF-2 F7 — every Results entry is reachable before the first run and lands on NoResultsNotice.
// A loop over the rendered tree (not a named list) so a result view that forgot the gate fails here.

vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));
vi.mock("wouter", () => ({
  useSearch: vi.fn(() => "?scenario=1"),
  useLocation: () => ["/chapter-3", vi.fn()],
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: vi.fn(() => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn(), removeQueries: vi.fn() })),
}));

const scenario = {
  id: 1, name: "3 Warehouses", modelId: "p-median-us",
  inputs: { p: 1, distanceBands: [250, 500, 750], capacityMode: "none", uniformCapacity: null, warehouseOverrides: [], customerOverrides: [], gap: 0, timeLimitSec: 120 },
  createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", result: null, stale: false,
};
const idle = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };

vi.mock("@workspace/api-client-react", () => ({
  useListScenarios: vi.fn(), useGetScenario: vi.fn(),
  useGetDataset: vi.fn(() => ({ data: { warehouses: [{ id: "CHI", city: "Chicago", state: "IL", lat: 41.88, lng: -87.62 }], customers: [{ id: "C1", city: "New York", state: "NY", lat: 40.71, lng: -74.0, demand: 100 }] } })),
  useUpdateScenario: vi.fn(() => idle),
  useUpdateDistanceBands: vi.fn(() => idle), useUpdateInboundDistanceBands: vi.fn(() => idle),
  useFetchRoadDistances: vi.fn(() => idle), useSolveScenario: vi.fn(() => idle), useCreateScenario: vi.fn(() => idle), useCloneScenario: vi.fn(() => idle),
  useDeleteScenario: vi.fn(() => idle), useResetScenarioToBaseline: vi.fn(() => idle),
  useGetSolveJob: vi.fn(() => ({ data: undefined })),
  useGetWatBotStatus: vi.fn(() => ({ data: { available: true, studentRemaining: 50, studentResetAt: null, projectCapReached: false } })),
  useCreateWatBotConversation: vi.fn(() => ({ mutateAsync: vi.fn() })),
  getGetWatBotStatusQueryKey: vi.fn(() => ["watbot-status"]),
  useListModels: vi.fn(() => ({ data: [{ id: "p-median-us", distanceUnit: "mi", countryBounds: { sw: [24, -125], ne: [50, -66] },
    capabilities: { supportsP: true, capacityModes: ["none", "uniform", "per_wh"], demandEditable: true, outputGrids: ["openWarehouses", "assignments", "costSummary", "serviceStats"], supportsFacilityStatus: true, supportsReferenceDistances: true, supportsAddedCustomerExclusion: true } }] })),
  getScenario: vi.fn(), getGetScenarioQueryKey: vi.fn((id: number) => ["scenarios", id]),
  getListScenariosQueryKey: vi.fn(() => ["scenarios"]),
  getGetSolveJobQueryKey: vi.fn(() => ["solve-jobs"]),
  useLogoutUser: vi.fn(() => idle), getGetCurrentAuthUserQueryKey: vi.fn(() => ["getCurrentAuthUser"]),
  getGetDatasetQueryKey: vi.fn(() => ["dataset"]),
  usePrecheckScenario: vi.fn(() => ({ data: { ok: true, errors: [] } })),
  getPrecheckScenarioQueryKey: vi.fn((id: number) => ["precheck", id]),
  getGetScenarioDistanceTableQueryKey: vi.fn((id: number, params?: unknown) => ["distance-table", id, params]),
}));

import { Workspace } from "@/pages/Workspace";
import { useGetScenario, useListScenarios } from "@workspace/api-client-react";

beforeEach(() => {
  vi.mocked(useGetScenario).mockReturnValue({ data: scenario } as never);
  vi.mocked(useListScenarios).mockReturnValue({ data: [scenario] } as never);
});

describe("Results entries before the first run (F7)", () => {
  it("every sidebar-output-* entry opens NoResultsNotice", () => {
    render(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    const ids = Array.from(document.querySelectorAll('[data-testid^="sidebar-output-"]')).map(e => e.getAttribute("data-testid")!);
    expect(ids.length).toBeGreaterThan(1);
    for (const id of ids) {
      expect(screen.getByTestId(id)).not.toHaveAttribute("aria-disabled");
      expect(screen.getByTestId(id)).toHaveAttribute("aria-describedby");
      fireEvent.click(screen.getByTestId(id));
      expect(screen.getByTestId("no-results-notice"), id).toBeInTheDocument();
    }
  });
});
