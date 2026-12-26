import { describe, it, expect, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import { MapContainer, TileLayer } from "react-leaflet";
import { nextMarkerIndex, RovingMarkerFocus } from "@/components/workspace/map/RovingMarkerFocus";
import { EntityMarkers } from "@/components/workspace/map/EntityMarkers";
import type { MapCustomer } from "@/components/workspace/map/types";

const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 100 }, { x: 200, y: 10 }];

describe("nextMarkerIndex", () => {
  it("moves to the nearest marker in the arrow's direction", () => {
    expect(nextMarkerIndex(pts, 0, "ArrowRight")).toBe(1);
    expect(nextMarkerIndex(pts, 0, "ArrowDown")).toBe(2);
    expect(nextMarkerIndex(pts, 1, "ArrowRight")).toBe(3);
    expect(nextMarkerIndex(pts, 3, "ArrowLeft")).toBe(1);
  });
  it("stays put when nothing lies that way", () => {
    expect(nextMarkerIndex(pts, 0, "ArrowLeft")).toBe(0);
    expect(nextMarkerIndex(pts, 0, "ArrowUp")).toBe(0);
  });
});

const cust = (i: number): MapCustomer => ({
  id: `C${i}`, displayCode: `CS-${i}`, city: `City${i}`, state: "IL", lat: 40 + i * 0.5, lng: -90 + i * 0.5,
  demand: 10, excluded: false, isAdded: false,
});

function renderWithRoving(customers: MapCustomer[], onLeftClick = vi.fn()) {
  const tree = (cs: MapCustomer[]) => (
    <MapContainer center={[0, 0]} zoom={2}>
      <RovingMarkerFocus />
      <TileLayer url="https://example.invalid/{z}/{x}/{y}.png" />
      <EntityMarkers
        warehouses={[]} customers={cs}
        toggles={{ warehouses: true, customers: true, showInactive: false }}
        onLeftClick={onLeftClick} onRightClick={vi.fn()} onDragEnd={vi.fn()}
        draggableIds={new Set()} modelId="p-median-us"
      />
    </MapContainer>
  );
  const r = render(tree(customers));
  return { ...r, rerenderWith: (cs: MapCustomer[]) => r.rerender(tree(cs)), onLeftClick };
}
const icons = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>(".leaflet-marker-icon[tabindex]"));
const layout = (c: HTMLElement) =>
  icons(c).forEach((el, i) =>
    vi.spyOn(el, "getBoundingClientRect").mockReturnValue({ left: i * 50, top: 0, width: 10, height: 10, right: 0, bottom: 0, x: 0, y: 0, toJSON() {} } as DOMRect),
  );
const flush = () => new Promise((r) => setTimeout(r, 0)); // MutationObserver callbacks are async
const five = [0, 1, 2, 3, 4].map(cust);

describe("RovingMarkerFocus (F13)", () => {
  it("exactly one marker is a tab stop; arrows move it; Escape returns to the map container", async () => {
    const { container } = renderWithRoving(five);
    await flush();
    layout(container);
    expect(icons(container).filter((el) => el.tabIndex === 0)).toHaveLength(1);
    expect(icons(container).filter((el) => el.tabIndex === -1)).toHaveLength(4);
    const first = icons(container).find((el) => el.tabIndex === 0)!;
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(document.activeElement).not.toBe(first);
    expect(icons(container).filter((el) => el.tabIndex === 0)).toHaveLength(1);
    expect((document.activeElement as HTMLElement).tabIndex).toBe(0);
    const seen = vi.fn();
    document.addEventListener("keydown", seen);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    document.removeEventListener("keydown", seen);
    expect(seen).toHaveBeenCalledTimes(1); // Escape still reaches the armed-move/card handlers
    expect(document.activeElement).toBe(container.querySelector(".leaflet-container"));
  });

  it("Enter still selects the focused marker (the existing keypress path)", () => {
    const { container, onLeftClick } = renderWithRoving(five);
    fireEvent.keyPress(icons(container)[0], { key: "Enter", code: "Enter", charCode: 13 });
    expect(onLeftClick).toHaveBeenCalledTimes(1);
  });

  it("markers added later join the single stop (a layer toggle)", async () => {
    const { container, rerenderWith } = renderWithRoving(five);
    rerenderWith([...five, cust(5)]);
    await flush();
    expect(icons(container)).toHaveLength(6);
    expect(icons(container).filter((el) => el.tabIndex === 0)).toHaveLength(1);
  });
});
