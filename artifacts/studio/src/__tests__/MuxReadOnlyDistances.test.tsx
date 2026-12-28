// MUX-8 (D-5, D-19, D-23) — distance tables are read-only; "Clear Overrides" in the Import menu is the only way a saved override goes away.
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement, ReactNode } from "react";
import { AllProviders } from "@/__tests__/helpers/renderWithExportProvider";
import { DistancesTab } from "@/components/workspace/tabs/DistancesTab";
import { JadeDistancesTab } from "@/components/workspace/tabs/JadeDistancesTab";
import { LegDistancesTab } from "@/components/workspace/tabs/LegDistancesTab";
import { LaneCostsTab } from "@/components/workspace/tabs/LaneCostsTab";
import { SuperTableTab } from "@/components/workspace/super/SuperTableTab";
import { SuperDataMenu } from "@/components/workspace/super/SuperDataMenu";

function Providers({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}><AllProviders>{children}</AllProviders></QueryClientProvider>;
}
const r = (ui: ReactElement) => render(ui, { wrapper: Providers });
beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });

const three = [
  { fromId: "A", toId: "X", distance: 10 },
  { fromId: "A", toId: "Y", distance: 20 },
  { fromId: "B", toId: "X", distance: 30 },
];
const jade = three.map(o => ({ ...o, leg: "plant_to_warehouse" as const }));
const lane = three.map(o => ({ fromId: o.fromId, toId: o.toId, cost: o.distance }));

// One row per distance table: how to render it with `n` saved overrides, which menu testid it uses, and the confirm noun.
const TABLES: Array<{ name: string; menu: string; noun: string; mount: (n: number, onChange: (v: unknown[]) => void, readOnly?: boolean) => ReactElement }> = [
  { name: "Distances", menu: "distances", noun: "distance override",
    mount: (n, onChange) => <DistancesTab distanceOverrides={three.slice(0, n)} warehouseIds={["A", "B"]} customerIds={["X", "Y"]} onChange={onChange} canonicalUnit="mi" scenarioId={1} /> },
  { name: "Jade distances", menu: "legdistances", noun: "distance override",
    mount: (n, onChange) => <JadeDistancesTab distanceOverrides={jade.slice(0, n)} plantIds={["A", "B"]} warehouseIds={["X", "Y"]} customerIds={[]} onChange={onChange} canonicalUnit="mi" scenarioId={1} /> },
  { name: "Leg distances", menu: "legdistances", noun: "distance override",
    mount: (n, onChange) => <LegDistancesTab distanceOverrides={three.slice(0, n)} mineIds={["A", "B"]} refineryIds={["X", "Y"]} customerIds={[]} onChange={onChange} canonicalUnit="mi" scenarioId={1} /> },
  { name: "Lane costs", menu: "lanecosts", noun: "lane cost override",
    mount: (n, onChange) => <LaneCostsTab laneCostOverrides={lane.slice(0, n)} mineIds={["A", "B"]} stationIds={["X", "Y"]} onChange={onChange} canonicalUnit="mi" scenarioId={1} /> },
];

describe.each(TABLES)("MUX-8 Clear Overrides — $name", ({ menu, noun, mount }) => {
  const open = () => { fireEvent.click(screen.getByTestId(`button-import-${menu}`)); return screen.getByTestId(`button-clear-overrides-${menu}`); };

  it("is disabled with the reason 'No overrides to clear' when there are none", () => {
    r(mount(0, vi.fn()));
    const item = open();
    expect(item).toBeDisabled();
    expect(item).toHaveAttribute("title", "No overrides to clear");
  });

  it("confirms with the count, Cancel changes nothing, Confirm writes the empty list once", () => {
    const onChange = vi.fn();
    r(mount(3, onChange));
    fireEvent.click(open());
    expect(screen.getByTestId("clear-overrides-count")).toHaveTextContent(`Clear 3 ${noun}s from this scenario?`);
    fireEvent.click(screen.getByTestId("clear-overrides-cancel"));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId("clear-overrides-confirm")).toBeNull();
    fireEvent.click(open());
    fireEvent.click(screen.getByTestId("clear-overrides-confirm-button"));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it("a single saved override is worded in the singular", () => {
    r(mount(1, vi.fn()));
    fireEvent.click(open());
    expect(screen.getByTestId("clear-overrides-count")).toHaveTextContent(`Clear 1 ${noun} from this scenario?`);
  });
});

describe("MUX-8 Super distance table", () => {
  const NET = { products: [], plants: [], warehouses: [], customers: [], plantProducts: [], demand: [], distanceOverrides: [] } as never;
  const ov = [{ fromId: "p1", toId: "w1", miles: 3 }, { fromId: "p1", toId: "w2", miles: 4 }];
  const mount = (rows: unknown[], onChange = vi.fn(), readOnly = false) =>
    render(<SuperTableTab network={NET} table="distanceOverrides" rows={rows as never} onChange={onChange} readOnly={readOnly} />);

  it("has no Add control (import only) but its Data menu still offers Import", () => {
    mount(ov);
    expect(screen.queryByTestId("super-distanceOverrides-add")).toBeNull();
    fireEvent.click(screen.getByTestId("super-data-menu"));
    expect(screen.getByTestId("super-distanceOverrides-upload-csv")).toBeInTheDocument();
  });

  it("D-23: saved override rows are read-only text with Source 'Imported override' — no editor, select or delete", () => {
    mount(ov);
    const row = screen.getAllByTestId(/^super-row-distanceOverrides-/)[0];
    expect(row).toHaveTextContent("p1");
    expect(row).toHaveTextContent("Imported override");
    expect(row.querySelectorAll("input, select, button")).toHaveLength(0);
    expect(screen.queryAllByTestId(/^super-distanceOverrides-.*-(delete|miles)$/)).toHaveLength(0);
  });

  it("Clear Overrides: disabled with none, counted confirm, Confirm writes [] once, Cancel writes nothing", () => {
    const { unmount } = mount([]);
    fireEvent.click(screen.getByTestId("super-data-menu"));
    expect(screen.getByTestId("super-distanceOverrides-clear-overrides")).toBeDisabled();
    unmount();
    const onChange = vi.fn();
    mount(ov, onChange);
    fireEvent.click(screen.getByTestId("super-data-menu"));
    fireEvent.click(screen.getByTestId("super-distanceOverrides-clear-overrides"));
    expect(screen.getByTestId("clear-overrides-count")).toHaveTextContent("Clear 2 distance overrides from this scenario?");
    fireEvent.click(screen.getByTestId("clear-overrides-cancel"));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("super-data-menu"));
    fireEvent.click(screen.getByTestId("super-distanceOverrides-clear-overrides"));
    fireEvent.click(screen.getByTestId("clear-overrides-confirm-button"));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it("read-only history disables Clear Overrides", () => {
    mount(ov, vi.fn(), true);
    fireEvent.click(screen.getByTestId("super-data-menu"));
    expect(screen.getByTestId("super-distanceOverrides-clear-overrides")).toBeDisabled();
  });

  it("the other Super tables have no Clear Overrides item", () => {
    render(<SuperTableTab network={NET} table="products" rows={[]} onChange={vi.fn()} readOnly={false} />);
    fireEvent.click(screen.getByTestId("super-data-menu"));
    expect(screen.queryByTestId("super-products-clear-overrides")).toBeNull();
  });
});

describe("MUX-8 saved overrides are kept and shown", () => {
  it("a saved override shows Source 'Imported override'; an estimated one 'Estimated'; no inputs anywhere", () => {
    r(<DistancesTab distanceOverrides={[three[0], { ...three[1], estimated: true }]} warehouseIds={["A"]} customerIds={["X", "Y"]} onChange={vi.fn()} canonicalUnit="mi" scenarioId={1} />);
    expect(screen.getByTestId("row-distance-A-X")).toHaveTextContent("Imported override");
    expect(screen.getByTestId("row-distance-A-Y")).toHaveTextContent("Estimated");
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
  });
});
