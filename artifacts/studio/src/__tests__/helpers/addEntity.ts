// MUX-7 — place an entity the way a student now does: Add Entities menu ->
// type -> "Pick on map" -> click the map (the dialog returns with coordinates).
import { fireEvent, screen } from "@testing-library/react";

export function chooseAddEntity(itemTestId: string): void {
  fireEvent.click(screen.getByTestId("button-add-entities"));
  fireEvent.click(screen.getByTestId(itemTestId));
}

export function addEntityOnMap(container: HTMLElement, itemTestId: string, at = { clientX: 30, clientY: 30 }): void {
  chooseAddEntity(itemTestId);
  fireEvent.click(screen.getByTestId("create-entity-pick-on-map"));
  fireEvent.click(container.querySelector(".leaflet-container") as HTMLElement, at);
}
