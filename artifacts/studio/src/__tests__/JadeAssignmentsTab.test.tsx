import { describe, it, expect, vi } from "vitest";
import { render as rtlRender, screen, within, fireEvent } from "@testing-library/react";
import { AllProviders } from "@/__tests__/helpers/renderWithExportProvider";
import type { ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import { JadeAssignmentsTab } from "@/components/workspace/tabs/JadeAssignmentsTab";
import * as exportEntity from "@/lib/exportEntity";
import { assignBandOrOverflow } from "@/lib/bands";
import { bandRangeLabel } from "@workspace/units";
import { UnitProvider, useDisplayUnit } from "@/contexts/UnitContext";
import { makeExportProviderValue } from "@/__tests__/helpers/renderWithExportProvider";
import { ExportProvider } from "@/contexts/ExportContext";

// JadeAssignmentsTab now calls useDisplayUnit() unconditionally — every
// render needs a UnitProvider ancestor. Shadowing `render` keeps every
// existing call site (incl. `rerender`, which reuses the same tree) byte-
// identical, same pattern as AppShell.test.tsx's renderShell.
function render(ui: ReactElement) {
  return rtlRender(ui, { wrapper: AllProviders });
}

// B2 (JADE Ch.9 Workspace Bundle, spec §5a) — Chapter 9 JADE's product-level
// Customer Assignments table. Separate component from the shared
// `AssignmentsTab.tsx` (untouched by this task).

const dataset = {
  warehouses: [
    { id: "wh-11", city: "Chicago", state: "IL", lat: 1, lng: 1 },
    { id: "wh-14", city: "Dallas", state: "TX", lat: 2, lng: 2 },
  ],
  customers: [
    { id: "customer-1", city: "Los Angeles", state: "CA", lat: 3, lng: 3, demand: 100 },
    { id: "customer-2", city: "New York City", state: "NY", lat: 4, lng: 4, demand: 200 },
  ],
  products: [
    { id: "product-1", name: "Product Family 1" },
    { id: "product-2", name: "Product Family 2" },
  ],
};

function makeResult(assignments: Array<{ customerId: string; warehouseId: string; productId: string; distanceMi: number; flow?: number }>) {
  return {
    status: "optimal" as const,
    objective: 100,
    runTimeSec: 0.5,
    quality: "Proven optimal",
    edges: [],
    metrics: {},
    details: { assignments },
    solverUsed: "CBC",
    infeasibilityReason: null,
  };
}

const bands = [250, 500, 750, 1000];

const twoRowsResult = makeResult([
  { customerId: "customer-1", warehouseId: "wh-11", productId: "product-1", distanceMi: 42.1, flow: 500 },
  { customerId: "customer-2", warehouseId: "wh-14", productId: "product-2", distanceMi: 1200, flow: 300 },
]);

describe("JadeAssignmentsTab", () => {
  it("shows an empty-state message when result is null", () => {
    render(<JadeAssignmentsTab result={null} />);
    expect(screen.getByTestId("jade-assignments-empty")).toBeInTheDocument();
  });

  it("renders exact columns in order: Customer, Warehouse, Products, Distance, Distance band", () => {
    render(<JadeAssignmentsTab result={twoRowsResult} dataset={dataset} bands={bands} scenarioId={1} />);
    const headers = screen.getAllByRole("columnheader").map(h => h.textContent);
    expect(headers).toEqual(["Customer", "Warehouse", "Products", "Distance", "Distance band"]);
  });

  it("renders one row per customer (DU-4.4): row count equals customer count, not product x customer pairs", () => {
    const res = makeResult([
      { customerId: "customer-1", warehouseId: "wh-11", productId: "product-1", distanceMi: 10 },
      { customerId: "customer-1", warehouseId: "wh-11", productId: "product-2", distanceMi: 10 },
      { customerId: "customer-2", warehouseId: "wh-14", productId: "product-1", distanceMi: 20 },
    ]);
    render(<JadeAssignmentsTab result={res} dataset={dataset} bands={bands} scenarioId={1} />);
    expect(screen.getAllByTestId(/^row-jadeassignment-/)).toHaveLength(2);
    expect(screen.getByTestId("cell-jadeassignment-products-customer-1")).toHaveTextContent("2");
    expect(screen.getByTestId("cell-jadeassignment-products-customer-2")).toHaveTextContent("1");
    // all-same customer: warehouse shown, no split button
    expect(screen.getByTestId("row-jadeassignment-customer-1")).toHaveTextContent("Chicago - IL");
    expect(screen.queryByTestId("button-jadeassignment-split-customer-1")).not.toBeInTheDocument();
  });

  describe("split customer disclosure (Q10)", () => {
    const splitResult = makeResult([
      { customerId: "customer-1", warehouseId: "wh-11", productId: "product-1", distanceMi: 42.1 },
      { customerId: "customer-1", warehouseId: "wh-14", productId: "product-2", distanceMi: 1200 },
    ]);
    const renderSplit = () => render(<JadeAssignmentsTab result={splitResult} dataset={dataset} bands={bands} distanceUnit="mi" scenarioId={1} />);

    it("shows a collapsed 'Split (2 warehouses)' button and em-dash distance/band", () => {
      renderSplit();
      const btn = screen.getByTestId("button-jadeassignment-split-customer-1");
      expect(btn).toHaveTextContent("Split (2 warehouses)");
      expect(btn).toHaveAttribute("aria-expanded", "false");
      expect(screen.getByTestId("list-jadeassignment-lines-customer-1")).not.toBeVisible();
      expect(screen.getByTestId("cell-jadeassignment-distance-customer-1")).toHaveTextContent("—");
      expect(screen.getByTestId("cell-jadeassignment-band-customer-1")).toHaveTextContent("—");
    });

    it("click expands one in-row line per product, with warehouse, distance and band", async () => {
      renderSplit();
      await userEvent.click(screen.getByTestId("button-jadeassignment-split-customer-1"));
      expect(screen.getByTestId("button-jadeassignment-split-customer-1")).toHaveAttribute("aria-expanded", "true");
      const l1 = screen.getByTestId("line-jadeassignment-customer-1-product-1");
      const l2 = screen.getByTestId("line-jadeassignment-customer-1-product-2");
      expect(l1).toHaveTextContent("Product Family 1");
      expect(l1).toHaveTextContent("Chicago - IL");
      expect(l1).toHaveTextContent("42 mi"); // whole numbers (spec §4.2)
      expect(l1).toHaveTextContent(bandRangeLabel(assignBandOrOverflow(42.1, bands), bands, "mi"));
      expect(l2).toHaveTextContent("Dallas - TX");
      expect(l2).toHaveTextContent(bandRangeLabel(assignBandOrOverflow(1200, bands), bands, "mi"));
      // still a single row
      expect(screen.getAllByTestId(/^row-jadeassignment-/)).toHaveLength(1);
    });

    it.each(["{Enter}", " "])("keyboard %j expands and a second press collapses", async key => {
      renderSplit();
      screen.getByTestId("button-jadeassignment-split-customer-1").focus();
      await userEvent.keyboard(key);
      expect(screen.getByTestId("list-jadeassignment-lines-customer-1")).toBeVisible();
      await userEvent.keyboard(key);
      expect(screen.getByTestId("list-jadeassignment-lines-customer-1")).not.toBeVisible();
    });

    it("the warehouse filter offers 'Split' and it matches the split customer", async () => {
      const many = makeResult([
        ...splitResult.details.assignments,
        ...Array.from({ length: 10 }, (_, i) => ({ customerId: `customer-${i + 2}`, warehouseId: "wh-11", productId: "product-1", distanceMi: 100 + i })),
      ]);
      render(<JadeAssignmentsTab result={many} dataset={dataset} bands={bands} distanceUnit="mi" scenarioId={1} />);
      await userEvent.click(screen.getByTestId("button-filter-menu-trigger"));
      await userEvent.click(screen.getByTestId("checkbox-filter-warehouse-Split"));
      expect(screen.getAllByTestId(/^row-jadeassignment-/)).toHaveLength(1);
    });
  });

  it("does not show Demand or Flow columns", () => {
    render(<JadeAssignmentsTab result={twoRowsResult} dataset={dataset} bands={bands} scenarioId={1} />);
    const headers = screen.getAllByRole("columnheader").map(h => h.textContent);
    expect(headers.join(" ")).not.toMatch(/demand/i);
    expect(headers.join(" ")).not.toMatch(/flow/i);
  });

  it("resolves product names via dataset.products inside the split disclosure", async () => {
    const res = makeResult([
      { customerId: "customer-1", warehouseId: "wh-11", productId: "product-1", distanceMi: 10 },
      { customerId: "customer-1", warehouseId: "wh-14", productId: "product-2", distanceMi: 20 },
    ]);
    render(<JadeAssignmentsTab result={res} dataset={dataset} bands={bands} scenarioId={1} />);
    await userEvent.click(screen.getByTestId("button-jadeassignment-split-customer-1"));
    expect(screen.getByTestId("row-jadeassignment-customer-1")).toHaveTextContent("Product Family 2");
  });

  it("renders customer/warehouse city-state labels", () => {
    render(<JadeAssignmentsTab result={twoRowsResult} dataset={dataset} bands={bands} scenarioId={1} />);
    const row = screen.getByTestId("row-jadeassignment-customer-1");
    expect(row).toHaveTextContent("Los Angeles - CA");
    expect(row).toHaveTextContent("Chicago - IL");
  });

  it("falls back to the raw id when dataset/displayedInputs can't resolve it", () => {
    const unresolvedResult = makeResult([
      { customerId: "unknown-c", warehouseId: "unknown-w", productId: "unknown-p", distanceMi: 10 },
    ]);
    render(<JadeAssignmentsTab result={unresolvedResult} dataset={dataset} bands={bands} scenarioId={1} />);
    const row = screen.getByTestId("row-jadeassignment-unknown-c");
    expect(row).toHaveTextContent("unknown-c");
    expect(row).toHaveTextContent("unknown-w");
  });

  it("shows an added warehouse/customer's city/state from displayedInputs snapshot, not raw uid", () => {
    const addedResult = makeResult([
      { customerId: "ac-1", warehouseId: "aw-1", productId: "product-1", distanceMi: 5 },
    ]);
    render(
      <JadeAssignmentsTab
        result={addedResult}
        dataset={dataset}
        bands={bands}
        scenarioId={1}
        displayedInputs={{
          addedWarehouses: [{ id: "aw-1", city: "Denver", state: "CO", displayCode: "WH-CO-DENVER-01" }],
          addedCustomers: [{ id: "ac-1", city: "Boise", state: "ID", displayCode: "C-ID-BOISE-01" }],
        }}
      />,
    );
    const row = screen.getByTestId("row-jadeassignment-ac-1");
    expect(row).toHaveTextContent("Denver - CO");
    expect(row).toHaveTextContent("Boise - ID");
    expect(row).not.toHaveTextContent("aw-1");
    expect(row).not.toHaveTextContent("ac-1");
  });

  it("formats Distance as a bare whole number (the unit is in the header)", () => {
    render(<JadeAssignmentsTab result={twoRowsResult} dataset={dataset} bands={bands} distanceUnit="mi" scenarioId={1} />);
    expect(screen.getByTestId("cell-jadeassignment-distance-customer-1")).toHaveTextContent(/^42$/);
    expect(screen.getByRole("columnheader", { name: /Distance \(mi\)/ })).toBeInTheDocument();
  });

  // chen-bands-units, Part D "No fallback unit — reads": no `distanceUnit`
  // passed means the canonical unit is unresolved — the Distance cell must
  // show a loading placeholder, never a guessed "mi" (JADE's own canonical
  // unit is genuinely "mi", but the value must still be threaded, not
  // defaulted).
  it("shows a Distance placeholder — never a value or a guessed 'mi' — when distanceUnit is not resolved", () => {
    render(<JadeAssignmentsTab result={twoRowsResult} dataset={dataset} bands={bands} scenarioId={1} />);
    const row = screen.getByTestId("row-jadeassignment-customer-1");
    expect(row).not.toHaveTextContent("42.1 mi");
    expect(row).not.toHaveTextContent("42.1");
    expect(row).toHaveTextContent("—");
  });

  it("Distance Band cell shows the units range label, for both an in-range and an overflow distance", () => {
    render(<JadeAssignmentsTab result={twoRowsResult} dataset={dataset} bands={bands} distanceUnit="mi" scenarioId={1} />);
    const inRangeRow = screen.getByTestId("row-jadeassignment-customer-1"); // 42.1 mi
    const overflowRow = screen.getByTestId("row-jadeassignment-customer-2"); // 1200 mi > 1000
    expect(inRangeRow).toHaveTextContent(bandRangeLabel(assignBandOrOverflow(42.1, bands), bands, "mi"));
    expect(overflowRow).toHaveTextContent(bandRangeLabel(assignBandOrOverflow(1200, bands), bands, "mi"));
    expect(overflowRow).toHaveTextContent("> 1,000 mi");
    expect(overflowRow).not.toHaveTextContent(/Overflow|Band \d/);
  });

  it("falls back to DEFAULT_DISTANCE_BANDS when bands is empty/absent", () => {
    render(<JadeAssignmentsTab result={twoRowsResult} dataset={dataset} distanceUnit="mi" scenarioId={1} />);
    const row = screen.getByTestId("row-jadeassignment-customer-1");
    // DEFAULT_DISTANCE_BANDS = [250, 500, 750]; 42.1 mi -> ≤ 250 mi.
    expect(row).toHaveTextContent("≤ 250 mi");
  });

  it("calls downloadEntityExport with entity=assignments when Download CSV is clicked", async () => {
    const spy = vi.spyOn(exportEntity, "downloadEntityExport").mockResolvedValue();
    const user = userEvent.setup();
    // T14b — download()'s scenarioId comes from the ExportProvider context,
    // not this component's own `scenarioId` prop (which stays for other,
    // non-export purposes) — supply it via the provider, not the prop, to
    // exercise the real call path.
    rtlRender(
      <UnitProvider>
        <ExportProvider value={makeExportProviderValue({ scenarioId: 7 })}>
          <JadeAssignmentsTab result={twoRowsResult} dataset={dataset} bands={bands} scenarioId={7} />
        </ExportProvider>
      </UnitProvider>,
    );
    await user.click(screen.getByTestId("button-download-jadeassignments"));
    await user.click(screen.getByTestId("button-download-jadeassignments-csv"));
    expect(spy).toHaveBeenCalledWith(7, "assignments", "csv", { unit: "mi" });
  });

  // Task 14b — production-control assertions.
  describe("useExport() disabled-reason wiring (Task 14b)", () => {
    it("is disabled with the reason surfaced for a result entity when the displayed entry has no runId", () => {
      rtlRender(
        <UnitProvider>
          <ExportProvider value={makeExportProviderValue({ resultDisabledReason: "No run recorded for this entry." })}>
            <JadeAssignmentsTab result={twoRowsResult} dataset={dataset} bands={bands} scenarioId={1} />
          </ExportProvider>
        </UnitProvider>,
      );
      const button = screen.getByTestId("button-download-jadeassignments");
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute("title", "No run recorded for this entry.");
    });

    it("forwards runId when an older history entry is displayed", async () => {
      const spy = vi.spyOn(exportEntity, "downloadEntityExport").mockResolvedValue();
      const user = userEvent.setup();
      rtlRender(
        <UnitProvider>
          <ExportProvider value={makeExportProviderValue({ runId: 11 })}>
            <JadeAssignmentsTab result={twoRowsResult} dataset={dataset} bands={bands} scenarioId={1} />
          </ExportProvider>
        </UnitProvider>,
      );
      await user.click(screen.getByTestId("button-download-jadeassignments"));
      await user.click(screen.getByTestId("button-download-jadeassignments-csv"));
      expect(spy).toHaveBeenCalledWith(1, "assignments", "csv", { unit: "mi", runId: 11 });
    });
  });

  describe("FilterMenu visibility + count", () => {
    function manyRowsResult(count: number) {
      return makeResult(
        Array.from({ length: count }, (_, i) => ({
          customerId: `customer-${i}`,
          warehouseId: "wh-11",
          productId: "product-1",
          distanceMi: 100 + i,
        })),
      );
    }

    it("hides the FilterMenu when unfiltered row count is <= 10", () => {
      render(<JadeAssignmentsTab result={manyRowsResult(10)} dataset={dataset} bands={bands} scenarioId={1} />);
      expect(screen.queryByTestId("button-filter-menu-trigger")).not.toBeInTheDocument();
    });

    it("shows the FilterMenu when unfiltered row count is > 10", () => {
      render(<JadeAssignmentsTab result={manyRowsResult(11)} dataset={dataset} bands={bands} scenarioId={1} />);
      expect(screen.getByTestId("button-filter-menu-trigger")).toBeInTheDocument();
    });

    it("shows the '{filteredCount} of {totalCount}' count line, always", () => {
      render(<JadeAssignmentsTab result={twoRowsResult} dataset={dataset} bands={bands} scenarioId={1} />);
      expect(screen.getByTestId("text-jadeassignments-count")).toHaveTextContent("2 customers");
    });

    it("filtering via the FilterMenu narrows the visible rows and updates the count line", async () => {
      const user = userEvent.setup();
      render(<JadeAssignmentsTab result={manyRowsResult(11)} dataset={dataset} bands={bands} scenarioId={1} />);
      await user.click(screen.getByTestId("button-filter-menu-trigger"));
      const popover = screen.getByTestId("filter-menu-popover");
      await user.type(within(popover).getByTestId("input-filter-customer"), "customer-1");
      expect(screen.getByTestId("text-jadeassignments-count")).toHaveTextContent("of 11 customers");
      // "customer-1" and "customer-10" both contain the substring "customer-1".
      expect(screen.getByTestId("text-jadeassignments-count").textContent).toMatch(/^[12] of 11 customers$/);
    });
  });

  // T7 (Workspace fixups bundle, item 5) — the Distance Band filter's option
  // values are unit-aware ranges (bandRangeLabel), not opaque "Band N"
  // labels, and stay live when bands/unit change post-mount.
  describe("Distance Band range filter (T7)", () => {
    // 11 rows spanning every bucket of bands=[250,500,750,1000]: two rows
    // per bucket (boundary-inclusive) plus one overflow row, so the select
    // filter's distinct-value list exercises all 5 range labels. Products
    // alternate so a non-band filter (Product) can be exercised alongside it.
    function variedRowsResult() {
      return makeResult(
        Array.from({ length: 11 }, (_, i) => ({
          customerId: `customer-${i}`,
          warehouseId: i < 6 ? "wh-11" : "wh-14",
          productId: "product-1",
          distanceMi: 100 + i * 100, // 100..1100
        })),
      );
    }

    it("lists unit-aware ranges in the Distance Band filter, not 'Band N'/'Overflow'", async () => {
      const user = userEvent.setup();
      render(<JadeAssignmentsTab result={variedRowsResult()} dataset={dataset} bands={bands} distanceUnit="mi" scenarioId={1} />);
      await user.click(screen.getByTestId("button-filter-menu-trigger"));
      const popover = screen.getByTestId("filter-menu-popover");
      const select = within(popover).getByTestId("select-filter-band");

      expect(within(select).getByTestId("option-filter-band-≤ 250 mi")).toBeInTheDocument();
      expect(within(select).getByTestId("option-filter-band-250–500 mi")).toBeInTheDocument();
      expect(within(select).getByTestId("option-filter-band-500–750 mi")).toBeInTheDocument();
      expect(within(select).getByTestId("option-filter-band-750–1,000 mi")).toBeInTheDocument();
      expect(within(select).getByTestId("option-filter-band-> 1,000 mi")).toBeInTheDocument();

      expect(within(select).queryByTestId("option-filter-band-Band 1")).not.toBeInTheDocument();
      expect(within(select).queryByTestId("option-filter-band-Overflow")).not.toBeInTheDocument();
    });

    it("rerendering with changed bands updates the filter options live, with no network call", async () => {
      const user = userEvent.setup();
      const fetchSpy = vi.spyOn(global, "fetch");
      const { rerender } = render(
        <JadeAssignmentsTab result={variedRowsResult()} dataset={dataset} bands={bands} distanceUnit="mi" scenarioId={1} />,
      );
      await user.click(screen.getByTestId("button-filter-menu-trigger"));
      const popover = screen.getByTestId("filter-menu-popover");
      expect(within(popover).getByTestId("option-filter-band-≤ 250 mi")).toBeInTheDocument();

      fetchSpy.mockClear();
      // `render`'s `wrapper: AllProviders` option is reapplied automatically
      // by RTL on every `rerender` call — re-wrapping manually here would
      // insert an EXTRA UnitProvider/ExportProvider layer between the
      // existing ones and JadeAssignmentsTab, changing the tree shape at that
      // position and forcing React to unmount+remount the subtree (losing
      // the already-open filter-menu popover this test still references).
      rerender(
        <JadeAssignmentsTab result={variedRowsResult()} dataset={dataset} bands={[500]} distanceUnit="mi" scenarioId={1} />,
      );

      expect(within(popover).getByTestId("option-filter-band-≤ 500 mi")).toBeInTheDocument();
      expect(within(popover).getByTestId("option-filter-band-> 500 mi")).toBeInTheDocument();
      expect(within(popover).queryByTestId("option-filter-band-≤ 250 mi")).not.toBeInTheDocument();
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
    });

    it("selecting a band range then editing bands clears only the band filter, leaving a non-band filter active", async () => {
      const user = userEvent.setup();
      const { rerender } = render(
        <JadeAssignmentsTab result={variedRowsResult()} dataset={dataset} bands={bands} distanceUnit="mi" scenarioId={1} />,
      );
      await user.click(screen.getByTestId("button-filter-menu-trigger"));
      const popover = screen.getByTestId("filter-menu-popover");

      // Activate a Warehouse filter (non-band) — 6 rows go to wh-11.
      await user.click(within(popover).getByTestId("checkbox-filter-warehouse-Chicago - IL"));
      // Activate a band-range filter — "≤ 250 mi" matches 2 of those 6 rows.
      await user.click(within(popover).getByTestId("checkbox-filter-band-≤ 250 mi"));
      expect(screen.getByTestId("text-jadeassignments-count")).toHaveTextContent("2 of 11 customers");

      // Edit the live distance bands — simulates the band editor changing
      // boundaries out from under an already-mounted table. Same reasoning
      // as the sibling test above: no manual provider re-wrap here, the
      // `wrapper: AllProviders` option already reapplies on rerender.
      rerender(
        <JadeAssignmentsTab result={variedRowsResult()} dataset={dataset} bands={[500]} distanceUnit="mi" scenarioId={1} />,
      );

      // Band filter cleared (its checkbox unchecked, count reflects only the
      // surviving Warehouse filter: all 6 wh-11 rows), Warehouse filter intact.
      expect(screen.getByTestId("text-jadeassignments-count")).toHaveTextContent("6 of 11 customers");
      expect(within(popover).getByTestId("checkbox-filter-band-≤ 500 mi")).not.toBeChecked();
      expect(within(popover).getByTestId("checkbox-filter-warehouse-Chicago - IL")).toBeChecked();
    });
  });

  // workspace-fixups-2, T10 (item 2) — identityById + the `>10` upgrade rule.
  describe("identityById (name + ID at any row count)", () => {
    function manyRowsWithKnownWarehouse(count: number) {
      return makeResult(
        Array.from({ length: count }, (_, i) => ({
          customerId: `customer-${i}`,
          warehouseId: "wh-11",
          productId: "product-1",
          distanceMi: 100 + i,
        })),
      );
    }
    const identityById = {
      "wh-11": { city: "Chicago", state: "IL", displayId: "WH-CHI-01" },
    };

    it("DU-2.7 (PR2-4): at only 3 rows the warehouse cell still shows name + mono ID (no >10 gate)", () => {
      render(
        <JadeAssignmentsTab
          result={manyRowsWithKnownWarehouse(3)}
          dataset={dataset}
          bands={bands}
          scenarioId={1}
          identityById={identityById}
        />,
      );
      const row = screen.getByTestId("row-jadeassignment-customer-0");
      expect(row).toHaveTextContent("Chicago, IL");
      expect(within(row).getByText("WH-CHI-01")).toHaveClass("font-mono");
    });

    it("at 11 unfiltered rows (crossing the boundary), upgrades the warehouse cell to the stacked EntityIdCell with the mono displayId", () => {
      render(
        <JadeAssignmentsTab
          result={manyRowsWithKnownWarehouse(11)}
          dataset={dataset}
          bands={bands}
          scenarioId={1}
          identityById={identityById}
        />,
      );
      const row = screen.getByTestId("row-jadeassignment-customer-0");
      // Upgraded format uses formatCityState (a comma), plus the mono id.
      expect(row).toHaveTextContent("Chicago, IL");
      expect(row).toHaveTextContent("WH-CHI-01");
    });

    it("shows an added CUSTOMER's AND an added FACILITY's display code via identityById once the row count exceeds 10", () => {
      const rows = Array.from({ length: 11 }, (_, i) => ({
        customerId: i === 0 ? "ac-9" : `customer-${i}`,
        warehouseId: i === 0 ? "aw-9" : "wh-11",
        productId: "product-1",
        distanceMi: 100 + i,
      }));
      render(
        <JadeAssignmentsTab
          result={makeResult(rows)}
          dataset={dataset}
          bands={bands}
          scenarioId={1}
          identityById={{
            "ac-9": { city: "Boise", state: "ID", displayId: "C-ID-BOISE-01" },
            "aw-9": { city: "Denver", state: "CO", displayId: "WH-CO-DENVER-01" },
          }}
        />,
      );
      const row = screen.getByTestId("row-jadeassignment-ac-9");
      expect(row).toHaveTextContent("C-ID-BOISE-01");
      expect(row).not.toHaveTextContent("ac-9");
      expect(row).toHaveTextContent("WH-CO-DENVER-01");
      expect(row).not.toHaveTextContent("aw-9");
    });

    it("falls back to the pre-existing single-line label on a lookup miss (identityById has no entry), even above the 10-row threshold", () => {
      render(
        <JadeAssignmentsTab
          result={manyRowsWithKnownWarehouse(11)}
          dataset={dataset}
          bands={bands}
          scenarioId={1}
          identityById={{ "some-other-id": { city: "X", state: "Y", displayId: "Z" } }}
        />,
      );
      const row = screen.getByTestId("row-jadeassignment-customer-0");
      expect(row).toHaveTextContent("Chicago - IL");
    });

    it("with identityById unset, output is byte-unchanged from before this task at any row count (no-regression)", () => {
      render(
        <JadeAssignmentsTab result={manyRowsWithKnownWarehouse(11)} dataset={dataset} bands={bands} scenarioId={1} />,
      );
      const row = screen.getByTestId("row-jadeassignment-customer-0");
      expect(row).toHaveTextContent("Chicago - IL");
    });
  });
});

describe("JadeAssignmentsTab — no duplicate title (SCU-1.4)", () => {
  it("renders no 'Customer Assignments' title and keeps the count/filter/Download group right-aligned", () => {
    render(<JadeAssignmentsTab result={twoRowsResult} dataset={dataset} bands={bands} scenarioId={1} />);
    expect(screen.queryByText("Customer Assignments")).not.toBeInTheDocument();
    const dl = screen.getByTestId("button-download-jadeassignments"); // SCU-2.P3: Download ▾ in the toolbar right group
    expect(dl.closest("div.ml-auto")).not.toBeNull();
    expect(dl.parentElement!.lastElementChild).toBe(dl);
  });
});

// SCU-2.P3.3 (spec B2.1/B2.2/B2.4, matrix §2a "JadeAssignments") — DataTable
// migration emits every testid in the instance's map.
describe("JadeAssignmentsTab on DataTable — testid map (SCU-2.P3.3)", () => {
  const many = (n: number) =>
    makeResult(
      Array.from({ length: n }, (_, i) => ({
        customerId: `customer-${i + 1}`,
        warehouseId: i % 2 ? "wh-11" : "wh-14",
        productId: "product-1",
        distanceMi: 100 + i,
      })),
    );

  it("emits the tab root, count, row and five cell testids (DU-4.4 columns); Download ▾ trigger + items", () => {
    render(<JadeAssignmentsTab result={twoRowsResult} dataset={dataset} bands={bands} distanceUnit="mi" scenarioId={1} />);
    const key = "customer-1";
    const tab = screen.getByTestId("jade-assignments-tab");
    expect(within(tab).getByTestId(`row-jadeassignment-${key}`).tagName).toBe("TR");
    for (const col of ["customer", "warehouse", "products", "distance", "band"]) {
      expect(within(tab).getByTestId(`cell-jadeassignment-${col}-${key}`).tagName).toBe("TD");
    }
    expect(within(tab).getByTestId("text-jadeassignments-count")).toHaveTextContent("2 customers");
    expect(within(tab).getByTestId("cell-jadeassignment-distance-" + key)).toHaveTextContent(/^42$/);
    fireEvent.click(within(tab).getByTestId("button-download-jadeassignments"));
    expect(screen.getByTestId("button-download-jadeassignments-csv")).toBeInTheDocument();
    expect(screen.getByTestId("button-download-jadeassignments-json")).toBeInTheDocument();
  });

  it("JSON goes through the server export (entity assignments, format json)", () => {
    const spy = vi.spyOn(exportEntity, "downloadEntityExport").mockResolvedValue();
    render(<JadeAssignmentsTab result={twoRowsResult} dataset={dataset} bands={bands} distanceUnit="mi" scenarioId={1} />);
    fireEvent.click(screen.getByTestId("button-download-jadeassignments"));
    fireEvent.click(screen.getByTestId("button-download-jadeassignments-json"));
    expect(spy).toHaveBeenCalledWith(1, "assignments", "json", { unit: "mi" });
    spy.mockRestore();
  });

  it("thead th texts stay exactly the e2e contract; Products and Distance are right-aligned", () => {
    render(<JadeAssignmentsTab result={twoRowsResult} dataset={dataset} bands={bands} distanceUnit="mi" scenarioId={1} />);
    const heads = [...screen.getByTestId("jade-assignments-tab").querySelectorAll("thead th")];
    expect(heads.map(h => h.textContent)).toEqual(["Customer", "Warehouse", "Products", "Distance (mi)", "Distance band"]);
    expect(heads.map(h => h.classList.contains("text-right"))).toEqual([false, false, true, true, false]);
  });

  it("101 rows: shell pager with today's literals (prev/next/indicator); 100 rows: none", () => {
    const a = render(<JadeAssignmentsTab result={many(100)} dataset={dataset} bands={bands} distanceUnit="mi" scenarioId={1} />);
    expect(screen.queryByTestId("jadeassignments-page-indicator")).toBeNull();
    a.unmount();
    render(<JadeAssignmentsTab result={many(101)} dataset={dataset} bands={bands} distanceUnit="mi" scenarioId={1} />);
    expect(screen.getByTestId("jadeassignments-page-indicator")).toHaveTextContent("Page 1 of 2");
    expect(screen.getByTestId("button-jadeassignments-prev")).toBeDisabled();
    fireEvent.click(screen.getByTestId("button-jadeassignments-next"));
    expect(screen.getByTestId("jadeassignments-page-indicator")).toHaveTextContent("Page 2 of 2");
    expect(screen.getByTestId("row-jadeassignment-customer-101")).toBeInTheDocument();
    expect(screen.getByTestId("text-jadeassignments-count")).toHaveTextContent("101 customers");
  });

  it("filter descriptor keys and types: warehouse/band select, customer text, products/distance range", async () => {
    const user = userEvent.setup();
    render(<JadeAssignmentsTab result={many(30)} dataset={dataset} bands={bands} distanceUnit="mi" scenarioId={1} />);
    await user.click(screen.getByTestId("button-filter-menu-trigger"));
    expect(screen.getByTestId("input-filter-products-min")).toBeInTheDocument();
    expect(screen.getByTestId("select-filter-warehouse")).toBeInTheDocument();
    expect(screen.getByTestId("select-filter-band")).toBeInTheDocument();
    expect(screen.getByTestId("input-filter-customer")).toBeInTheDocument();
    expect(screen.getByTestId("input-filter-distance-min")).toBeInTheDocument();
  });
});

// SCU-2.R4 (decision B) — the Distance range filters the DISPLAYED unit and
// resets when the unit toggles.
describe("JadeAssignmentsTab — Distance range filter follows the display unit (SCU-2.R4)", () => {
  function PrefToggle() {
    const u = useDisplayUnit();
    return <button data-testid="toggle-pref-mi" onClick={() => u.setPref("mi")}>mi</button>;
  }
  const rows = makeResult(
    Array.from({ length: 12 }, (_, i) => ({ customerId: `customer-${i}`, warehouseId: "wh-11", productId: "product-1", distanceMi: 100 + i })),
  );
  it("max=170 km matches the 6 rows whose km cell is <= 170; toggling to mi clears the range", () => {
    window.localStorage.setItem("nos:display-unit-pref", "km");
    try {
      render(<><PrefToggle /><JadeAssignmentsTab result={rows} dataset={dataset} bands={bands} scenarioId={1} distanceUnit="mi" /></>);
      fireEvent.click(screen.getByTestId("button-filter-menu-trigger"));
      fireEvent.change(screen.getByTestId("input-filter-distance-max"), { target: { value: "170" } });
      expect(screen.getAllByTestId(/^row-jadeassignment-/)).toHaveLength(6);
      fireEvent.click(screen.getByTestId("toggle-pref-mi"));
      expect(screen.getAllByTestId(/^row-jadeassignment-/)).toHaveLength(12);
    } finally {
      window.localStorage.removeItem("nos:display-unit-pref");
    }
  });
});
