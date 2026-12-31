import { describe, it, expect, vi } from "vitest";
import { render as rtlRender } from "@testing-library/react";
import type { ReactElement } from "react";
import { UnitProvider } from "@/contexts/UnitContext";
import type { RoadRoutesState } from "@/hooks/useRoadRoutes";

// The sync component is replaced by one that reports a fixed state, so this file tests only what the tab does with it.
let reported: Partial<RoadRoutesState> = {};
vi.mock("@/hooks/useRoadRoutes", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useRoadRoutes")>("@/hooks/useRoadRoutes");
  const React = await import("react");
  return {
    ...actual,
    RoadRoutesSync: ({ onChange }: { onChange: (s: RoadRoutesState) => void }) => {
      React.useEffect(() => { onChange({ ...actual.NO_ROAD_ROUTES, ...reported } as RoadRoutesState); }, [onChange]);
      return null;
    },
  };
});
vi.mock("@/lib/copyMapToClipboard", () => ({ copyMapToClipboard: vi.fn(), downloadMapAsPng: vi.fn(), isClipboardImageWriteSupported: vi.fn() }));
vi.mock("@workspace/api-client-react", () => ({ useListModels: () => ({ data: [{ id: "p-median-us", distanceUnit: "mi", capabilities: { distanceMethods: ["textbook", "haversine", "road"] } }] }) }));
const { OutputMapTab } = await import("@/components/workspace/tabs/OutputMapTab");

const render = (ui: ReactElement) => rtlRender(<UnitProvider>{ui}</UnitProvider>);
const dataset = { warehouses: [{ id: "W1", city: "A", state: "TS", lat: 40, lng: -90 }], customers: [{ id: "C1", city: "B", state: "SB", lat: 41, lng: -91, demand: 100 }] };
const res = (method: string) => ({
  status: "optimal" as const, objective: 1, runTimeSec: 0.1, quality: "Optimal",
  edges: [{ fromId: "W1", toId: "C1", flow: 1, distance: 100 }],
  metrics: { weightedAvgDistance: 500, bandCoverage: [], utilizationByNode: [] },
  details: { openWarehouseIds: ["W1"], assignments: [], distanceMethod: method }, solverUsed: "CBC (PuLP)", infeasibilityReason: null,
});
const tab = (method: string, extra: Record<string, unknown> = {}) =>
  <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={res(method) as never} bands={[250, 500, 750]} modelId="p-median-us" scenarioId={7} {...extra} />;

describe("OutputMapTab road-shapes note (T-4)", () => {
  it("while pending: transient text, excluded from the PNG", () => {
    reported = { applicable: true, polling: true, pending: 4, straight: 0 };
    const { getByTestId } = render(tab("road"));
    const n = getByTestId("road-shapes-note");
    expect(n.textContent).toBe("Loading road shapes… 4 left");
    expect(n).toHaveAttribute("data-export-exclude");
  });
  it("with straight lanes and polling over: the caption shows, is kept in the PNG, and is at least 12 px", () => {
    reported = { applicable: true, polling: false, pending: 0, straight: 2 };
    const { getByTestId } = render(tab("road"));
    const n = getByTestId("road-shapes-note");
    expect(n.textContent).toBe("Some lanes shown straight: road shapes unavailable");
    expect(n).not.toHaveAttribute("data-export-exclude");
    expect(n.className).toMatch(/\btext-(xs|sm|base)\b/);                           // text-xs is 12 px; nothing smaller is used
    expect(n.className).not.toMatch(/text-\[(\d|1[01])px\]/);
  });
  it("T-11: the chip is on the map with Solver Details collapsed, outside that panel", () => {
    reported = { applicable: true, polling: false, pending: 0, straight: 2 };
    const { getByTestId } = render(tab("road"));
    expect(getByTestId("solver-details")).toHaveAttribute("hidden");                // Solver Details is collapsed
    const n = getByTestId("road-shapes-note");
    expect(n.closest("#solver-details")).toBeNull();
    expect(n.closest("div.absolute")).not.toBeNull();                               // inside the floating top-left stack
  });
  it("nothing for Textbook, for applicable: false, or when every lane has a shape", () => {
    reported = { applicable: true, polling: false, pending: 0, straight: 2 };
    expect(render(tab("textbook")).queryByTestId("road-shapes-note")).toBeNull();
    reported = { applicable: false, polling: false, pending: 0, straight: 2 };
    expect(render(tab("road")).queryByTestId("road-shapes-note")).toBeNull();
    reported = { applicable: true, polling: false, pending: 0, straight: 0 };
    expect(render(tab("road")).queryByTestId("road-shapes-note")).toBeNull();
  });
});
