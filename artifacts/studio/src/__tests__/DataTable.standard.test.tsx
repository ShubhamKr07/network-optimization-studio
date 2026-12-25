import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { DataTable } from "@/components/data-table/DataTable";
import { useCellLabel } from "@/components/data-table/cellLabel";
import type { ColumnDef } from "@/components/data-table/types";

type R = { id: string; city: string; lat: number; flow: number };
const rows: R[] = Array.from({ length: 120 }, (_, i) => ({ id: `c-${i}`, city: i === 7 ? "Phoenix" : `City ${i}`, lat: 30 + i / 10, flow: 1000 * i }));
const cols: ColumnDef<R>[] = [
  { id: "city", header: "Customer", kind: "text", cell: r => r.city, value: r => r.city },
  { id: "lat", header: "Latitude", kind: "text", optional: true, cell: r => r.lat.toFixed(4), value: r => r.lat },
  { id: "flow", header: "Flow", unit: "units", kind: "quantity", cell: r => r.flow.toLocaleString("en-US"), value: r => r.flow },
];

describe("DataTable standard (spec §4.1–4.3)", () => {
  it("right-aligns numeric kinds and renders the unit in the header", () => {
    render(<DataTable rows={rows} rowKey={r => r.id} columns={cols} countNoun="customers" testIds={{ table: "t" }} />);
    const th = screen.getByRole("columnheader", { name: /Flow/ });
    expect(th.textContent).toContain("(units)");
    expect(th.className).toContain("text-right");
    const firstFlowCell = within(screen.getByTestId("t")).getAllByRole("cell")[1];
    expect(firstFlowCell.className).toContain("text-right");
    expect(firstFlowCell.className).toContain("tabular-nums");
  });
  it("F28: the search field's placeholder uses the muted-foreground token", () => {
    render(<DataTable rows={rows} rowKey={r => r.id} columns={cols} countNoun="customers" />);
    expect(screen.getByRole("searchbox", { name: /Search/ }).className).toContain("placeholder:text-muted-foreground");
  });
  it("F1: an editNumber cell pushes its input to the cell's right edge, under the right-aligned header", () => {
    const editCols: ColumnDef<R>[] = [
      { id: "city", header: "Customer", kind: "text", cell: r => r.city, value: r => r.city },
      { id: "demand", header: "Demand", kind: "editNumber", cell: r => <input aria-label="x" defaultValue={r.flow} />, value: r => r.flow },
    ];
    render(<DataTable rows={rows.slice(0, 3)} rowKey={r => r.id} columns={editCols} countNoun="rows" testIds={{ table: "t" }} />);
    const cell = within(screen.getByTestId("t")).getAllByRole("cell")[1];
    expect(screen.getByRole("columnheader", { name: /Demand/ }).className).toContain("text-right");
    expect(cell.className).toContain("[&_input]:ml-auto");
  });
  it("F27: cells see '<column> for <first column value>' as their accessible-name context", () => {
    const Probe = () => <span data-testid="probe">{useCellLabel()}</span>;
    const probeCols: ColumnDef<R>[] = [
      { id: "city", header: "Customer", kind: "text", cell: r => r.city, value: r => r.city },
      { id: "flow", header: "Flow", kind: "quantity", cell: () => <Probe />, value: r => r.flow },
    ];
    render(<DataTable rows={rows.slice(0, 1)} rowKey={r => r.id} columns={probeCols} countNoun="rows" />);
    expect(screen.getByTestId("probe")).toHaveTextContent("Flow for City 0");
  });
  it("hides optional columns until switched on", () => {
    render(<DataTable rows={rows} rowKey={r => r.id} columns={cols} countNoun="customers" tableId="test" />);
    expect(screen.queryByRole("columnheader", { name: /Latitude/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Columns/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Latitude" }));
    expect(screen.getByRole("columnheader", { name: /Latitude/ })).toBeTruthy();
  });
  it("searches before paging, counts, and pages at 100", () => {
    render(<DataTable rows={rows} rowKey={r => r.id} columns={cols} countNoun="customers" testIds={{ count: "n" }} />);
    expect(screen.getByTestId("n").textContent).toBe("120 customers");
    expect(screen.getByText(/Showing 1–100 of 120/)).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search customers" }), { target: { value: "phoenix" } });
    expect(screen.getByTestId("n").textContent).toBe("1 of 120 customers");
    expect(screen.queryByText(/Showing 1–100/)).toBeNull();
  });
  it("offers Clear search when nothing matches", () => {
    render(<DataTable rows={rows} rowKey={r => r.id} columns={cols} countNoun="customers" />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getAllByRole("row").length).toBeGreaterThan(2);
  });
  it("MPR-2: the actions kind right-aligns, and every numeric kind derives a range filter (no select)", async () => {
    const withActions: ColumnDef<R>[] = [
      ...cols,
      { id: "act", header: "", kind: "actions", sortable: false, filter: false, cell: () => "x", value: () => null },
    ];
    render(<DataTable rows={rows} rowKey={r => r.id} columns={withActions} countNoun="customers" testIds={{ table: "t" }} />);
    expect(screen.getAllByRole("columnheader").at(-1)!.className).toContain("text-right");
    fireEvent.click(screen.getByTestId("button-filter-menu-trigger"));
    expect(screen.getByTestId("input-filter-flow-min")).toBeTruthy(); // quantity -> range
  });
});
