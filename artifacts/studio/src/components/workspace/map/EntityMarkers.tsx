import { useMemo } from "react";
import { Marker, Tooltip } from "react-leaflet";
import L from "leaflet";
import { warehouseStatusPresentation, type WhStatus } from "./statusPresentation";
import { makeQuintileRadius, type MapWarehouse, type MapCustomer, type MapPlant, type MapEntity } from "./types";
import { formatCityState } from "@/lib/formatLocation";
import { EntityName } from "@/components/EntityName";
import { factoryGlyph, warehouseGlyph, customerGlyph, customerGlyphBox, WAREHOUSE_PX, FACTORY_PX, SELECTED_PX } from "./markerGlyphs";

// T5 (workspace-fixups-2, item 4) — marker-type label by role. A "wh"-kind
// (warehouse-glyph) row is Warehouse-shaped for every model except transport-coal
// (mines — the model's own vocabulary: its Warehouses input tab is literally
// titled "Mines") and two-echelon-gold-au (refineries); a "cs"-kind (house-glyph)
// row is Customer-shaped for every model except transport-coal (stations).
// This distinction genuinely requires `modelId` — EntityMarkers' own
// MapWarehouse/MapCustomer rows carry no per-model discriminator (unlike
// NetworkMap's dataset.warehouses, which has a `kind` field for the
// mine/facility split).
export function warehouseTypeLabel(modelId: string | undefined): string {
  if (modelId === "transport-coal") return "Mine";
  if (modelId === "two-echelon-gold-au") return "Refinery";
  return "Warehouse";
}

export function customerTypeLabel(modelId: string | undefined): string {
  if (modelId === "transport-coal") return "Station";
  return "Customer";
}

export interface EntityMarkersToggles {
  warehouses: boolean;
  customers: boolean;
  showInactive: boolean;
  /** T3 (Bundle 2.2, A2); default flipped ch5-edit-8. Optional, default
   * `false` (fixed-radius customer markers) so every existing caller/test
   * literal that doesn't set this field keeps that behavior. `true` ->
   * every demand-bearing marker (p-median/two-echelon customers,
   * transport-coal stations — this component has no per-model branching,
   * it's whatever's passed as `customers`) renders on the quintile scale
   * instead of the fixed radius (`FIXED_CUSTOMER_RADIUS`). */
  sizeByDemand?: boolean;
  /** jade-T12 (Chapter 9 JADE) — the plant layer. Optional, default `true`
   * (every existing `toggles` literal that doesn't set this field keeps
   * showing plants when a `plants` array is actually passed in — see
   * `EntityMarkersProps.plants`'s own default `[]`, which means "no plants"
   * for every non-JADE caller regardless of this flag). */
  plants?: boolean;
}

/** A2 (Bundle 2.2) — the fixed OFF-state customer/station marker radius,
 * per the plan's Global Constraints (`FIXED_CUSTOMER_RADIUS = 6` px).
 * Exported so InputMapTab/MapLegend/tests share one literal. */
export const FIXED_CUSTOMER_RADIUS = 6;

export interface EntityMarkersProps {
  warehouses: MapWarehouse[];
  customers: MapCustomer[];
  /** jade-T12 (Chapter 9 JADE) — the third map-entity kind (square marker,
   * supply role, no status/value). Optional, default `[]` — every non-JADE
   * caller (PMedianInputMap/TransportInputMap/TwoEchelonInputMap) omits this
   * entirely and renders exactly as before. */
  plants?: MapPlant[];
  toggles: EntityMarkersToggles;
  onLeftClick: (entity: MapEntity, e: L.LeafletMouseEvent) => void;
  onRightClick: (entity: MapEntity, e: L.LeafletMouseEvent) => void;
  onDragEnd: (entity: MapEntity, latlng: { lat: number; lng: number }) => void;
  draggableIds: Set<string>;
  /** DU-3.2 — `${kind}:${id}` of the selected marker; it gets the selection ring and a larger icon. */
  selectedKey?: string;
  /** T5 (workspace-fixups-2, item 4): used for the marker Tooltip's `<Type>` label
   * (warehouseTypeLabel/customerTypeLabel above), since a "wh"/"cs" rendering
   * role alone can't distinguish e.g. a transport-coal mine/station from a
   * plain warehouse/customer. **Required** (review Minor-5): a default like
   * `"p-median-us"` would let a future transport-coal/gold-au caller silently
   * omit it and mislabel every marker; making it required forces every call
   * site to declare the model at compile time. */
  modelId: string;
}

// ── Pure SVG-string builders ────────────────────────────────────────────
// Exported directly (not just used internally) so their "always a string,
// never a React element" contract can be unit-tested without a DOM —
// L.divIcon's `html` option requires a raw string; a React element there
// silently stringifies to "[object Object]" instead of throwing.
//
// Bundle 3 (T10) — book-cover map-entity tokens (index.css's --map-*), not
// the old R3-era --accent-*/--demand-* pair. outline (Potential) uses the
// default ink stroke; filled (Fixed-Open, i.e. actually open) uses the
// warehouse-open green for both fill and stroke; dashed (Inactive) uses the
// inactive gray. All three are already COMPLETE colors (bare hex/HSL — see
// index.css's raw-token block), so they're consumed unwrapped as
// `var(--token)`, never re-wrapped in `hsl(...)`.
// MUX-6 — the glyph SVGs live in markerGlyphs.ts (shared with MapLegend and NetworkMap).
// outline (Potential) / filled (Fixed-Open) / dashed (Inactive) are variants of the one warehouse glyph.

/** DU-3.2 — a customer glyph's rendered icon size; +6 when selected so the ring fits. */
export function customerIconSize(radiusPx: number, selected = false): number {
  return customerGlyphBox(radiusPx * 2, selected);
}

// A fresh divIcon per render makes react-leaflet's Marker call setIcon, which
// REPLACES the marker's DOM node; a press that re-renders the map (e.g. the
// tooltip closing on mousedown, DU-3.4) then loses its click. Same args ->
// same icon instance -> the DOM node survives. Arg space is small and finite; EVERY visual
// input must be an argument (it is the cache key).
export function memoIcon<A extends (string | number | boolean | undefined)[]>(build: (...a: A) => L.DivIcon): (...a: A) => L.DivIcon {
  const cache = new Map<string, L.DivIcon>();
  return (...a) => {
    const k = a.join("|");
    let icon = cache.get(k);
    if (!icon) cache.set(k, (icon = build(...a)));
    return icon;
  };
}

// T4 (Bundle 2) — `status` is optional now: a role with `hasStatus: false`
// (transport-coal mines) never populates MapWarehouse.status at all. There
// is no meaningful "status" to color-code in that case, so it always
// renders the plain outline triangle (same shape as p-median-us's own
// "Potential" default) and carries no `status-*` class — a caller/test can
// tell "no status" apart from "active status" by the class's absence.
const warehouseIcon = memoIcon(function warehouseIcon(status: WhStatus | undefined, selected: boolean): L.DivIcon {
  const marker = status ? warehouseStatusPresentation[status].marker : "outline";
  const statusClass = status ? ` status-${status}` : "";
  return L.divIcon({
    html: warehouseGlyph(marker, selected),
    className: `wh-marker${statusClass} marker-${marker}`,
    iconSize: [selected ? SELECTED_PX : WAREHOUSE_PX, selected ? SELECTED_PX : WAREHOUSE_PX],
    iconAnchor: [selected ? 16 : 11, selected ? 16 : 11],
  });
});

// jade-T12 — no status/marker-style argument (a plant has no status
// vocabulary at all, unlike `warehouseIcon` above), so this is a fixed icon,
// not a per-row-computed one.
const plantIcon = memoIcon(function plantIcon(selected: boolean): L.DivIcon {
  const size = selected ? SELECTED_PX : FACTORY_PX;
  return L.divIcon({
    html: factoryGlyph(selected),
    className: "pl-marker",
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
});

const customerIcon = memoIcon(function customerIcon(radius: number, excluded: boolean, selected: boolean): L.DivIcon {
  const size = customerIconSize(radius, selected);
  return L.divIcon({
    html: customerGlyph(radius * 2, undefined, selected),
    className: `cs-marker${excluded ? " cs-excluded" : ""}`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
});

// Renders a Marker per warehouse/customer as an SVG divIcon — triangle
// style keyed off the shared statusPresentation, bubble radius off the
// shared R2 quintile scale (computed here, from this component's own full
// `customers` population — base + added + EXCLUDED, exactly what this prop
// already carries — so it never drifts from what's actually on the map).
// Inactive warehouses are skipped unless toggles.showInactive; an excluded
// customer still renders (dimmed via the cs-excluded class, still clickable,
// still sized by its own quintile bucket — not hidden or fixed-size) since
// the student can Edit it to un-exclude.
export function EntityMarkers({
  warehouses,
  customers,
  plants = [],
  toggles,
  onLeftClick,
  onRightClick,
  onDragEnd,
  draggableIds,
  selectedKey,
  modelId,
}: EntityMarkersProps) {
  const scale = useMemo(() => makeQuintileRadius(customers.map((c) => c.demand)), [customers]);
  // T3 (Bundle 2.2, A2); default flipped ch5-edit-8 — default false keeps
  // fixed-radius markers for every existing `toggles` literal that doesn't
  // set this field.
  const sizeByDemand = toggles.sizeByDemand ?? false;

  function bindEventHandlers(entity: MapEntity) {
    return {
      click: (e: L.LeafletMouseEvent) => onLeftClick(entity, e),
      // Leaflet 1.9.4 gives a focused marker (role=button, tabindex=0) a
      // `keypress`, never a `click`, on Enter/Space; select it exactly as a click.
      keypress: (e: L.LeafletKeyboardEvent) => {
        const k = e.originalEvent.key;
        if (k !== "Enter" && k !== " ") return;
        e.originalEvent.preventDefault(); // Space would scroll the page
        onLeftClick(entity, e as unknown as L.LeafletMouseEvent);
      },
      contextmenu: (e: L.LeafletMouseEvent) => {
        // Marker's own contextmenu must not also bubble into the map's
        // empty-space "add here" contextmenu handler (T8 wires that on the
        // map container itself).
        L.DomEvent.stopPropagation(e);
        onRightClick(entity, e);
      },
      dragend: (e: L.DragEndEvent) => {
        const latlng = (e.target as L.Marker).getLatLng();
        onDragEnd(entity, { lat: latlng.lat, lng: latlng.lng });
      },
    };
  }

  return (
    <>
      {/* jade-T12 — plants render before warehouses/customers so the
          existing z-index precedence (warehouses over customers, via
          zIndexOffset) is unaffected; plants get the same elevated
          zIndexOffset as warehouses (also a primary interaction target,
          not a demand bubble that should sit underneath). */}
      {(toggles.plants ?? true) &&
        plants.map((pl) => {
          const entity: MapEntity = { kind: "pl", entity: pl };
          return (
            <Marker
              key={pl.id}
              position={[pl.lat, pl.lng]}
              icon={plantIcon(selectedKey === `pl:${pl.id}`)}
              title={markerName("Plant", pl)}
              draggable={draggableIds.has(pl.id)}
              eventHandlers={bindEventHandlers(entity)}
              zIndexOffset={1000}
            >
              <Tooltip direction="top" offset={[0, -10]} opacity={1} className="nos-map-tooltip">
                <span className="font-semibold text-xs">
                  <EntityName type="Plant" name={formatCityState(pl.city, pl.state)} id={pl.displayCode || pl.id} />
                </span>
              </Tooltip>
            </Marker>
          );
        })}
      {toggles.warehouses &&
        warehouses.map((wh) => {
          if (wh.status === "inactive" && !toggles.showInactive) return null;
          const entity: MapEntity = { kind: "wh", entity: wh };
          return (
            <Marker
              key={wh.id}
              position={[wh.lat, wh.lng]}
              icon={warehouseIcon(wh.status, selectedKey === `wh:${wh.id}`)}
              title={markerName(warehouseTypeLabel(modelId), wh)}
              draggable={draggableIds.has(wh.id)}
              eventHandlers={bindEventHandlers(entity)}
              // Warehouses are the primary interaction target (facility-location
              // choices) — a customer's demand-radius bubble can be large enough
              // to overlap a warehouse triangle at default zoom, and Leaflet hit-
              // tests markers by paint order (last-drawn wins) with no z-index of
              // its own otherwise. This offset keeps every warehouse above every
              // customer regardless of render order, without touching customers'
              // own (default 0) zIndexOffset.
              zIndexOffset={1000}
            >
              <Tooltip direction="top" offset={[0, -10]} opacity={1} className="nos-map-tooltip">
                <span className="font-semibold text-xs">
                  <EntityName type={warehouseTypeLabel(modelId)} name={formatCityState(wh.city, wh.state)} id={wh.displayCode || wh.id} />
                </span>
              </Tooltip>
            </Marker>
          );
        })}
      {toggles.customers &&
        customers.map((cs) => {
          const entity: MapEntity = { kind: "cs", entity: cs };
          const radius = sizeByDemand ? scale.radiusOf(cs.demand) : FIXED_CUSTOMER_RADIUS;
          return (
            <Marker
              key={cs.id}
              position={[cs.lat, cs.lng]}
              icon={customerIcon(radius, cs.excluded, selectedKey === `cs:${cs.id}`)}
              title={markerName(customerTypeLabel(modelId), cs)}
              draggable={draggableIds.has(cs.id)}
              eventHandlers={bindEventHandlers(entity)}
            >
              <Tooltip direction="top" offset={[0, -6]} opacity={1} className="nos-map-tooltip">
                <span className="font-semibold text-xs">
                  <EntityName type={customerTypeLabel(modelId)} name={formatCityState(cs.city, cs.state)} id={cs.displayCode || cs.id} />
                </span>
              </Tooltip>
            </Marker>
          );
        })}
    </>
  );
}

/** F23 — Leaflet puts `title` on the marker's focusable icon, so each tab stop on the map is named ("Warehouse Allentown, PA"). */
export function markerName(type: string, e: { id: string; city?: string; state?: string; displayCode?: string }): string {
  return `${type} ${formatCityState(e.city ?? "", e.state ?? "") || e.displayCode || e.id}`;
}

/** DU-3.2 — the rendered icon size (px) of one marker, so a card can keep clear of its real envelope.
 *  `customers` must be the same population passed to <EntityMarkers> (the demand scale is computed from it). */
export function markerEnvelope(
  kind: MapEntity["kind"],
  entity: MapWarehouse | MapCustomer | MapPlant,
  opts: { customers: MapCustomer[]; sizeByDemand?: boolean; selected?: boolean },
): number {
  const selected = opts.selected ?? false;
  if (kind === "wh") return selected ? SELECTED_PX : WAREHOUSE_PX;
  if (kind === "pl") return selected ? SELECTED_PX : FACTORY_PX;
  const radius = opts.sizeByDemand
    ? makeQuintileRadius(opts.customers.map((c) => c.demand)).radiusOf((entity as MapCustomer).demand)
    : FIXED_CUSTOMER_RADIUS;
  return customerIconSize(radius, selected);
}
