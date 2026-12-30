// ROAD-4 (c) — the D-18 form: only unroutable pairs, display unit in / canonical miles out, per-model override shapes.
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement, ReactNode } from "react";
import { AllProviders, ExportProviderTestWrapper } from "@/__tests__/helpers/renderWithExportProvider";
import { UnroutablePairsForm } from "@/components/workspace/tabs/UnroutablePairsForm";
import { DistancesTab } from "@/components/workspace/tabs/DistancesTab";
import { JadeDistancesTab } from "@/components/workspace/tabs/JadeDistancesTab";
import { LegDistancesTab } from "@/components/workspace/tabs/LegDistancesTab";
import { LaneCostsTab } from "@/components/workspace/tabs/LaneCostsTab";
import { SuperDistancesTab } from "@/components/workspace/super/SuperDistancesTab";
import { UnitProvider, useDisplayUnit } from "@/contexts/UnitContext";

const fetchMock = vi.fn();
global.fetch = fetchMock as unknown as typeof fetch;
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const UNROUTABLE_A_X = [{ fromId: "A", toId: "X" }];

function Providers({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}><AllProviders>{children}</AllProviders></QueryClientProvider>;
}
const r = (ui: ReactElement) => render(ui, { wrapper: Providers });
const labelOf = (id: string) => ({ name: `City ${id}`, id });

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  fetchMock.mockReset();
  localStorage.clear();
});

const roadTable = (unroutable: Array<{ fromId: string; toId: string; leg?: string }>) => ({
  pairs: [
    { fromId: "A", toId: "Y", distance: 33, source: "road" },
    { fromId: "A", toId: "X", distance: null, source: "road" },
  ],
  missing: 0,
  unroutable,
});
function serve(unroutable: Array<{ fromId: string; toId: string; leg?: string }>) {
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/distance-table")) return json(roadTable(unroutable));
    if (url.includes("/reference-distances")) return json({ pairs: [], distanceUnit: "mi" });
    throw new Error(`Unhandled fetch in test: ${url}`);
  });
}

describe("UnroutablePairsForm", () => {
  it("lists only the given pairs, one labelled input each, name plus quiet id", () => {
    r(<UnroutablePairsForm pairs={[{ fromId: "A", toId: "X" }, { fromId: "B", toId: "Y" }]} labelOf={labelOf} onSaveOverrides={vi.fn()} readOnly={false} />);
    expect(screen.getAllByRole("textbox")).toHaveLength(2);
    expect(screen.getByRole("textbox", { name: "Distance from City A to City X (mi)" })).toBeInTheDocument();
    expect(within(screen.getByTestId("unroutable-row-A-X")).getByText("A")).toBeInTheDocument();
  });

  it.each([["", "empty"], ["0", "zero"], ["-3", "negative"], ["abc", "non-numeric"]])("%s (%s) shows a message and keeps Save disabled", (value) => {
    r(<UnroutablePairsForm pairs={UNROUTABLE_A_X} labelOf={labelOf} onSaveOverrides={vi.fn()} readOnly={false} />);
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "5" } });
    fireEvent.change(input, { target: { value } });
    expect(screen.getByTestId("unroutable-error-A-X")).toBeInTheDocument();
    expect(screen.getByTestId("unroutable-save")).toBeDisabled();
  });

  it("Save calls onSaveOverrides ONCE with every row, canonical miles, leg only when the pair has one; saved pairs disappear", () => {
    const onSave = vi.fn();
    r(<UnroutablePairsForm pairs={[{ fromId: "A", toId: "X", leg: "plant_to_warehouse" }, { fromId: "B", toId: "Y" }]} labelOf={labelOf} onSaveOverrides={onSave} readOnly={false} />);
    fireEvent.change(screen.getByTestId("unroutable-input-A-X"), { target: { value: "120.5" } });
    expect(screen.getByTestId("unroutable-save")).toBeDisabled();           // one row still empty
    fireEvent.change(screen.getByTestId("unroutable-input-B-Y"), { target: { value: "40" } });
    fireEvent.click(screen.getByTestId("unroutable-save"));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith([
      { fromId: "A", toId: "X", value: 120.5, leg: "plant_to_warehouse" },
      { fromId: "B", toId: "Y", value: 40 },
    ]);
    expect(screen.queryByTestId("unroutable-pairs-form")).toBeNull();
  });

  it("a km display value is saved as canonical miles (UnitApi.fromDisplay)", () => {
    function PickKm() { const u = useDisplayUnit(); return <button onClick={() => u.setPref("km")}>km</button>; }
    const onSave = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <UnitProvider>
          <PickKm />
          <UnroutablePairsForm pairs={UNROUTABLE_A_X} labelOf={labelOf} onSaveOverrides={onSave} readOnly={false} />
        </UnitProvider>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByText("km"));
    expect(screen.getByRole("textbox", { name: "Distance from City A to City X (km)" })).toBeInTheDocument();
    expect(screen.getByTestId("unroutable-headings")).toHaveTextContent("FromToDistance (km)");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "160.9344" } });
    fireEvent.click(screen.getByTestId("unroutable-save"));
    expect(onSave.mock.calls[0][0][0].value).toBeCloseTo(100, 6);
  });

  it("is disabled in history view", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <UnitProvider>
          <UnroutablePairsForm pairs={UNROUTABLE_A_X} labelOf={labelOf} onSaveOverrides={vi.fn()} readOnly />
        </UnitProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByRole("textbox")).toBeDisabled();
    expect(screen.getByTestId("unroutable-save")).toBeDisabled();
  });
});

describe("per-model override shapes (RS-10) and a read-only grid", () => {
  async function enter(value: string) {
    fireEvent.change(await screen.findByTestId("unroutable-input-A-X"), { target: { value } });
    fireEvent.click(screen.getByTestId("unroutable-save"));
  }
  const road = { distanceMethods: ["textbook", "haversine"] as const, supportsRoadDistances: true, distanceMethod: "road" as const, onDistanceMethodChange: vi.fn() };

  it("matrix models write flat {fromId,toId,distance}, replacing an estimated row for the same pair; the grid has no inputs", async () => {
    serve(UNROUTABLE_A_X);
    const onChange = vi.fn();
    r(<DistancesTab distanceOverrides={[{ fromId: "A", toId: "X", distance: 9, estimated: true }, { fromId: "B", toId: "Y", distance: 7 }]}
      warehouseIds={["A", "B"]} customerIds={["X", "Y"]} onChange={onChange} canonicalUnit="mi" scenarioId={1} {...road} />);
    // The table itself is read only: the form's one box is the only textbox inside the tab.
    await screen.findByTestId("unroutable-input-A-X");
    expect(within(screen.getByTestId("distances-tab")).getAllByRole("textbox")).toHaveLength(1);
    await enter("55");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith([{ fromId: "B", toId: "Y", distance: 7 }, { fromId: "A", toId: "X", distance: 55 }]);
  });

  it("gold writes flat {fromId,toId,distance} with NO leg", async () => {
    serve(UNROUTABLE_A_X);
    const onChange = vi.fn();
    r(<LegDistancesTab distanceOverrides={[]} mineIds={["A"]} refineryIds={["X"]} customerIds={[]} onChange={onChange} canonicalUnit="mi" scenarioId={1} {...road} />);
    await enter("22");
    expect(onChange).toHaveBeenCalledWith([{ fromId: "A", toId: "X", distance: 22 }]);
  });

  it("JADE writes {leg,fromId,toId,distance}, replacing only the same triple", async () => {
    serve([{ fromId: "A", toId: "X", leg: "warehouse_to_customer" }]);
    const onChange = vi.fn();
    r(<JadeDistancesTab distanceOverrides={[
      { leg: "warehouse_to_customer", fromId: "A", toId: "X", distance: 1, estimated: true },
      { leg: "plant_to_warehouse", fromId: "A", toId: "X", distance: 2 },
    ]} plantIds={["P"]} warehouseIds={["A"]} customerIds={["X"]} onChange={onChange} canonicalUnit="mi" scenarioId={1} {...road} />);
    await enter("77");
    expect(onChange).toHaveBeenCalledWith([
      { leg: "plant_to_warehouse", fromId: "A", toId: "X", distance: 2 },
      { leg: "warehouse_to_customer", fromId: "A", toId: "X", distance: 77 },
    ]);
  });

  it("transport-coal writes laneCostOverrides {fromId,toId,cost}", async () => {
    serve(UNROUTABLE_A_X);
    const onChange = vi.fn();
    r(<LaneCostsTab laneCostOverrides={[]} mineIds={["A"]} stationIds={["X"]} onChange={onChange} canonicalUnit="mi" scenarioId={1} {...road} />);
    await enter("31");
    expect(onChange).toHaveBeenCalledWith([{ fromId: "A", toId: "X", cost: 31 }]);
  });

  it("Super writes distanceOverrides {fromId,toId,miles} from its own tab", () => {
    const onChange = vi.fn();
    r(<SuperDistancesTab distanceMethod="road" onFetchRoad={vi.fn()} circuityFactor={1.17} overrides={[{ fromId: "A", toId: "X", miles: 1 }, { fromId: "B", toId: "Y", miles: 2 }]}
      onChange={onChange} readOnly={false} network={{} as never} unroutable={UNROUTABLE_A_X} labels={{ A: "Plant A", X: "Cust X" }} />);
    fireEvent.change(screen.getByTestId("unroutable-input-A-X"), { target: { value: "88" } });
    fireEvent.click(screen.getByTestId("unroutable-save"));
    expect(onChange).toHaveBeenCalledWith({ distanceOverrides: [{ fromId: "B", toId: "Y", miles: 2 }, { fromId: "A", toId: "X", miles: 88 }] });
  });

  it("the form is disabled while browsing history", async () => {
    serve(UNROUTABLE_A_X);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <UnitProvider>
          <ExportProviderTestWrapper value={{ inputDisabledReason: "Viewing history" }}>
            <DistancesTab distanceOverrides={[]} warehouseIds={["A"]} customerIds={["X"]} onChange={vi.fn()} canonicalUnit="mi" scenarioId={1} {...road} />
          </ExportProviderTestWrapper>
        </UnitProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByTestId("unroutable-input-A-X")).toBeDisabled();
  });
});
