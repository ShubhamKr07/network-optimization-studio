// SCU-2.P4.4 — LegDistancesTab (two-echelon-gold-au) on the shared DataTable
// (spec B2.1–B2.4, D2): matrix testids, leg filter, history read-only, right-aligned numbers, focus jump, one edit round-trip.

import { useState, type ReactNode } from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useDisplayUnit } from "@/contexts/UnitContext";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AllProviders } from "@/__tests__/helpers/renderWithExportProvider";
import { LegDistancesTab, type LegDistanceOverride } from "@/components/workspace/tabs/LegDistancesTab";

function Providers({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <AllProviders>{children}</AllProviders>
    </QueryClientProvider>
  );
}

const mineIds = ["kalgoorlie"];
const refineryIds = ["daggar-hills", "cunnamulla"];
const customerIds = ["sydney", "melbourne", ...Array.from({ length: 10 }, (_, i) => `town-${i}`)];
// 12 rows: 1 mine→refinery, 11 refinery→customer.
const rows: LegDistanceOverride[] = [
  { fromId: "kalgoorlie", toId: "daggar-hills", distance: 293.7 },
  { fromId: "cunnamulla", toId: "sydney", distance: 610.5 },
  { fromId: "daggar-hills", toId: "melbourne", distance: 2019.2 },
  ...Array.from({ length: 9 }, (_, i) => ({ fromId: "cunnamulla", toId: `town-${i}`, distance: 100 + i })),
];

function renderTab(props: Partial<React.ComponentProps<typeof LegDistancesTab>> = {}, extra?: ReactNode) {
  return render(
    <>
    {extra}
    <LegDistancesTab
      distanceOverrides={rows}
      mineIds={mineIds}
      refineryIds={refineryIds}
      customerIds={customerIds}
      onChange={vi.fn()}
      canonicalUnit="km"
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

describe("LegDistancesTab on DataTable (SCU-2.P4.4)", () => {
  it("emits every testid in the matrix map", () => {
    renderTab();
    for (const id of [
      "legdistances-tab",
      "legdistances-tab-toolbar",
      "button-import-legdistances",
      "button-download-legdistances",
      "button-filter-menu-trigger",
      "row-legdistance-kalgoorlie-daggar-hills",
      "section-leg-mine_to_refinery",
    ]) {
      expect(screen.getByTestId(id)).toBeInTheDocument();
    }
    expect(screen.getByTestId("section-leg-mine_to_refinery")).toHaveTextContent("Mine → Refinery");
    fireEvent.click(screen.getByTestId("button-download-legdistances"));
    expect(screen.getByTestId("button-export-legdistances-csv")).toBeInTheDocument();
    expect(screen.getByTestId("button-export-legdistances-json")).toBeInTheDocument();
  });

  it("empty state keeps its testid and has no add trigger", () => {
    renderTab({ distanceOverrides: []});
    expect(screen.getByTestId("legdistances-tab-empty")).toHaveTextContent("No imported distance overrides. Use Import to add some.");
    expect(screen.queryByTestId("button-add-legdistance-row")).toBeNull();
    expect(screen.queryByTestId("button-filter-menu-trigger")).toBeNull();
  });

  it("there is no Leg column or Leg filter any more: the leg is a group header (Q6)", () => {
    renderTab();
    fireEvent.click(screen.getByTestId("button-filter-menu-trigger"));
    expect(screen.queryByTestId("checkbox-filter-leg-Mine → Refinery")).toBeNull();
    expect(screen.getByTestId("section-leg-mine_to_refinery")).toContainElement(screen.getByTestId("row-legdistance-kalgoorlie-daggar-hills"));
    expect(screen.getByTestId("section-leg-refinery_to_customer")).toContainElement(screen.getByTestId("row-legdistance-cunnamulla-sydney"));
  });

  it("numbers right-aligned", () => {
    renderTab();
    const headers = within(screen.getByTestId("section-leg-mine_to_refinery")).getAllByRole("columnheader");
    expect(headers.map(h => h.textContent)).toEqual(["From", "To", "Distance (km)", "Source"]);
    expect(headers[2]).toHaveClass("text-right");
  });

  it("MUX-8: read-only — no input, remove or add control", () => {
    renderTab();
    expect(screen.queryAllByTestId(/^(input-legdistance-|button-remove-remove-legdistance-|button-add-add-legdistance)/)).toHaveLength(0);
  });

  it("focus jump clears an active filter and scrolls the row into view", () => {
    const { rerender } = renderTab();
    fireEvent.click(screen.getByTestId("button-filter-menu-trigger"));
    fireEvent.change(screen.getByTestId("input-filter-from"), { target: { value: "kalgoorlie" } });
    expect(screen.queryByTestId("row-legdistance-cunnamulla-sydney")).toBeNull();
    rerender(
      <LegDistancesTab
        distanceOverrides={rows}
        mineIds={mineIds}
        refineryIds={refineryIds}
        customerIds={customerIds}
        onChange={vi.fn()}
        canonicalUnit="km"
        scenarioId={1}
        focusEntityId="sydney"
      />,
    );
    expect(screen.getByTestId("input-filter-from")).toHaveValue("");
    expect(screen.getByTestId("row-legdistance-cunnamulla-sydney")).toBeInTheDocument();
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
      const before = screen.getAllByTestId(/^row-legdistance-/).length;
      fireEvent.click(screen.getByTestId("button-filter-menu-trigger"));
      fireEvent.change(screen.getByTestId("input-filter-distance-max"), { target: { value: "150" } });
      expect(screen.getAllByTestId(/^row-legdistance-/).length).toBeLessThan(before);
      fireEvent.click(screen.getByTestId("toggle-pref-mi"));
      expect(screen.getAllByTestId(/^row-legdistance-/).length).toBe(before);
    } finally {
      window.localStorage.removeItem("nos:display-unit-pref");
    }
  });
});
