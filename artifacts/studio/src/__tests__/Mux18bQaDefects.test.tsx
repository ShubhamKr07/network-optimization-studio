// MUX-18b — regression tests for the six MUX-18 QA defects (QA-1..QA-6).
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import { MapLegend } from "@/components/workspace/map/MapLegend";
import { CreateEntityDialog } from "@/components/workspace/map/dialogs/CreateEntityDialog";
import { NO_SEARCH_NOTE } from "@/components/workspace/map/LocationSearchField";
import { nextDisplayCode } from "@/lib/entityId";
import { UnitProvider } from "@/contexts/UnitContext";

const src = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");
afterEach(() => vi.restoreAllMocks());

describe("QA-1 legend lists every entity type with the model's own names", () => {
  it("transport-coal input: a Mine row (warehouse glyph) and a Station row", () => {
    const { getByText, container } = render(<UnitProvider><MapLegend showStatusLegend={false} modelId="transport-coal" /></UnitProvider>);
    expect(getByText("Mine")).toBeInTheDocument();
    expect(getByText("Station")).toBeInTheDocument();
    expect(container.querySelector('[data-testid="legend-mine"]')).not.toBeNull();
  });
  it("transport-coal output: Station, not Customer", () => {
    const { getByText, queryByText } = render(<UnitProvider><MapLegend variant="output" modelId="transport-coal" /></UnitProvider>);
    expect(getByText("Station")).toBeInTheDocument();
    expect(queryByText("Customer")).toBeNull();
  });
  it("gold input: the fixed mine has a legend row, hidden with the Refineries layer", () => {
    const on = render(<UnitProvider><MapLegend hasMine /></UnitProvider>);
    expect(on.getByText("Mine (fixed)")).toBeInTheDocument();
    on.unmount();
    const off = render(<UnitProvider><MapLegend hasMine showWarehouseLayer={false} /></UnitProvider>);
    expect(off.queryByText("Mine (fixed)")).toBeNull();
  });
});

describe("QA-2 result-map hint names no glyph that no longer exists", () => {
  it("NetworkMap hint has no triangle symbol or 'dot'", () => {
    const m = src("components/NetworkMap.tsx").match(/return "(Click a warehouse[^"]*)"/);
    expect(m?.[1]).toBeTruthy();
    expect(m![1]).not.toMatch(/▲|dot/);
  });
});

describe("QA-4 the non-US note quotes the button exactly", () => {
  it("says 'Pick on Map'", () => {
    expect(NO_SEARCH_NOTE).toContain("Use Pick on Map,");
    expect(src("components/workspace/map/dialogs/CreateEntityDialog.tsx")).toContain("Pick on Map\n");
  });
});

describe("QA-5 no double-dash display code before a location is set", () => {
  it("nextDisplayCode with blank city and state is WH-01", () => {
    expect(nextDisplayCode("wh", "", "", [])).toBe("WH-01");
  });
  it("the new-warehouse dialog shows no 'WH--'", () => {
    render(<CreateEntityDialog kind="wh" existingCodes={[]} medianDemand={5000} onSubmit={() => {}} onCancel={() => {}} onPickOnMap={() => {}} />);
    expect(screen.getByTestId("create-entity-display-code").textContent).not.toContain("--");
  });
});

describe("QA-6 per-product demand list has keyed children", () => {
  it("renders without a React key warning", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <CreateEntityDialog source="table" entityKind="customer" existingCodes={[]} products={[{ id: "p1", name: "Hats" }, { id: "p2", name: "Shoes" }]} onCreate={() => {}} onCancel={() => {}} />,
    );
    expect(screen.getByTestId("create-entity-demand-p1")).toBeInTheDocument();
    expect(err.mock.calls.flat().join(" ")).not.toMatch(/unique "key"/);
  });
});
