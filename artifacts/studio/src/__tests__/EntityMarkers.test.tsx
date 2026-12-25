import { describe, it, expect, vi } from "vitest";
import type { ComponentProps } from "react";
import { render, fireEvent, within } from "@testing-library/react";
import { MapContainer, TileLayer } from "react-leaflet";
import { EntityMarkers, warehouseTriangleSvg, customerBubbleSvg, plantSquareSvg, markerEnvelope, warehouseTypeLabel, customerTypeLabel } from "@/components/workspace/map/EntityMarkers";
import type { MapWarehouse, MapCustomer, MapPlant } from "@/components/workspace/map/types";

// T5 (workspace-fixups-2, item 4) — capture every <Tooltip> child so its
// content (Type · City, State · DisplayId) can be asserted without depending
// on Leaflet's real hover-to-attach DOM behavior under jsdom. Mirrors
// NetworkMap.test.tsx's own pattern exactly, but only swaps Tooltip — the
// real MapContainer/Marker/TileLayer are kept (via importActual) so every
// pre-existing marker-shape/class assertion in this file is unaffected.
const tooltipChildren: React.ReactNode[] = [];
const tooltipClassNames: unknown[] = [];
vi.mock("react-leaflet", async () => {
  const actual = await vi.importActual<typeof import("react-leaflet")>("react-leaflet");
  return {
    ...actual,
    Tooltip: (props: { children?: React.ReactNode } & Record<string, unknown>) => {
      if (props.children) {
        tooltipChildren.push(props.children);
        tooltipClassNames.push(props.className);
      }
      return null;
    },
  };
});

// Real MapContainer + real Marker under jsdom (same pattern NetworkMap.test.tsx
// already relies on for shape/class assertions) rather than a hand-rolled
// react-leaflet mock — Leaflet itself applies real classes (status/marker
// style classes from our own divIcon className, plus its own
// leaflet-marker-draggable when dragging is enabled), so assertions here
// exercise the actual wiring, not a re-implementation of it.
function renderMarkers(props: Partial<ComponentProps<typeof EntityMarkers>> = {}) {
  const defaults: ComponentProps<typeof EntityMarkers> = {
    warehouses: [],
    customers: [],
    toggles: { warehouses: true, customers: true, showInactive: false },
    onLeftClick: vi.fn(),
    onRightClick: vi.fn(),
    onDragEnd: vi.fn(),
    draggableIds: new Set<string>(),
    modelId: "p-median-us",
  };
  return render(
    <MapContainer center={[0, 0]} zoom={2}>
      <TileLayer url="https://example.invalid/{z}/{x}/{y}.png" />
      <EntityMarkers {...defaults} {...props} />
    </MapContainer>,
  );
}

const wh = (over: Partial<MapWarehouse> = {}): MapWarehouse => ({
  id: "W1",
  displayCode: "WH-IL-CHI-01",
  city: "Chicago",
  state: "IL",
  lat: 41.8,
  lng: -87.6,
  capacity: null,
  status: "active",
  isAdded: false,
  ...over,
});

const cs = (over: Partial<MapCustomer> = {}): MapCustomer => ({
  id: "C1",
  displayCode: "CS-IL-CHI-01",
  city: "Chicago",
  state: "IL",
  lat: 41.9,
  lng: -87.7,
  demand: 5000,
  excluded: false,
  isAdded: false,
  ...over,
});

// jade-T12 (Chapter 9 JADE)
const pl = (over: Partial<MapPlant> = {}): MapPlant => ({
  id: "P1",
  displayCode: "PL-KY-ASHLAND-01",
  city: "Ashland",
  state: "KY",
  lat: 38.45,
  lng: -82.67,
  isAdded: false,
  ...over,
});

describe("SVG-string icon builders", () => {
  it("warehouseTriangleSvg returns a string (never a React element) for every marker style", () => {
    for (const marker of ["outline", "filled", "dashed"] as const) {
      const svg = warehouseTriangleSvg(marker);
      expect(typeof svg).toBe("string");
      expect(svg).toContain("<svg");
    }
  });

  it("customerBubbleSvg returns a string", () => {
    const svg = customerBubbleSvg(6);
    expect(typeof svg).toBe("string");
    expect(svg).toContain("<circle");
  });

  // jade-T12 (Chapter 9 JADE), updated for the T3 factory-silhouette icon.
  it("plantSquareSvg returns a string (never a React element) rendering a filled factory silhouette on --map-plant", () => {
    const svg = plantSquareSvg();
    expect(typeof svg).toBe("string");
    expect(svg).toContain("<svg");
    // No longer a bare stroked square: a factory body (saw-tooth roofline
    // polygon) plus window panes, not a plain <rect>.
    expect(svg).toContain("<polygon");
    expect(svg).toContain("<rect");
    expect(svg).toContain("var(--map-plant)");
    expect(svg).not.toContain("var(--map-warehouse)");
    // Marker sizing/bounds/legend geometry envelope is unchanged.
    expect(svg).toContain('width="20" height="20" viewBox="0 0 24 24"');
  });

  // Bundle 3 (T10) regression: warehouse triangles now key off the
  // book-cover --map-* tokens (index.css), not the old R3-era --accent-700.
  // Assert the generated markup uses the unwrapped `var(--token)` form —
  // these are already complete colors, so re-wrapping one in `hsl(...)`
  // would be an invalid nested color (SVG silently falls back to black/none
  // instead of erroring).
  it("warehouseTriangleSvg uses --map-warehouse/--map-warehouse-open/--map-inactive unwrapped, per marker style", () => {
    expect(warehouseTriangleSvg("outline")).toContain("var(--map-warehouse)");
    expect(warehouseTriangleSvg("filled")).toContain("var(--map-warehouse-open)");
    expect(warehouseTriangleSvg("dashed")).toContain("var(--map-inactive)");
    for (const marker of ["outline", "filled", "dashed"] as const) {
      const svg = warehouseTriangleSvg(marker);
      expect(svg).not.toContain("hsl(var(--map-warehouse))");
      expect(svg).not.toContain("hsl(var(--map-warehouse-open))");
      expect(svg).not.toContain("hsl(var(--map-inactive))");
    }
  });

  it("customerBubbleSvg always uses var(--map-customer)/var(--map-customer-stroke) unwrapped, regardless of tone", () => {
    for (const svg of [customerBubbleSvg(6), customerBubbleSvg(6, "green"), customerBubbleSvg(6, "blue")]) {
      expect(svg).toContain("var(--map-customer)");
      expect(svg).toContain("var(--map-customer-stroke)");
      expect(svg).not.toContain("--accent-300");
      expect(svg).not.toContain("--accent-600");
      expect(svg).not.toContain("--demand-300");
      expect(svg).not.toContain("--demand-600");
    }
  });
});

describe("EntityMarkers", () => {
  it("renders one marker per active/forced_open warehouse plus one per customer", () => {
    const { container } = renderMarkers({
      warehouses: [wh({ id: "W1" }), wh({ id: "W2", status: "forced_open" })],
      customers: [cs({ id: "C1" }), cs({ id: "C2" }), cs({ id: "C3" })],
    });
    expect(container.querySelectorAll(".leaflet-marker-icon").length).toBe(5);
  });

  it("F23: every focusable marker icon carries an accessible name (title)", () => {
    const { container } = renderMarkers({
      warehouses: [wh({ id: "W1", city: "Reno", state: "NV" })],
      customers: [cs({ id: "C1", city: "Austin", state: "TX" })],
    });
    const icons = Array.from(container.querySelectorAll<HTMLElement>(".leaflet-marker-icon"));
    expect(icons).toHaveLength(2);
    for (const el of icons) expect(el.getAttribute("title"), el.outerHTML).toBeTruthy();
    expect(icons.map(e => e.getAttribute("title"))).toEqual(expect.arrayContaining([expect.stringContaining("Reno, NV"), expect.stringContaining("Austin, TX")]));
  });

  it("an active warehouse's divIcon carries the outline class, not filled", () => {
    const { container } = renderMarkers({ warehouses: [wh({ id: "W1", status: "active" })] });
    const marker = container.querySelector(".leaflet-marker-icon")!;
    expect(marker.className).toContain("marker-outline");
    expect(marker.className).toContain("status-active");
    expect(marker.className).not.toContain("marker-filled");
  });

  it("a forced_open warehouse's divIcon carries the filled class", () => {
    const { container } = renderMarkers({ warehouses: [wh({ id: "W1", status: "forced_open" })] });
    const marker = container.querySelector(".leaflet-marker-icon")!;
    expect(marker.className).toContain("marker-filled");
    expect(marker.className).not.toContain("marker-outline");
  });

  it("an inactive warehouse is hidden unless toggles.showInactive is true, and then carries the dashed class", () => {
    const { container: hidden } = renderMarkers({
      warehouses: [wh({ id: "W1", status: "inactive" })],
      toggles: { warehouses: true, customers: true, showInactive: false },
    });
    expect(hidden.querySelectorAll(".leaflet-marker-icon").length).toBe(0);

    const { container: shown } = renderMarkers({
      warehouses: [wh({ id: "W1", status: "inactive" })],
      toggles: { warehouses: true, customers: true, showInactive: true },
    });
    const marker = shown.querySelector(".leaflet-marker-icon")!;
    expect(marker.className).toContain("marker-dashed");
    expect(marker.className).toContain("status-inactive");
  });

  // T4 (Bundle 2) — R3 capability gate seam: a role with no status field
  // (transport-coal mines) never sets MapWarehouse.status at all. Confirms
  // this degrades to a plain outline triangle with no status-* class, and
  // is never hidden by the showInactive filter (which has nothing to key
  // off) — the seam supportsFacilityStatus:false callers (T6) rely on.
  it("a warehouse-role row with no status (hasStatus:false role, e.g. a mine) renders a plain outline triangle with no status-* class, and is never hidden by showInactive", () => {
    const { container } = renderMarkers({
      warehouses: [wh({ id: "M1", status: undefined })],
      toggles: { warehouses: true, customers: true, showInactive: false },
    });
    const marker = container.querySelector(".leaflet-marker-icon")!;
    expect(marker.className).toContain("marker-outline");
    expect(marker.className).not.toMatch(/status-\w/);
  });

  it("an excluded customer carries a distinct dim class but still renders as a marker", () => {
    const { container } = renderMarkers({ customers: [cs({ id: "C1", excluded: true })] });
    const marker = container.querySelector(".leaflet-marker-icon")!;
    expect(marker.className).toContain("cs-excluded");
  });

  it("a non-excluded customer does not carry the dim class", () => {
    const { container } = renderMarkers({ customers: [cs({ id: "C1", excluded: false })] });
    const marker = container.querySelector(".leaflet-marker-icon")!;
    expect(marker.className).not.toContain("cs-excluded");
  });

  it("the divIcon html is a string for both warehouse and customer markers (not a stray [object Object])", () => {
    const { container } = renderMarkers({
      warehouses: [wh({ id: "W1" })],
      customers: [cs({ id: "C1" })],
    });
    const markers = container.querySelectorAll(".leaflet-marker-icon");
    markers.forEach((marker) => {
      expect(marker.innerHTML).not.toContain("[object Object]");
      expect(marker.querySelector("svg")).not.toBeNull();
    });
  });

  it("an id present in draggableIds is draggable (Leaflet applies leaflet-marker-draggable)", () => {
    const { container } = renderMarkers({
      warehouses: [wh({ id: "W1", isAdded: true })],
      draggableIds: new Set(["W1"]),
    });
    const marker = container.querySelector(".leaflet-marker-icon")!;
    expect(marker.className).toContain("leaflet-marker-draggable");
  });

  it("an id absent from draggableIds is not draggable", () => {
    const { container } = renderMarkers({
      warehouses: [wh({ id: "W1", isAdded: false })],
      draggableIds: new Set<string>(),
    });
    const marker = container.querySelector(".leaflet-marker-icon")!;
    expect(marker.className).not.toContain("leaflet-marker-draggable");
  });

  it("toggles.warehouses=false hides warehouses but leaves customers rendered", () => {
    const { container } = renderMarkers({
      warehouses: [wh({ id: "W1" })],
      customers: [cs({ id: "C1" })],
      toggles: { warehouses: false, customers: true, showInactive: false },
    });
    expect(container.querySelectorAll(".leaflet-marker-icon").length).toBe(1);
    expect(container.querySelector(".wh-marker")).toBeNull();
    expect(container.querySelector(".cs-marker")).not.toBeNull();
  });

  it("warehouse markers get an elevated zIndexOffset so they win hit-testing over overlapping customer bubbles; customers stay at the default", () => {
    // Defect B regression guard: a customer's demand-radius bubble can
    // overlap a warehouse triangle at default zoom, and Leaflet hit-tests
    // by paint order (last-drawn wins) absent an explicit z-index — so
    // warehouses must always sit above customers regardless of render
    // order. Leaflet writes the resolved z-index (latitude-based draw
    // order + zIndexOffset) onto the marker icon element's own inline
    // style, so we can assert the real, wired-up value here rather than
    // just the offset we passed in.
    const { container } = renderMarkers({
      warehouses: [wh({ id: "W1", lat: 41.8, lng: -87.6 })],
      customers: [cs({ id: "C1", lat: 41.8, lng: -87.6 })],
    });
    const whMarker = container.querySelector(".wh-marker") as HTMLElement;
    const csMarker = container.querySelector(".cs-marker") as HTMLElement;
    const whZIndex = Number(whMarker.style.zIndex);
    const csZIndex = Number(csMarker.style.zIndex);
    expect(whZIndex).toBeGreaterThan(csZIndex);
    // The gap should reflect the 1000 offset, not just Leaflet's small
    // per-marker latitude tiebreak (a handful of units at most).
    expect(whZIndex - csZIndex).toBeGreaterThanOrEqual(900);
  });

  it("calls onLeftClick with the MapEntity on a plain click", () => {
    const onLeftClick = vi.fn();
    const { container } = renderMarkers({ warehouses: [wh({ id: "W1" })], onLeftClick });
    const marker = container.querySelector(".leaflet-marker-icon") as HTMLElement;
    fireEvent.click(marker);
    expect(onLeftClick).toHaveBeenCalledTimes(1);
    expect(onLeftClick.mock.calls[0][0]).toEqual({ kind: "wh", entity: wh({ id: "W1" }) });
  });

  it("Enter and Space on a focused marker select it like a click; other keys do not (DU-3.F1)", () => {
    const onLeftClick = vi.fn();
    const { container } = renderMarkers({ warehouses: [wh({ id: "W1" })], onLeftClick });
    const marker = container.querySelector(".leaflet-marker-icon") as HTMLElement;
    fireEvent.keyPress(marker, { key: "a", charCode: 97 });
    expect(onLeftClick).not.toHaveBeenCalled();
    fireEvent.keyPress(marker, { key: "Enter", charCode: 13 });
    fireEvent.keyPress(marker, { key: " ", charCode: 32 });
    expect(onLeftClick).toHaveBeenCalledTimes(2);
    expect(onLeftClick.mock.calls[0][0]).toEqual({ kind: "wh", entity: wh({ id: "W1" }) });
  });

  // R1 (supply/demand distinction) — Bundle 3 (T10) retargets both to the
  // book-cover --map-* tokens: customer bubbles are always --map-customer,
  // warehouse triangles are always --map-warehouse (Potential/outline here),
  // regardless of modelId.
  describe("demand tone (R1, Bundle 3 retarget)", () => {
    it("customer bubbles use var(--map-customer) for p-median-us, the default modelId", () => {
      const { container } = renderMarkers({ customers: [cs({ id: "C1" })] });
      const svg = container.querySelector(".cs-marker svg")!;
      expect(svg.outerHTML).toContain("var(--map-customer)");
    });

    it("customer bubbles use var(--map-customer) for every other modelId too (no per-model branch)", () => {
      const { container } = renderMarkers({ customers: [cs({ id: "C1" })], modelId: "transport-coal" });
      const svg = container.querySelector(".cs-marker svg")!;
      expect(svg.outerHTML).toContain("var(--map-customer)");
      expect(svg.outerHTML).not.toContain("--accent-300");
      expect(svg.outerHTML).not.toContain("--demand-300");
    });

    it("warehouse triangles use var(--map-warehouse) regardless of modelId", () => {
      const { container } = renderMarkers({ warehouses: [wh({ id: "W1" })], modelId: "transport-coal" });
      const svg = container.querySelector(".wh-marker svg")!;
      expect(svg.outerHTML).toContain("var(--map-warehouse)");
    });
  });

  // R2 — discrete quintile demand-bubble sizing, computed from the full
  // `customers` population this component already receives (base + added +
  // excluded — nothing is filtered out of the array before this loop runs).
  // jade-T12 (Chapter 9 JADE) — the third map-entity kind.
  describe("plants (jade-T12)", () => {
    it("renders one square marker per plant, alongside warehouses/customers", () => {
      const { container } = renderMarkers({
        warehouses: [wh({ id: "W1" })],
        customers: [cs({ id: "C1" })],
        plants: [pl({ id: "P1" })],
      });
      expect(container.querySelectorAll(".leaflet-marker-icon").length).toBe(3);
      expect(container.querySelector(".pl-marker")).not.toBeNull();
    });

    it("omitting the plants prop entirely renders zero plant markers (every non-JADE caller)", () => {
      const { container } = renderMarkers({ warehouses: [wh({ id: "W1" })] });
      expect(container.querySelector(".pl-marker")).toBeNull();
    });

    it("toggles.plants=false hides plants but leaves warehouses/customers rendered", () => {
      const { container } = renderMarkers({
        warehouses: [wh({ id: "W1" })],
        customers: [cs({ id: "C1" })],
        plants: [pl({ id: "P1" })],
        toggles: { warehouses: true, customers: true, showInactive: false, plants: false },
      });
      expect(container.querySelector(".pl-marker")).toBeNull();
      expect(container.querySelectorAll(".leaflet-marker-icon").length).toBe(2);
    });

    it("a plant marker's divIcon html is a string with a real <svg> (not a stray [object Object])", () => {
      const { container } = renderMarkers({ plants: [pl({ id: "P1" })] });
      const marker = container.querySelector(".pl-marker") as HTMLElement;
      expect(marker.innerHTML).not.toContain("[object Object]");
      expect(marker.querySelector("svg")).not.toBeNull();
    });

    it("calls onLeftClick with a kind:'pl' MapEntity on a plain click", () => {
      const onLeftClick = vi.fn();
      const { container } = renderMarkers({ plants: [pl({ id: "P1" })], onLeftClick });
      const marker = container.querySelector(".pl-marker") as HTMLElement;
      fireEvent.click(marker);
      expect(onLeftClick).toHaveBeenCalledTimes(1);
      expect(onLeftClick.mock.calls[0][0]).toEqual({ kind: "pl", entity: pl({ id: "P1" }) });
    });

    it("an added plant id present in draggableIds is draggable", () => {
      const { container } = renderMarkers({
        plants: [pl({ id: "P1", isAdded: true })],
        draggableIds: new Set(["P1"]),
      });
      const marker = container.querySelector(".pl-marker") as HTMLElement;
      expect(marker.className).toContain("leaflet-marker-draggable");
    });
  });

  describe("quintile bubble sizing (R2)", () => {
    // ch5-edit-8: sizeByDemand now defaults false (fixed-radius markers), so
    // every test in this describe block that exercises the quintile scale
    // itself opts in explicitly via toggles.sizeByDemand.
    it("two customers in the same quintile bucket render the same bubble size; a customer in a higher bucket renders larger", () => {
      // 10 customers spanning a wide demand range -> multiple distinct buckets.
      const population = [100, 500, 1000, 2000, 3000, 5000, 8000, 12000, 20000, 50000].map((demand, i) =>
        cs({ id: `C${i}`, demand }),
      );
      const { container } = renderMarkers({
        customers: population,
        toggles: { warehouses: true, customers: true, showInactive: false, sizeByDemand: true },
      });
      const svgs = Array.from(container.querySelectorAll(".cs-marker svg"));
      expect(svgs.length).toBe(10);
      const widths = svgs.map((svg) => Number(svg.getAttribute("width")));
      // Smallest demand (100) must not be larger than the largest (50000).
      expect(widths[0]).toBeLessThanOrEqual(widths[widths.length - 1]);
      // At least two distinct sizes actually appear across this spread.
      expect(new Set(widths).size).toBeGreaterThan(1);
    });

    it("an excluded customer is IN the quintile scale (sized by its own bucket, not fixed-size) and still carries the dim class", () => {
      // The excluded customer has the largest demand in the population — its
      // bubble must be sized at the top bucket, not some fixed/default size.
      const population = [
        cs({ id: "C1", demand: 100, excluded: false }),
        cs({ id: "C2", demand: 500, excluded: false }),
        cs({ id: "C3", demand: 50000, excluded: true }),
      ];
      const { container } = renderMarkers({
        customers: population,
        toggles: { warehouses: true, customers: true, showInactive: false, sizeByDemand: true },
      });
      const excludedMarker = container.querySelector(".cs-excluded") as HTMLElement;
      const otherMarkers = Array.from(container.querySelectorAll(".cs-marker:not(.cs-excluded)"));
      expect(excludedMarker.className).toContain("cs-excluded");
      const excludedWidth = Number(excludedMarker.querySelector("svg")!.getAttribute("width"));
      const otherWidths = otherMarkers.map((m) => Number(m.querySelector("svg")!.getAttribute("width")));
      expect(excludedWidth).toBeGreaterThan(Math.max(...otherWidths));
    });

    it("an excluded customer's (large) demand shifts the thresholds for everyone else too — the population includes it, unfiltered", () => {
      // demand=400 sits above p80 (bucket 4) in the 4-customer population,
      // but drops to bucket 3 once the huge excluded 5th customer is folded
      // into the threshold math (verified by hand: p80 without the outlier
      // is 340; with it, p60 is 340 and p80 balloons to ~200320).
      const withHugeExcluded = [
        cs({ id: "C1", demand: 100 }),
        cs({ id: "C2", demand: 200 }),
        cs({ id: "C3", demand: 300 }),
        cs({ id: "C4", demand: 400 }),
        cs({ id: "C5", demand: 1000000, excluded: true }),
      ];
      const withoutIt = withHugeExcluded.slice(0, 4);
      const sizeByDemandToggles = { warehouses: true, customers: true, showInactive: false, sizeByDemand: true };
      const { container: withHuge } = renderMarkers({ customers: withHugeExcluded, toggles: sizeByDemandToggles });
      const { container: without } = renderMarkers({ customers: withoutIt, toggles: sizeByDemandToggles });
      // C4 (demand=400) is the last non-excluded customer in render order in
      // both populations, so it's the last ".cs-marker" node in each case.
      const markerWithHuge = Array.from(withHuge.querySelectorAll(".cs-marker"))[3];
      const markerWithout = Array.from(without.querySelectorAll(".cs-marker"))[3];
      const widthHuge = Number(markerWithHuge.querySelector("svg")!.getAttribute("width"));
      const widthNoHuge = Number(markerWithout.querySelector("svg")!.getAttribute("width"));
      expect(widthHuge).not.toBe(widthNoHuge);
    });

    // ch5-edit-8 — the actual default-behavior regression coverage: with the
    // toggles literal omitting sizeByDemand entirely (this file's own
    // `renderMarkers` default), every customer marker renders at the SAME
    // fixed radius regardless of a wide demand spread.
    it("defaults to fixed-radius markers (sizeByDemand omitted) even across a wide demand spread", () => {
      const population = [100, 500, 1000, 2000, 3000, 5000, 8000, 12000, 20000, 50000].map((demand, i) =>
        cs({ id: `C${i}`, demand }),
      );
      const { container } = renderMarkers({ customers: population });
      const widths = Array.from(container.querySelectorAll(".cs-marker svg")).map((svg) => Number(svg.getAttribute("width")));
      expect(widths.length).toBe(10);
      expect(new Set(widths).size).toBe(1);
    });
  });
});

// ── T5 (workspace-fixups-2, item 4) — `<Type> · <DisplayId> · City, State` ──
describe("EntityMarkers marker tooltip: Type · City, State · DisplayId (T5, item 4)", () => {
  it("warehouseTypeLabel/customerTypeLabel resolve per modelId", () => {
    expect(warehouseTypeLabel(undefined)).toBe("Warehouse");
    expect(warehouseTypeLabel("p-median-us")).toBe("Warehouse");
    expect(warehouseTypeLabel("transport-coal")).toBe("Mine");
    expect(warehouseTypeLabel("two-echelon-gold-au")).toBe("Refinery");
    expect(customerTypeLabel(undefined)).toBe("Customer");
    expect(customerTypeLabel("p-median-us")).toBe("Customer");
    expect(customerTypeLabel("transport-coal")).toBe("Station");
  });

  it("a warehouse marker (default modelId) shows 'Warehouse · City, State · <displayCode>'", () => {
    tooltipChildren.length = 0;
    renderMarkers({ warehouses: [wh({ id: "W1", displayCode: "WH-IL-CHI-01", city: "Chicago", state: "IL" })] });
    expect(tooltipChildren).toHaveLength(1);
    const { container } = render(<>{tooltipChildren[0]}</>);
    expect(container.textContent).toBe("Warehouse · Chicago, IL · WH-IL-CHI-01");
  });

  it("DU-2.7: the ID node is mono and every marker tooltip carries nos-map-tooltip", () => {
    tooltipChildren.length = 0;
    tooltipClassNames.length = 0;
    renderMarkers({
      warehouses: [wh({ id: "W1", displayCode: "WH-IL-CHI-01", city: "Chicago", state: "IL" })],
      customers: [cs({ id: "C1", displayCode: "CS-IL-CHI-01", city: "Chicago", state: "IL" })],
      plants: [pl({ id: "P1", displayCode: "PL-KY-ASHLAND-01", city: "Ashland", state: "KY" })],
    });
    expect(tooltipChildren).toHaveLength(3);
    expect(tooltipClassNames).toEqual(["nos-map-tooltip", "nos-map-tooltip", "nos-map-tooltip"]);
    for (const [i, id] of ["PL-KY-ASHLAND-01", "WH-IL-CHI-01", "CS-IL-CHI-01"].entries()) {
      const { container } = render(<>{tooltipChildren[i]}</>);
      const idNode = within(container).getByText(id);
      expect(idNode).toHaveClass("font-mono");
    }
  });

  it("a customer marker (default modelId) shows 'Customer · City, State · <displayCode>'", () => {
    tooltipChildren.length = 0;
    renderMarkers({ customers: [cs({ id: "C1", displayCode: "CS-IL-CHI-01", city: "Chicago", state: "IL" })] });
    expect(tooltipChildren).toHaveLength(1);
    const { container } = render(<>{tooltipChildren[0]}</>);
    expect(container.textContent).toBe("Customer · Chicago, IL · CS-IL-CHI-01");
  });

  it("a plant marker shows 'Plant · City, State · <displayCode>'", () => {
    tooltipChildren.length = 0;
    renderMarkers({ plants: [pl({ id: "P1", displayCode: "PL-KY-ASHLAND-01", city: "Ashland", state: "KY" })] });
    expect(tooltipChildren).toHaveLength(1);
    const { container } = render(<>{tooltipChildren[0]}</>);
    expect(container.textContent).toBe("Plant · Ashland, KY · PL-KY-ASHLAND-01");
  });

  it("a warehouse-role marker shows 'Mine · ...' given modelId='transport-coal'", () => {
    tooltipChildren.length = 0;
    renderMarkers({
      warehouses: [wh({ id: "M1", displayCode: "MN-KY-PIK-01", city: "Pikeville", state: "KY" })],
      modelId: "transport-coal",
    });
    const { container } = render(<>{tooltipChildren[0]}</>);
    expect(container.textContent).toBe("Mine · Pikeville, KY · MN-KY-PIK-01");
  });

  it("a customer-role marker shows 'Station · ...' given modelId='transport-coal'", () => {
    tooltipChildren.length = 0;
    renderMarkers({
      customers: [cs({ id: "S1", displayCode: "ST-PA-PIT-01", city: "Pittsburgh", state: "PA" })],
      modelId: "transport-coal",
    });
    const { container } = render(<>{tooltipChildren[0]}</>);
    expect(container.textContent).toBe("Station · Pittsburgh, PA · ST-PA-PIT-01");
  });

  it("a warehouse-role marker shows 'Refinery · ...' given modelId='two-echelon-gold-au'", () => {
    tooltipChildren.length = 0;
    renderMarkers({
      warehouses: [wh({ id: "R1", displayCode: "WH-QLD-CUN-01", city: "Cunnamulla", state: "QLD" })],
      modelId: "two-echelon-gold-au",
    });
    const { container } = render(<>{tooltipChildren[0]}</>);
    expect(container.textContent).toBe("Refinery · Cunnamulla, QLD · WH-QLD-CUN-01");
  });

  it("falls back to the canonical id when displayCode is empty", () => {
    tooltipChildren.length = 0;
    renderMarkers({ warehouses: [wh({ id: "W1", displayCode: "", city: "Chicago", state: "IL" })] });
    const { container } = render(<>{tooltipChildren[0]}</>);
    expect(container.textContent).toBe("Warehouse · Chicago, IL · W1");
  });

  it("formats a missing state without a trailing comma (formatCityState) for both warehouse and customer markers", () => {
    tooltipChildren.length = 0;
    renderMarkers({
      warehouses: [wh({ id: "W1", displayCode: "WH-CN-CHE-01", city: "Chengdu", state: "" })],
      customers: [cs({ id: "C1", displayCode: "CS-CN-CHA-01", city: "Changchun", state: "" })],
    });
    expect(tooltipChildren).toHaveLength(2);
    const texts = tooltipChildren.map((child) => render(<>{child}</>).container.textContent ?? "");
    expect(texts.find((t) => t.includes("Chengdu"))).toBe("Warehouse · Chengdu · WH-CN-CHE-01");
    expect(texts.find((t) => t.includes("Changchun"))).toBe("Customer · Changchun · CS-CN-CHA-01");
  });
});

// DU-3.2 — selection ring, larger icon, markerEnvelope.
describe("EntityMarkers selection (DU-3.2)", () => {
  const ICON = ".leaflet-marker-icon";
  const sizeOf = (el: Element) => Number(el.querySelector("svg")!.getAttribute("width"));

  it("ringed and 32px for the selected warehouse only; the other has neither", () => {
    const { container } = renderMarkers({ warehouses: [wh({ id: "W1" }), wh({ id: "W2", lat: 40 })], selectedKey: "wh:W1" });
    const [a, b] = Array.from(container.querySelectorAll(ICON));
    expect(a.innerHTML).toContain("var(--map-ring-select)");
    expect(sizeOf(a)).toBe(32);
    expect(b.innerHTML).not.toContain("var(--map-ring-select)");
    expect(sizeOf(b)).toBe(22);
  });

  it("a plant key rings the plant (32px, not 20)", () => {
    const { container } = renderMarkers({ plants: [pl({ id: "P1" })], selectedKey: "pl:P1" });
    const el = container.querySelector(".pl-marker")!;
    expect(el.innerHTML).toContain("var(--map-ring-select)");
    expect(sizeOf(el)).toBe(32);
  });

  it("a customer key rings the customer and grows it by 6", () => {
    const base = renderMarkers({ customers: [cs({ id: "C1" })] });
    const plain = sizeOf(base.container.querySelector(".cs-marker")!);
    base.unmount();
    const { container } = renderMarkers({ customers: [cs({ id: "C1" })], selectedKey: "cs:C1" });
    const el = container.querySelector(".cs-marker")!;
    expect(el.innerHTML).toContain("var(--map-ring-select)");
    expect(sizeOf(el)).toBe(plain + 6);
  });

  it("the key includes the kind: a customer whose id is W1 is not ringed by wh:W1", () => {
    const { container } = renderMarkers({ customers: [cs({ id: "W1" })], selectedKey: "wh:W1" });
    expect(container.querySelector(".cs-marker")!.innerHTML).not.toContain("var(--map-ring-select)");
  });

  it("no selectedKey -> no ring anywhere", () => {
    const { container } = renderMarkers({ warehouses: [wh()], customers: [cs()], plants: [pl()] });
    expect(container.innerHTML).not.toContain("var(--map-ring-select)");
  });

  it("markerEnvelope equals each rendered icon's size, selected or not, including demand-sized customers", () => {
    const population = [100, 500, 1000, 2000, 3000, 5000, 8000, 12000, 20000, 50000].map((demand, i) => cs({ id: `C${i}`, demand }));
    for (const selected of [false, true]) {
      const { container, unmount } = renderMarkers({
        warehouses: [wh()], plants: [pl()], customers: population,
        toggles: { warehouses: true, customers: true, showInactive: false, sizeByDemand: true },
        selectedKey: selected ? "cs:C9" : undefined,
      });
      const opts = { customers: population, sizeByDemand: true };
      const sel = (key: string) => selected && key === "cs:C9";
      population.forEach((c, i) => {
        const el = container.querySelectorAll(".cs-marker")[i];
        expect(markerEnvelope("cs", c, { ...opts, selected: sel(`cs:${c.id}`) })).toBe(sizeOf(el));
      });
      expect(markerEnvelope("wh", wh(), opts)).toBe(sizeOf(container.querySelector(".wh-marker")!));
      expect(markerEnvelope("pl", pl(), opts)).toBe(sizeOf(container.querySelector(".pl-marker")!));
      unmount();
    }
    expect(markerEnvelope("wh", wh(), { customers: [], selected: true })).toBe(32);
    expect(markerEnvelope("pl", pl(), { customers: [], selected: true })).toBe(32);
  });
});
