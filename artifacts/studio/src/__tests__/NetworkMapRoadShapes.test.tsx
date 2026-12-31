import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "@testing-library/react";
import { UnitProvider } from "@/contexts/UnitContext";

// Record every <Polyline>'s positions and pathOptions while still rendering the real polyline (same convention as NetworkMap.test.tsx).
const polylineCalls: { positions: unknown; pathOptions: Record<string, unknown> }[] = [];
vi.mock("react-leaflet", async () => {
  const actual = await vi.importActual<typeof import("react-leaflet")>("react-leaflet");
  const RealPolyline = actual.Polyline;
  return {
    ...actual,
    Polyline: (props: React.ComponentProps<typeof RealPolyline>) => {
      polylineCalls.push({ positions: props.positions, pathOptions: (props.pathOptions ?? {}) as Record<string, unknown> });
      return <RealPolyline {...props} />;
    },
    Tooltip: () => null,
  };
});
const { NetworkMap } = await import("@/components/NetworkMap");

const dataset = {
  warehouses: [{ id: "W1", city: "A", state: "TS", lat: 40, lng: -90 }],
  customers: [
    { id: "C1", city: "B", state: "SB", lat: 41, lng: -91, demand: 100 },
    { id: "C2", city: "C", state: "SB", lat: 42, lng: -92, demand: 100 },
  ],
};
const result = {
  status: "optimal" as const, objective: 1, runTimeSec: 0.1, quality: "Optimal",
  edges: [{ fromId: "W1", toId: "C1", flow: 1, distance: 100 }, { fromId: "W1", toId: "C2", flow: 1, distance: 900 }],
  metrics: { weightedAvgDistance: 500, bandCoverage: [], utilizationByNode: [] },
  details: { openWarehouseIds: ["W1"], assignments: [] }, solverUsed: "CBC (PuLP)", infeasibilityReason: null,
};
const SHAPE: [number, number][] = [[40.1, -90.1], [40.9, -90.9]];

function draw(roadShapes?: ReadonlyMap<string, [number, number][]>, extra: Record<string, unknown> = {}) {
  polylineCalls.length = 0;
  render(<UnitProvider><NetworkMap dataset={dataset} warehouseStatuses={[]} result={result as never} showRoutes bands={[250, 500, 750]}
    multiSelectedWarehouseIds={[]} multiSelectedCustomerIds={[]} onToggleWarehouseMultiSelect={() => {}} onToggleCustomerMultiSelect={() => {}}
    roadShapes={roadShapes} {...extra} /></UnitProvider>);
  return polylineCalls.slice();
}
beforeEach(() => { polylineCalls.length = 0; });

describe("NetworkMap roadShapes (RRT-2)", () => {
  it("without shapes a lane is the existing two points", () => {
    const calls = draw();
    expect(calls.every((c) => (c.positions as unknown[]).length === 2)).toBe(true);
  });

  it("a lane with a shape is [from, ...shape, to] (true endpoints bracket the shape); another lane is unaffected", () => {
    const calls = draw(new Map([["|W1|C1", SHAPE]]));
    const shaped = calls.filter((c) => (c.positions as unknown[]).length === 4);
    expect(shaped.length).toBeGreaterThan(0);
    expect(shaped[0]!.positions).toEqual([[40, -90], ...SHAPE, [41, -91]]);
    expect(calls.some((c) => (c.positions as unknown[]).length === 2)).toBe(true);      // C2 stays straight
  });

  it("pathOptions (colour, weight, opacity, dash) are identical with and without shapes: banded, then dimmed", () => {
    const opts = (calls: typeof polylineCalls) => calls.map((c) => c.pathOptions);
    const plain = opts(draw());
    const shaped = opts(draw(new Map([["|W1|C1", SHAPE], ["|W1|C2", SHAPE]])));
    expect(shaped.at(-2)).toEqual(plain.at(-2));
    expect(shaped.at(-1)).toEqual(plain.at(-1));
    expect(plain.at(-1)!.color).not.toEqual(plain.at(-2)!.color);                       // two bands: the comparison is not vacuous
    const legPlain = opts(draw(undefined, { bands: [] }));
    const legShaped = opts(draw(new Map([["|W1|C1", SHAPE]]), { bands: [] }));
    expect(legShaped.at(-2)).toEqual(legPlain.at(-2));
  });
});
