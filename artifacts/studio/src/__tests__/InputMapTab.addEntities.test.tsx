import { describe, it, expect, vi } from "vitest";
import { render as rtlRender, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { UnitProvider } from "@/contexts/UnitContext";
import { InputMapTab } from "@/components/workspace/tabs/InputMapTab";
import type { MapCustomer, MapWarehouse, PMedianMapInputs } from "@/components/workspace/map/types";
import type { TwoEchelonMapInputs } from "@/components/workspace/tabs/InputMapTab";
import type { SuperInputsLike } from "@/lib/superNetwork";
import { NO_SEARCH_NOTE } from "@/components/workspace/map/LocationSearchField";
import { chooseAddEntity } from "./helpers/addEntity";

const render = (ui: Parameters<typeof rtlRender>[0]) => rtlRender(ui, { wrapper: UnitProvider });
vi.mock("@workspace/api-client-react", () => ({ useListModels: () => ({ data: [] }) }));

const wh: MapWarehouse = { id: "CHI", displayCode: "CHI", city: "Chicago", state: "IL", lat: 41.8, lng: -87.6, capacity: null, status: "active", isAdded: false };
const cs: MapCustomer = { id: "C1", displayCode: "C1", city: "New York", state: "NY", lat: 40.7, lng: -74, demand: 100, excluded: false, isAdded: false };
const pInputs: PMedianMapInputs = { addedWarehouses: [], addedCustomers: [], warehouseOverrides: [], customerOverrides: [], distanceOverrides: [], capacityMode: "none" };

function renderPMedian(modelId?: string, fixedGeography = false) {
  const onInputsChange = vi.fn();
  const view = render(
    <InputMapTab mode="pmedian" modelId={modelId} fixedGeography={fixedGeography} warehouses={[wh]} customers={[cs]} inputs={pInputs} onInputsChange={onInputsChange} />,
  );
  return { ...view, onInputsChange, map: () => view.container.querySelector(".leaflet-container") as HTMLElement };
}
const dialog = () => screen.getByTestId("create-entity-dialog");

describe("Add Entities — p-median map", () => {
  it("the old 'Add on map' chips are gone; the menu offers exactly Warehouse and Customer", () => {
    renderPMedian();
    expect(screen.queryByText("Add on map:")).toBeNull();
    fireEvent.click(screen.getByTestId("button-add-entities"));
    expect(screen.getAllByRole("menuitem").map(i => i.textContent)).toEqual(["Warehouse", "Customer"]);
  });

  it("fixed geography (delivery) renders no Add Entities button at all", () => {
    renderPMedian("delivery-teaching-us", true);
    expect(screen.queryByTestId("button-add-entities")).toBeNull();
  });

  it("choosing a type opens the create dialog with search, Pick on map and empty typed coordinates; Create is disabled until a location is set", () => {
    renderPMedian();
    chooseAddEntity("button-input-map-place-wh");
    expect(dialog()).toBeInTheDocument();
    expect(screen.getByTestId("location-search-input")).toBeInTheDocument();
    expect(screen.getByTestId("create-entity-pick-on-map")).toBeInTheDocument();
    expect(screen.getByTestId("create-entity-lat")).toHaveValue("");
    expect(screen.getByTestId("create-entity-submit")).toBeDisabled();
  });

  it("picking a city search result fills latitude, longitude, city and state, and the entity is created there", async () => {
    const { onInputsChange } = renderPMedian();
    chooseAddEntity("button-input-map-place-wh");
    await userEvent.type(screen.getByTestId("location-search-input"), "dallas, t");
    await userEvent.click(screen.getByRole("option", { name: "Dallas, TX" }));
    expect(Number((screen.getByTestId("create-entity-lat") as HTMLInputElement).value)).toBeCloseTo(32.79, 1);
    expect(screen.getByTestId("create-entity-city")).toHaveValue("Dallas");
    fireEvent.click(screen.getByTestId("create-entity-submit"));
    const row = (onInputsChange.mock.calls[0][0] as PMedianMapInputs).addedWarehouses[0];
    expect(row).toMatchObject({ city: "Dallas", state: "TX" });
    expect(row.lat).toBeCloseTo(32.79, 1);
  });

  it("a ZIP search result fills the coordinates", async () => {
    renderPMedian();
    chooseAddEntity("button-input-map-place-cs");
    await userEvent.click(screen.getByTestId("location-search-input"));
    await userEvent.keyboard("75201");
    await userEvent.click(await screen.findByRole("option", { name: /75201/ }));
    expect(Number((screen.getByTestId("create-entity-lat") as HTMLInputElement).value)).toBeCloseTo(32.78, 1);
  });

  it("Pick on map hides the dialog and shows the status bar; the next map click returns the dialog with coordinates", () => {
    const { map } = renderPMedian();
    chooseAddEntity("button-input-map-place-wh");
    fireEvent.click(screen.getByTestId("create-entity-pick-on-map"));
    expect(screen.queryByTestId("create-entity-dialog")).toBeNull();
    expect(screen.getByTestId("armed-status-bar")).toHaveTextContent("Esc to cancel");
    fireEvent.click(map(), { clientX: 30, clientY: 30 });
    expect(screen.queryByTestId("armed-status-bar")).toBeNull();
    expect(Number.isFinite(Number((screen.getByTestId("create-entity-lat") as HTMLInputElement).value))).toBe(true);
    expect((screen.getByTestId("create-entity-lat") as HTMLInputElement).value).not.toBe("");
    expect(screen.getByTestId("create-entity-submit")).toBeEnabled();
  });

  it("Escape cancels a pick and returns to the dialog unchanged (typed city kept)", () => {
    renderPMedian();
    chooseAddEntity("button-input-map-place-wh");
    fireEvent.change(screen.getByTestId("create-entity-city"), { target: { value: "Springfield" } });
    fireEvent.click(screen.getByTestId("create-entity-pick-on-map"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("armed-status-bar")).toBeNull();
    expect(screen.getByTestId("create-entity-city")).toHaveValue("Springfield");
    expect(screen.getByTestId("create-entity-lat")).toHaveValue("");
  });

  it("typed latitude and longitude alone are enough (no pointer, no search)", () => {
    const { onInputsChange } = renderPMedian();
    chooseAddEntity("button-input-map-place-wh");
    fireEvent.change(screen.getByTestId("create-entity-lat"), { target: { value: "35.5" } });
    fireEvent.change(screen.getByTestId("create-entity-lng"), { target: { value: "-97.5" } });
    fireEvent.click(screen.getByTestId("create-entity-submit"));
    expect(onInputsChange.mock.calls[0][0].addedWarehouses[0]).toMatchObject({ lat: 35.5, lng: -97.5 });
  });

  it("a second Add Entities flow does not inherit the previous pick", () => {
    const { map } = renderPMedian();
    chooseAddEntity("button-input-map-place-wh");
    fireEvent.click(screen.getByTestId("create-entity-pick-on-map"));
    fireEvent.click(map(), { clientX: 30, clientY: 30 });
    fireEvent.click(screen.getByTestId("create-entity-cancel"));
    chooseAddEntity("button-input-map-place-wh");
    expect(screen.getByTestId("create-entity-lat")).toHaveValue("");
  });

  it("every US model shows the search field and no note; Brazil shows the note and no field (D-20)", () => {
    const us = renderPMedian("p-median-us");
    chooseAddEntity("button-input-map-place-wh");
    expect(screen.getByTestId("location-search-input")).toBeInTheDocument();
    expect(screen.queryByTestId("location-search-unavailable")).toBeNull();
    us.unmount();
    renderPMedian("p-median-brazil");
    chooseAddEntity("button-input-map-place-wh");
    expect(screen.queryByTestId("location-search-input")).toBeNull();
    expect(screen.getByTestId("location-search-unavailable")).toHaveTextContent(NO_SEARCH_NOTE);
    expect(screen.getByTestId("create-entity-pick-on-map")).toBeInTheDocument();
  });

  it("the right-click 'add here' flow is unchanged: coordinates are fixed and read-only, no search", () => {
    const { map } = renderPMedian();
    fireEvent.contextMenu(map(), { clientX: 50, clientY: 40 });
    fireEvent.click(screen.getByTestId("map-add-menu-wh"));
    expect(screen.queryByTestId("location-search-input")).toBeNull();
    expect(screen.getByTestId("create-entity-lat").tagName).toBe("P");
  });
});

describe("Add Entities — Australia gold map", () => {
  it("shows the not-available note instead of search", () => {
    const inputs: TwoEchelonMapInputs = { addedRefineries: [], addedCustomers: [], refineryOverrides: [], customerOverrides: [], distanceOverrides: [] };
    render(<InputMapTab mode="twoEchelon" mine={null} refineries={[wh]} customers={[cs]} inputs={inputs} onInputsChange={vi.fn()} />);
    chooseAddEntity("button-input-map-place-wh");
    expect(screen.getByTestId("location-search-unavailable")).toBeInTheDocument();
  });
});

describe("Add Entities — Super map", () => {
  const net: SuperInputsLike = {
    products: [{ id: "K1", name: "K1" }], plants: [], warehouses: [], customers: [],
    plantProducts: [], demand: [], distanceOverrides: [],
  };
  it("offers Plant, Warehouse and Customer; search fills the coordinates and the row is added", async () => {
    const onInputsChange = vi.fn();
    render(<InputMapTab mode="super" inputs={net} fitKey={0} onInputsChange={onInputsChange} onRequestDelete={vi.fn()} readOnly={false} />);
    fireEvent.click(screen.getByTestId("button-add-entities"));
    expect(screen.getAllByRole("menuitem").map(i => i.textContent)).toEqual(["Plant", "Warehouse", "Customer"]);
    fireEvent.click(screen.getByTestId("button-input-map-place-pl"));
    await userEvent.type(screen.getByTestId("location-search-input"), "dallas, t");
    await userEvent.click(screen.getByRole("option", { name: "Dallas, TX" }));
    fireEvent.click(screen.getByTestId("super-entity-submit"));
    const row = (onInputsChange.mock.calls[0][0] as SuperInputsLike).plants[0];
    expect(row).toMatchObject({ city: "Dallas", state: "TX" });
    expect(Number(row.lat)).toBeCloseTo(32.79, 1);
  });
  it("Pick on map steps the dialog aside and the next click fills it; a read-only scenario has no menu", () => {
    const { container, unmount } = render(<InputMapTab mode="super" inputs={net} fitKey={0} onInputsChange={vi.fn()} onRequestDelete={vi.fn()} readOnly={false} />);
    fireEvent.click(screen.getByTestId("button-add-entities"));
    fireEvent.click(screen.getByTestId("button-input-map-place-wh"));
    fireEvent.click(screen.getByTestId("super-entity-pick-on-map"));
    expect(screen.queryByTestId("super-entity-dialog")).toBeNull();
    expect(screen.getByTestId("armed-status-bar")).toBeInTheDocument();
    fireEvent.click(container.querySelector(".leaflet-container")!, { clientX: 30, clientY: 30 });
    expect((screen.getByTestId("super-entity-lat") as HTMLInputElement).value).not.toBe("");
    unmount();
    render(<InputMapTab mode="super" inputs={net} fitKey={0} onInputsChange={vi.fn()} onRequestDelete={vi.fn()} readOnly />);
    expect(screen.queryByTestId("button-add-entities")).toBeNull();
  });
});
