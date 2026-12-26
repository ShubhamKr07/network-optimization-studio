import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EntityPicker, pickerOptions } from "@/components/data-table/EntityPicker";

const options = [
  { id: "WH1", primary: "Allentown, PA", secondary: "WH-PA-ALL-01" },
  { id: "WH2", primary: "Dallas, TX", secondary: "WH-TX-DAL-01" },
];
const props = { placeholder: "Choose warehouse", ariaLabel: "From (warehouse)", testId: "pick-from", options };

describe("EntityPicker", () => {
  it("shows city names with the id as the quiet second line, filters by either, and returns the canonical id", async () => {
    const onChange = vi.fn();
    render(<EntityPicker value="" onChange={onChange} {...props} />);
    await userEvent.click(screen.getByTestId("pick-from"));
    expect(screen.getByText("Allentown, PA")).toBeInTheDocument();
    expect(screen.getByText("WH-PA-ALL-01")).toHaveClass("font-mono");
    await userEvent.type(screen.getByPlaceholderText("Search"), "dal");
    expect(screen.queryByText("Allentown, PA")).toBeNull();
    await userEvent.type(screen.getByPlaceholderText("Search"), "{Escape}");
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("pick-from"));
    await userEvent.click(screen.getByText("Dallas, TX"));
    expect(onChange).toHaveBeenCalledWith("WH2");
  });

  it("the trigger shows the chosen city, is a labelled combobox, and passes aria-invalid/describedby", () => {
    render(<EntityPicker value="WH2" onChange={vi.fn()} invalid describedBy="err-1" {...props} />);
    const t = screen.getByRole("combobox", { name: "From (warehouse)" });
    expect(t).toHaveTextContent("Dallas, TX");
    expect(t).toHaveAttribute("aria-invalid", "true");
    expect(t).toHaveAttribute("aria-describedby", "err-1");
  });

  it("pickerOptions: city first with the id as the quiet line, display id when there is no city", () => {
    const loc = (id: string) => (id === "A" ? { city: "Dallas", state: "TX" } : undefined);
    expect(pickerOptions(["A", "B"], loc, id => `D-${id}`)).toEqual([
      { id: "A", primary: "Dallas, TX", secondary: "D-A" },
      { id: "B", primary: "D-B" },
    ]);
  });
});
