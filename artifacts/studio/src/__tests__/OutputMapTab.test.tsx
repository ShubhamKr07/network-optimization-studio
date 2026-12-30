import type { ReactElement } from "react";
import { WatBotAskContext } from "@/components/workspace/watbot/AskChip";
import { describe, it, expect, vi } from "vitest";
import { render as rtlRender, fireEvent, screen, waitFor } from "@testing-library/react";
import { UnitProvider } from "@/contexts/UnitContext";
import { OutputMapTab } from "@/components/workspace/tabs/OutputMapTab";

// chen-bands-units, Part D — OutputMapTab reads the display-unit preference
// via useDisplayUnit(), which throws outside a UnitProvider. Shadowing
// `render` keeps all 43 existing call sites byte-identical instead of
// wrapping each one, the same pattern AppShell.test.tsx's renderShell uses.
const render = (ui: ReactElement) => rtlRender(<UnitProvider>{ui}</UnitProvider>);
import { getBandColor } from "@/lib/bandPalette";
import { INBOUND_LEG_COLOR, OUTBOUND_LEG_COLOR } from "@/lib/legPalette";
import * as copyMapToClipboard from "@/lib/copyMapToClipboard";

vi.mock("@/lib/copyMapToClipboard", () => ({
  copyMapToClipboard: vi.fn(),
  downloadMapAsPng: vi.fn(),
  isClipboardImageWriteSupported: vi.fn(),
}));

// T9 (workspace-fixups-2, item 4) — same "capture every <Tooltip> child"
// convention NetworkMap.test.tsx itself already establishes (react-leaflet's
// non-permanent Tooltip never attaches its children to the jsdom document
// until hovered in a real browser, so reading it off `container.textContent`
// doesn't work — spying on the Tooltip component verifies the SAME emitted
// content without depending on Leaflet DOM hover behavior under jsdom). Real
// MapContainer is still used underneath (only Tooltip is swapped), matching
// every other test in this file's "no react-leaflet mocking" convention as
// closely as this one addition allows.
const tooltipChildren: React.ReactNode[] = [];
vi.mock("react-leaflet", async () => {
  const actual = await vi.importActual<typeof import("react-leaflet")>("react-leaflet");
  return {
    ...actual,
    Tooltip: (props: { children?: React.ReactNode }) => {
      if (props.children) tooltipChildren.push(props.children);
      return null;
    },
  };
});

// B2.1-T2 — distanceUnit is sourced from GET /api/models (via
// useListModels), same convention ServiceStatsTab.test.tsx already uses.
// "two-echelon-fake-km" is a fictional entry (no real model uses "km" yet)
// solely to prove the overlay actually reads the resolved unit rather than
// hardcoding "mi".
const mockUseListModels = vi.fn(() => ({
  data: [
    { id: "p-median-us", distanceUnit: "mi" },
    { id: "two-echelon-gold-au", distanceUnit: "mi" },
    { id: "two-echelon-jade-us", distanceUnit: "mi" },
    { id: "two-echelon-fake-km", distanceUnit: "km" },
    { id: "delivery-teaching-us", distanceUnit: "mi" },
    { id: "max-coverage-us", distanceUnit: "mi" },
  ],
}));
vi.mock("@workspace/api-client-react", () => ({
  useListModels: () => mockUseListModels(),
}));

// A3.1 — Output Map tab. Renders the REAL NetworkMap (no react-leaflet
// mocking, same convention NetworkMap.test.tsx already uses) so assertions
// reflect actual rendered Leaflet DOM: warehouse markers land in
// `.leaflet-marker-pane`, customer CircleMarkers in `.leaflet-overlay-pane`
// (SVG paths), and routes in the dedicated named `.leaflet-route-pane`
// (NetworkMap.tsx's own Pane name="routePane").

const dataset = {
  warehouses: [{ id: "W1", city: "Testville", state: "TS", lat: 40, lng: -90 }],
  customers: [
    { id: "C1", city: "Nearburg", state: "SB", lat: 40.5, lng: -90.5, demand: 100 },
    { id: "C2", city: "Farburg", state: "SB", lat: 45, lng: -95, demand: 200 },
  ],
};

// C1 is close (short distance -> band 0), C2 is far (long distance -> a
// later band) under bands=[250,500,750] so the two edges land in visibly
// different bands, letting the color-by-band assertions distinguish
// "plain" (identical color) from "colored" (different colors).
const result = {
  status: "optimal" as const,
  objective: 1,
  runTimeSec: 0.1,
  quality: "Optimal",
  edges: [
    { fromId: "W1", toId: "C1", flow: 50, distance: 100 },
    { fromId: "W1", toId: "C2", flow: 50, distance: 900 },
  ],
  metrics: { weightedAvgDistance: 500, bandCoverage: [], utilizationByNode: [] },
  details: { openWarehouseIds: ["W1"], assignments: [] },
  solverUsed: "CBC (PuLP)",
  infeasibilityReason: null,
};

function routePaneHtml(container: HTMLElement): string {
  return container.querySelector(".leaflet-route-pane svg")?.innerHTML ?? "";
}

// react-leaflet's SVG renderer keeps an empty `<g>` layer-group in the pane
// even with zero Polylines rendered — "no routes" means zero <path>
// elements, not an empty string.
function routePathCount(container: HTMLElement): number {
  return (routePaneHtml(container).match(/<path/g) ?? []).length;
}

function warehouseMarkerCount(container: HTMLElement): number {
  return container.querySelectorAll(".leaflet-marker-pane .leaflet-marker-icon:not(.cs-marker)").length;
}

function customerMarkerCount(container: HTMLElement): number {
  // Customer CircleMarkers render as SVG <path class="leaflet-interactive">
  // inside the default overlay pane — a distinct DOM area from both the
  // marker pane (warehouses) and the named routePane (lanes).
  return container.querySelectorAll(".leaflet-marker-pane .cs-marker").length;
}

describe("OutputMapTab — layer toggles", () => {
  it("all three layers (Warehouses/Customers/Lanes) and Color-by-band are ON by default", () => {
    const { getByTestId } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />,
    );
    expect(getByTestId("checkbox-toggle-warehouses")).toHaveAttribute("aria-checked", "true");
    expect(getByTestId("checkbox-toggle-customers")).toHaveAttribute("aria-checked", "true");
    expect(getByTestId("checkbox-toggle-lanes")).toHaveAttribute("aria-checked", "true");
    expect(getByTestId("segment-lane-colour-band")).toHaveAttribute("aria-pressed", "true");
  });

  it("MPR-10b F21: the toggles are an overlay on the map, outside the PNG-captured map node", () => {
    const { getByTestId, container } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />,
    );
    const toggles = getByTestId("output-map-toggles");
    const stack = toggles.parentElement!; // MMO-3: the bar rides in the floating stack with the objective box
    expect(stack).toHaveClass("absolute");
    const leaflet = container.querySelector(".leaflet-container")!;
    // a sibling of the captured map wrapper (same positioned parent), not inside it
    const captured = leaflet.closest(".absolute.inset-0")!;
    expect(captured.parentElement).toBe(stack.parentElement);
    expect(captured.contains(toggles)).toBe(false);
    expect(captured.contains(getByTestId("button-download-map-png"))).toBe(false);
  });

  it("MMO-R1: the floating layer stack precedes the map in DOM (tab) order", () => {
    const { getByTestId, container } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />,
    );
    const map = container.querySelector(".leaflet-container")!;
    expect(getByTestId("output-map-toggles").compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("MPR-9b F5: transport-coal's facility/customer toggles use mines/stations, others keep Warehouses/Customers", () => {
    const { unmount } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} modelId="transport-coal" />,
    );
    expect(document.querySelector('label[for="output-map-toggle-warehouses"]')).toHaveTextContent("Mines");
    expect(document.querySelector('label[for="output-map-toggle-customers"]')).toHaveTextContent("Stations");
    unmount();
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} modelId="p-median-us" />);
    expect(document.querySelector('label[for="output-map-toggle-warehouses"]')).toHaveTextContent("Warehouses");
    expect(document.querySelector('label[for="output-map-toggle-customers"]')).toHaveTextContent("Customers");
  });

  it("DU-2.10: each layer checkbox sits in a >=24px hit area and its label is >=24px tall", () => {
    const { getByTestId } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />,
    );
    for (const t of ["warehouses", "customers", "lanes"]) {
      const box = getByTestId(`checkbox-toggle-${t}`);
      expect(box.parentElement).toHaveClass("h-6", "w-6");
      expect(box.parentElement!.tagName).toBe("LABEL");
      expect(document.querySelector(`label[for="output-map-toggle-${t}"]`)).toHaveClass("min-h-6");
    }
  });

  it("unchecking Warehouses removes warehouse markers but leaves customer markers and lanes untouched", () => {
    const { getByTestId, container } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />,
    );
    expect(warehouseMarkerCount(container)).toBe(1);
    expect(customerMarkerCount(container)).toBe(2);
    expect(routePathCount(container)).toBe(2);

    fireEvent.click(getByTestId("checkbox-toggle-warehouses"));

    expect(warehouseMarkerCount(container)).toBe(0);
    expect(customerMarkerCount(container)).toBe(2);
    // Lanes must survive hiding the warehouse MARKER — NetworkMap still
    // resolves route endpoints against the full dataset regardless of the
    // marker-visibility toggle (this is exactly why dataset-filtering was
    // rejected in favor of the showWarehouseMarkers prop).
    expect(routePathCount(container)).toBe(2);
  });

  it("unchecking Customers removes customer markers but leaves warehouse markers and lanes untouched", () => {
    const { getByTestId, container } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />,
    );
    fireEvent.click(getByTestId("checkbox-toggle-customers"));

    expect(customerMarkerCount(container)).toBe(0);
    expect(warehouseMarkerCount(container)).toBe(1);
    expect(routePathCount(container)).toBe(2);
  });

  it("unchecking Lanes removes routes but leaves both marker layers untouched", () => {
    const { getByTestId, container } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />,
    );
    fireEvent.click(getByTestId("checkbox-toggle-lanes"));

    expect(routePathCount(container)).toBe(0);
    expect(warehouseMarkerCount(container)).toBe(1);
    expect(customerMarkerCount(container)).toBe(2);
  });

  it("all three layers can be independently re-enabled after being turned off", () => {
    const { getByTestId, container } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />,
    );
    fireEvent.click(getByTestId("checkbox-toggle-warehouses"));
    fireEvent.click(getByTestId("checkbox-toggle-customers"));
    fireEvent.click(getByTestId("checkbox-toggle-lanes"));
    expect(warehouseMarkerCount(container)).toBe(0);
    expect(customerMarkerCount(container)).toBe(0);
    expect(routePathCount(container)).toBe(0);

    fireEvent.click(getByTestId("checkbox-toggle-warehouses"));
    fireEvent.click(getByTestId("checkbox-toggle-customers"));
    fireEvent.click(getByTestId("checkbox-toggle-lanes"));
    expect(warehouseMarkerCount(container)).toBe(1);
    expect(customerMarkerCount(container)).toBe(2);
    expect(routePathCount(container)).toBe(2);
  });
});

describe("OutputMapTab — lane coloring (plain vs distance band)", () => {
  it("colors the two lanes differently by distance band when Color-by-band is ON (default)", () => {
    const { container } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />,
    );
    const html = routePaneHtml(container);
    // 100mi edge -> band 0. 900mi edge exceeds every boundary in
    // [250,500,750] (3 bands, indices 0-2) -> jade-B1's all-site overflow
    // fix resolves it to the distinct OVERFLOW color (-1), never folded into
    // the last real band (index 2) — a real behavior change from the old
    // assignBand-folding this test previously asserted.
    expect(html.toLowerCase()).toContain(getBandColor(0).toLowerCase());
    expect(html.toLowerCase()).toContain(getBandColor(-1).toLowerCase());
    expect(html.toLowerCase()).not.toContain(getBandColor(2).toLowerCase());
  });

  it("colors every lane identically (band-0 color) when Color-by-band is turned OFF, regardless of each edge's real distance", () => {
    const { getByTestId, container } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />,
    );
    fireEvent.click(getByTestId("segment-lane-colour-none"));

    const html = routePaneHtml(container);
    // Both edges (100mi and 900mi — normally different bands) must render
    // the SAME uniform color, and NOT the "should be different" overflow
    // color a non-empty-bands render would produce.
    expect(html.toLowerCase()).not.toContain(getBandColor(-1).toLowerCase());
    expect(routePathCount(container)).toBe(2);
  });

  it("applies DD-5's default 250/500/750 bands for lane coloring when the scenario hasn't configured its own (bands=[])", () => {
    const { container } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[]} />,
    );
    const html = routePaneHtml(container);
    // Same 100mi/900mi edges as above still resolve to different bands under
    // the DD-5 default [250,500,750] (900mi overflows it), proving the
    // fallback was applied rather than the empty array silently collapsing
    // every edge to band 0.
    expect(html.toLowerCase()).toContain(getBandColor(0).toLowerCase());
    expect(html.toLowerCase()).toContain(getBandColor(-1).toLowerCase());
  });

  it("lane colour offers Distance band + Leg on two-echelon models with band pressed; clicking Leg clears band colouring", () => {
    const { getByTestId, queryByTestId, container } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} modelId="two-echelon-jade-us" />,
    );
    expect(getByTestId("segmented-lane-colour")).toHaveAttribute("role", "group");
    expect(queryByTestId("segment-lane-colour-none")).toBeNull();
    expect(getByTestId("segment-lane-colour-band")).toHaveAttribute("aria-pressed", "true");
    expect(getByTestId("segment-lane-colour-leg")).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(getByTestId("segment-lane-colour-leg"));
    expect(getByTestId("segment-lane-colour-leg")).toHaveAttribute("aria-pressed", "true");
    expect(getByTestId("segment-lane-colour-band")).toHaveAttribute("aria-pressed", "false");
    expect(routePaneHtml(container).toLowerCase()).not.toContain(getBandColor(-1).toLowerCase());
  });

  it("lane colour offers Distance band + None on p-median", () => {
    const { getByTestId, queryByTestId } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} modelId="p-median-us" />,
    );
    expect(getByTestId("segment-lane-colour-none")).toHaveTextContent("None");
    expect(queryByTestId("segment-lane-colour-leg")).toBeNull();
  });

  it("the lane-colour control is disabled once Lanes itself is off", () => {
    const { getByTestId } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />,
    );
    fireEvent.click(getByTestId("checkbox-toggle-lanes"));
    expect(getByTestId("segment-lane-colour-band")).toBeDisabled();
    expect(getByTestId("segment-lane-colour-none")).toBeDisabled();
  });
});

describe("OutputMapTab — result gating", () => {
  it("shows a 'no result yet' hint and renders no routes when result is null (pre-solve / inactive tab)", () => {
    const { getByTestId, container } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={null} bands={[250, 500, 750]} />,
    );
    expect(getByTestId("output-map-no-result")).toBeInTheDocument();
    expect(routePathCount(container)).toBe(0);
    // Markers still render — the input network stays visible without a result.
    expect(warehouseMarkerCount(container)).toBe(1);
    expect(customerMarkerCount(container)).toBe(2);
  });

  it("does NOT show the 'no result yet' hint once a result is supplied", () => {
    const { queryByTestId } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />,
    );
    expect(queryByTestId("output-map-no-result")).not.toBeInTheDocument();
  });
});

// ── T6/R7 — effective dataset (added entities) + hideClosedWarehouses ─────
describe("OutputMapTab — R7 output effective dataset + hide closed WHs", () => {
  const twoWarehouseDataset = {
    warehouses: [
      { id: "W1", city: "Testville", state: "TS", lat: 40, lng: -90 },
      { id: "W2", city: "Elsewhere", state: "TS", lat: 42, lng: -92 },
    ],
    customers: [{ id: "C1", city: "Nearburg", state: "SB", lat: 40.5, lng: -90.5, demand: 100 }],
  };
  const resultOpensW1Only = {
    ...result,
    edges: [{ fromId: "W1", toId: "C1", flow: 100, distance: 100 }],
    details: { openWarehouseIds: ["W1"], assignments: [] },
  };

  it("hideClosedWarehouses omits the closed candidate's marker but leaves the opened one and its route", () => {
    const { container } = render(
      <OutputMapTab
        dataset={twoWarehouseDataset}
        warehouseStatuses={[]}
        result={resultOpensW1Only}
        bands={[250, 500, 750]}
        hideClosedWarehouses
      />,
    );
    expect(warehouseMarkerCount(container)).toBe(1);
    expect(routePathCount(container)).toBe(1);
  });

  it("without hideClosedWarehouses (default), both warehouses' markers still render — unaffected legacy behavior", () => {
    const { container } = render(
      <OutputMapTab
        dataset={twoWarehouseDataset}
        warehouseStatuses={[]}
        result={resultOpensW1Only}
        bands={[250, 500, 750]}
      />,
    );
    expect(warehouseMarkerCount(container)).toBe(2);
  });

  it("an added warehouse the solver opened renders on the map, along with its route to an added customer", () => {
    const addedResult = {
      ...result,
      edges: [{ fromId: "W-ADDED", toId: "C-ADDED", flow: 100, distance: 100 }],
      details: { openWarehouseIds: ["W-ADDED"], assignments: [] },
    };
    const { container } = render(
      <OutputMapTab
        dataset={dataset}
        warehouseStatuses={[]}
        result={addedResult}
        bands={[250, 500, 750]}
        hideClosedWarehouses
        addedWarehouses={[{ id: "W-ADDED", city: "New Town", state: "NT", lat: 39, lng: -89 }]}
        addedCustomers={[{ id: "C-ADDED", city: "New Burg", state: "NB", lat: 39.5, lng: -89.5, demand: 50 }]}
      />,
    );
    // Base warehouse W1 is closed (not in openWarehouseIds) so it's hidden;
    // only the added, opened warehouse renders — exactly one marker.
    expect(warehouseMarkerCount(container)).toBe(1);
    // Base customers (C1, C2) plus the added one — customers are never
    // filtered by open/closed.
    expect(customerMarkerCount(container)).toBe(3);
    // The route only renders at all if NetworkMap can resolve BOTH endpoints
    // (W-ADDED, C-ADDED) via dataset.warehouses.find()/dataset.customers.find()
    // — proving both added entities actually landed in the effective dataset,
    // not just that some marker count happens to match.
    expect(routePathCount(container)).toBe(1);
  });

  it("an added warehouse that the solver did NOT open stays hidden under hideClosedWarehouses", () => {
    const { container } = render(
      <OutputMapTab
        dataset={twoWarehouseDataset}
        warehouseStatuses={[]}
        result={resultOpensW1Only}
        bands={[250, 500, 750]}
        hideClosedWarehouses
        addedWarehouses={[{ id: "W-ADDED-CLOSED", city: "Ghost Town", state: "GT", lat: 39, lng: -89 }]}
      />,
    );
    // Only W1 (opened) shows — W2 (closed, base) and W-ADDED-CLOSED (closed, added) are both hidden.
    expect(warehouseMarkerCount(container)).toBe(1);
  });
});

describe("OutputMapTab — copy/download", () => {
  it("shows the Copy to clipboard button when the Clipboard API is supported", () => {
    vi.mocked(copyMapToClipboard.isClipboardImageWriteSupported).mockReturnValue(true);
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />);
    expect(screen.getByTestId("button-copy-map-clipboard")).toBeInTheDocument();
  });

  it("hides the Copy to clipboard button when the Clipboard API is unsupported", () => {
    vi.mocked(copyMapToClipboard.isClipboardImageWriteSupported).mockReturnValue(false);
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />);
    expect(screen.queryByTestId("button-copy-map-clipboard")).not.toBeInTheDocument();
  });

  it("always shows the Download PNG button regardless of Clipboard API support", () => {
    vi.mocked(copyMapToClipboard.isClipboardImageWriteSupported).mockReturnValue(false);
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />);
    expect(screen.getByTestId("button-download-map-png")).toBeInTheDocument();
  });

  it("calls copyMapToClipboard with the map container node when Copy is clicked", async () => {
    vi.mocked(copyMapToClipboard.isClipboardImageWriteSupported).mockReturnValue(true);
    vi.mocked(copyMapToClipboard.copyMapToClipboard).mockResolvedValue("copied");
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />);
    fireEvent.click(screen.getByTestId("button-copy-map-clipboard"));
    await waitFor(() => expect(copyMapToClipboard.copyMapToClipboard).toHaveBeenCalledTimes(1));
  });

  it("calls downloadMapAsPng when Download PNG is clicked", async () => {
    vi.mocked(copyMapToClipboard.downloadMapAsPng).mockResolvedValue(undefined);
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />);
    fireEvent.click(screen.getByTestId("button-download-map-png"));
    await waitFor(() => expect(copyMapToClipboard.downloadMapAsPng).toHaveBeenCalledTimes(1));
  });
});

// OMQ-1 — solver bounds box.
describe("OutputMapTab — bounds box (OMQ-1)", () => {
  const ui = (r: object) => (
    <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={{ ...result, ...r } as typeof result} bands={[250, 500, 750]} />
  );

  it("optimal: upper = lower = objective, gap 0.00% proven optimal", () => {
    render(ui({ solutionStatus: "optimal", objective: 1234 }));
    const upper = screen.getByTestId("output-map-bound-upper").textContent;
    expect(upper).not.toBe("—");
    expect(screen.getByTestId("output-map-bound-lower").textContent).toBe(upper);
    expect(screen.getByTestId("output-map-bound-gap").textContent).toBe("0.00% (proven optimal)");
  });

  it("feasible + gap shows both bounds and the gap", () => {
    render(ui({ solutionStatus: "feasible", objective: 1000, achievedGap: 0.05 }));
    expect(screen.getByTestId("output-map-bound-upper").textContent).not.toBe("—");
    expect(screen.getByTestId("output-map-bound-lower").textContent).not.toBe("—");
    expect(screen.getByTestId("output-map-bound-lower").textContent).not.toBe(screen.getByTestId("output-map-bound-upper").textContent);
    expect(screen.getByTestId("output-map-bound-gap").textContent).toBe("5.00%");
  });

  it("infeasible result renders no bounds box", () => {
    render(ui({ solutionStatus: "infeasible", status: "infeasible" }));
    expect(screen.queryByTestId("output-map-bounds")).toBeNull();
  });

  it("MPR-6: the bounds live in the objective box's collapsed Solver Details (MQF-1: the box is in the exported node, collapsed as on screen)", async () => {
    vi.mocked(copyMapToClipboard.downloadMapAsPng).mockResolvedValue(undefined);
    render(ui({ solutionStatus: "optimal" }));
    fireEvent.click(screen.getByTestId("button-download-map-png"));
    await waitFor(() => expect(copyMapToClipboard.downloadMapAsPng).toHaveBeenCalled());
    const node = vi.mocked(copyMapToClipboard.downloadMapAsPng).mock.calls.at(-1)![0] as HTMLElement;
    expect(node.contains(screen.getByTestId("objective-box"))).toBe(true);
    const details = screen.getByTestId("solver-details");
    expect(details).toHaveAttribute("hidden");
    expect(details).toContainElement(screen.getByTestId("output-map-bounds"));
  });
});

// MUX-5 (D-24) — the band bar lives inside the PNG-export node, and its toggles drive lanes + customers.
describe("OutputMapTab — distance-band bar (MUX-5)", () => {
  it("the bar is inside the node handed to the PNG exporter", async () => {
    vi.mocked(copyMapToClipboard.downloadMapAsPng).mockResolvedValue(undefined);
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />);
    fireEvent.click(screen.getByTestId("button-download-map-png"));
    await waitFor(() => expect(copyMapToClipboard.downloadMapAsPng).toHaveBeenCalled());
    const node = vi.mocked(copyMapToClipboard.downloadMapAsPng).mock.calls.at(-1)![0] as HTMLElement;
    expect(node.contains(screen.getByTestId("distance-band-bar"))).toBe(true);
  });

  it("toggling the far band off removes its lane and fades its customer; toggling back restores both", () => {
    const { container } = render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} modelId="p-median-us" />);
    expect(routePathCount(container)).toBe(2);
    const overflow = screen.getByRole("button", { name: /> 750/ }); // C2 (900) is in the overflow band
    fireEvent.click(overflow);
    expect(overflow).toHaveAttribute("aria-pressed", "false");
    expect(routePathCount(container)).toBe(1);
    const opac = () => Array.from(container.querySelectorAll(".leaflet-marker-pane .cs-marker")).map((p) => p.querySelector("path")?.getAttribute("fill-opacity"));
    expect(opac()).toEqual(["0.8", "0.15"]);
    fireEvent.click(overflow);
    expect(routePathCount(container)).toBe(2);
    expect(opac()).toEqual(["0.8", "0.8"]);
  });
});

// jade-T15.6 — per-leg lane visibility toggles. Two-echelon models
// (two-echelon-gold-au, two-echelon-jade-us) tag each edge with a `leg`;
// this suite proves the toggle checkboxes are derived from the RESULT's
// distinct leg values (never a modelId check) and actually control
// NetworkMap's visibleLegs prop, observed via real rendered route DOM (same
// convention as the rest of this file — no react-leaflet mocking).
describe("OutputMapTab — per-leg lane visibility toggles (jade-T15.6)", () => {
  // Two-echelon dataset: a "plant" folded into warehouses (matching
  // Workspace.tsx's own documented jadePlantsAsWarehouseCandidates fold —
  // NetworkMap resolves an inbound leg's fromId/toId both against
  // dataset.warehouses).
  const twoLegDataset = {
    warehouses: [
      { id: "P1", city: "Plantville", state: "PL", lat: 34, lng: -112 },
      { id: "W1", city: "Warehouseburg", state: "WB", lat: 35, lng: -111 },
    ],
    customers: [{ id: "C1", city: "Customerton", state: "CT", lat: 36, lng: -110, demand: 100 }],
  };
  const twoLegResult = {
    status: "optimal" as const,
    objective: 1,
    runTimeSec: 0.1,
    quality: "Optimal",
    edges: [
      { fromId: "P1", toId: "W1", leg: "plant_to_warehouse" as const, flow: 50, distance: 100 },
      { fromId: "W1", toId: "C1", leg: "warehouse_to_customer" as const, flow: 50, distance: 200 },
    ],
    metrics: { weightedAvgDistance: 150, bandCoverage: [], utilizationByNode: [] },
    details: { openWarehouseIds: ["W1"], assignments: [] },
    solverUsed: "CBC (PuLP)",
    infeasibilityReason: null,
  };

  it("renders one human-labeled checkbox per distinct leg, both checked by default", () => {
    const { container } = render(
      <OutputMapTab dataset={twoLegDataset} warehouseStatuses={[]} result={twoLegResult} bands={[250, 500, 750]} />,
    );
    const plantToWarehouse = screen.getByTestId("checkbox-toggle-leg-plant_to_warehouse");
    const warehouseToCustomer = screen.getByTestId("checkbox-toggle-leg-warehouse_to_customer");
    expect(plantToWarehouse).toHaveAttribute("aria-checked", "true");
    expect(warehouseToCustomer).toHaveAttribute("aria-checked", "true");
    // Labels derived from the leg string itself (generic "_to_" split +
    // capitalize), never a modelId/leg-string allowlist keyed to JADE.
    expect(screen.getByText("Plant → Warehouse")).toBeInTheDocument();
    expect(screen.getByText("Warehouse → Customer")).toBeInTheDocument();
    expect(routePathCount(container)).toBe(2);
  });

  it("unchecking one leg's toggle hides only that leg's route (visibleLegs excludes it)", () => {
    const { container } = render(
      <OutputMapTab dataset={twoLegDataset} warehouseStatuses={[]} result={twoLegResult} bands={[250, 500, 750]} />,
    );
    // jade-B1 — "Color lanes: Distance band" is ON by default, which (per
    // the leg-vs-band coloring fix) now makes band colors win over leg
    // colors. Turn it off so this test can keep identifying the surviving
    // route by its LEG color (the thing this test is actually about —
    // visibility filtering, not color-mode selection).
    fireEvent.click(screen.getByTestId("segment-lane-colour-none"));
    fireEvent.click(screen.getByTestId("checkbox-toggle-leg-plant_to_warehouse"));

    expect(screen.getByTestId("checkbox-toggle-leg-plant_to_warehouse")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByTestId("checkbox-toggle-leg-warehouse_to_customer")).toHaveAttribute("aria-checked", "true");
    // Exactly one route remains — the plant_to_warehouse (inbound) polyline
    // is gone (proven by color, not just count: inbound color absent,
    // outbound color still present).
    expect(routePathCount(container)).toBe(1);
    const html = routePaneHtml(container);
    expect(html.toLowerCase()).not.toContain(INBOUND_LEG_COLOR.toLowerCase());
    expect(html.toLowerCase()).toContain(OUTBOUND_LEG_COLOR.toLowerCase());
  });

  it("DU-4.1: inboundBands recolours the inbound lane only; outbound keeps `bands`; Plain mode keeps leg colours", () => {
    const { container } = render(
      <OutputMapTab dataset={twoLegDataset} warehouseStatuses={[]} result={twoLegResult} bands={[250, 500, 750]} inboundBands={[50]} />,
    );
    const html = routePaneHtml(container).toLowerCase();
    // inbound 100 mi > 50 -> overflow colour; outbound 200 mi <= 250 -> band 0 colour
    expect(html).toContain(getBandColor(-1).toLowerCase());
    expect(html).toContain(getBandColor(0).toLowerCase());
    fireEvent.click(screen.getByTestId("segment-lane-colour-none"));
    const plain = routePaneHtml(container).toLowerCase();
    expect(plain).toContain(INBOUND_LEG_COLOR.toLowerCase());
    expect(plain).toContain(OUTBOUND_LEG_COLOR.toLowerCase());
  });

  it("re-checking a leg's toggle restores its route", () => {
    const { container } = render(
      <OutputMapTab dataset={twoLegDataset} warehouseStatuses={[]} result={twoLegResult} bands={[250, 500, 750]} />,
    );
    fireEvent.click(screen.getByTestId("checkbox-toggle-leg-plant_to_warehouse"));
    expect(routePathCount(container)).toBe(1);
    fireEvent.click(screen.getByTestId("checkbox-toggle-leg-plant_to_warehouse"));
    expect(routePathCount(container)).toBe(2);
  });

  it("renders no per-leg toggles for a single-echelon (legless) result — unchanged behavior", () => {
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />);
    expect(screen.queryByTestId(/^checkbox-toggle-leg-/)).not.toBeInTheDocument();
  });

  it("renders no per-leg toggles pre-solve (result is null)", () => {
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={null} bands={[250, 500, 750]} />);
    expect(screen.queryByTestId(/^checkbox-toggle-leg-/)).not.toBeInTheDocument();
  });
});

// B2.1-T2, item 2 — floating objective + weighted-avg-distance overlay.
// `result` here is `displayedResult` at the call site (Workspace.tsx), so
// this overlay follows the result-history stepper automatically — no extra
// wiring needed in this component beyond rendering the prop it already has.
describe("OutputMapTab — floating metric overlay (B2.1 item 2)", () => {
  it("shows the formatted objective and weighted-avg-distance (with the model's unit) once a result is set", () => {
    render(
      <OutputMapTab
        dataset={dataset}
        warehouseStatuses={[]}
        result={{ ...result, objective: 1234567, metrics: { ...result.metrics, weightedAvgDistance: 412.345 } }}
        bands={[250, 500, 750]}
        modelId="p-median-us"
      />,
    );
    const overlay = screen.getByTestId("output-map-metric-overlay");
    expect(screen.getByTestId("result-card-objective")).toHaveTextContent("1.2 M demand-mi");
    expect(overlay).toHaveTextContent("412.35 mi");
  });

  it("uses the resolved model's distanceUnit ('km'), not a hardcoded 'mi'", () => {
    render(
      <OutputMapTab
        dataset={dataset}
        warehouseStatuses={[]}
        result={{ ...result, metrics: { ...result.metrics, weightedAvgDistance: 500 } }}
        bands={[250, 500, 750]}
        modelId="two-echelon-fake-km"
      />,
    );
    expect(screen.getByTestId("output-map-metric-overlay")).toHaveTextContent("500 km");
  });

  // chen-bands-units, Part D "No fallback unit — reads". This test previously
  // asserted a "500 mi" default when modelId was absent. That expectation
  // encoded the very fallback this bundle deletes: Chen is a km model, so
  // guessing "mi" renders a CORRECT number under a WRONG unit, which a student
  // reads as fact. With no modelId the canonical unit is unresolved, so the
  // overlay must show a placeholder and no unit label at all.
  it("renders a placeholder, never a guessed 'mi', when modelId is not provided", () => {
    render(
      <OutputMapTab
        dataset={dataset}
        warehouseStatuses={[]}
        result={{ ...result, metrics: { ...result.metrics, weightedAvgDistance: 500 } }}
        bands={[250, 500, 750]}
      />,
    );
    const overlay = screen.getByTestId("output-map-metric-overlay");
    expect(overlay).toHaveTextContent("—");
    expect(overlay).not.toHaveTextContent("mi");
    expect(overlay).not.toHaveTextContent("km");
    expect(overlay).not.toHaveTextContent("500.0");
  });

  it("is absent when result is null (pre-solve / inactive tab)", () => {
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={null} bands={[250, 500, 750]} />);
    expect(screen.queryByTestId("output-map-metric-overlay")).not.toBeInTheDocument();
  });
});

// ── ch5-edit-12 — infeasible/no-incumbent overlay must not read as a $0
// success. Shared component: gated on the classified OUTCOME, never on
// modelId or on `objective === 0` (a real zero-objective incumbent must
// still render as a real result). Exercised for delivery-teaching-us (the
// model that made infeasibility newly reachable in this branch) and
// p-median-us (a second, unrelated model), plus an explicit real-
// `solutionStatus: "optimal"` feasible-path proof that the gate leaves the
// existing rendering byte-identical rather than merely happening to pass via
// the legacy-unverified fallback the rest of this file's fixtures use.
describe("OutputMapTab — no-incumbent overlay (ch5-edit-12)", () => {
  const infeasibleResult = {
    ...result,
    status: "infeasible" as const,
    solutionStatus: "infeasible" as const,
    objective: 0,
    edges: [],
    metrics: { weightedAvgDistance: 0, bandCoverage: [], utilizationByNode: [] },
    infeasibilityReason: "No feasible assignment exists for p=2 with 1 forced-open warehouse marked inactive.",
  };

  it("delivery-teaching-us: does not render Objective:0/Weighted avg 0.0 for an infeasible result — shows 'No incumbent' instead", () => {
    render(
      <OutputMapTab
        dataset={dataset}
        warehouseStatuses={[]}
        result={infeasibleResult}
        bands={[250, 500, 750]}
        modelId="delivery-teaching-us"
      />,
    );
    // MUX-4: no distance lines at all; the no-incumbent text sits in Solver details beside the no-plan cause.
    expect(screen.queryByTestId("output-map-metric-overlay")).not.toBeInTheDocument();
    expect(screen.getByTestId("output-map-no-incumbent")).toHaveTextContent("No plan found");
    const card = screen.getByTestId("result-card");
    expect(card.textContent).not.toContain("Weighted avg distance:");
    expect(card.textContent).not.toContain("0.0 mi");
  });

  it("p-median-us: same no-incumbent treatment for a second, unrelated model — proves the gate is capability-based, not modelId-keyed", () => {
    render(
      <OutputMapTab
        dataset={dataset}
        warehouseStatuses={[]}
        result={infeasibleResult}
        bands={[250, 500, 750]}
        modelId="p-median-us"
      />,
    );
    expect(screen.queryByTestId("output-map-metric-overlay")).not.toBeInTheDocument();
    expect(screen.getByTestId("output-map-no-incumbent")).toHaveTextContent("No plan found");
    expect(screen.getByTestId("result-card").textContent).not.toContain("0.0 mi");
  });

  it("no_solution and unbounded outcomes get the same truthful 'No plan found' treatment (not just infeasible)", () => {
    const noSolutionResult = { ...infeasibleResult, status: "error" as const, solutionStatus: "no_solution" as const };
    const { rerender } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={noSolutionResult} bands={[250, 500, 750]} modelId="p-median-us" />,
    );
    expect(screen.getByTestId("output-map-no-incumbent")).toHaveTextContent("No plan found");

    const unboundedResult = { ...infeasibleResult, status: "error" as const, solutionStatus: "unbounded" as const };
    rerender(
      <UnitProvider>
        <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={unboundedResult} bands={[250, 500, 750]} modelId="p-median-us" />
      </UnitProvider>,
    );
    expect(screen.getByTestId("output-map-no-incumbent")).toHaveTextContent("No plan found");
  });

  it("a genuinely feasible result with a real solutionStatus still renders the normal Objective/Weighted-avg numbers — the gate does not suppress the overlay for a real incumbent", () => {
    const feasibleResult = { ...result, solutionStatus: "optimal" as const };
    render(
      <OutputMapTab
        dataset={dataset}
        warehouseStatuses={[]}
        result={feasibleResult}
        bands={[250, 500, 750]}
        modelId="p-median-us"
      />,
    );
    const overlay = screen.getByTestId("output-map-metric-overlay");
    expect(screen.queryByTestId("output-map-no-incumbent")).not.toBeInTheDocument();
    expect(screen.getByTestId("result-card-objective")).toHaveTextContent("Objective:");
    expect(overlay).toHaveTextContent("Weighted avg distance:");
    expect(overlay).toHaveTextContent("500 mi");
  });

  it("a real feasible (gap-limited, non-optimal) solutionStatus also renders the normal overlay, not the no-incumbent text", () => {
    const feasibleResult = { ...result, solutionStatus: "feasible" as const };
    render(
      <OutputMapTab
        dataset={dataset}
        warehouseStatuses={[]}
        result={feasibleResult}
        bands={[250, 500, 750]}
        modelId="p-median-us"
      />,
    );
    expect(screen.queryByTestId("output-map-no-incumbent")).not.toBeInTheDocument();
    expect(screen.getByTestId("result-card-objective")).toHaveTextContent("Objective:");
    expect(screen.getByTestId("result-card-quality-warning")).toBeInTheDocument();
  });
});

// ── jade-B1 (#3 three weighted-average distances) ──────────────────────────
describe("OutputMapTab — three weighted-average distance lines (jade-B1 #3)", () => {
  const twoLegResult = {
    ...result,
    edges: [
      { fromId: "plant-1", toId: "W1", flow: 100, distance: 1500, leg: "plant_to_warehouse" as const },
      { fromId: "W1", toId: "C1", flow: 100, distance: 900, leg: "warehouse_to_customer" as const },
    ],
    metrics: {
      ...result.metrics,
      weightedAvgDistance: 1200,
      avgDistanceByLeg: [
        { leg: "plant_to_warehouse", avgDistance: 1500, totalFlow: 100 },
        { leg: "warehouse_to_customer", avgDistance: 900, totalFlow: 100 },
      ],
    },
  };

  // `modelId` is required now: without it the canonical unit is unresolved and
  // every distance renders as a placeholder (Part D, no fallback unit). This
  // test is about the three labelled LINES, so it resolves a real unit rather
  // than weakening its own value assertions.
  it("shows three labelled avg-distance lines (per-leg x2 + overall) for a two-echelon result", () => {
    render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={twoLegResult} bands={[250, 500, 750]} modelId="p-median-us" />,
    );
    const overlay = screen.getByTestId("output-map-metric-overlay");
    // Per-leg lines, labelled via legLabel() (never a hardcoded JADE-only string).
    expect(overlay).toHaveTextContent("Plant → Warehouse avg distance:");
    expect(overlay).toHaveTextContent("1,500 mi");
    expect(overlay).toHaveTextContent("Warehouse → Customer avg distance:");
    expect(overlay).toHaveTextContent("900 mi");
    // MUX-4: the overall line moved into Solver details.
    expect(overlay.textContent).not.toContain("Overall avg distance:");
    const details = screen.getByTestId("solver-details");
    expect(details).toContainElement(screen.getByTestId("output-map-overall-avg"));
    expect(screen.getByTestId("output-map-overall-avg")).toHaveTextContent("1,200 mi");
    expect(details).not.toContainElement(screen.getByTestId("output-map-leg-avg-plant_to_warehouse"));
    // The old single "Weighted avg distance:" line is replaced, not duplicated.
    expect(overlay.textContent).not.toContain("Weighted avg distance:");
  });

  it("shows a single 'Weighted avg distance' line for a single-leg/no-leg model (unchanged behavior)", () => {
    render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />,
    );
    const overlay = screen.getByTestId("output-map-metric-overlay");
    expect(overlay).toHaveTextContent("Weighted avg distance:");
    expect(overlay.textContent).not.toContain("Plant → Warehouse avg distance:");
    expect(screen.queryByTestId("output-map-overall-avg")).not.toBeInTheDocument();
  });

  it("MUX-4: a coverage result (details.coveragePct) labels the line 'Avg distance to customers'", () => {
    render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={{ ...result, details: { ...result.details, coveragePct: 80 } }} bands={[250, 500, 750]} modelId="max-coverage-us" />,
    );
    const overlay = screen.getByTestId("output-map-metric-overlay");
    expect(overlay).toHaveTextContent("Avg distance to customers:");
    expect(overlay.textContent).not.toContain("Weighted avg distance:");
  });
});

// ── jade-B1 (#8 timing overlay) ─────────────────────────────────────────────
describe("OutputMapTab — timing overlay (jade-B1 #8)", () => {
  it("renders the frozen total + queued/active split when the `timing` prop is provided", () => {
    render(
      <OutputMapTab
        dataset={dataset}
        warehouseStatuses={[]}
        result={result}
        bands={[250, 500, 750]}
        timing={{ totalSec: 12.4, queuedSec: 2.1, activeSec: 10.3 }}
      />,
    );
    const timing = screen.getByTestId("output-map-timing");
    expect(timing).toHaveTextContent("12.4s");
    expect(timing).toHaveTextContent("2.1s");
    expect(timing).toHaveTextContent("10.3s");
  });

  it("MPR-4c: a reused result shows the reuse label (original time) instead of the 0.0s timing, with or without `timing`", () => {
    render(
      <OutputMapTab
        dataset={dataset}
        warehouseStatuses={[]}
        result={{ ...result, runTimeSec: 7.14, reused: true }}
        bands={[250, 500, 750]}
        timing={{ totalSec: 0, queuedSec: 0, activeSec: 0 }}
      />,
    );
    const timing = screen.getByTestId("output-map-timing");
    expect(timing).toHaveTextContent("Same inputs as an earlier run: result reused (originally 7.1 s)");
    expect(timing).not.toHaveTextContent("0.0s");
  });

  it("renders nothing (suppressed) when the `timing` prop is absent", () => {
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />);
    expect(screen.queryByTestId("output-map-timing")).not.toBeInTheDocument();
  });

  it("is suppressed even with a result, if timing is explicitly absent (not just pre-solve)", () => {
    render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} timing={undefined} />,
    );
    expect(screen.queryByTestId("output-map-timing")).not.toBeInTheDocument();
  });
});

// ── jade-B1 (#2) — Plants layer toggle ──────────────────────────────────────
describe("OutputMapTab — Plants layer toggle (jade-B1 #2)", () => {
  const plants = [{ id: "plant-1", city: "Springfield", state: "IL", lat: 39.78, lng: -89.65 }];

  it("does NOT show a Plants checkbox when there are no plants", () => {
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />);
    expect(screen.queryByTestId("checkbox-toggle-plants")).not.toBeInTheDocument();
  });

  it("shows a Plants checkbox (checked by default) and renders a plant marker when plants are supplied", () => {
    const { container } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} plants={plants} />,
    );
    expect(screen.getByTestId("checkbox-toggle-plants")).toHaveAttribute("aria-checked", "true");
    const markers = container.querySelectorAll(".leaflet-marker-pane .leaflet-marker-icon:not(.cs-marker)");
    const plantMarker = Array.from(markers).find((m) => m.innerHTML.includes("<rect"));
    expect(plantMarker).toBeDefined();
  });

  it("unchecking Plants hides the plant marker", () => {
    const { container } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} plants={plants} />,
    );
    fireEvent.click(screen.getByTestId("checkbox-toggle-plants"));
    const markers = container.querySelectorAll(".leaflet-marker-pane .leaflet-marker-icon:not(.cs-marker)");
    const plantMarker = Array.from(markers).find((m) => m.innerHTML.includes("<rect"));
    expect(plantMarker).toBeUndefined();
    // Warehouse marker (a <polygon>) still renders — only the plant layer toggled.
    expect(warehouseMarkerCount(container)).toBe(1);
  });
});

// ── T9 (workspace-fixups-2, item 4) — forward-only: OutputMapTab has no
// opinion on where displayIdById/modelId come from (INT wires them from the
// solved-snapshot outputIdentityById), it just passes them straight through
// to NetworkMap's own already-tested resolution logic. These tests prove the
// FORWARDING wire, not NetworkMap's own label/lookup behavior (already
// covered by NetworkMap.test.tsx).
describe("OutputMapTab — forwards displayIdById/modelId to NetworkMap (T9)", () => {
  it("an added output warehouse/customer/plant marker shows its forwarded display code, not the raw uid", () => {
    tooltipChildren.length = 0;
    render(
      <OutputMapTab
        dataset={dataset}
        warehouseStatuses={[]}
        result={result}
        bands={[250, 500, 750]}
        addedWarehouses={[{ id: "aw-uuid-1", city: "New Town", state: "NT", lat: 39, lng: -89 }]}
        addedCustomers={[{ id: "ac-uuid-1", city: "New Burg", state: "NB", lat: 39.5, lng: -89.5, demand: 50 }]}
        plants={[{ id: "pl-uuid-1", city: "Springfield", state: "IL", lat: 39.78, lng: -89.65 }]}
        displayIdById={{
          "aw-uuid-1": "WH-NT-NEW-01",
          "ac-uuid-1": "CS-NB-NEW-01",
          "pl-uuid-1": "PL-IL-SPR-01",
        }}
      />,
    );
    const texts = tooltipChildren.map((child) => {
      const { container } = render(<>{child}</>);
      return container.textContent ?? "";
    });
    expect(texts.find((t) => t.includes("New Town"))).toContain("WH-NT-NEW-01");
    expect(texts.some((t) => t.includes("aw-uuid-1"))).toBe(false);
    expect(texts.find((t) => t.includes("New Burg"))).toContain("CS-NB-NEW-01");
    expect(texts.some((t) => t.includes("ac-uuid-1"))).toBe(false);
    expect(texts.find((t) => t.includes("Springfield"))).toContain("PL-IL-SPR-01");
    expect(texts.some((t) => t.includes("pl-uuid-1"))).toBe(false);
  });

  it("falls back to the raw id when displayIdById has no entry (default {})", () => {
    tooltipChildren.length = 0;
    render(
      <OutputMapTab
        dataset={dataset}
        warehouseStatuses={[]}
        result={result}
        bands={[250, 500, 750]}
      />,
    );
    const texts = tooltipChildren.map((child) => {
      const { container } = render(<>{child}</>);
      return container.textContent ?? "";
    });
    expect(texts.find((t) => t.includes("Testville"))).toContain("Warehouse · Testville, TS · W1");
  });

  it("forwards modelId so a two-echelon-gold-au facility marker labels 'Refinery'", () => {
    tooltipChildren.length = 0;
    const goldDataset = {
      warehouses: [{ id: "cunnamulla", city: "Cunnamulla", state: "QLD", lat: -28.07, lng: 145.68, kind: "facility" as const }],
      customers: [],
    };
    render(
      <OutputMapTab
        dataset={goldDataset}
        warehouseStatuses={[]}
        result={null}
        bands={[250, 500, 750]}
        modelId="two-echelon-gold-au"
      />,
    );
    const texts = tooltipChildren.map((child) => {
      const { container } = render(<>{child}</>);
      return container.textContent ?? "";
    });
    expect(texts.find((t) => t.includes("Cunnamulla"))).toContain("Refinery · Cunnamulla, QLD · cunnamulla");
  });
});

describe("OutputMapTab — CH4OS floor-exceeds-max alert", () => {
  const infeasibleWithModel1 = {
    ...result,
    status: "infeasible" as const, solutionStatus: "infeasible" as const, objective: 0, edges: [],
    metrics: { weightedAvgDistance: 0, bandCoverage: [], utilizationByNode: [] },
    details: {
      openWarehouseIds: [], assignments: [], objective: "min_distance", coverageFloorDemand: 500100100, maxCoverableDemand: 54946145,
      model1: { openWarehouseIds: ["DAL", "LA", "PIT"], coveredDemand: 54946145, coveragePct: 70.42, weightedAvgDistance: 394.6, optimal: true },
    },
  };

  it("renders the alert above the map, in the display unit", () => {
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={infeasibleWithModel1} bands={[450, 3400]} modelId="max-coverage-us" />);
    const alert = screen.getByTestId("floor-exceeds-max-alert");
    expect(alert).toHaveTextContent("Coverage floor 500,100,100 exceeds the maximum coverable demand 54,946,145.");
    expect(alert).toHaveTextContent("avg distance 394.6 mi");
    expect(screen.getByTestId("output-map-no-incumbent")).toHaveTextContent("No plan found");
  });

  it("renders no alert for an ordinary infeasible result", () => {
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={{ ...infeasibleWithModel1, details: {} }} bands={[450, 3400]} modelId="max-coverage-us" />);
    expect(screen.queryByTestId("floor-exceeds-max-alert")).not.toBeInTheDocument();
  });
});


// SCU-1.9 (spec B1.1, D5) — the narrative renders below the map only when the
// tab renders a result. (Stale never reaches this component: Workspace's
// stale is the Objective box's red state, MQF-1.)
describe("OutputMapTab — result narrative (SCU-1.9)", () => {
  // MPR-6 — the narrative is the result card's lead sentence, always shown (no popover).
  const openInfo = () => screen.getByTestId("output-map-narrative-summary");

  it("renders no narrative when there is no solved result", () => {
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={null} bands={[]} modelId="p-median-us" />);
    expect(screen.queryByTestId("output-map-narrative-summary")).not.toBeInTheDocument();
    expect(screen.queryByTestId("result-card")).not.toBeInTheDocument();
  });

  it("renders the narrative as the result card's lead sentence for a solved result, over the map's own band lens", () => {
    const { container } = render(
      <OutputMapTab
        dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} modelId="p-median-us"
        identityById={{ W1: { city: "Boston", state: "MA", displayId: "W1" } }}
      />,
    );
    const narrative = openInfo();
    // fixture: W1 open; 50 flow at 100 mi (band 0) + 50 flow at 900 mi (overflow) -> tie goes to band 0.
    expect(narrative).toHaveTextContent("Open Boston, MA. A typical unit ships about 500 miles");
    expect(narrative).toHaveTextContent("The largest share of your demand, 50%, is within 250 miles");
    expect(narrative).not.toHaveTextContent("How to read this map");
    // MMO-3: the sentence is the summary box inside the map, never part of the objective box
    expect(screen.getByTestId("objective-box").contains(narrative)).toBe(false);
    expect(container.querySelector(".leaflet-container")!.parentElement!.contains(narrative)).toBe(true);
  });

  it("follows the filtered warehouse (DU-3.3), and returns to the summary on deselect", () => {
    const { container } = render(
      <OutputMapTab
        dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} modelId="p-median-us"
        identityById={{ W1: { city: "Boston", state: "MA", displayId: "W1" } }}
      />,
    );
    const marker = container.querySelector(".leaflet-marker-pane .leaflet-marker-icon:not(.cs-marker)") as HTMLElement;
    fireEvent.click(marker);
    expect(openInfo()).toHaveTextContent(/^Boston, MA serves 2 customers \u2014 100 units of demand, about 500 miles on average/);
    fireEvent.click(marker);
    expect(openInfo()).toHaveTextContent("Open Boston, MA. A typical unit ships");
  });

  // DU-3.3 — the demand unit and source role come from the chapter, not a default.
  it.each([
    ["two-echelon-gold-au", "units of demand", "mine"],
    ["two-echelon-jade-us", "tons of demand", "plant"],
  ])("%s: the filtered-warehouse narrative uses the chapter's demand unit (%s) and role (%s)", (modelId, unitText, role) => {
    const ds = {
      warehouses: [
        ...(role === "mine" ? [{ id: "S1", city: "Src", state: "SS", lat: 35, lng: -95, kind: "mine" as const }] : []),
        { id: "W1", city: "Testville", state: "TS", lat: 40, lng: -90 },
      ],
      customers: [{ id: "C1", city: "Nearburg", state: "SB", lat: 40.5, lng: -90.5, demand: 100 }],
    };
    const [inLeg, outLeg] = role === "mine" ? ["mine_to_refinery", "refinery_to_customer"] : ["plant_to_warehouse", "warehouse_to_customer"];
    const res = {
      ...result,
      edges: [
        { fromId: "S1", toId: "W1", flow: 100, distance: 300, leg: inLeg },
        { fromId: "W1", toId: "C1", flow: 100, distance: 100, leg: outLeg },
      ],
      details: { openWarehouseIds: ["W1"], assignments: [] },
    } as unknown as typeof result;
    const { container } = render(
      <OutputMapTab dataset={ds} warehouseStatuses={[]} result={res} bands={[250, 500, 750]} modelId={modelId}
        plants={role === "plant" ? [{ id: "S1", city: "Src", state: "SS", lat: 35, lng: -95 }] : []}
        identityById={{ W1: { city: "Testville", state: "TS", displayId: "W1" }, S1: { city: "Src", state: "SS", displayId: "S1" } }} />,
    );
    const wh = Array.from(container.querySelectorAll<HTMLElement>(".leaflet-marker-pane .leaflet-marker-icon:not(.cs-marker)"))[role === "mine" ? 1 : 0];
    fireEvent.click(wh);
    const text = openInfo().textContent ?? "";
    expect(text).toContain(`Testville, TS serves 1 customer \u2014 100 ${unitText}`);
    expect(text).toContain(`It is fed from ${role} Src, SS.`);
  });

  it("renders no narrative for a model with no adapter", () => {
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[]} />);
    expect(screen.queryByTestId("output-map-narrative-summary")).not.toBeInTheDocument();
  });

  it("MPR-6: the popover and its info button are gone; the sentence is visible without a click", () => {
    render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} modelId="p-median-us"
        identityById={{ W1: { city: "Boston", state: "MA", displayId: "W1" } }} />,
    );
    expect(screen.queryByTestId("button-output-map-info")).not.toBeInTheDocument();
    expect(screen.getByTestId("output-map-narrative-summary")).toHaveTextContent("Open Boston, MA.");
  });
});

// OMQ-3 — the open-sites caption is gone; Download/Copy are icon-only.
describe("OutputMapTab — chrome (OMQ-3)", () => {
  it("renders no open-sites caption", () => {
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[]} modelId="p-median-us" />);
    expect(screen.queryByTestId("output-map-open-sites")).not.toBeInTheDocument();
  });

  it("Download and Copy are icon-only with accessible names", () => {
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[]} modelId="p-median-us" />);
    for (const [id, name] of [["button-download-map-png", "Export PNG"], ["button-copy-map-clipboard", "Copy to clipboard"]]) {
      const b = screen.getByTestId(id);
      expect(b).toHaveAccessibleName(name);
      expect(b).toHaveAttribute("title", name);
      expect(b.textContent).toBe("");
    }
  });
});

// DU-3.F1 — the popup's product rows must show product NAMES, through the real
// OutputMapTab -> effectiveDataset -> NetworkMap -> productRoutesFor wiring.
describe("OutputMapTab — popup product names (DU-3.F1)", () => {
  it("a customer popup names products, not ids", async () => {
    const { jadeRouteDataset, jadeRouteResult } = await import("./fixtures/jadeRouteFixture");
    const { container } = render(
      <OutputMapTab dataset={jadeRouteDataset} warehouseStatuses={[]} result={jadeRouteResult} bands={[500, 1000]} plants={jadeRouteDataset.plants} />,
    );
    fireEvent.click(container.querySelectorAll<HTMLElement>(".leaflet-marker-pane .cs-marker")[0]);
    const text = container.querySelector(".leaflet-popup-content")!.textContent!;
    expect(text).toContain("Steel via Whiteville, TX");
    expect(text).not.toContain("steel via");
  });
});

// MPR-6 — the objective box carries the facts line and the ask chip (MMO-3: it floats on the map).
describe("OutputMapTab — result card (MPR-6)", () => {
  it("renders the objective box on the map with the facts line, and the chip asks WatBot", () => {
    const onAsk = vi.fn();
    const { container } = render(
      <WatBotAskContext.Provider value={onAsk}><OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} modelId="p-median-us" /></WatBotAskContext.Provider>,
    );
    const box = screen.getByTestId("objective-box");
    expect(box.closest(".relative")!.contains(container.querySelector(".leaflet-container"))).toBe(true);
    expect(screen.getByTestId("result-card-objective")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-ask-result"));
    expect(onAsk).toHaveBeenCalledWith(expect.stringMatching(/sites/), expect.any(HTMLElement));
  });

  it("no card before a solve", () => {
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={null} bands={[]} modelId="p-median-us" />);
    expect(screen.queryByTestId("result-card")).not.toBeInTheDocument();
  });
});

// MUX-10 (f) — the Solver details line names the method the RESULT was solved with (its stamp), never the current inputs.
describe("OutputMapTab — distance method line (MUX-10)", () => {
  const withCap = () => mockUseListModels.mockImplementation(() => ({
    data: [{ id: "p-median-us", distanceUnit: "mi", capabilities: { distanceMethods: ["textbook", "haversine"] } }],
  }) as never);
  const ui = (details: object, modelId = "p-median-us") => (
    <OutputMapTab modelId={modelId} dataset={dataset} warehouseStatuses={[]} bands={[250, 500, 750]}
      result={{ ...result, details: { ...result.details, ...details } } as typeof result} />
  );

  it("reads the stamp: Haversine stamp shows Haversine", () => {
    withCap();
    render(ui({ distanceMethod: "haversine" }));
    expect(screen.getByTestId("output-map-distance-method")).toHaveTextContent("Distances: Haversine");
  });

  it("ROAD (e) a Road stamp shows the label and the fetched date", () => {
    withCap();
    render(ui({ distanceMethod: "road", roadFetchedAt: "2026-12-30T10:20:30.000Z" }));
    expect(screen.getByTestId("output-map-distance-method")).toHaveTextContent("Distances: Road (truck routes), fetched 2026-12-30");
  });

  it("an unstamped result reads Textbook; a model without the capability shows no line", () => {
    withCap();
    const { unmount } = render(ui({}));
    expect(screen.getByTestId("output-map-distance-method")).toHaveTextContent("Distances: Textbook");
    unmount();
    render(ui({ distanceMethod: "haversine" }, "delivery-teaching-us"));
    expect(screen.queryByTestId("output-map-distance-method")).toBeNull();
  });
});

import { expectFloatingLayerBar } from "./helpers/layerBar";
describe("MMO-2 floating layer bar", () => {
  it("Output Map: the toggles float top-left inside the map, above every overlay", () => {
    const { getByTestId } = render(
      <OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} />,
    );
    expectFloatingLayerBar(getByTestId("output-map-toggles"));
  });
});

// MMO-3 (M-2, M-3, M-4) — objective box under the layer bar, summary box below the band bar, tighter band bar.
describe("MMO-3 result map overlays", () => {
  const twoLeg = {
    ...result,
    edges: [
      { fromId: "plant-1", toId: "W1", flow: 100, distance: 1500, leg: "plant_to_warehouse" as const },
      { fromId: "W1", toId: "C1", flow: 100, distance: 900, leg: "warehouse_to_customer" as const },
    ],
    metrics: { ...result.metrics, weightedAvgDistance: 1200, avgDistanceByLeg: [
      { leg: "plant_to_warehouse", avgDistance: 1500, totalFlow: 100 },
      { leg: "warehouse_to_customer", avgDistance: 900, totalFlow: 100 },
    ] },
  };
  const ui = (r: unknown = result) => render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={r as typeof result} bands={[250, 500, 750]} modelId="p-median-us" />);

  it("M-2: the objective box sits in the layer bar's floating stack, directly under the bar, inside the map", () => {
    const { container } = ui();
    const box = screen.getByTestId("objective-box");
    const bar = screen.getByTestId("output-map-toggles");
    const stack = bar.parentElement!;
    expect(stack).toHaveClass("absolute", "left-2", "top-2", "z-50");
    expect(stack.contains(box)).toBe(true);
    expect(bar.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(stack.parentElement!.contains(container.querySelector(".leaflet-container"))).toBe(true);
    expect(screen.queryByTestId("result-card")).not.toBeInTheDocument();
  });

  it("MQF-1: the capture node holds the objective box; the layer bar and copy cluster opt out, the objective box does not", () => {
    vi.mocked(copyMapToClipboard.isClipboardImageWriteSupported).mockReturnValue(true);
    vi.mocked(copyMapToClipboard.downloadMapAsPng).mockResolvedValue(undefined);
    ui();
    fireEvent.click(screen.getByTestId("button-download-map-png"));
    const node = vi.mocked(copyMapToClipboard.downloadMapAsPng).mock.calls.at(-1)![0];
    expect(node).toContainElement(screen.getByTestId("objective-box"));
    for (const id of ["output-map-toggles", "button-download-map-png"]) {
      expect(screen.getByTestId(id).closest("[data-export-exclude]")).not.toBeNull();
    }
    expect(screen.getByTestId("objective-box").closest("[data-export-exclude]")).toBeNull();
  });

  it("MQF-1: stale turns the objective box red with an info tooltip button; fresh keeps the normal box", () => {
    const { unmount } = ui();
    expect(screen.getByTestId("objective-box")).not.toHaveClass("bg-destructive/10");
    expect(screen.queryByRole("button", { name: "Results out of date" })).not.toBeInTheDocument();
    unmount();
    render(<OutputMapTab dataset={dataset} warehouseStatuses={[]} result={result} bands={[250, 500, 750]} modelId="p-median-us" stale />);
    expect(screen.getByTestId("objective-box")).toHaveClass("border-destructive/50", "bg-destructive/10");
    expect(screen.getByRole("button", { name: "Results out of date" })).toBeInTheDocument();
  });

  it("M-2 collapsed: objective plus both leg averages, a button toggle, nothing else open", () => {
    ui(twoLeg);
    const box = screen.getByTestId("objective-box");
    const toggle = screen.getByTestId("solver-details-toggle");
    expect(toggle.tagName).toBe("BUTTON");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveTextContent("Solver Details");
    expect(screen.getByTestId("solver-details")).toHaveAttribute("hidden");
    expect(screen.getByTestId("result-card-objective")).toHaveTextContent("Objective:");
    expect(box).toHaveTextContent("Plant → Warehouse avg distance:");
    expect(box).toHaveTextContent("Warehouse → Customer avg distance:");
    expect(box).not.toHaveTextContent("Open sites");
    expect(box.contains(screen.queryByTestId("output-map-narrative-summary"))).toBe(false);
  });

  it("M-2 expanded: the remaining details are one horizontal wrapping row, never a column", () => {
    ui(twoLeg);
    const toggle = screen.getByTestId("solver-details-toggle");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const panel = screen.getByTestId("solver-details");
    expect(panel).not.toHaveAttribute("hidden");
    expect(panel).toHaveClass("flex", "flex-wrap");
    expect(panel).not.toHaveClass("flex-col");
    for (const id of ["result-card-quality", "result-card-time", "output-map-solver", "output-map-overall-avg", "output-map-bounds"]) expect(panel).toContainElement(screen.getByTestId(id));
    expect(screen.getByTestId("output-map-bounds")).not.toHaveClass("block");
    expect(panel).not.toHaveTextContent("Open sites");
  });

  it("M-2: not proven optimal is flagged in the bar both collapsed and expanded; proven shows no flag", () => {
    const { unmount } = ui({ ...result, solutionStatus: "optimal" });
    expect(screen.queryByTestId("result-card-quality-warning")).not.toBeInTheDocument();
    unmount();
    ui({ ...result, solutionStatus: "feasible", quality: "Gap 2.0%" });
    const header = screen.getByTestId("objective-box-header");
    expect(header).toContainElement(screen.getByTestId("result-card-quality-warning"));
    fireEvent.click(screen.getByTestId("solver-details-toggle"));
    expect(header).toContainElement(screen.getByTestId("result-card-quality-warning"));
    expect(screen.getByTestId("solver-details")).toContainElement(screen.getByTestId("result-card-quality"));
  });

  it("M-3: the summary is its own box inside the map, below the band bar, collapsible at 13 px", () => {
    const { container } = ui();
    const summary = screen.getByTestId("result-summary-box");
    const bar = screen.getByTestId("distance-band-bar");
    expect(container.querySelector(".leaflet-container")!.parentElement!.contains(summary)).toBe(true);
    expect(summary.contains(bar)).toBe(false);
    expect(bar.contains(summary)).toBe(false);
    expect(bar.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId("map-bottom-stack").lastElementChild).toContainElement(summary);
    expect(screen.getByTestId("output-map-narrative-summary")).toHaveClass("text-[13px]");
    expect(screen.getByTestId("objective-box").contains(summary)).toBe(false);
    const toggle = screen.getByTestId("result-card-summary-toggle");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("output-map-narrative-summary")).not.toBeInTheDocument();
  });

  it("M-4: the band bar carries no extra padding or inter-row gap", () => {
    ui();
    const bar = screen.getByTestId("distance-band-bar");
    expect(bar).toHaveClass("py-0.5", "gap-0");
    expect(bar).not.toHaveClass("py-1");
    expect(bar.parentElement).not.toHaveClass("self-stretch");
  });
});
