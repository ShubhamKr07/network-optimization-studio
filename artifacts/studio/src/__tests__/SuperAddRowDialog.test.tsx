import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { pickEntity } from "@/__tests__/helpers/pickEntity";
import { SuperAddRowDialog } from "@/components/workspace/super/SuperAddRowDialog";
import type { SuperInputsLike } from "@/lib/superNetwork";

const loc = (id: string, city?: string, state?: string) => ({ id, lat: 0, lng: 0, ...(city ? { city, state } : {}) });
const base: SuperInputsLike = {
  products: [{ id: "K1", name: "Bolts" }], plants: [loc("P1", "Perth", "WA")], warehouses: [loc("W1", "Allentown", "PA")], customers: [loc("C1", "Dallas", "TX")],
  plantProducts: [{ plantId: "P1", productId: "K1", capacity: 5, costPerUnit: 1 }], demand: [], distanceOverrides: [],
};
const options = (testId: string) => [...screen.getByTestId(testId).querySelectorAll("option")].map(o => o.value);

describe("SuperAddRowDialog", () => {
  it("is titled per tab; Add stays disabled until valid; errors show inline after editing; adds the parsed row", () => {
    const onAdd = vi.fn();
    render(<SuperAddRowDialog table="plants" network={base} onAdd={onAdd} onCancel={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "Add plant" })).toBeInTheDocument();
    expect(screen.getByTestId("super-add-id")).toHaveValue("PL-1");
    expect(screen.queryByTestId("super-add-name")).toBeNull();          // QFX-7: no location name
    expect(screen.getByTestId("super-add-confirm")).toBeDisabled();
    expect(screen.queryByTestId("super-add-lat-error")).toBeNull();     // untouched fields show no error
    fireEvent.change(screen.getByTestId("super-add-lat"), { target: { value: "95" } });
    expect(screen.getByTestId("super-add-lat-error")).toHaveTextContent("Must be between -90 and 90.");
    expect(screen.getByTestId("super-add-lat")).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(screen.getByTestId("super-add-lat"), { target: { value: "-12.5" } });
    fireEvent.change(screen.getByTestId("super-add-lng"), { target: { value: "130" } });
    expect(screen.getByTestId("super-add-confirm")).toBeEnabled();
    fireEvent.click(screen.getByTestId("super-add-confirm"));
    expect(onAdd).toHaveBeenCalledWith({ id: "PL-1", lat: -12.5, lng: 130 });
  });

  it("warehouse and customer forms default Status to active and offer only the server's statuses", () => {
    render(<SuperAddRowDialog table="warehouses" network={base} onAdd={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "Add warehouse" })).toBeInTheDocument();
    expect(screen.getByTestId("super-add-status")).toHaveValue("active");
    expect(options("super-add-status")).toEqual(["active", "forced_open", "inactive"]);
  });

  it("Distances: To offers warehouses for a plant, customers for a warehouse; a new From clears an unreachable To", async () => {
    render(<SuperAddRowDialog table="distanceOverrides" network={base} onAdd={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "Add distance override" })).toBeInTheDocument();
    await pickEntity("super-add-fromId", "Perth");
    await userEvent.click(screen.getByTestId("super-add-toId"));
    expect(screen.getAllByRole("option").map(o => o.textContent)).toEqual(["Allentown, PAW1"]);
    await userEvent.click(screen.getByRole("option", { name: /Allentown/ }));
    expect(screen.getByTestId("super-add-toId")).toHaveTextContent("Allentown, PA");
    await pickEntity("super-add-fromId", "Allentown");
    expect(screen.getByTestId("super-add-toId")).toHaveTextContent("Select…");
    await userEvent.click(screen.getByTestId("super-add-toId"));
    expect(screen.getAllByRole("option").map(o => o.textContent)).toEqual(["Dallas, TXC1"]);
  });

  it("F17: id fields are searchable pickers showing city names with the id as the quiet second line", async () => {
    render(<SuperAddRowDialog table="distanceOverrides" network={base} onAdd={vi.fn()} onCancel={vi.fn()} />);
    expect(document.querySelector("select#super-add-fromId")).toBeNull();
    const from = screen.getByRole("combobox", { name: /From/ });
    await userEvent.click(from);
    expect(screen.getByText(/Allentown, PA/)).toBeInTheDocument();
    expect(screen.getByText("W1")).toHaveClass("font-mono");
    await userEvent.type(screen.getByPlaceholderText("Search"), "allen");
    expect(screen.queryByText(/Perth/)).toBeNull();
    await userEvent.click(screen.getByText(/Allentown, PA/));
    expect(from).toHaveTextContent("Allentown, PA");
    await userEvent.click(screen.getByRole("combobox", { name: /To/ }));
    expect(screen.queryByText("W1")).toBeNull();
  });

  it("F17: the submitted row carries canonical ids, never city text", async () => {
    const onAdd = vi.fn();
    render(<SuperAddRowDialog table="distanceOverrides" network={base} onAdd={onAdd} onCancel={vi.fn()} />);
    await pickEntity("super-add-fromId", "Allentown");
    await pickEntity("super-add-toId", "Dallas");
    await userEvent.type(screen.getByTestId("super-add-miles"), "100");
    await userEvent.click(screen.getByTestId("super-add-confirm"));
    expect(onAdd).toHaveBeenCalledWith({ fromId: "W1", toId: "C1", miles: 100 });
  });

  it("a required picker left unchosen shows its error under it, tied by aria-describedby", async () => {
    render(<SuperAddRowDialog table="distanceOverrides" network={base} onAdd={vi.fn()} onCancel={vi.fn()} />);
    const from = screen.getByTestId("super-add-fromId");
    expect(screen.queryByTestId("super-add-fromId-error")).toBeNull();
    await userEvent.click(from);
    await userEvent.keyboard("{Escape}");
    expect(screen.getByTestId("super-add-fromId-error")).toHaveTextContent("Required.");
    expect(from).toHaveAttribute("aria-invalid", "true");
    expect(from).toHaveAttribute("aria-describedby", "super-add-fromId-error");
  });

  it("a duplicate pair is shown inline and cannot be added", async () => {
    const onAdd = vi.fn();
    render(<SuperAddRowDialog table="plantProducts" network={base} onAdd={onAdd} onCancel={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "Add capability" })).toBeInTheDocument();
    await pickEntity("super-add-plantId", "Perth");
    await pickEntity("super-add-productId", "Bolts");
    fireEvent.change(screen.getByTestId("super-add-capacity"), { target: { value: "0" } });
    fireEvent.change(screen.getByTestId("super-add-costPerUnit"), { target: { value: "0" } });
    expect(screen.getByTestId("super-add-form-error")).toHaveTextContent("Plant P1 already has a row for product K1.");
    expect(screen.getByTestId("super-add-confirm")).toBeDisabled();
    fireEvent.click(screen.getByTestId("super-add-confirm"));
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("Cancel calls onCancel and never onAdd", () => {
    const onAdd = vi.fn(), onCancel = vi.fn();
    render(<SuperAddRowDialog table="products" network={base} onAdd={onAdd} onCancel={onCancel} />);
    expect(screen.getByRole("dialog", { name: "Add product" })).toBeInTheDocument();
    expect(screen.getByTestId("super-add-id")).toHaveValue("");
    fireEvent.click(screen.getByTestId("super-add-cancel"));
    expect(onCancel).toHaveBeenCalled();
    expect(onAdd).not.toHaveBeenCalled();
  });
});
