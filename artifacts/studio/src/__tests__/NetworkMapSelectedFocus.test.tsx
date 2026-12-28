// MMO-1 — Sentry SCND_STUDIO-6. Real Leaflet (no Tooltip mock): Leaflet 1.9.4's tooltip focus
// listener dereferences marker._tooltip unguarded, and unbindTooltip never removes it, so
// unmounting a selected customer's <Tooltip> made the next focus throw "Cannot set properties of
// null (setting '_source')".
import { describe, it, expect, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import { UnitProvider } from "@/contexts/UnitContext";
import { NetworkMap } from "@/components/NetworkMap";

const dataset = {
  warehouses: [{ id: "W1", city: "Testville", state: "TS", lat: 40, lng: -90 }],
  customers: [{ id: "C1", city: "Sampleburg", state: "SB", lat: 41, lng: -91, demand: 5000 }],
};

describe("NetworkMap selected-customer marker focus (MMO-1)", () => {
  it("selecting a customer then focusing / re-clicking its marker throws nothing", () => {
    render(
      <UnitProvider><NetworkMap
        dataset={dataset}
        warehouseStatuses={[{ warehouseId: "W1", status: "forced_open" }]}
        result={{
          status: "optimal", objective: 1, runTimeSec: 0.1, quality: "Optimal",
          edges: [{ fromId: "W1", toId: "C1", flow: 100, distance: 50 }],
          metrics: { weightedAvgDistance: 50, bandCoverage: [], utilizationByNode: [] },
          details: { openWarehouseIds: ["W1"], assignments: [] }, solverUsed: "CBC (PuLP)", infeasibilityReason: null,
        }}
        showRoutes={false}
        bands={[500, 1000]}
        multiSelectedWarehouseIds={[]}
        multiSelectedCustomerIds={[]}
        onToggleWarehouseMultiSelect={vi.fn()}
        onToggleCustomerMultiSelect={vi.fn()}
      /></UnitProvider>,
    );
    const customer = () => document.querySelector(".leaflet-marker-icon.cs-marker") as HTMLElement;
    fireEvent.mouseOver(customer());
    expect(document.querySelector(".leaflet-tooltip")).not.toBeNull(); // not vacuous: hover opens the label
    fireEvent.click(customer()); // select -> its <Tooltip> used to unmount
    expect(document.querySelector(".leaflet-tooltip")).toBeNull(); // selected customer shows its popup, not the label
    // jsdom reports a throwing DOM listener as a window "error" event, not as an exception here.
    const errors: string[] = [];
    const onError = (e: ErrorEvent) => { e.preventDefault(); errors.push(e.message); };
    window.addEventListener("error", onError);
    fireEvent.focus(customer());
    fireEvent.click(customer());
    fireEvent.focus(customer());
    window.removeEventListener("error", onError);
    expect(errors).toEqual([]);
    expect(document.querySelector(".leaflet-tooltip")).toBeNull(); // focus must not re-open the label either
  });

  it("Enter on a focused customer closes its hover label and shows the popup (MMO-R1)", () => {
    render(
      <UnitProvider><NetworkMap
        dataset={dataset}
        warehouseStatuses={[{ warehouseId: "W1", status: "forced_open" }]}
        result={{
          status: "optimal", objective: 1, runTimeSec: 0.1, quality: "Optimal",
          edges: [{ fromId: "W1", toId: "C1", flow: 100, distance: 50 }],
          metrics: { weightedAvgDistance: 50, bandCoverage: [], utilizationByNode: [] },
          details: { openWarehouseIds: ["W1"], assignments: [] }, solverUsed: "CBC (PuLP)", infeasibilityReason: null,
        }}
        showRoutes={false}
        bands={[500, 1000]}
        multiSelectedWarehouseIds={[]}
        multiSelectedCustomerIds={[]}
        onToggleWarehouseMultiSelect={vi.fn()}
        onToggleCustomerMultiSelect={vi.fn()}
      /></UnitProvider>,
    );
    const customer = () => document.querySelector(".leaflet-marker-icon.cs-marker") as HTMLElement;
    fireEvent.focus(customer());
    expect(document.querySelector(".leaflet-tooltip")).not.toBeNull(); // focus opens the label
    fireEvent.keyPress(customer(), { key: "Enter", code: "Enter", keyCode: 13, charCode: 13 });
    expect(document.querySelector(".leaflet-popup")).not.toBeNull();
    expect(document.querySelector(".leaflet-tooltip")).toBeNull();
  });
});
