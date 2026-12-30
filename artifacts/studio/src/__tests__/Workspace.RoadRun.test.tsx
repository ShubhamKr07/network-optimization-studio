// ROAD-4 (h) — fetch on Run Optimizer (R-11, spec 8.4), client-orchestrated through the one road endpoint.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { UnitProvider } from "@/contexts/UnitContext";

const render = (ui: Parameters<typeof rtlRender>[0]) => rtlRender(ui, { wrapper: UnitProvider });

const { toastMock, fetchMutate, solveMutate, calls } = vi.hoisted(() => ({
  toastMock: vi.fn(), fetchMutate: vi.fn(), solveMutate: vi.fn(), calls: [] as string[],
}));
vi.mock("@/hooks/use-toast", () => ({ toast: toastMock }));
vi.mock("wouter", () => ({ useSearch: vi.fn(() => "?scenario=1"), useLocation: () => ["/chapter-3", vi.fn()] }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: vi.fn(() => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn() })) }));

const inputs = (distanceMethod: string) => ({
  p: 1, distanceBands: [250, 500, 750], capacityMode: "none", uniformCapacity: null,
  warehouseOverrides: [{ id: "CHI", status: "forced_open" }], customerOverrides: [], gap: 0, timeLimitSec: 120, distanceMethod,
});
const scenario = (distanceMethod: string) => ({
  id: 1, name: "3 Warehouses", modelId: "p-median-us", inputs: inputs(distanceMethod), result: null, stale: false,
  createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
});
const dataset = {
  warehouses: [{ id: "CHI", city: "Chicago", state: "IL", lat: 41.88, lng: -87.62 }],
  customers: [{ id: "C1", city: "New York", state: "NY", lat: 40.71, lng: -74.0, demand: 100 }],
};
const idle = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false });
const table = { pairs: [], missing: 0, unroutable: [{ fromId: "CHI", toId: "C1" }] };

vi.mock("@workspace/api-client-react", () => ({
  useListScenarios: vi.fn(), useGetScenario: vi.fn(),
  useGetDataset: vi.fn(() => ({ data: dataset })),
  useUpdateScenario: vi.fn(() => idle()),
  updateScenario: vi.fn(async (id: number, body: { inputs: unknown }) => ({ id, inputs: body.inputs })),
  useUpdateDistanceBands: vi.fn(() => idle()), useUpdateInboundDistanceBands: vi.fn(() => idle()),
  useSolveScenario: vi.fn(() => ({ mutate: solveMutate, mutateAsync: vi.fn(), isPending: false })),
  useFetchRoadDistances: vi.fn(() => ({ mutate: fetchMutate, reset: vi.fn(), isPending: false })),
  useCreateScenario: vi.fn(() => idle()), useCloneScenario: vi.fn(() => idle()), useDeleteScenario: vi.fn(() => idle()),
  useResetScenarioToBaseline: vi.fn(() => idle()),
  useGetSolveJob: vi.fn(() => ({ data: undefined })),
  useGetWatBotStatus: vi.fn(() => ({ data: { available: true, studentRemaining: 50, studentResetAt: null, projectCapReached: false } })),
  useCreateWatBotConversation: vi.fn(() => ({ mutateAsync: vi.fn() })),
  getGetWatBotStatusQueryKey: vi.fn(() => ["watbot-status"]),
  useListModels: vi.fn(() => ({ data: [{
    id: "p-median-us", distanceUnit: "mi", countryBounds: { sw: [24, -125], ne: [50, -66] },
    capabilities: { supportsP: true, capacityModes: ["none", "uniform", "per_wh"], demandEditable: true,
      outputGrids: ["openWarehouses", "assignments", "costSummary", "serviceStats"], supportsFacilityStatus: true,
      supportsReferenceDistances: true, supportsAddedCustomerExclusion: true, distanceMethods: ["textbook", "haversine"], supportsRoadDistances: true },
  }] })),
  getGetScenarioQueryKey: vi.fn((id: number) => ["scenarios", id]),
  getListScenariosQueryKey: vi.fn(() => ["scenarios"]),
  getGetSolveJobQueryKey: vi.fn(() => ["solve-jobs"]),
  useLogoutUser: vi.fn(() => idle()), getGetCurrentAuthUserQueryKey: vi.fn(() => ["getCurrentAuthUser"]),
  getGetDatasetQueryKey: vi.fn(() => ["dataset"]),
  usePrecheckScenario: vi.fn(() => ({ data: { ok: true, errors: [] } })),
  getPrecheckScenarioQueryKey: vi.fn((id: number) => ["precheck", id]),
  getGetScenarioDistanceTableQueryKey: vi.fn((id: number, params?: unknown) => ["distance-table", id, params]),
  useGetScenarioDistanceTable: vi.fn(() => ({ data: table, isError: false, isLoading: false })),
  useGetReferenceDistances: vi.fn(() => ({ data: undefined })),
  getGetReferenceDistancesQueryKey: vi.fn((id: string) => ["reference-distances", id]),
  RoadDistancesErrorCode: { road_distances_unavailable: "road_distances_unavailable", road_distances_quota: "road_distances_quota",
    road_distances_failed: "road_distances_failed", road_distances_unroutable: "road_distances_unroutable", road_distances_busy: "road_distances_busy" },
}));

import { Workspace } from "@/pages/Workspace";
import { useGetScenario, useListScenarios } from "@workspace/api-client-react";

function open(method: string) {
  const s = scenario(method);
  vi.mocked(useGetScenario).mockReturnValue({ data: s } as never);
  vi.mocked(useListScenarios).mockReturnValue({ data: [s] } as never);
  return render(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
}
const run = () => fireEvent.click(screen.getByTestId("button-run-optimizer"));
const result = (over: Record<string, unknown> = {}) => ({ fetched: 0, alreadyCached: 9, unroutable: 0, remaining: 0, unroutablePairs: [], ...over });
const answer = (r: unknown, kind: "ok" | "err" = "ok") =>
  fetchMutate.mockImplementation((_v, o) => { calls.push("fetch"); kind === "ok" ? o.onSuccess(r) : o.onError(r); });

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  solveMutate.mockImplementation(() => { calls.push("solve"); });
});

describe("Run Optimizer with the Road method (R-11b)", () => {
  it.each(["textbook", "haversine"])("%s never touches the road endpoint and enqueues as today", method => {
    open(method);
    run();
    expect(fetchMutate).not.toHaveBeenCalled();
    expect(solveMutate).toHaveBeenCalledTimes(1);
  });

  it("Road with nothing missing: one fetch call (zero counts), then the solve, in that order", () => {
    answer(result());
    open("road");
    run();
    expect(fetchMutate).toHaveBeenCalledTimes(1);
    expect(fetchMutate.mock.calls[0][0]).toEqual({ scenarioId: 1 });
    expect(solveMutate).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(["fetch", "solve"]);
  });

  it("Road with pairs just fetched and all routable: fetch, then enqueue", () => {
    answer(result({ fetched: 40 }));
    open("road");
    run();
    expect(calls).toEqual(["fetch", "solve"]);
  });

  it("Road with unroutable pairs: no enqueue, lock released (Run works again), Distances tab shows the form", async () => {
    answer(result({ unroutable: 1, unroutablePairs: [{ fromId: "CHI", toId: "C1" }] }));
    open("road");
    run();
    expect(solveMutate).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId("distances-tab")).toBeInTheDocument());
    expect(screen.getByTestId("unroutable-input-CHI-C1")).toBeInTheDocument();
    expect(screen.queryByTestId("solve-progress-phase")).toBeNull();           // phase back to idle
    run();                                                                     // a second click is not swallowed by the in-flight lock
    expect(fetchMutate).toHaveBeenCalledTimes(2);
    expect(solveMutate).not.toHaveBeenCalled();
  });

  it("Road with remaining > 0: no enqueue and the Run-again sentence", () => {
    answer(result({ fetched: 6000, remaining: 120 }));
    open("road");
    run();
    expect(solveMutate).not.toHaveBeenCalled();
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ description: "Fetched 6000, 120 remaining. Run again to continue." }));
  });

  it.each([
    [503, "road_distances_unavailable", "Road distances are not set up on this server yet."],
    [429, "road_distances_quota", "OpenRouteService quota reached, try again later."],
    [429, "road_distances_quota", "Road distances were fetched a moment ago. Wait 12 seconds and run again."],
    [409, "road_distances_busy", "Another fetch is running, try again in a minute."],
    [502, "road_distances_failed", "OpenRouteService failed (HTTP 500)."],
  ])("typed error %s %s: its own sentence, no enqueue, lock released, no raw code", (status, code, message) => {
    answer({ status, data: { error: code, message } }, "err");
    open("road");
    run();
    expect(solveMutate).not.toHaveBeenCalled();
    const shown = toastMock.mock.calls.map(c => String(c[0].description)).join("|");
    expect(shown).toContain(code === "road_distances_unavailable" ? "Road distances are not set up on this server yet." : message);
    expect(shown).not.toContain("road_distances_");
    run();
    expect(fetchMutate).toHaveBeenCalledTimes(2);                              // lock released
  });
});

describe("source guards", () => {
  const src = readFileSync(resolve(__dirname, "../pages/Workspace.tsx"), "utf8");
  it("solveScenario.mutate( is reached only inside enqueueSolve", () => {
    const hits = [...src.matchAll(/solveScenario\.mutate\(/g)];
    expect(hits).toHaveLength(1);
    const start = src.indexOf("function enqueueSolve(");
    const end = src.indexOf("\n  }\n", start);
    expect(hits[0].index!).toBeGreaterThan(start);
    expect(hits[0].index!).toBeLessThan(end);
  });
  it("the road endpoint is called only from fetchRoadThenSolve", () => {
    expect([...src.matchAll(/fetchRoad\.mutate\(/g)]).toHaveLength(1);
    expect(src.indexOf("fetchRoad.mutate(")).toBeGreaterThan(src.indexOf("function fetchRoadThenSolve("));
  });
});
