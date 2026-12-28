import { expect } from "vitest";

/** MMO-2 (M-1): the layer toggles are ONE floating bar, top-left inside the map wrapper, above every sibling overlay. */
export function expectFloatingLayerBar(layerBar: HTMLElement): void {
  // MMO-3: the Output Map's bar rides in a floating stack with the objective box; the stack is then the floating element.
  const bar = layerBar.classList.contains("absolute") ? layerBar : layerBar.parentElement!;
  for (const c of ["absolute", "left-2", "top-2", "z-50"]) expect(bar, c).toHaveClass(c);
  const wrapper = bar.parentElement!;
  expect(wrapper.querySelector(".leaflet-container"), "bar shares the map's positioned wrapper").not.toBeNull();
  const zOf = (el: Element) => Number(/\bz-(\d+)\b/.exec(el.className.toString())?.[1] ?? 0);
  for (const sib of Array.from(wrapper.children)) if (sib !== bar) expect(zOf(sib), "no sibling overlay above the bar").toBeLessThan(50);
  // Leaflet's default zoom control must not sit in the top-left under the bar.
  expect(wrapper.querySelector(".leaflet-top.leaflet-left .leaflet-control-zoom")).toBeNull();
}
