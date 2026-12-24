import { useState } from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CapabilityMatrixTab, type CapabilityOverride } from "@/components/workspace/tabs/CapabilityMatrixTab";

// T11 (Chapter 9 JADE) — the Capability Matrix tab: an effective-plants ×
// 4-products checkbox grid. Base cells default from the 16-cell matrix
// (diagonal on per spec §2.7's ground truth); added-plant rows default off
// (no base-matrix entry at all).
const plants = [
  { id: "plant-1", name: "Plant One", city: "A", state: "QLD", lat: 1, lng: 1 },
  { id: "plant-2", name: "Plant Two", city: "B", state: "QLD", lat: 2, lng: 2 },
];
const products = [
  { id: "product-1", name: "Copper" },
  { id: "product-2", name: "Aluminum" },
];
// Diagonal-on base matrix: plant-1 makes product-1 only, plant-2 makes
// product-2 only — matches spec §2.2's "4 at 210000000, 12 at 0" shape at
// this smaller 2x2 scale.
const baseCapabilities = [
  { plantId: "plant-1", productId: "product-1", capacity: 210000000 },
  { plantId: "plant-1", productId: "product-2", capacity: 0 },
  { plantId: "plant-2", productId: "product-1", capacity: 0 },
  { plantId: "plant-2", productId: "product-2", capacity: 210000000 },
];

describe("CapabilityMatrixTab", () => {
  it("renders effective plants × 4 products with the base diagonal checked", () => {
    render(
      <CapabilityMatrixTab
        plants={plants}
        products={products}
        baseCapabilities={baseCapabilities}
        overrides={[]}
        onChange={vi.fn()}
        demandUnit="tons"
      />,
    );
    expect(screen.getByTestId("capability-matrix-tab")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Copper \(tons\)/ })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Aluminum \(tons\)/ })).toBeInTheDocument();
    // Diagonal on.
    expect(screen.getByTestId("checkbox-capability-plant-1-product-1")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("checkbox-capability-plant-2-product-2")).toHaveAttribute("aria-checked", "true");
    // Off-diagonal off.
    expect(screen.getByTestId("checkbox-capability-plant-1-product-2")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByTestId("checkbox-capability-plant-2-product-1")).toHaveAttribute("aria-checked", "false");
  });

  it("DU-2.6: each checkbox sits in a 24px hit area (class assertion; DU-2.9 measures it in a browser)", () => {
    render(
      <CapabilityMatrixTab plants={plants} products={products} baseCapabilities={baseCapabilities} overrides={[]} onChange={vi.fn()} demandUnit="tons" />,
    );
    const hit = screen.getByTestId("checkbox-capability-plant-1-product-1").closest("label")!;
    expect(hit).toHaveClass("h-6", "w-6");
  });

  it("toggling a cell writes an override entry", async () => {
    const onChange = vi.fn();
    render(
      <CapabilityMatrixTab
        plants={plants}
        products={products}
        baseCapabilities={baseCapabilities}
        overrides={[]}
        onChange={onChange}
      />,
    );
    // plant-1/product-2 is off by base default; toggle it on.
    await userEvent.click(screen.getByTestId("checkbox-capability-plant-1-product-2"));
    expect(onChange).toHaveBeenCalledWith([{ plantId: "plant-1", productId: "product-2", enabled: true }]);
  });

  it("toggling a cell back to its base default REMOVES the override (no-op state)", async () => {
    const onChange = vi.fn();
    render(
      <CapabilityMatrixTab
        plants={plants}
        products={products}
        baseCapabilities={baseCapabilities}
        overrides={[{ plantId: "plant-1", productId: "product-2", enabled: true }]}
        onChange={onChange}
      />,
    );
    // Base default for plant-1/product-2 is off; an override currently
    // turns it on. Toggling again should revert to "off" and REMOVE the
    // override entirely, not store {enabled:false}.
    await userEvent.click(screen.getByTestId("checkbox-capability-plant-1-product-2"));
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it("an added-plant row (no base capability entry at all) defaults every cell to off", () => {
    const plantsWithAdded = [...plants, { id: "ap-new-1", name: undefined, city: "C", state: "QLD", lat: 3, lng: 3 }];
    render(
      <CapabilityMatrixTab
        plants={plantsWithAdded}
        products={products}
        baseCapabilities={baseCapabilities}
        overrides={[]}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("checkbox-capability-ap-new-1-product-1")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByTestId("checkbox-capability-ap-new-1-product-2")).toHaveAttribute("aria-checked", "false");
  });

  it("toggling a cell on an added plant (no base entry) writes an override", async () => {
    const onChange = vi.fn();
    const plantsWithAdded = [...plants, { id: "ap-new-1", city: "C", state: "QLD", lat: 3, lng: 3 }];
    render(
      <CapabilityMatrixTab
        plants={plantsWithAdded}
        products={products}
        baseCapabilities={baseCapabilities}
        overrides={[]}
        onChange={onChange}
      />,
    );
    await userEvent.click(screen.getByTestId("checkbox-capability-ap-new-1-product-1"));
    expect(onChange).toHaveBeenCalledWith([{ plantId: "ap-new-1", productId: "product-1", enabled: true }]);
  });

  // workspace-fixups-2 item 2 ("CapabilityMatrix aligns to EntityIdCell") —
  // the per-plant row header cell now renders via the shared EntityIdCell:
  // stacked "City, State" primary label + mono canonical id sub-label
  // (matching Open WHs), instead of the old single-line "<id> — <City>,
  // <State>" plantIdCityState format. `name` is still never shown.
  describe("plant row header (EntityIdCell)", () => {
    it("shows the stacked 'City, State' + mono id for a plant row", () => {
      render(
        <CapabilityMatrixTab
          plants={plants}
          products={products}
          baseCapabilities={baseCapabilities}
          overrides={[]}
          onChange={vi.fn()}
        />,
      );
      const row = screen.getByTestId("row-capability-plant-1");
      expect(row).toHaveTextContent("A, QLD");
      expect(row).toHaveTextContent("plant-1");
      // `name` ("Plant One") is deliberately not shown.
      expect(row).not.toHaveTextContent("Plant One");
    });

    it("is unaffected by the (filter-only) locationById prop — the header's location source has always been the plant row's own city/state, not locationById", () => {
      render(
        <CapabilityMatrixTab
          plants={plants}
          products={products}
          baseCapabilities={baseCapabilities}
          overrides={[]}
          onChange={vi.fn()}
          locationById={{ "plant-1": { city: "Kalgoorlie", state: "WA" } }}
        />,
      );
      const row = screen.getByTestId("row-capability-plant-1");
      expect(row).toHaveTextContent("A, QLD");
      expect(row).not.toHaveTextContent("Kalgoorlie");
    });

    // T11 — the new identityById-driven upgrade: an added plant's
    // scenario-local display code renders instead of its raw uid, and its
    // own city/state (never the plants prop's fallback) is shown.
    it("shows an added plant's identityById-resolved displayCode + location, not its raw uid", () => {
      const plantsWithAdded = [...plants, { id: "ap-new-1", name: undefined, city: "C", state: "QLD", lat: 3, lng: 3 }];
      render(
        <CapabilityMatrixTab
          plants={plantsWithAdded}
          products={products}
          baseCapabilities={baseCapabilities}
          overrides={[]}
          onChange={vi.fn()}
          identityById={{
            "ap-new-1": { city: "Toowoomba", state: "QLD", displayId: "PL-QLD-TOOWOOMBA-01" },
          }}
        />,
      );
      const row = screen.getByTestId("row-capability-ap-new-1");
      expect(row).toHaveTextContent("Toowoomba, QLD");
      expect(row).toHaveTextContent("PL-QLD-TOOWOOMBA-01");
      expect(row).not.toHaveTextContent("ap-new-1");
    });

    it("falls back to the plant's own city/state and canonical id when identityById has no entry for it (no regression)", () => {
      render(
        <CapabilityMatrixTab
          plants={plants}
          products={products}
          baseCapabilities={baseCapabilities}
          overrides={[]}
          onChange={vi.fn()}
          identityById={{}}
        />,
      );
      const row = screen.getByTestId("row-capability-plant-1");
      expect(row).toHaveTextContent("A, QLD");
      expect(row).toHaveTextContent("plant-1");
    });
  });

  it("shows an empty state when there are no plants or products", () => {
    render(
      <CapabilityMatrixTab plants={[]} products={products} baseCapabilities={[]} overrides={[]} onChange={vi.fn()} />,
    );
    expect(screen.getByTestId("capability-matrix-empty")).toBeInTheDocument();
  });

  // B5 (spec §7) — read-only capacity readout per cell, sourced from A2's
  // shared `cellCapacity` helper.
  describe("read-only capacity (A2 jadeCapability wiring)", () => {
    it("a disabled base off-diagonal cell shows no capacity", () => {
      render(
        <CapabilityMatrixTab
          plants={plants}
          products={products}
          baseCapabilities={baseCapabilities}
          overrides={[]}
          onChange={vi.fn()}
        />,
      );
      // plant-1/product-2 is off-diagonal (base capacity 0) and off by
      // default (no override).
      expect(screen.queryByTestId("text-capability-capacity-plant-1-product-2")).not.toBeInTheDocument();
      expect(screen.getByTestId("checkbox-capability-plant-1-product-2")).toBeInTheDocument();
    });

    // Controlled harness — CapabilityMatrixTab itself is a pure/controlled
    // component (overrides come from the parent), so a live-toggle test
    // needs a small wrapper that actually applies `onChange`'s result back
    // as `overrides`, the same way Workspace.tsx's real call site does.
    function ControlledHarness() {
      const [overrides, setOverrides] = useState<CapabilityOverride[]>([]);
      return (
        <CapabilityMatrixTab
          plants={plants}
          products={products}
          baseCapabilities={baseCapabilities}
          overrides={overrides}
          onChange={setOverrides}
        />
      );
    }

    it("enabling a base off-diagonal cell shows the capacity once enabled (none while disabled) live", async () => {
      render(<ControlledHarness />);
      expect(screen.queryByTestId("text-capability-capacity-plant-1-product-2")).not.toBeInTheDocument();
      await userEvent.click(screen.getByTestId("checkbox-capability-plant-1-product-2"));
      expect(screen.getByTestId("text-capability-capacity-plant-1-product-2")).toHaveTextContent("210,000,000");
    });

    it("disabling it again hides the capacity again live", async () => {
      render(<ControlledHarness />);
      await userEvent.click(screen.getByTestId("checkbox-capability-plant-1-product-2"));
      expect(screen.getByTestId("text-capability-capacity-plant-1-product-2")).toHaveTextContent("210,000,000");
      await userEvent.click(screen.getByTestId("checkbox-capability-plant-1-product-2"));
      expect(screen.queryByTestId("text-capability-capacity-plant-1-product-2")).not.toBeInTheDocument();
    });

    it("a base-diagonal (already-capacitated) cell shows its own base capacity, unaffected by JADE_ENABLED_CAPACITY", () => {
      render(
        <CapabilityMatrixTab
          plants={plants}
          products={products}
          baseCapabilities={baseCapabilities}
          overrides={[]}
          onChange={vi.fn()}
        />,
      );
      expect(screen.getByTestId("text-capability-capacity-plant-1-product-1")).toHaveTextContent("210,000,000");
    });

    it("an added plant's cell (no base entry) enabled shows 210,000,000; disabled shows none", () => {
      const plantsWithAdded = [...plants, { id: "ap-new-1", name: undefined, city: "C", state: "QLD", lat: 3, lng: 3 }];
      render(
        <CapabilityMatrixTab
          plants={plantsWithAdded}
          products={products}
          baseCapabilities={baseCapabilities}
          overrides={[{ plantId: "ap-new-1", productId: "product-1", enabled: true }]}
          onChange={vi.fn()}
        />,
      );
      expect(screen.getByTestId("text-capability-capacity-ap-new-1-product-1")).toHaveTextContent("210,000,000");
      expect(screen.queryByTestId("text-capability-capacity-ap-new-1-product-2")).not.toBeInTheDocument();
    });
  });

  it("checkbox behavior is unchanged: toggling still fires onChange with the same upsert-or-remove semantics", async () => {
    const onChange = vi.fn();
    render(
      <CapabilityMatrixTab
        plants={plants}
        products={products}
        baseCapabilities={baseCapabilities}
        overrides={[]}
        onChange={onChange}
      />,
    );
    await userEvent.click(screen.getByTestId("checkbox-capability-plant-1-product-2"));
    expect(onChange).toHaveBeenCalledWith([{ plantId: "plant-1", productId: "product-2", enabled: true }]);
  });

  it("shows the 'capacity per plant-product combination' label", () => {
    render(
      <CapabilityMatrixTab
        plants={plants}
        products={products}
        baseCapabilities={baseCapabilities}
        overrides={[]}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("text-capability-capacity-label")).toHaveTextContent(
      /capacity per plant-product combination/i,
    );
  });

  // workspace-fixups item 3a — single line at >=md, wraps (not overflows) below md.
  it("the info line has md:whitespace-nowrap and NOT max-w-md", () => {
    render(
      <CapabilityMatrixTab
        plants={plants}
        products={products}
        baseCapabilities={baseCapabilities}
        overrides={[]}
        onChange={vi.fn()}
      />,
    );
    const label = screen.getByTestId("text-capability-capacity-label");
    expect(label).toHaveClass("md:whitespace-nowrap");
    expect(label).not.toHaveClass("max-w-md");
  });

  // DU-2.3 — the unit moved from each readout into the product column header.
  describe("capacity readout (unit in header)", () => {
    it("the product headers carry the unit and no readout says 'Units'", () => {
      render(
        <CapabilityMatrixTab
          plants={plants}
          products={products}
          baseCapabilities={baseCapabilities}
          overrides={[]}
          onChange={vi.fn()}
          demandUnit="tons"
        />,
      );
      expect(screen.getByRole("columnheader", { name: `${products[0]!.name} (tons)` })).toBeInTheDocument();
      expect(screen.queryByText(/Units/)).toBeNull();
    });

    it("an enabled cell's capacity readout is the bare grouped number", () => {
      render(
        <CapabilityMatrixTab
          plants={plants}
          products={products}
          baseCapabilities={baseCapabilities}
          overrides={[]}
          onChange={vi.fn()}
        />,
      );
      expect(screen.getByTestId("text-capability-capacity-plant-1-product-1")).toHaveTextContent(/^210,000,000$/);
    });

    it("a disabled cell prints no capacity readout", () => {
      render(
        <CapabilityMatrixTab
          plants={plants}
          products={products}
          baseCapabilities={baseCapabilities}
          overrides={[]}
          onChange={vi.fn()}
        />,
      );
      expect(screen.queryByTestId("text-capability-capacity-plant-1-product-2")).not.toBeInTheDocument();
    });
  });

  // B5 (spec §10) — FilterMenu wired with the runtime >10 rendered-plant-row
  // rule: base matrix stays at 4 rows (hidden), added plants can push it
  // past 10 (shown).
  describe("FilterMenu (runtime >10 rendered plant rows)", () => {
    it("hides the filter menu at the base 4 plant rows", () => {
      const fourPlants = [
        { id: "plant-1", name: "Plant One", city: "A", state: "QLD", lat: 1, lng: 1 },
        { id: "plant-2", name: "Plant Two", city: "B", state: "QLD", lat: 2, lng: 2 },
        { id: "plant-3", name: "Plant Three", city: "C", state: "QLD", lat: 3, lng: 3 },
        { id: "plant-4", name: "Plant Four", city: "D", state: "QLD", lat: 4, lng: 4 },
      ];
      render(
        <CapabilityMatrixTab
          plants={fourPlants}
          products={products}
          baseCapabilities={baseCapabilities}
          overrides={[]}
          onChange={vi.fn()}
        />,
      );
      expect(screen.queryByTestId("button-filter-menu-trigger")).not.toBeInTheDocument();
    });

    it("shows the filter menu once added plants push rendered plant rows past 10", () => {
      const manyPlants = Array.from({ length: 12 }, (_, i) => ({
        id: `plant-${i + 1}`,
        name: `Plant ${i + 1}`,
        city: `City${i + 1}`,
        state: "QLD",
        lat: i,
        lng: i,
      }));
      render(
        <CapabilityMatrixTab
          plants={manyPlants}
          products={products}
          baseCapabilities={baseCapabilities}
          overrides={[]}
          onChange={vi.fn()}
        />,
      );
      expect(screen.getByTestId("button-filter-menu-trigger")).toBeInTheDocument();
      expect(screen.getByTestId("text-capability-count")).toHaveTextContent("12 plants");
    });
  });
});
