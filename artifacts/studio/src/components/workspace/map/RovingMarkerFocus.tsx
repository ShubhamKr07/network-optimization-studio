import { useEffect } from "react";
import { useMap } from "react-leaflet";

export type Arrow = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

/** Index of the marker nearest to `from` in the arrow's direction (screen space), or `from` when none lies that way. */
export function nextMarkerIndex(points: { x: number; y: number }[], from: number, key: Arrow): number {
  const p = points[from];
  if (!p) return from;
  const [dx, dy] = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[key];
  let best = from, bestScore = Infinity;
  points.forEach((q, i) => {
    if (i === from) return;
    const along = (q.x - p.x) * dx + (q.y - p.y) * dy;
    if (along <= 0) return;
    const across = Math.abs((q.x - p.x) * dy - (q.y - p.y) * dx);
    const score = Math.hypot(along, across * 2); // off-axis counts double, so ArrowRight prefers the marker in its row
    if (score < bestScore) { bestScore = score; best = i; }
  });
  return best;
}

const ICON = ".leaflet-marker-icon[tabindex]";

/** O17 — the map's markers are ONE tab stop; arrows rove between them, Escape returns to the map container.
 *  Mount as a child of a <MapContainer>. Renders nothing. */
export function RovingMarkerFocus(): null {
  const map = useMap();
  useEffect(() => {
    const container = map.getContainer();
    let stop: HTMLElement | null = null;
    const icons = () => Array.from(container.querySelectorAll<HTMLElement>(ICON));
    const sync = () => {
      const all = icons();
      if (!stop || !all.includes(stop)) stop = all[0] ?? null;
      all.forEach((el) => el.setAttribute("tabindex", el === stop ? "0" : "-1"));
      // MPF-9 (F13): lanes are focusable SVG paths (hundreds of them) with no keyboard action — out of the tab order. MUX-6: customers are glyph markers now and join the roving walk above.
      container.querySelectorAll("path.leaflet-interactive:not([tabindex])").forEach((el) => el.setAttribute("tabindex", "-1"));
    };
    const onFocusIn = (e: FocusEvent) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>(ICON);
      if (el && el !== stop) { stop = el; sync(); }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>(ICON);
      if (!el) return;
      if (e.key === "Escape") { container.focus(); return; } // not stopped: Escape still cancels an armed move/copy or closes the card
      if (!/^Arrow(Up|Down|Left|Right)$/.test(e.key)) return;
      e.preventDefault(); e.stopPropagation(); // the map's own handler would pan on arrows
      const all = icons();
      const pts = all.map((m) => { const r = m.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      all[nextMarkerIndex(pts, all.indexOf(el), e.key as Arrow)]?.focus();
    };
    const pane = container.querySelector(".leaflet-map-pane");
    const observer = new MutationObserver(sync);
    if (pane) observer.observe(pane, { childList: true, subtree: true });
    container.addEventListener("focusin", onFocusIn);
    container.addEventListener("keydown", onKeyDown, true); // capture: before Leaflet's keyboard handler
    sync();
    return () => { observer.disconnect(); container.removeEventListener("focusin", onFocusIn); container.removeEventListener("keydown", onKeyDown, true); };
  }, [map]);
  return null;
}
