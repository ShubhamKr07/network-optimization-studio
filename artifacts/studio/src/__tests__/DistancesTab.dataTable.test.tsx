// SCU-2.P4.3 — DistancesTab on the shared DataTable (spec B2.1–B2.4, D2).
// Pins: every testid in the matrix map is still emitted (plus the new menu
// triggers), history read-only reaches every control, the unknown-id warning
// row, numbers right-aligned, the pager only above 100 rows, and one edit
// round-trip through a stateful parent.

import { useState } from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useDisplayUnit } from "@/contexts/UnitContext";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { AllProviders } from "@/__tests__/helpers/renderWithExportProvider";
import { DistancesTab, type DistanceOverride } from "@/components/workspace/tabs/DistancesTab";

function Providers({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <AllProviders>{children}</AllProviders>
    </QueryClientProvider>
  );
}

// 3 warehouses × 60 customers = 180 rows → two pages (100 + 80; WH03 starts on page 2).
// WH03 and C020+ are unknown ids (warning icons); WH02→C005 is estimated.
const current: DistanceOverride[] = [];
for (const w of ["WH01", "WH02", "WH03"]) {
  for (let c = 1; c <= 60; c++) {
    current.push({ fromId: w, toId: `C${String(c).padStart(3, "0")}`, distance: 100 + c, estimated: w === "WH02" && c === 5 });
  }
}
const warehouseIds = ["WH01", "WH02"];
const customerIds = Array.from({ length: 19 }, (_, i) => `C${String(i + 1).padStart(3, "0")}`);

function renderTab(props: Partial<React.ComponentProps<typeof DistancesTab>> = {}, extra?: ReactNode) {
  return render(
    <>
    {extra}
    <DistancesTab
      distanceOverrides={current}
      warehouseIds={warehouseIds}
      customerIds={customerIds}
      onChange={vi.fn()}
      canonicalUnit="mi"
      scenarioId={1}
      {...props}
    />
    </>,
    { wrapper: Providers },
  );
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

describe("DistancesTab on DataTable (SCU-2.P4.3)", () => {
  it("emits every testid in the matrix map (page 1, page 2)", () => {
    renderTab();
    for (const id of [
      "distances-tab",
      "distances-tab-toolbar",
      "button-import-distances",
      "button-download-distances",
      "button-filter-menu-trigger",
      "row-distance-WH01-C001",
      "warning-unknown-to-WH01-C020",
      "button-distances-prev",
      "button-distances-next",
      "distances-page-indicator",
    ]) {
      expect(screen.getByTestId(id)).toBeInTheDocument();
    }
    expect(screen.getByTestId("distances-page-indicator")).toHaveTextContent("Page 1 of 2");
    expect(screen.getByTestId("row-distance-WH02-C005")).toHaveTextContent("Estimated");
    fireEvent.click(screen.getByTestId("button-distances-next"));
    expect(screen.getByTestId("warning-unknown-from-WH03-C020")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-download-distances"));
    expect(screen.getByTestId("button-export-distances-csv")).toBeInTheDocument();
    expect(screen.getByTestId("button-export-distances-json")).toBeInTheDocument();
    // MUX-8 (D-5): no add form, no inline editors, no remove buttons.
    expect(screen.queryByTestId("button-add-distance-row")).toBeNull();
    expect(screen.queryByTestId("input-distance-WH01-C001")).toBeNull();
    expect(screen.queryByTestId("button-remove-distance-WH01-C001")).toBeNull();
  });

  it("the From/To boxes are gone; the filter menu's from/to text controls replace them", () => {
    renderTab();
    expect(within(screen.getByTestId("distances-tab-toolbar")).queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByTestId("button-filter-menu-trigger"));
    expect(screen.getByTestId("input-filter-from")).toBeInTheDocument();
    expect(screen.getByTestId("input-filter-to")).toBeInTheDocument();
    expect(screen.getByTestId("input-filter-distance-min")).toBeInTheDocument();
  });

  it("the pager is hidden at ≤ 100 rows and the empty state keeps its testid", () => {
    const { unmount } = renderTab({ distanceOverrides: current.slice(0, 100) });
    expect(screen.queryByTestId("distances-page-indicator")).toBeNull();
    unmount();
    renderTab({ distanceOverrides: [] });
    expect(screen.getByTestId("distances-tab-empty")).toHaveTextContent("No imported distance overrides. Use Import to add some.");
    expect(screen.queryByTestId("button-add-distance-row")).toBeNull();
  });

  it("numbers are right-aligned (Distance header and cells)", () => {
    renderTab();
    const headers = within(screen.getByTestId("distances-tab")).getAllByRole("columnheader");
    expect(headers.map(h => h.textContent)).toEqual(["From", "To", "Distance (mi)", "Source"]);
    expect(headers[2]).toHaveClass("text-right");
    expect(headers[0]).not.toHaveClass("text-right");
    const cells = within(screen.getByTestId("row-distance-WH01-C001")).getAllByRole("cell");
    expect(cells[2]).toHaveClass("text-right");
  });

  it("MUX-8: read-only — the grid has no text input, add form or remove button", () => {
    renderTab();
    expect(within(screen.getByTestId("distances-tab")).queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryAllByTestId(/^(input-distance-|button-remove-distance-|button-add-distance)/)).toHaveLength(0);
  });

  it("focus jump: clears an active filter and moves to the target's page (jsdom proves the page; Playwright proves the scroll)", () => {
    const { rerender } = renderTab();
    fireEvent.click(screen.getByTestId("button-filter-menu-trigger"));
    fireEvent.change(screen.getByTestId("input-filter-from"), { target: { value: "WH01" } });
    expect(screen.queryByTestId("row-distance-WH03-C010")).toBeNull();
    rerender(
      <DistancesTab
        distanceOverrides={current}
        warehouseIds={warehouseIds}
        customerIds={customerIds}
        onChange={vi.fn()}
        canonicalUnit="mi"
        scenarioId={1}
        focusEntityId="WH03"
      />,
    );
    expect(screen.getByTestId("input-filter-from")).toHaveValue("");
    expect(screen.getByTestId("distances-page-indicator")).toHaveTextContent("Page 2 of 2");
    expect(screen.getByTestId("row-distance-WH03-C001")).toBeInTheDocument();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  // SCU-2.P4.4 (user decision 2026-10-17) — a distance range resets on a km/mi toggle.
  it("the Distance range filter resets when the display unit toggles", () => {
    function PrefToggle() {
      const u = useDisplayUnit();
      return <button data-testid="toggle-pref-mi" onClick={() => u.setPref("mi")}>mi</button>;
    }
    window.localStorage.setItem("nos:display-unit-pref", "km");
    try {
      renderTab({}, <PrefToggle />);
      const before = screen.getAllByTestId(/^row-distance-/).length;
      fireEvent.click(screen.getByTestId("button-filter-menu-trigger"));
      fireEvent.change(screen.getByTestId("input-filter-distance-max"), { target: { value: "165" } });
      expect(screen.getAllByTestId(/^row-distance-/).length).toBeLessThan(before);
      fireEvent.click(screen.getByTestId("toggle-pref-mi"));
      expect(screen.getAllByTestId(/^row-distance-/).length).toBe(before);
    } finally {
      window.localStorage.removeItem("nos:display-unit-pref");
    }
  });
});
