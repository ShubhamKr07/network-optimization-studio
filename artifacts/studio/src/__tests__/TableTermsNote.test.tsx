import { describe, it, expect, vi } from "vitest";
import { render as rtlRender, screen, within } from "@testing-library/react";
import { AllProviders } from "@/__tests__/helpers/renderWithExportProvider";
import { TableTermsNote } from "@/components/workspace/TableTermsNote";
import { TERMS } from "@/components/workspace/ResultCard";
import { CustomersTab } from "@/components/workspace/tabs/CustomersTab";
import { SuperTableTab } from "@/components/workspace/super/SuperTableTab";
import { SUPER_TABLE_TERMS, gridColumns, superColumns, SPECS } from "@/components/workspace/super/superTables";
import type { ColumnDef } from "@/components/data-table/types";
import type { SuperInputsLike, SuperTable } from "@/lib/superNetwork";

const render = (ui: Parameters<typeof rtlRender>[0]) => rtlRender(ui, { wrapper: AllProviders });

describe("TableTermsNote (MUX-17, D-25)", () => {
  it("renders each term with its TERMS definition and nothing else", () => {
    render(<TableTermsNote id="n" terms={["Demand by product", "Plant capability"]} />);
    const note = screen.getByRole("region", { name: "About these columns" });
    expect(note.id).toBe("n");
    expect(within(note).getAllByRole("term").map(t => t.textContent)).toEqual(["Demand by product", "Plant capability"]);
    expect(within(note).getAllByRole("definition").map(d => d.textContent)).toEqual([TERMS["Demand by product"], TERMS["Plant capability"]]);
  });
  it("throws on a term with no definition", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<TableTermsNote id="n" terms={["No such term"]} />)).toThrow(/No such term/);
    spy.mockRestore();
  });
});

const net: SuperInputsLike = {
  products: [{ id: "k1", name: "K1" }], plants: [{ id: "p1", lat: 0, lng: 0 }], warehouses: [], customers: [{ id: "c1", lat: 0, lng: 0 }],
  plantProducts: [], demand: [], distanceOverrides: [],
};
const TABLES = Object.keys(SPECS) as SuperTable[];
const columnsOf = (t: SuperTable): ColumnDef<never>[] =>
  (t === "plantProducts" || t === "demand"
    ? gridColumns({ table: t, products: [{ id: "k1", name: "K1" }], places: [], readOnly: false, edit: () => {}, editCost: () => {} })
    : superColumns(t, {}, false, () => {}, () => {})) as unknown as ColumnDef<never>[];
/** Headers that have a TERMS definition but are missing from the table's note. */
const uncovered = (t: SuperTable, terms: readonly string[]) =>
  columnsOf(t).map(c => c.header).filter((h): h is string => typeof h === "string" && h in TERMS && !terms.includes(h));

describe("Super table term coverage (D-25)", () => {
  it("walks every Super table's columns, and every defined header word is in that table's note", () => {
    expect(TABLES).toHaveLength(7);
    for (const t of TABLES) {
      expect(columnsOf(t).length, t).toBeGreaterThan(0);
      expect(uncovered(t, SUPER_TABLE_TERMS[t] ?? []), t).toEqual([]);
      for (const term of SUPER_TABLE_TERMS[t] ?? []) expect(TERMS[term], term).toBeTruthy();
    }
  });
  it("is non-vacuous: with an empty list the capability grid is uncovered", () => {
    expect(uncovered("plantProducts", [])).toContain("Cost per unit");
  });
  it("adds no ColumnDef.term to these tables", () => {
    for (const t of TABLES) for (const c of columnsOf(t)) expect((c as ColumnDef<never>).term, `${t}.${c.id}`).toBeUndefined();
  });
  it("renders the note under the table for a grid and omits it when a table has no terms", () => {
    const props = { network: net, onChange: vi.fn(), readOnly: false, options: { productIds: ["k1"], plantIds: ["p1"], customerIds: ["c1"] } };
    const { unmount } = render(<SuperTableTab {...props} table="demand" rows={[]} />);
    expect(screen.getByRole("region", { name: "About these columns" })).toHaveTextContent(TERMS["Demand by product"]);
    unmount();
    render(<SuperTableTab {...props} table="products" rows={[]} />);
    expect(screen.queryByRole("region", { name: "About these columns" })).toBeNull();
  });
});

describe("JADE per-product demand note (D-25)", () => {
  const products = [{ id: "p1", name: "Copper" }];
  const customers = [{ id: "c1", city: "Phoenix", state: "AZ", lat: 33, lng: -112, demand: 3, demands: { p1: 3 } }];
  it("shows the note in product mode only", () => {
    const { unmount } = render(<CustomersTab customers={customers} overrides={[]} onChange={vi.fn()} products={products} productOverrides={[]} onProductOverridesChange={vi.fn()} />);
    expect(screen.getByRole("region", { name: "About these columns" })).toHaveTextContent(TERMS["Demand by product"]);
    unmount();
    render(<CustomersTab customers={customers} overrides={[]} onChange={vi.fn()} />);
    expect(screen.queryByRole("region", { name: "About these columns" })).toBeNull();
  });
});
