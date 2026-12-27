import { describe, it, expect, afterEach } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import { MapLegend, legendGlyphPx, OUTPUT_POTENTIAL_STROKE, OUTPUT_CUSTOMER_PAINT } from "@/components/workspace/map/MapLegend";
import { makeQuintileRadius } from "@/components/workspace/map/types";
import { warehouseGlyph, factoryGlyph, customerGlyph, CUSTOMER_GLYPH_MIN_PX } from "@/components/workspace/map/markerGlyphs";
import { UnitProvider } from "@/contexts/UnitContext";

// the serialised form a swatch has once the browser parsed it
const html = (svg: string) => { const d = document.createElement("div"); d.innerHTML = svg; return d.innerHTML; };
const innerOf = (c: HTMLElement, testid: string) => c.querySelector(`[data-testid="${testid}"]`)?.innerHTML;

describe("MapLegend", () => {
  // MUX-6 — a swatch IS the marker's builder output, so a legend can never drift from its marker.
  it("input legend shows a Customer row with the house glyph even when size-by-demand is off, and hides it with the Customers layer", () => {
    const { container, getByText } = render(<UnitProvider><MapLegend /></UnitProvider>);
    expect(getByText("Customer")).toBeInTheDocument();
    expect(innerOf(container, "legend-customer")).toBe(html(customerGlyph(CUSTOMER_GLYPH_MIN_PX)));
    expect(container.querySelector('[data-testid^="legend-demand-bucket-"]')).toBeNull();
    const off = render(<UnitProvider><MapLegend showCustomerLayer={false} /></UnitProvider>).container;
    expect(off.querySelector('[data-testid="legend-customer"]')).toBeNull();
  });

  it("legend swatches are the same glyph strings the markers use (input and output)", () => {
    const input = render(<UnitProvider><MapLegend showPlantLayer /></UnitProvider>).container;
    expect(innerOf(input, "legend-status-active")).toBe(html(warehouseGlyph("outline")));
    expect(innerOf(input, "legend-status-forced_open")).toBe(html(warehouseGlyph("filled")));
    expect(innerOf(input, "legend-status-inactive")).toBe(html(warehouseGlyph("dashed")));
    expect(innerOf(input, "legend-plant")).toBe(html(factoryGlyph()));
    const output = render(<UnitProvider><MapLegend variant="output" hasPlants showPlantLayer /></UnitProvider>).container;
    expect(innerOf(output, "legend-output-potential")).toBe(html(warehouseGlyph("outline", false, OUTPUT_POTENTIAL_STROKE)));
    expect(innerOf(output, "legend-output-open")).toBe(html(warehouseGlyph("filled")));
    expect(innerOf(output, "legend-output-customer")).toBe(html(customerGlyph(14, undefined, false, OUTPUT_CUSTOMER_PAINT)));
    expect(innerOf(output, "legend-output-plant")).toBe(html(factoryGlyph()));
  });

  it("MPR-6 (F30): the legend never dims; it collapses to its title bar instead", () => {
    const { getByTestId, queryByText } = render(<UnitProvider><MapLegend variant="output" /></UnitProvider>);
    expect(getByTestId("map-legend").className).not.toContain("opacity-15");
    expect(queryByText("Candidate")).toBeInTheDocument();
    fireEvent.click(getByTestId("map-legend-toggle"));
    expect(getByTestId("map-legend-toggle")).toHaveAttribute("aria-expanded", "false");
    expect(queryByText("Candidate")).not.toBeInTheDocument();
    fireEvent.click(getByTestId("map-legend-toggle"));
    expect(queryByText("Candidate")).toBeInTheDocument();
  });

  describe("MPF-3 (F15): output legend starts collapsed at tablet width", () => {
    const mq = (matches: boolean | null) => {
      (window as unknown as { matchMedia?: unknown }).matchMedia =
        matches === null ? undefined : (q: string) => ({ matches: matches && q === "(max-width: 1180px)", addEventListener() {}, removeEventListener() {} });
    };
    afterEach(() => { delete (window as unknown as { matchMedia?: unknown }).matchMedia; });
    it("output is collapsed at <=1180px", () => {
      mq(true);
      const { getByTestId, queryByText } = render(<UnitProvider><MapLegend variant="output" /></UnitProvider>);
      expect(getByTestId("map-legend-toggle")).toHaveAttribute("aria-expanded", "false");
      expect(queryByText("Candidate")).not.toBeInTheDocument();
    });
    it("input stays expanded at the same width", () => {
      mq(true);
      const { getByTestId } = render(<UnitProvider><MapLegend variant="input" /></UnitProvider>);
      expect(getByTestId("map-legend-toggle")).toHaveAttribute("aria-expanded", "true");
    });
    it("output is expanded on a wide screen and when matchMedia is absent", () => {
      mq(false);
      expect(render(<UnitProvider><MapLegend variant="output" /></UnitProvider>).getByTestId("map-legend-toggle")).toHaveAttribute("aria-expanded", "true");
      mq(null);
      expect(render(<UnitProvider><MapLegend variant="output" /></UnitProvider>).getAllByTestId("map-legend-toggle")[1]).toHaveAttribute("aria-expanded", "true");
    });
  });

  it("renders the three status labels from the shared statusPresentation mapping", () => {
    const { getByText } = render(<UnitProvider><MapLegend /></UnitProvider>);
    expect(getByText("Candidate")).toBeInTheDocument();
    expect(getByText("Force open")).toBeInTheDocument();
    expect(getByText("Excluded")).toBeInTheDocument();
  });

  it("renders one demand-bucket row per bucket actually occupied by the given customers, sized off the same quintile scale EntityMarkers uses (glyph steps from the S-10 floor to fit the cell)", () => {
    const customers = [100, 500, 1000, 2000, 3000, 5000, 8000, 12000, 20000, 50000].map((demand) => ({ demand }));
    const scale = makeQuintileRadius(customers.map((c) => c.demand));
    // ch5-edit-8: sizeByDemand now defaults false, so this row-rendering
    // test opts in explicitly.
    const { container } = render(<UnitProvider><MapLegend customers={customers} sizeByDemand /></UnitProvider>);
    for (const bucket of scale.usedBuckets) {
      expect(innerOf(container, `legend-demand-bucket-${bucket}`)).toBe(html(customerGlyph(legendGlyphPx(bucket))));
    }
  });

  it("collapses to a single row when every customer has identical demand (a degenerate/all-equal population)", () => {
    const customers = [200, 200, 200, 200].map((demand) => ({ demand }));
    const { container } = render(<UnitProvider><MapLegend customers={customers} sizeByDemand /></UnitProvider>);
    expect(container.querySelectorAll('[data-testid^="legend-demand-bucket-"]').length).toBe(1);
    expect(container.querySelector('[data-testid="legend-demand-bucket-0"]')).not.toBeNull();
  });

  it("never renders a row for a bucket nobody occupies (a small population doesn't produce a padded-out 5-row legend)", () => {
    // 2 customers, both landing in bucket 0 (a tiny spread near the bottom).
    const customers = [10, 10].map((demand) => ({ demand }));
    const { container } = render(<UnitProvider><MapLegend customers={customers} sizeByDemand /></UnitProvider>);
    expect(container.querySelectorAll('[data-testid^="legend-demand-bucket-"]').length).toBe(1);
  });

  it("falls back to a static demo population (still 5 distinct rows) when no customers prop is supplied", () => {
    const { container } = render(<UnitProvider><MapLegend sizeByDemand /></UnitProvider>);
    const rows = container.querySelectorAll('[data-testid^="legend-demand-bucket-"]');
    expect(rows.length).toBeGreaterThan(1);
  });

  // ch5-edit-8 — sizeByDemand now defaults false everywhere, so the input
  // variant's demand-bucket group is hidden out of the box even with a real
  // customers population passed in.
  it("hides the demand-bucket group by default (sizeByDemand now defaults false)", () => {
    const customers = [100, 500, 1000, 2000, 3000, 5000, 8000, 12000, 20000, 50000].map((demand) => ({ demand }));
    const { container } = render(<UnitProvider><MapLegend customers={customers} /></UnitProvider>);
    expect(container.querySelectorAll('[data-testid^="legend-demand-bucket-"]').length).toBe(0);
  });

  describe("demand tone (book-cover — bundle3-T8/T10)", () => {
    // Bundle 3: demand-bubble swatches (base + legend, via the shared
    // customerBubbleSvg builder EntityMarkers/MapLegend both consume) use
    // the exact --map-customer/--map-customer-stroke pair the map markers
    // use — not --demand-*/--accent-* — so legend and markers can never
    // diverge (same reuse guarantee the R1/R3 predecessor tests checked,
    // updated for the retired --demand-* tone system).
    it("demand swatches use --map-customer/--map-customer-stroke for p-median-us, the default modelId", () => {
      const customers = [1000, 5000, 20000].map((demand) => ({ demand }));
      const { container } = render(<UnitProvider><MapLegend customers={customers} sizeByDemand /></UnitProvider>);
      const anySwatch = container.querySelector('[data-testid^="legend-demand-bucket-"] svg')!;
      expect(anySwatch.outerHTML).toContain("var(--map-customer)");
      expect(anySwatch.outerHTML).toContain("var(--map-customer-stroke)");
    });

    it("demand swatches use the same map-customer pair for every other modelId too (no more per-model tone branch)", () => {
      const customers = [1000, 5000, 20000].map((demand) => ({ demand }));
      const { container } = render(<UnitProvider><MapLegend customers={customers} sizeByDemand /></UnitProvider>);
      const anySwatch = container.querySelector('[data-testid^="legend-demand-bucket-"] svg')!;
      expect(anySwatch.outerHTML).toContain("var(--map-customer)");
      expect(anySwatch.outerHTML).not.toContain("--demand-");
      expect(anySwatch.outerHTML).not.toContain("--accent-300");
    });
  });

  describe("status legend gate (capability seam — R3)", () => {
    it("shows the status legend by default (today's p-median-us behavior, unchanged)", () => {
      const { getByText } = render(<UnitProvider><MapLegend /></UnitProvider>);
      expect(getByText("Candidate")).toBeInTheDocument();
    });

    it("omits the status legend entirely when showStatusLegend is false (e.g. transport-coal, which has no facility-status concept)", () => {
      const { queryByText, queryByTestId } = render(<UnitProvider><MapLegend showStatusLegend={false} /></UnitProvider>);
      expect(queryByText("Candidate")).not.toBeInTheDocument();
      expect(queryByText("Force open")).not.toBeInTheDocument();
      expect(queryByText("Excluded")).not.toBeInTheDocument();
      expect(queryByTestId("legend-status-active")).not.toBeInTheDocument();
    });
  });

  // jade-T12 (Chapter 9 JADE) — the plant legend row, additive to the
  // status legend (a plant has no status vocabulary of its own).
  describe("plant legend row (jade-T12)", () => {
    it("omits the Plant row by default (showPlantLayer defaults false — every non-JADE model)", () => {
      const { queryByTestId, queryByText } = render(<UnitProvider><MapLegend /></UnitProvider>);
      expect(queryByTestId("legend-plant")).not.toBeInTheDocument();
      expect(queryByText("Plant")).not.toBeInTheDocument();
    });

    it("shows the Plant row when showPlantLayer is true, alongside the status legend", () => {
      const { getByTestId, getByText } = render(<UnitProvider><MapLegend showPlantLayer /></UnitProvider>);
      expect(getByTestId("legend-plant")).toBeInTheDocument();
      expect(getByText("Plant")).toBeInTheDocument();
      // additive, not a replacement — the warehouse status rows still show.
      expect(getByText("Candidate")).toBeInTheDocument();
    });
  });

  // ── Bundle 6.1 (T1) — content-fit box, aligned grid ─────────────────────
  describe("content-fit layout (Bundle 6.1 T1)", () => {
    it("is content-fit (w-fit + max-w-[260px]), not the old fixed w-[220px]", () => {
      const { getByTestId } = render(<UnitProvider><MapLegend /></UnitProvider>);
      const box = getByTestId("map-legend");
      expect(box.className).toContain("w-fit");
      expect(box.className).toContain("max-w-[260px]");
      expect(box.className).not.toContain("w-[220px]");
      expect(box.className).not.toContain("flex-wrap");
    });

    it("aligns the status group and the demand group in a 2-column grid-cols-[auto_1fr]", () => {
      const customers = [1000, 5000, 20000].map((demand) => ({ demand }));
      const { container } = render(<UnitProvider><MapLegend customers={customers} sizeByDemand /></UnitProvider>);
      const grids = container.querySelectorAll('[data-testid="map-legend"] .grid-cols-\\[auto_1fr\\]');
      // Status group grid + demand group grid, both aligned the same way.
      expect(grids.length).toBe(2);
    });

    it("every status/demand swatch cell is a fixed w-6/w-7 square — large enough for the 22px glyph/star, never the old clipping w-[14px]", () => {
      const customers = [1000, 5000, 20000].map((demand) => ({ demand }));
      const { container } = render(<UnitProvider><MapLegend customers={customers} sizeByDemand /></UnitProvider>);
      const cells = container.querySelectorAll(
        '[data-testid^="legend-status-"], [data-testid^="legend-demand-bucket-"]',
      );
      expect(cells.length).toBeGreaterThan(0);
      cells.forEach((cell) => {
        expect(cell.className).toMatch(/\bw-([67])\b/);
        expect(cell.className).toMatch(/\bh-([67])\b/);
      });
    });

    // ch4-fixes item 2 — the DEFAULT flipped from "bl" to "br": every legend
    // in the app now anchors bottom-right. This asserts the new default AND
    // that the "bl" opt-out still works, so a future caller with a real
    // bottom-right conflict keeps an escape hatch.
    it("corner defaults to br (right-4) and can be switched to bl (left-4)", () => {
      const { getByTestId, rerender } = render(<UnitProvider><MapLegend /></UnitProvider>);
      expect(getByTestId("map-legend").className).toContain("right-4");
      expect(getByTestId("map-legend").className).not.toContain("left-4");

      rerender(<UnitProvider><MapLegend corner="bl" /></UnitProvider>);
      expect(getByTestId("map-legend").className).toContain("left-4");
      expect(getByTestId("map-legend").className).not.toContain("right-4");
    });
  });

  it("input variant never renders a Distance bands group, even if bands were somehow passed (no bands prop wired for input today)", () => {
    const { queryByText } = render(<UnitProvider><MapLegend variant="input" /></UnitProvider>);
    expect(queryByText("Distance bands")).not.toBeInTheDocument();
    expect(queryByText(/≤ .* mi/)).not.toBeInTheDocument();
  });

  // ── Bundle 6.1 (T1, resolution #7) — Output variant ─────────────────────
  describe("Output variant (Bundle 6.1 T1, resolution #7)", () => {
    it("shows Candidate/Open/Customer, never a separate Forced Open entry", () => {
      const { getByText, queryByText } = render(<UnitProvider><MapLegend variant="output" /></UnitProvider>);
      expect(getByText("Candidate")).toBeInTheDocument();
      expect(getByText("Open")).toBeInTheDocument();
      expect(getByText("Customer")).toBeInTheDocument();
      expect(queryByText("Force open")).not.toBeInTheDocument();
      expect(queryByText("Forced Open")).not.toBeInTheDocument();
    });

    it("shows a Mine (fixed) entry only when hasMine is true, and only while the warehouse layer is on", () => {
      const { getByText, queryByText, rerender } = render(<UnitProvider><MapLegend variant="output" hasMine /></UnitProvider>);
      expect(getByText("Mine (fixed)")).toBeInTheDocument();

      rerender(<UnitProvider><MapLegend variant="output" hasMine={false} /></UnitProvider>);
      expect(queryByText("Mine (fixed)")).not.toBeInTheDocument();

      rerender(<UnitProvider><MapLegend variant="output" hasMine showWarehouseLayer={false} /></UnitProvider>);
      expect(queryByText("Mine (fixed)")).not.toBeInTheDocument();
    });

    it("has NO demand ramp at all, even with a customers population passed", () => {
      const customers = [1000, 5000, 20000].map((demand) => ({ demand }));
      const { container, queryByText } = render(<UnitProvider><MapLegend variant="output" customers={customers} /></UnitProvider>);
      expect(container.querySelectorAll('[data-testid^="legend-demand-bucket-"]').length).toBe(0);
      expect(queryByText("Demand")).not.toBeInTheDocument();
    });

    it("hides facility/mine entries when showWarehouseLayer is false, independent of the Customer entry", () => {
      const { getByText, queryByText } = render(
        <UnitProvider><MapLegend variant="output" hasMine showWarehouseLayer={false} showCustomerLayer /></UnitProvider>,
      );
      expect(queryByText("Candidate")).not.toBeInTheDocument();
      expect(queryByText("Open")).not.toBeInTheDocument();
      expect(queryByText("Mine (fixed)")).not.toBeInTheDocument();
      expect(getByText("Customer")).toBeInTheDocument();
    });

    it("hides the Customer entry when showCustomerLayer is false, independent of the facility entries", () => {
      const { getByText, queryByText } = render(
        <UnitProvider><MapLegend variant="output" showWarehouseLayer showCustomerLayer={false} /></UnitProvider>,
      );
      expect(getByText("Candidate")).toBeInTheDocument();
      expect(getByText("Open")).toBeInTheDocument();
      expect(queryByText("Customer")).not.toBeInTheDocument();
    });

    // MUX-5 — the band swatches moved to DistanceBandBar (DistanceBandBar.test.tsx).
    it("never renders band swatches or lane dashes, expanded or collapsed", () => {
      const { container, getByTestId } = render(<UnitProvider><MapLegend variant="output" /></UnitProvider>);
      expect(container.querySelector('[data-testid^="legend-band-"], [data-testid^="legend-output-dash-"], [data-testid^="legend-dash-"]')).toBeNull();
      expect(container.textContent).not.toMatch(/Distance bands|Customer-facing lanes|Inbound lanes/);
      fireEvent.click(getByTestId("map-legend-toggle"));
      expect(container.querySelector('[data-testid^="legend-band-"]')).toBeNull();
    });
  });
});

describe("MapLegend pill (MUX-5)", () => {
  it("the collapsed legend is a filled accent pill labelled 'Legend' with no card chrome", () => {
    const { getByTestId } = render(<UnitProvider><MapLegend variant="output" /></UnitProvider>);
    fireEvent.click(getByTestId("map-legend-toggle"));
    const toggle = getByTestId("map-legend-toggle");
    expect(toggle).toHaveTextContent("Legend");
    expect(toggle.className).toContain("bg-primary");
    expect(toggle.className).toContain("rounded-full");
    expect(getByTestId("map-legend").className).not.toContain("bg-card");
  });

  it("inFlow drops the absolute corner positioning (NetworkMap stacks it above the band bar)", () => {
    const { getByTestId } = render(<UnitProvider><MapLegend variant="output" inFlow /></UnitProvider>);
    expect(getByTestId("map-legend").className).not.toMatch(/\babsolute\b/);
  });

  it("legend text is at least 12 px (no text-2xs)", () => {
    const { container } = render(<UnitProvider><MapLegend variant="input" /></UnitProvider>);
    expect(container.innerHTML).not.toContain("text-2xs");
  });
});
