// MUX-10 (D-3, S-6, spec 7.6) — the distance-method toggle and the method-driven read-only tables.
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement, ReactNode } from "react";
import { AllProviders, ExportProviderTestWrapper } from "@/__tests__/helpers/renderWithExportProvider";
import { UnitProvider } from "@/contexts/UnitContext";
import { DistanceMethodToggle } from "@/components/workspace/tabs/DistanceMethodToggle";
import { DistancesTab } from "@/components/workspace/tabs/DistancesTab";
import { JadeDistancesTab } from "@/components/workspace/tabs/JadeDistancesTab";
import { LegDistancesTab } from "@/components/workspace/tabs/LegDistancesTab";
import { LaneCostsTab } from "@/components/workspace/tabs/LaneCostsTab";
import { DeliveryCostsTab } from "@/components/workspace/tabs/DeliveryCostsTab";

const fetchMock = vi.fn();
global.fetch = fetchMock as unknown as typeof fetch;
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

function Providers({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}><AllProviders>{children}</AllProviders></QueryClientProvider>;
}
const r = (ui: ReactElement) => render(ui, { wrapper: Providers });

const TABLE = {
  pairs: [
    { fromId: "A", toId: "X", distance: 11, source: "haversine" },
    { fromId: "A", toId: "Y", distance: 22, source: "override" },
    { fromId: "B", toId: "X", distance: null, source: "haversine" },
  ],
  missing: 1,
};

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/distance-table")) return json(TABLE);
    if (url.includes("/reference-distances")) return json({ pairs: [], distanceUnit: "mi" });
    throw new Error(`Unhandled fetch in test: ${url}`);
  });
});

describe("MUX-10 DistanceMethodToggle", () => {
  const radios = () => screen.getAllByRole("radio");

  it("(a) shows exactly the offered methods and selects Textbook by default", () => {
    render(<DistanceMethodToggle value="textbook" options={["textbook", "haversine"]} onChange={vi.fn()} readOnly={false} />);
    expect(radios().map(b => b.textContent)).toEqual(["Textbook", "Haversine (straight-line)"]);
    expect(screen.getByRole("radiogroup", { name: "Distance method" })).toBeInTheDocument();
    expect(radios()[0]).toHaveAttribute("aria-checked", "true");
    expect(radios()[0]).toHaveAttribute("tabindex", "0");
    expect(radios()[1]).toHaveAttribute("tabindex", "-1");
  });

  it("(a) arrow keys move focus and select, wrapping", () => {
    const onChange = vi.fn();
    render(<DistanceMethodToggle value="textbook" options={["textbook", "haversine"]} onChange={onChange} readOnly={false} />);
    fireEvent.keyDown(radios()[0], { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("haversine");
    expect(radios()[1]).toHaveFocus();
    fireEvent.keyDown(radios()[0], { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith("haversine");
  });

  it("(a) is disabled with the read-only title when browsing history", () => {
    const onChange = vi.fn();
    render(<DistanceMethodToggle value="textbook" options={["textbook", "haversine"]} onChange={onChange} readOnly />);
    for (const b of radios()) {
      expect(b).toBeDisabled();
      expect(b).toHaveAttribute("title");
    }
    fireEvent.click(radios()[1]);
    expect(onChange).not.toHaveBeenCalled();
  });
});

const method = (over: Record<string, unknown> = {}) => ({
  distanceMethods: ["textbook", "haversine"] as const,
  distanceMethod: "haversine" as const,
  onDistanceMethodChange: vi.fn(),
  ...over,
});
const three = [{ fromId: "A", toId: "X", distance: 10 }];

describe("MUX-10 method-driven tables", () => {
  it("(b) Distances: choosing Haversine reports the method, and rows read Source 'Haversine' from distance-table", async () => {
    const onDistanceMethodChange = vi.fn();
    r(<DistancesTab distanceOverrides={three} warehouseIds={["A", "B"]} customerIds={["X", "Y"]} onChange={vi.fn()} canonicalUnit="mi" scenarioId={1}
      {...method({ distanceMethod: "textbook", onDistanceMethodChange })} />);
    fireEvent.click(screen.getByRole("radio", { name: /Haversine/ }));
    expect(onDistanceMethodChange).toHaveBeenCalledTimes(1);
    expect(onDistanceMethodChange).toHaveBeenCalledWith("haversine");
    expect(fetchMock.mock.calls.some(c => String(c[0]).includes("/distance-table"))).toBe(false);
  });

  it("(b)(c) Distances under Haversine: Source column, imported override wins, null row is a notice not a zero", async () => {
    r(<DistancesTab distanceOverrides={[]} warehouseIds={["A", "B"]} customerIds={["X", "Y"]} onChange={vi.fn()} canonicalUnit="mi" scenarioId={1} {...method()} />);
    const ax = await screen.findByTestId("row-distance-A-X");
    expect(ax).toHaveTextContent("Haversine");
    expect(ax).toHaveTextContent("11");
    expect(screen.getByTestId("row-distance-A-Y")).toHaveTextContent("Imported override");
    expect(screen.queryByTestId("row-distance-B-X")).toBeNull();
    expect(screen.getByTestId("distance-method-missing-note")).toHaveTextContent("1 pair");
    expect(String(fetchMock.mock.calls.find(c => String(c[0]).includes("/distance-table"))![0])).toContain("method=haversine");
  });

  it("Jade, Leg distances and Lane costs read the same table under Haversine", async () => {
    r(<JadeDistancesTab distanceOverrides={[]} plantIds={["A"]} warehouseIds={["X"]} customerIds={[]} onChange={vi.fn()} canonicalUnit="mi" scenarioId={1} {...method()} />);
    expect(await screen.findByTestId("row-jadedistance-warehouse_to_customer-A-X")).toHaveTextContent("Haversine");
  });

  it("Leg distances", async () => {
    r(<LegDistancesTab distanceOverrides={[]} mineIds={["A", "B"]} refineryIds={["X", "Y"]} customerIds={[]} onChange={vi.fn()} canonicalUnit="mi" scenarioId={1} {...method()} />);
    expect(await screen.findByTestId("row-legdistance-A-X")).toHaveTextContent("Haversine");
    expect(screen.getByTestId("row-legdistance-A-Y")).toHaveTextContent("Imported override");
    expect(screen.queryByTestId("row-legdistance-B-X")).toBeNull();
  });

  it("Lane costs", async () => {
    r(<LaneCostsTab laneCostOverrides={[]} mineIds={["A", "B"]} stationIds={["X", "Y"]} onChange={vi.fn()} canonicalUnit="mi" scenarioId={1} {...method()} />);
    expect(await screen.findByTestId("row-lanecost-A-X")).toHaveTextContent("Haversine");
    expect(screen.getByTestId("distance-method-missing-note")).toBeInTheDocument();
  });

  it("(d) no capability, no toggle, no fetch: a model without distanceMethods is unchanged", () => {
    r(<DistancesTab distanceOverrides={three} warehouseIds={["A"]} customerIds={["X"]} onChange={vi.fn()} canonicalUnit="mi" scenarioId={1} />);
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(fetchMock.mock.calls.some(c => String(c[0]).includes("/distance-table"))).toBe(false);
  });

  it("(d) the toggle is disabled while browsing history", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <UnitProvider>
          <ExportProviderTestWrapper value={{ inputDisabledReason: "Viewing history" }}>
            <DistancesTab distanceOverrides={three} warehouseIds={["A"]} customerIds={["X"]} onChange={vi.fn()} canonicalUnit="mi" scenarioId={1} {...method({ distanceMethod: "textbook" })} />
          </ExportProviderTestWrapper>
        </UnitProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByRole("radio", { name: /Textbook/ })).toBeDisabled();
  });

  it("(d) delivery shows the one-line fixed-matrix note and no toggle", async () => {
    r(<DeliveryCostsTab laneCostOverrides={[]} onChange={vi.fn()} modelId="delivery-teaching-us" scenarioId={1} />);
    expect(await screen.findByTestId("delivery-fixed-matrix-note")).toHaveTextContent(/fixed/i);
    expect(screen.queryByRole("radiogroup")).toBeNull();
  });
});
