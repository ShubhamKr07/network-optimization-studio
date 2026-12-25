import { describe, it, expect, vi, afterEach } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as XLSX from "xlsx";
import { SuperTableTab } from "@/components/workspace/super/SuperTableTab";
import { SuperDistancesTab } from "@/components/workspace/super/SuperDistancesTab";
import type { SuperInputsLike } from "@/lib/superNetwork";

const options = { productIds: ["k1", "k2"], plantIds: ["p1"], customerIds: ["c1"] };
const rows = [
  { plantId: "p1", productId: "k1", capacity: 5, costPerUnit: 1 },
  { plantId: "p1", productId: "k2", capacity: 7, costPerUnit: 2 },
];

const net = (over: Partial<SuperInputsLike> = {}): SuperInputsLike => ({
  products: [], plants: [], warehouses: [], customers: [], plantProducts: [], demand: [], distanceOverrides: [], ...over,
});
const NET = net({
  products: [{ id: "k1", name: "K1" }, { id: "k2", name: "K2" }],
  plants: [{ id: "p1", lat: 0, lng: 0 }], customers: [{ id: "c1", lat: 0, lng: 0 }],
});

describe("SuperTableTab", () => {
  it("MPR-2 (spec §4.4): plant capability is a grid — one row per plant, one column per product, plus cost and Total", () => {
    render(<SuperTableTab network={NET} table="plantProducts" rows={rows} onChange={vi.fn()} readOnly={false} options={options} />);
    expect(screen.getAllByRole("columnheader").map(h => h.textContent)).toEqual(["Plant", "K1 (units)", "K2 (units)", "Cost per unit ($)", "Total (units)"]);
    expect(screen.getAllByTestId(/^super-row-plantProducts-/)).toHaveLength(1); // one plant
    expect(screen.getByTestId("super-capability-p1-k1")).toHaveValue("5");
    expect(screen.getByTestId("super-capability-p1-k2")).toHaveValue("7");
    expect(screen.getByTestId("super-row-plantProducts-p1")).toHaveTextContent("12"); // Total
  });
  it("F15: grid number inputs show grouped values, not raw digits", () => {
    const big = [{ plantId: "p1", productId: "k1", capacity: 1234567, costPerUnit: 1 }];
    render(<SuperTableTab network={NET} table="plantProducts" rows={big} onChange={vi.fn()} readOnly={false} options={options} />);
    expect(screen.getByTestId("super-capability-p1-k1")).toHaveValue("1,234,567");
  });
  it("F27: every grid and table control has an accessible name '<column> for <row>'", () => {
    const { unmount } = render(<SuperTableTab network={NET} table="plantProducts" rows={rows} onChange={vi.fn()} readOnly={false} options={options} />);
    expect(screen.getByTestId("super-capability-p1-k1")).toHaveAttribute("aria-label", expect.stringMatching(/^K1 for .*p1/));
    expect(screen.getByTestId("super-capability-p1-cost")).toHaveAttribute("aria-label", expect.stringMatching(/^Cost per unit for .*p1/));
    unmount();
    // the long-row table (distance overrides): select + number cells
    render(<SuperTableTab network={NET} table="distanceOverrides" rows={[{ fromId: "p1", toId: "k3", miles: 5 }]} onChange={vi.fn()} readOnly={false} options={{ ...options, fromIds: ["p1"], toIds: ["k3"] }} />);
    const inputs = [...screen.queryAllByRole("combobox"), ...screen.queryAllByRole("textbox"), ...screen.queryAllByRole("spinbutton")];
    expect(inputs.length).toBeGreaterThan(0);
    for (const el of inputs) expect(el, el.outerHTML).toHaveAttribute("aria-label");
  });
  it("editing a capacity cell writes the matching long row, in place", () => {
    const onChange = vi.fn();
    render(<SuperTableTab network={NET} table="plantProducts" rows={rows} onChange={onChange} readOnly={false} options={options} />);
    fireEvent.change(screen.getByTestId("super-capability-p1-k1"), { target: { value: "9" } });
    expect(onChange).toHaveBeenCalledWith([{ ...rows[0], capacity: 9 }, rows[1]]);
  });
  it("editing a product with no stored row creates it; the cost cell writes to all of the plant's rows", () => {
    const onChange = vi.fn();
    const { rerender } = render(<SuperTableTab network={NET} table="plantProducts" rows={[rows[0]]} onChange={onChange} readOnly={false} options={options} />);
    fireEvent.change(screen.getByTestId("super-capability-p1-k2"), { target: { value: "4" } });
    expect(onChange).toHaveBeenLastCalledWith([rows[0], { plantId: "p1", productId: "k2", capacity: 4, costPerUnit: 1 }]);
    rerender(<SuperTableTab network={NET} table="plantProducts" rows={rows} onChange={onChange} readOnly={false} options={options} />);
    fireEvent.change(screen.getByTestId("super-capability-p1-cost"), { target: { value: "3" } });
    expect(onChange).toHaveBeenLastCalledWith([{ ...rows[0], costPerUnit: 3 }, { ...rows[1], costPerUnit: 3 }]);
  });
  it("demand is a grid over customers; an edit creates the long row and read-only disables the cells", () => {
    const net2 = net({ products: NET.products, customers: [{ id: "c1", city: "Reno", state: "NV", lat: 0, lng: 0 }] });
    const onChange = vi.fn();
    const { rerender } = render(<SuperTableTab network={net2} table="demand" rows={[]} onChange={onChange} readOnly={false} options={options} />);
    expect(screen.getByText("Reno, NV")).toBeInTheDocument(); // place cell
    fireEvent.change(screen.getByTestId("super-demand-c1-k2"), { target: { value: "25" } });
    expect(onChange).toHaveBeenCalledWith([{ customerId: "c1", productId: "k2", demand: 25 }]);
    rerender(<SuperTableTab network={net2} table="demand" rows={[]} onChange={onChange} readOnly options={options} />);
    expect(screen.getByTestId("super-demand-c1-k2")).toBeDisabled();
  });
  it("composite keys are collision-free when an id contains '|'", () => {
    const onChange = vi.fn();
    const clash = [
      { fromId: "a|b", toId: "c", miles: 1 },
      { fromId: "a", toId: "b|c", miles: 2 },
    ];
    render(<SuperTableTab network={NET} table="distanceOverrides" rows={clash} onChange={onChange} readOnly={false} options={{ fromIds: ["a|b", "a"], toIds: ["c", "b|c"] }} />);
    fireEvent.click(screen.getByTestId('super-distanceOverrides-["a|b","c"]-delete'));
    expect(onChange).toHaveBeenCalledWith([clash[1]]);
    expect(screen.getByTestId('super-distanceOverrides-["a","b|c"]-delete')).toBeInTheDocument();
  });
  it("the Add button is tab-specific and the blank '+ Add row' is gone", () => {
    render(<SuperTableTab network={NET} table="plantProducts" rows={rows} onChange={vi.fn()} readOnly={false} options={options} />);
    expect(screen.getByTestId("super-plantProducts-add")).toHaveTextContent("Add capability");
    expect(screen.queryByText("+ Add row")).toBeNull();
  });
  it("Add appends the form's row to the draft (onChange) and closes", () => {
    const onChange = vi.fn();
    render(<SuperTableTab network={NET} table="demand" rows={[]} onChange={onChange} readOnly={false} options={options} />);
    fireEvent.click(screen.getByTestId("super-demand-add"));
    expect(screen.getByRole("dialog", { name: "Add demand" })).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("super-add-customerId"), { target: { value: "c1" } });
    fireEvent.change(screen.getByTestId("super-add-productId"), { target: { value: "k2" } });
    fireEvent.change(screen.getByTestId("super-add-demand"), { target: { value: "0" } });
    fireEvent.click(screen.getByTestId("super-add-confirm"));
    expect(onChange).toHaveBeenCalledWith([{ customerId: "c1", productId: "k2", demand: 0 }]);
    expect(screen.queryByTestId("super-add-dialog")).toBeNull();
  });
  it("an empty source disables Add with the tab's message", () => {
    render(<SuperTableTab network={net()} table="plantProducts" rows={[]} onChange={vi.fn()} readOnly={false} />);
    expect(screen.getByTestId("super-plantProducts-add")).toBeDisabled();
    expect(screen.getByTestId("super-plantProducts-add-reason")).toHaveTextContent("Add a plant and a product first.");
  });
  it("the tab's own rows (not network[table]) drive the duplicate check", () => {
    // NET.plantProducts is empty; the on-screen rows already hold p1/k1.
    render(<SuperTableTab network={NET} table="plantProducts" rows={rows} onChange={vi.fn()} readOnly={false} options={options} />);
    fireEvent.click(screen.getByTestId("super-plantProducts-add"));
    fireEvent.change(screen.getByTestId("super-add-plantId"), { target: { value: "p1" } });
    fireEvent.change(screen.getByTestId("super-add-productId"), { target: { value: "k1" } });
    expect(screen.getByTestId("super-add-form-error")).toHaveTextContent("Plant p1 already has a row for product k1.");
  });
  it("Distances tab: the override table's Add opens 'Add distance override'", () => {
    const n = net({ plants: [{ id: "p1", lat: 0, lng: 0 }], warehouses: [{ id: "w1", lat: 0, lng: 0 }] });
    render(<SuperDistancesTab network={n} onFetchRoad={() => {}} overrides={[]} plantIds={["p1"]} warehouseIds={["w1"]} customerIds={[]}
      readOnly={false} distanceMethod="haversine" circuityFactor={1.17} onChange={vi.fn()} />);
    expect(screen.getByTestId("super-distanceOverrides-add")).toHaveTextContent("Add distance override");
    fireEvent.click(screen.getByTestId("super-distanceOverrides-add"));
    expect(screen.getByRole("dialog", { name: "Add distance override" })).toBeInTheDocument();
  });
  it("QFX-6/C4: the plant-capability cost column reads 'Cost per unit'", () => {
    render(<SuperTableTab network={NET} table="plantProducts" rows={rows} onChange={vi.fn()} readOnly={false} options={options} />);
    expect(screen.getByRole("columnheader", { name: /Cost per unit/ })).toBeInTheDocument();
    expect(screen.queryByText("Cost / unit")).toBeNull();
  });
  it("delete on a composite table drops exactly that row", () => {
    const onChange = vi.fn();
    const ov = [{ fromId: "p1", toId: "w1", miles: 3 }, { fromId: "w1", toId: "c1", miles: 4 }];
    render(<SuperTableTab network={NET} table="distanceOverrides" rows={ov} onChange={onChange} readOnly={false} options={{ fromIds: ["p1", "w1"], toIds: ["w1", "c1"] }} />);
    fireEvent.click(screen.getByTestId('super-distanceOverrides-["p1","w1"]-delete'));
    expect(onChange).toHaveBeenCalledWith([ov[1]]);
  });
  it("entity delete is delegated to onDelete, and readOnly disables everything", () => {
    const onDelete = vi.fn();
    const { rerender } = render(<SuperTableTab network={NET} table="products" rows={[{ id: "k1", name: "K" }]} onChange={vi.fn()} onDelete={onDelete} readOnly={false} />);
    fireEvent.click(screen.getByTestId("super-products-k1-delete"));
    expect(onDelete).toHaveBeenCalledWith({ id: "k1", name: "K" });
    rerender(<SuperTableTab network={NET} table="products" rows={[{ id: "k1", name: "K" }]} onChange={vi.fn()} readOnly />);
    expect(screen.getByTestId("super-products-add")).toBeDisabled();
    expect(screen.getByTestId("super-products-k1-delete")).toBeDisabled();
  });
    it("QFX-4 regression: sorted descending, an edit and a delete each hit the intended underlying row", () => {
      const three = [
        { fromId: "p1", toId: "k1", miles: 5 },
        { fromId: "p1", toId: "k2", miles: 7 },
        { fromId: "p1", toId: "k3", miles: 6 },
      ];
      const spy = vi.fn();
      function Harness() {
        const [rs, setRs] = useState<Record<string, unknown>[]>(three);
        return <SuperTableTab network={NET} table="distanceOverrides" rows={rs} onChange={next => { spy(next); setRs(next); }} readOnly={false}
          options={{ fromIds: ["p1"], toIds: ["k1", "k2", "k3"] }} />;
      }
      render(<Harness />);
      const order = () => screen.getAllByTestId(/^super-row-distanceOverrides-/).map(tr => tr.getAttribute("data-testid"));
      const dist = screen.getByRole("columnheader", { name: /Distance/ });
      fireEvent.click(within(dist).getByRole("button"));
      fireEvent.click(within(dist).getByRole("button"));
      expect(dist).toHaveAttribute("aria-sort", "descending");
      expect(order()).toEqual([
        'super-row-distanceOverrides-["p1","k2"]', 'super-row-distanceOverrides-["p1","k3"]', 'super-row-distanceOverrides-["p1","k1"]',
      ]);

      // Edit the row DISPLAYED second (k3 = original index 2), not original index 1.
      fireEvent.change(screen.getByTestId('super-distanceOverrides-["p1","k3"]-miles'), { target: { value: "1" } });
      expect(spy).toHaveBeenLastCalledWith([three[0], three[1], { ...three[2], miles: 1 }]);
      // QFX-R1 — the order is frozen while editing: the edited row does not jump.
      expect(order()).toEqual([
        'super-row-distanceOverrides-["p1","k2"]', 'super-row-distanceOverrides-["p1","k3"]', 'super-row-distanceOverrides-["p1","k1"]',
      ]);

      // Delete the row DISPLAYED first (k2 = original index 1), not original index 0.
      fireEvent.click(screen.getByTestId('super-distanceOverrides-["p1","k2"]-delete'));
      expect(spy).toHaveBeenLastCalledWith([three[0], { ...three[2], miles: 1 }]);
      // A delete changes the row set, so the sort is recomputed (k1 distance 5 > k3 distance 1).
      expect(order()).toEqual(['super-row-distanceOverrides-["p1","k1"]', 'super-row-distanceOverrides-["p1","k3"]']);
    });

    it("the delete column header is not sortable", () => {
      render(<SuperTableTab network={NET} table="distanceOverrides" rows={[{ fromId: "p1", toId: "w1", miles: 3 }]} onChange={vi.fn()} readOnly={false} options={{ fromIds: ["p1"], toIds: ["w1"] }} />);
      const heads = screen.getAllByRole("columnheader");
      expect(within(heads[heads.length - 1]).queryByRole("button")).toBeNull();
      expect(heads[heads.length - 1]).not.toHaveAttribute("aria-sort");
    });
});

describe("SuperTableTab status words (MPR-2)", () => {
  it("warehouses read Candidate / Force open / Excluded; customers Active / Excluded; stored values unchanged", () => {
    const onChange = vi.fn();
    const { unmount } = render(<SuperTableTab network={NET} table="warehouses" rows={[{ id: "W1", lat: 1, lng: 2, status: "active" }]} onChange={onChange} readOnly={false} />);
    for (const word of ["Candidate", "Force open", "Excluded"]) expect(screen.getByText(word)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Force open"));
    expect(onChange).toHaveBeenCalledWith([{ id: "W1", lat: 1, lng: 2, status: "forced_open" }]);
    unmount();
    render(<SuperTableTab network={NET} table="customers" rows={[{ id: "C9", lat: 1, lng: 2, status: "active" }]} onChange={vi.fn()} readOnly={false} />);
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("Excluded")).toBeInTheDocument();
  });
});

describe("SuperDistancesTab", () => {
  it("QFX-7: location tables have no Name column or Add-form name field; products keep Name", () => {
    const onChange = vi.fn();
    const { unmount } = render(<SuperTableTab network={NET} table="plants" rows={[{ id: "PL-1", city: "Ashland", state: "KY", lat: 1, lng: 2 }]} onChange={onChange} readOnly={false} />);
    // MPR-2: city and state are plain text (edits go through the row dialog), not inputs.
    expect(screen.getByTestId("cell-super-plants-PL-1-city")).toHaveTextContent("Ashland");
    expect(screen.queryByTestId("super-plants-PL-1-city")).not.toBeInTheDocument();
    expect(screen.queryByTestId("super-plants-PL-1-name")).not.toBeInTheDocument();
    expect(screen.queryByText("Name")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("super-plants-add"));
    expect(screen.queryByTestId("super-add-name")).toBeNull();   // QFX-6: the Add form has no name either
    unmount();
    for (const table of ["warehouses", "customers"] as const) {
      const { unmount: u } = render(<SuperTableTab network={NET} table={table} rows={[{ id: "X-1", lat: 1, lng: 2, status: "active" }]} onChange={vi.fn()} readOnly={false} />);
      expect(screen.queryByTestId(`super-${table}-X-1-name`), table).not.toBeInTheDocument();
      u();
    }
    render(<SuperTableTab network={NET} table="products" rows={[{ id: "k1", name: "K" }]} onChange={vi.fn()} readOnly={false} />);
    expect(screen.getByTestId("super-products-k1-name")).toHaveValue("K");
  });
});

describe("SuperTableTab Data ▾ menu (QFX-2b, MPR-10b F10)", () => {
  it("one Data trigger replaces the Upload / Download buttons; Add stays the primary action after it", () => {
    render(<SuperTableTab network={NET} table="plantProducts" rows={pp0} onChange={vi.fn()} readOnly={false} options={options} />);
    expect(screen.queryByTestId("super-plantProducts-upload")).toBeNull();
    expect(screen.queryByTestId("super-plantProducts-download")).toBeNull();
    const data = screen.getByTestId("super-data-menu");
    const add = screen.getByTestId("super-plantProducts-add");
    expect(data.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // no network provider here: the menu carries only this table's files
    fireEvent.click(data);
    expect(screen.queryByTestId("super-toolbar-import")).toBeNull();
    expect(screen.getByTestId("super-plantProducts-download-csv")).toBeInTheDocument();
  });
});

const pp0 = [{ plantId: "p1", productId: "k1", capacity: 5, costPerUnit: 1 }];

describe("SuperTableTab per-table Upload ▾ / Download ▾ (QFX-2b)", () => {
  afterEach(() => vi.restoreAllMocks());
  const pp = [
    { plantId: "p1", productId: "k1", capacity: 5, costPerUnit: 1 },
    { plantId: "p1", productId: "k2", capacity: 7, costPerUnit: 2 },
  ];
  const upload = async (table: string, format: "csv" | "json" | "xlsx", file: File) => {
    fireEvent.click(screen.getByTestId("super-data-menu"));
    fireEvent.click(screen.getByTestId(`super-${table}-upload-${format}`));
    await userEvent.upload(screen.getByTestId(`super-upload-file-${table}`), file);
  };
  const csv = (text: string) => new File([text], "x.csv", { type: "text/csv" });

  it("Merge on plantProducts: counts, then overwrite in place + append + keep; the dialog closes", async () => {
    const onChange = vi.fn();
    render(<SuperTableTab network={NET} table="plantProducts" rows={pp} onChange={onChange} readOnly={false} options={options} />);
    await upload("plantProducts", "csv", csv("plantId,productId,capacity,costPerUnit\np1,k2,70,3\np2,k1,9,4\n"));
    expect(await screen.findByTestId("super-upload-replace-count")).toHaveTextContent("Replace: 2 rows (1 removed)");
    expect(screen.getByTestId("super-upload-merge-count")).toHaveTextContent("Merge: 1 added, 1 updated, 1 kept");
    fireEvent.click(screen.getByTestId("super-upload-merge"));
    expect(onChange).toHaveBeenCalledWith([
      pp[0],
      { plantId: "p1", productId: "k2", capacity: 70, costPerUnit: 3 },
      { plantId: "p2", productId: "k1", capacity: 9, costPerUnit: 4 },
    ]);
    expect(screen.queryByTestId("super-upload-dialog")).toBeNull();
  });

  it("Replace on plantProducts makes the table exactly the file's rows", async () => {
    const onChange = vi.fn();
    render(<SuperTableTab network={NET} table="plantProducts" rows={pp} onChange={onChange} readOnly={false} options={options} />);
    await upload("plantProducts", "csv", csv("plantId,productId,capacity,costPerUnit\np2,k1,9,4\n"));
    expect(await screen.findByTestId("super-upload-replace-count")).toHaveTextContent("Replace: 1 rows (2 removed)");
    fireEvent.click(screen.getByTestId("super-upload-replace"));
    expect(onChange).toHaveBeenCalledWith([{ plantId: "p2", productId: "k1", capacity: 9, costPerUnit: 4 }]);
  });

  it("demand merges on (customerId, productId) from a JSON file", async () => {
    const dem = [{ customerId: "c1", productId: "k1", demand: 1 }, { customerId: "c1", productId: "k2", demand: 2 }];
    const onChange = vi.fn();
    render(<SuperTableTab network={NET} table="demand" rows={dem} onChange={onChange} readOnly={false} options={options} />);
    await upload("demand", "json", new File([JSON.stringify({ demand: [{ customerId: "c1", productId: "k1", demand: 10 }] })], "d.json", { type: "application/json" }));
    expect(await screen.findByTestId("super-upload-merge-count")).toHaveTextContent("Merge: 0 added, 1 updated, 1 kept");
    fireEvent.click(screen.getByTestId("super-upload-merge"));
    expect(onChange).toHaveBeenCalledWith([{ customerId: "c1", productId: "k1", demand: 10 }, dem[1]]);
  });

  it("distanceOverrides replaces on (fromId, toId) from an XLSX file (first sheet, any name)", async () => {
    const ov = [{ fromId: "p1", toId: "w1", miles: 3 }, { fromId: "w1", toId: "c1", miles: 4 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["fromId", "toId", "miles"], ["p1", "w1", 5]]), "Anything");
    const file = new File([XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer], "o.xlsx");
    const onChange = vi.fn();
    render(<SuperTableTab network={NET} table="distanceOverrides" rows={ov} onChange={onChange} readOnly={false} options={{ fromIds: ["p1", "w1"], toIds: ["w1", "c1"] }} />);
    await upload("distanceOverrides", "xlsx", file);
    expect(await screen.findByTestId("super-upload-replace-count")).toHaveTextContent("Replace: 1 rows (1 removed)");
    expect(screen.getByTestId("super-upload-merge-count")).toHaveTextContent("Merge: 0 added, 1 updated, 1 kept");
    fireEvent.click(screen.getByTestId("super-upload-replace"));
    expect(onChange).toHaveBeenCalledWith([{ fromId: "p1", toId: "w1", miles: 5 }]);
  });

  it("Cancel leaves the draft untouched", async () => {
    const onChange = vi.fn();
    render(<SuperTableTab network={NET} table="plantProducts" rows={pp} onChange={onChange} readOnly={false} options={options} />);
    await upload("plantProducts", "csv", csv("plantId,productId,capacity,costPerUnit\np2,k1,9,4\n"));
    await screen.findByTestId("super-upload-replace-count");
    fireEvent.click(screen.getByTestId("super-upload-cancel"));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId("super-upload-dialog")).toBeNull();
  });

  it("parse errors show in place of the choices", async () => {
    render(<SuperTableTab network={NET} table="plantProducts" rows={pp} onChange={vi.fn()} readOnly={false} options={options} />);
    await upload("plantProducts", "csv", csv("plantId,productId,capacity,costPerUnit\np1,k1,1,1\np1,k1,2,2\n"));
    expect(await screen.findByTestId("super-upload-errors")).toHaveTextContent("x.csv row 3: duplicate key (first at row 2)");
    expect(screen.queryByTestId("super-upload-replace")).toBeNull();
    expect(screen.queryByTestId("super-upload-merge")).toBeNull();
    expect(screen.queryByTestId("super-upload-replace-count")).toBeNull();
  });

  it("read-only disables Upload (READ_ONLY_TITLE) and keeps Download", () => {
    render(<SuperTableTab network={NET} table="products" rows={[{ id: "k1", name: "K" }]} onChange={vi.fn()} readOnly />);
    fireEvent.click(screen.getByTestId("super-data-menu"));
    for (const f of ["csv", "json", "xlsx"]) {
      expect(screen.getByTestId(`super-products-upload-${f}`)).toBeDisabled();
      expect(screen.getByTestId(`super-products-upload-${f}`)).toHaveAttribute("title", "Read-only while browsing result history.");
      expect(screen.getByTestId(`super-products-download-${f}`)).toBeEnabled();
    }
  });

  it("Download CSV / JSON / XLSX are named after the table file", async () => {
    // jsdom has neither; assign so the spies below have something to restore to.
    URL.createObjectURL ??= () => "";
    URL.revokeObjectURL ??= () => {};
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    render(<SuperTableTab network={NET} table="plantProducts" rows={pp} onChange={vi.fn()} readOnly={false} options={options} />);
    for (const f of ["csv", "json", "xlsx"]) {
      fireEvent.click(screen.getByTestId("super-data-menu"));
      fireEvent.click(screen.getByTestId(`super-plantProducts-download-${f}`));
    }
    await waitFor(() => expect([...names].sort()).toEqual(["plant_products.csv", "plant_products.json", "plant_products.xlsx"]));
  });
});
