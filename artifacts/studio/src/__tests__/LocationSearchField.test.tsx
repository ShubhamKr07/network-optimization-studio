import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LocationSearchField, NO_SEARCH_NOTE } from "@/components/workspace/map/LocationSearchField";

describe("LocationSearchField", () => {
  it("offers both Kansas Cities and reports the chosen one with its own coordinates", async () => {
    const onSelect = vi.fn();
    render(<LocationSearchField enabled onSelect={onSelect} />);
    await userEvent.type(screen.getByTestId("location-search-input"), "kansas c");
    expect(screen.getAllByRole("option").map(o => o.textContent)).toEqual(["Kansas City, KS", "Kansas City, MO"]);
    await userEvent.click(screen.getByRole("option", { name: "Kansas City, MO" }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ city: "Kansas City", state: "MO", lat: expect.any(Number), lng: expect.any(Number) }));
  });

  it("finds a five-digit ZIP once the lazily loaded index arrives, by keyboard only", async () => {
    const onSelect = vi.fn();
    render(<LocationSearchField enabled onSelect={onSelect} />);
    await userEvent.click(screen.getByTestId("location-search-input")); // focus starts the lazy load
    await userEvent.keyboard("75201");
    expect(await screen.findByRole("option", { name: /75201/ })).toBeInTheDocument();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ city: "Dallas", state: "TX" }));
  });

  it("Escape closes the list and does not bubble (it must not close a surrounding dialog)", async () => {
    const outer = vi.fn();
    render(<div onKeyDown={outer}><LocationSearchField enabled onSelect={vi.fn()} /></div>);
    await userEvent.type(screen.getByTestId("location-search-input"), "dal");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(outer).not.toHaveBeenCalledWith(expect.objectContaining({ key: "Escape" }));
  });

  it("non-US models get the note and no search input (D-20)", () => {
    render(<LocationSearchField enabled={false} onSelect={vi.fn()} />);
    expect(screen.getByTestId("location-search-unavailable")).toHaveTextContent(NO_SEARCH_NOTE);
    expect(screen.queryByTestId("location-search-input")).toBeNull();
  });
});
