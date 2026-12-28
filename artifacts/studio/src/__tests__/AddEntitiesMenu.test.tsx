import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AddEntitiesMenu, WH_CS_OPTIONS, PLANT_WH_CS_OPTIONS } from "@/components/workspace/map/AddEntitiesMenu";

describe("AddEntitiesMenu", () => {
  it("lists only the options it is given, labelled in Title Case on the button", async () => {
    render(<AddEntitiesMenu options={WH_CS_OPTIONS} onChoose={vi.fn()} />);
    expect(screen.getByTestId("button-add-entities")).toHaveTextContent("Add Entities");
    await userEvent.click(screen.getByTestId("button-add-entities"));
    expect(screen.getAllByRole("menuitem").map(i => i.textContent)).toEqual(["Warehouse", "Customer"]);
  });

  it("renders nothing when the model supports no entity type (fixed geography)", () => {
    render(<AddEntitiesMenu options={[]} onChoose={vi.fn()} />);
    expect(screen.queryByTestId("button-add-entities")).toBeNull();
  });

  it("opens with Enter, arrows move focus, Enter chooses", async () => {
    const onChoose = vi.fn();
    render(<AddEntitiesMenu options={PLANT_WH_CS_OPTIONS} onChoose={onChoose} />);
    screen.getByTestId("button-add-entities").focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("menuitem", { name: "Plant" })).toHaveFocus(); // first item takes focus on open
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "Warehouse" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "Plant" })).toHaveFocus(); // wraps
    await userEvent.keyboard("{ArrowUp}{ArrowUp}");
    expect(screen.getByRole("menuitem", { name: "Warehouse" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(onChoose).toHaveBeenCalledWith("wh");
  });

  it("opens with Space; Escape closes and returns focus to the button", async () => {
    render(<AddEntitiesMenu options={WH_CS_OPTIONS} onChoose={vi.fn()} />);
    const trigger = screen.getByTestId("button-add-entities");
    trigger.focus();
    await userEvent.keyboard(" ");
    expect(screen.getAllByRole("menuitem")).toHaveLength(2);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menuitem")).toBeNull();
    expect(trigger).toHaveFocus();
  });
});
