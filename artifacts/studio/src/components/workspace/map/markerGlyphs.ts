// MUX-6 (S-10, D-22) — the one place the three map glyphs are drawn. Markers (EntityMarkers,
// NetworkMap) and legends (MapLegend) call these same builders, so a swatch can never drift from
// its marker. Each returns a raw SVG string, never a React element: L.divIcon `html` stringifies
// elements to "[object Object]". Colours are CSS variables from index.css, consumed unwrapped.

export type WarehouseStyle = "outline" | "filled" | "dashed";

/** S-10 — a customer glyph never renders under 14 px (today's fixed 12 px is not legible). */
export const CUSTOMER_GLYPH_MIN_PX = 14;

/** Rendered icon edge of a warehouse/factory glyph; the ring adds room when selected. */
export const WAREHOUSE_PX = 22;
export const FACTORY_PX = 20;
export const SELECTED_PX = 32;
const RING_24 = `<circle cx="12" cy="12" r="11" fill="none" stroke="var(--map-ring-select)" stroke-width="2" />`;

export interface ShapePaint {
  fill: string;
  stroke: string;
  strokeWidth?: number;
  dashed?: boolean;
}

/** Warehouse silhouette (gable roof + roll-up door) on the 24-unit grid; callers wrap it in an svg. */
export function warehouseShape({ fill, stroke, strokeWidth = 2, dashed = false }: ShapePaint): string {
  const dash = dashed ? ' stroke-dasharray="4"' : "";
  // a filled body would swallow a same-coloured door, so the door is cut out in the surface colour
  const door = fill === "none" ? stroke : "var(--surface-band-fg)";
  return `<path d="M1 9 L12 4 L23 9 V21 H1 Z" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linejoin="round"${dash} /><path d="M7 21 V13 H17 V21 M7 17 H17" fill="none" stroke="${door}" stroke-width="1.5" />`;
}

export function factoryGlyph(selected = false): string {
  const size = selected ? SELECTED_PX : FACTORY_PX;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">${selected ? RING_24 : ""}<polygon points="2,22 2,10 6,4 6,10 10,4 10,10 14,4 14,10 18,4 18,10 22,4 22,22" fill="var(--map-plant)" /><rect x="5" y="14" width="3" height="4" fill="var(--surface-band-fg)" /><rect x="10.5" y="14" width="3" height="4" fill="var(--surface-band-fg)" /><rect x="16" y="14" width="3" height="4" fill="var(--surface-band-fg)" /></svg>`;
}

/** Status stays as outline (Candidate), filled (Open) and dashed (Inactive) variants of the one glyph.
 *  `stroke` overrides the outline colour (the Output Map's un-opened candidate is grey). */
export function warehouseGlyph(style: WarehouseStyle, selected = false, stroke?: string): string {
  const filled = style === "filled";
  const dashed = style === "dashed";
  const colour = stroke ?? (dashed ? "var(--map-inactive)" : filled ? "var(--map-warehouse-open)" : "var(--map-warehouse)");
  const size = selected ? SELECTED_PX : WAREHOUSE_PX;
  const body = warehouseShape({ fill: filled ? "var(--map-warehouse-open)" : "none", stroke: colour, dashed });
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">${selected ? RING_24 : ""}${body}</svg>`;
}

export interface CustomerPaint {
  stroke?: string;
  strokeWidth?: number;
  fillOpacity?: number;
  opacity?: number;
}

/** Edge (px) of the svg box for a customer glyph of `sizePx`: 2 px margin each side, +6 when selected for the ring. */
export function customerGlyphBox(sizePx: number, selected = false): number {
  return Math.ceil(Math.max(sizePx, CUSTOMER_GLYPH_MIN_PX)) + 4 + (selected ? 6 : 0);
}

/** House glyph sized by the demand scale (`sizePx` = glyph edge), never under CUSTOMER_GLYPH_MIN_PX. */
export function customerGlyph(sizePx: number, fill = "var(--map-customer)", selected = false, paint: CustomerPaint = {}): string {
  const { stroke = "var(--map-customer-stroke)", strokeWidth = 1.5, fillOpacity = 0.55, opacity = 1 } = paint;
  const glyph = Math.max(sizePx, CUSTOMER_GLYPH_MIN_PX);
  const box = customerGlyphBox(sizePx, selected);
  const c = box / 2;
  const ring = selected ? `<circle cx="${c}" cy="${c}" r="${box / 2 - 1}" fill="none" stroke="var(--map-ring-select)" stroke-width="2" />` : "";
  // non-scaling-stroke keeps the outline the same px width at every glyph size
  return `<svg width="${box}" height="${box}" viewBox="0 0 ${box} ${box}" xmlns="http://www.w3.org/2000/svg" opacity="${opacity}">${ring}<g transform="translate(${c - glyph / 2} ${c - glyph / 2}) scale(${glyph / 24})"><path d="M12 2 L22 11 H19 V22 H5 V11 H2 Z" fill="${fill}" fill-opacity="${fillOpacity}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linejoin="round" vector-effect="non-scaling-stroke" /></g></svg>`;
}
