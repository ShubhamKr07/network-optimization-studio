import { useMemo, useState, useEffect, useRef, type ReactNode } from "react";
import { RovingMarkerFocus } from "@/components/workspace/map/RovingMarkerFocus";
import { MapContainer, TileLayer, Polyline, Tooltip, Marker, Pane, useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import markerIcon from "leaflet/dist/images/marker-icon.png";
import markerIcon2x from "leaflet/dist/images/marker-icon-2x.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";
import type { Dataset, SolveResult, Edge, Plant } from "@workspace/api-client-react";
import { assignBandOrOverflow } from "@/lib/bands";
import { bandRangeLabel, bandsForLeg } from "@workspace/units";
import { getBandColor, getBandDash } from "@/lib/bandPalette";
import { getLegColor, isInboundLeg } from "@/lib/legPalette";
import { servingWarehouseIds } from "@/lib/warehouseFigures";
import { productRoutesFor } from "@/lib/productRoutes";
import { escapeHtml } from "@/lib/escapeHtml";
import { getMapBoundsProps, fitOptions, type CountryBounds } from "@/lib/mapBounds";
import { useToastClearance } from "@/lib/useToastClearance";
import { MapLegend } from "@/components/workspace/map/MapLegend";
import { DistanceBandBar, bandKey } from "@/components/workspace/map/DistanceBandBar";
import { InvalidateOnResize } from "@/components/workspace/map/InvalidateOnResize";
import { memoIcon, markerName } from "@/components/workspace/map/EntityMarkers";
import { factoryGlyph, customerGlyph, customerGlyphBox, warehouseShape, CUSTOMER_GLYPH_MIN_PX } from "@/components/workspace/map/markerGlyphs";
import { OUTPUT_CUSTOMER_PAINT } from "@/components/workspace/map/MapLegend";
import { formatCityState } from "@/lib/formatLocation";
import { EntityName } from "@/components/EntityName";
import { formatDistanceDisplay } from "@/lib/formatDistanceDisplay";
import { useDisplayUnit } from "@/contexts/UnitContext";
import type { CanonicalUnit } from "@workspace/units";

// T5 (workspace-fixups-2, item 4) — marker-type label by role, output-map
// side. Duplicated (not shared) from EntityMarkers.tsx's own
// warehouseTypeLabel/customerTypeLabel: this component additionally has a
// `kind` field to key off (dataset.warehouses' WarehouseCandidateKind,
// two-echelon-gold-au only), which the input-map's MapWarehouse rows don't
// carry at all — a genuinely different signature, not just a different file.
function warehouseTypeLabel(kind: string | undefined, modelId: string | undefined): string {
  if (kind === "mine") return "Mine";
  if (modelId === "transport-coal") return "Mine";
  if (modelId === "two-echelon-gold-au") return "Refinery";
  return "Warehouse";
}

function customerTypeLabel(modelId: string | undefined): string {
  if (modelId === "transport-coal") return "Station";
  return "Customer";
}

// Local — WarehouseStatusEntry was removed from the generated API types when
// Scenario.inputs became opaque (D0.1); this is a purely local rendering
// concept now, translated from the new warehouseOverrides shape by the caller.
interface WarehouseStatusEntry {
  warehouseId: string;
  status: "potential" | "forced_open" | "inactive";
}

delete (L.Icon.Default.prototype as unknown as Record<string, unknown>)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconUrl: markerIcon,
  iconRetinaUrl: markerIcon2x,
  shadowUrl: markerShadow,
});

const createWarehouseIcon = memoIcon((
  status: "potential" | "forced_open" | "inactive" | "open",
  highlighted = false,
  dimmed = false,
  multiSelected = false,
) => {
  let fill = "none";
  let stroke = "var(--map-default-stroke)";
  let strokeWidth = "2";
  let dash = "";
  let extraCircle = "";

  if (status === "open" || status === "forced_open") {
    fill = highlighted ? "var(--map-highlight)" : "var(--map-warehouse-open)";
    stroke = highlighted ? "var(--map-highlight)" : "var(--map-warehouse-open)";
  } else if (status === "inactive") {
    stroke = "var(--danger)";
    dash = 'stroke-dasharray="4"';
  }

  if (status === "forced_open") {
    extraCircle = `<circle cx="12" cy="12" r="10" fill="none" stroke="var(--map-ring-forced-open)" stroke-width="1.5" stroke-dasharray="3" />`;
  }

  const ringCircle = highlighted
    ? `<circle cx="12" cy="12" r="11" fill="none" stroke="var(--map-ring-select)" stroke-width="2" />`
    : "";
  // Multi-select ring uses a distinct violet stroke so it's visually
  // unambiguous from the amber single-select ring above, and can coexist
  // with it (a warehouse can be both single-selected and multi-selected).
  const multiSelectRing = multiSelected
    ? `<circle cx="12" cy="12" r="9" fill="none" stroke="var(--map-ring-multiselect)" stroke-width="2.5" />`
    : "";

  const opacity = dimmed ? 0.25 : 1;
  const size = highlighted ? 32 : 24;
  const anchor = highlighted ? 16 : 12;

  const svg = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" opacity="${opacity}">
    ${ringCircle}
    ${multiSelectRing}
    ${extraCircle}
    ${warehouseShape({ fill, stroke, strokeWidth: Number(strokeWidth), dashed: dash !== "" })}
  </svg>`;

  return L.divIcon({
    html: svg,
    className: "",
    iconSize: [size, size],
    iconAnchor: [anchor, anchor],
  });
});

// Sibling of createWarehouseIcon — identical status/ring/multiSelect/opacity/
// size logic, only the shape differs: a 5-point star instead of a triangle.
// Used to render the single non-overridable mine in two-echelon-gold-au
// (WarehouseCandidate.kind === "mine"); every other model's rows have
// kind undefined and still render the triangle unchanged.
const createStarIcon = memoIcon((
  status: "potential" | "forced_open" | "inactive" | "open",
  highlighted = false,
  dimmed = false,
  multiSelected = false,
) => {
  let fill = "none";
  let stroke = "var(--map-default-stroke)";
  let strokeWidth = "2";
  let dash = "";
  let extraCircle = "";

  if (status === "open" || status === "forced_open") {
    fill = highlighted ? "var(--map-highlight)" : "var(--map-warehouse-open)";
    stroke = highlighted ? "var(--map-highlight)" : "var(--map-warehouse-open)";
  } else if (status === "inactive") {
    stroke = "var(--danger)";
    dash = 'stroke-dasharray="4"';
  }

  if (status === "forced_open") {
    extraCircle = `<circle cx="12" cy="12" r="10" fill="none" stroke="var(--map-ring-forced-open)" stroke-width="1.5" stroke-dasharray="3" />`;
  }

  const ringCircle = highlighted
    ? `<circle cx="12" cy="12" r="11" fill="none" stroke="var(--map-ring-select)" stroke-width="2" />`
    : "";
  // Multi-select ring uses a distinct violet stroke so it's visually
  // unambiguous from the amber single-select ring above, and can coexist
  // with it (a warehouse can be both single-selected and multi-selected).
  const multiSelectRing = multiSelected
    ? `<circle cx="12" cy="12" r="9" fill="none" stroke="var(--map-ring-multiselect)" stroke-width="2.5" />`
    : "";

  const opacity = dimmed ? 0.25 : 1;
  const size = highlighted ? 32 : 24;
  const anchor = highlighted ? 16 : 12;

  // Standard 5-point star centered in the same 24x24 viewBox as the
  // triangle, outer radius ~10 / inner ~3.8 so it roughly matches the
  // triangle's visual weight (which spans y=2..20, x=2..22).
  const svg = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" opacity="${opacity}">
    ${ringCircle}
    ${multiSelectRing}
    ${extraCircle}
    <path d="M12 2L14.2 8.9L21.5 8.9L15.6 13.2L17.9 20.1L12 15.8L6.1 20.1L8.4 13.2L2.5 8.9L9.8 8.9Z" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" ${dash} />
  </svg>`;

  return L.divIcon({
    html: svg,
    className: "",
    iconSize: [size, size],
    iconAnchor: [anchor, anchor],
  });
});

// jade-B1 (#2) — Output Map plant marker: reuses the input-map square symbol
// (markerGlyphs.factoryGlyph) rather than a hand-drawn copy, so it can
// never visually drift from the Input Map's own plant icon. A plant has no
// status/selection vocabulary of its own (see EntityMarkers.tsx's own
// comment), so — unlike createWarehouseIcon/createStarIcon — this takes no
// status/highlight arguments; it's a fixed icon.
const createPlantIcon = memoIcon((dimmed = false): L.DivIcon => {
  return L.divIcon({
    html: dimmed ? factoryGlyph().replace("<svg ", '<svg opacity="0.25" ') : factoryGlyph(),
    className: "",
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  });
});

// MUX-6 — an Output Map customer is a house glyph Marker (was a CircleMarker path), so it joins
// RovingMarkerFocus' single tab stop and carries a title. Every visual input is an argument (memoIcon key).
const createCustomerIcon = memoIcon((sizePx: number, fill: string, stroke: string, strokeWidth: number, dimmed: boolean): L.DivIcon => {
  const box = customerGlyphBox(sizePx);
  return L.divIcon({
    html: customerGlyph(sizePx, fill, false, { ...OUTPUT_CUSTOMER_PAINT, stroke, strokeWidth, fillOpacity: dimmed ? 0.15 : OUTPUT_CUSTOMER_PAINT.fillOpacity }),
    className: "cs-marker",
    iconSize: [box, box],
    iconAnchor: [box / 2, box / 2],
  });
});

function MapClickDeselect({ onDeselect }: { onDeselect: () => void }) {
  useMapEvents({ click: onDeselect });
  return null;
}

// jade-B1 (#2, spec §3 "Bounds constraint" + review R-plan-4) — union of
// marker coordinates, degenerate-guarded. Returns null (not a bounds box)
// when fewer than 2 finite [lat,lng] pairs are present, so callers can chain
// a fallback (rendered markers -> all effective entities -> manifest
// countryBounds) instead of ever computing a box from 0-1 points.
type LatLngTuple = [number, number];

function boundsFromCoords(coords: LatLngTuple[]): [LatLngTuple, LatLngTuple] | null {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  let count = 0;
  for (const [lat, lng] of coords) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    count++;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  if (count < 2) return null;
  return [[minLat, minLng], [maxLat, maxLng]];
}

// Minimum padding (degrees) applied to every axis so a box degenerate on
// one axis (e.g. two markers sharing a latitude, or ultimately a single
// manifest fallback point) never yields a zero-area Leaflet maxBounds —
// "always PAD so a single point never yields degenerate bounds" (spec §3).
const MIN_BOUNDS_PAD_DEG = 1.5;

function padBounds([[minLat, minLng], [maxLat, maxLng]]: [LatLngTuple, LatLngTuple]): [LatLngTuple, LatLngTuple] {
  const latPad = Math.max((maxLat - minLat) * 0.1, MIN_BOUNDS_PAD_DEG);
  const lngPad = Math.max((maxLng - minLng) * 0.1, MIN_BOUNDS_PAD_DEG);
  return [[minLat - latPad, minLng - lngPad], [maxLat + latPad, maxLng + lngPad]];
}

// E5.1: fits the map to the model's manifest-derived bounds on mount (and
// whenever the bounds themselves change, e.g. switching lab/model) rather
// than guessing a fixed zoom level.
// ERR-2: keyed on the four numbers, not the array — NetworkMap rebuilds that
// array every render, so an identity dependency refit (and undid the user's
// zoom) on ANY re-render.
function FitBounds({ bounds, reserveBottom }: { bounds: [[number, number], [number, number]]; reserveBottom: () => number }) {
  const map = useMap();
  const [[s, w], [n, e]] = bounds;
  useEffect(() => {
    // MPR-6 (F33) / MUX-5 (F32) — fit tight to the drawn markers with 5 % padding.
    const { x, y } = map.getSize();
    map.fitBounds([[s, w], [n, e]], fitOptions(x, y, reserveBottom()));
  }, [map, s, w, n, e]); // reserveBottom is read at fit time only; it must not refit on re-render
  return null;
}

interface PopupInfo {
  lat: number;
  lng: number;
  customerCity: string;
  customerState: string;
  // DU-3.4 — every serving warehouse's display name (several = split sourcing, Q9).
  warehouses: string[];
  distanceMi: number;
  band: number;
  // DU-2.2 — the band's range text ("≤ 250 mi", "> 1,000 mi"), from the
  // units bandRangeLabel authority; never hand-rolled here.
  bandLabelText: string;
  // DU-3.4 — per-product routes (JADE/Super). All fields pre-formatted; the
  // builder escapes them at render.
  products?: { name: string; warehouse: string; outbound: string; sources: string[] }[];
}

// C4.11 — pure popup-markup builder, extracted so the distance unit is
// verifiable without driving Leaflet's imperative L.popup() through jsdom.
// chen-bands-units, Part D "No fallback unit — reads": `distanceUnit` is the
// ALREADY-RESOLVED effective display unit label (never a canonical guess) —
// `null` means the canonical unit hasn't resolved yet (e.g. the manifest is
// still loading), in which case the whole "Distance: <value> <unit>" line
// renders a loading placeholder instead of ever defaulting to "mi". This
// function stays pure (no hook) — the caller (CustomerPopup) is responsible
// for resolving the unit via useDisplayUnit() and converting `info.distanceMi`
// before calling this.
export function buildCustomerPopupHtml(info: PopupInfo, distanceUnit: CanonicalUnit | null = null): string {
  const color = getBandColor(info.band);
  const distanceLine = distanceUnit == null ? "—" : `${formatDistanceDisplay(info.distanceMi)} ${distanceUnit}`;
  const split = info.warehouses.length > 1;
  const warehouseText = split ? `Split across ${info.warehouses.length} warehouses` : (info.warehouses[0] ?? "");
  // A split customer has no single distance/band: each product row carries its own.
  const summary = split ? "" : `
        <div style="margin-bottom:3px;color:var(--text-body)">
          <span style="color:var(--text-muted)">Distance:</span>
          <strong style="margin-left:4px;font-family:var(--app-font-mono)">${escapeHtml(distanceLine)}</strong>
        </div>
        <div style="display:flex;align-items:center;gap:5px;color:var(--text-body)">
          <span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${color};flex-shrink:0"></span>
          <strong style="font-family:var(--app-font-mono)">${escapeHtml(info.bandLabelText)}</strong>
        </div>`;
  const products = (info.products ?? []).map((p) => `
        <div style="margin-top:6px;padding-top:4px;border-top:1px solid var(--line);color:var(--text-body)">
          <strong>${escapeHtml(p.name)}</strong> <span style="color:var(--text-muted)">via</span> ${escapeHtml(p.warehouse)}
          <div style="font-family:var(--app-font-mono)">${escapeHtml(p.outbound)}</div>
          ${p.sources.map((src) => `<div style="color:var(--text-muted)">${escapeHtml(src)}</div>`).join("")}
        </div>`).join("");
  return `
      <div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.6;min-width:150px">
        <div style="font-weight:700;font-size:13px;margin-bottom:6px;border-bottom:1px solid var(--line);padding-bottom:4px">
          ${escapeHtml(info.customerCity)}, ${escapeHtml(info.customerState)}
        </div>
        <div style="margin-bottom:3px;color:var(--text-body)">
          <span style="color:var(--text-muted)">Warehouse:</span>
          <strong style="margin-left:4px">${escapeHtml(warehouseText)}</strong>
        </div>${summary}${products}
      </div>
    `;
}

// `distanceUnit` here is the CANONICAL unit (from the active model's
// manifest), not yet converted — this component resolves the real display
// unit via useDisplayUnit() and converts `info.distanceMi` (itself already
// canonical) before handing off to the pure buildCustomerPopupHtml above.
// `null`/`undefined` (unresolved canonical) propagates straight through as
// `null`, never defaulting to "mi".
function CustomerPopup({ info, onClose, distanceUnit }: { info: PopupInfo; onClose: () => void; distanceUnit: CanonicalUnit | null | undefined }) {
  const map = useMap();
  const unit = useDisplayUnit();
  const canonicalResolved = distanceUnit != null;
  const resolvedUnitLabel = canonicalResolved ? unit.effectiveUnit(distanceUnit) : null;
  const displayDistance = canonicalResolved ? unit.toDisplay(info.distanceMi, distanceUnit) : info.distanceMi;

  useEffect(() => {
    const content = buildCustomerPopupHtml({ ...info, distanceMi: displayDistance }, resolvedUnitLabel);

    // The popup opens ABOVE its point and Leaflet never flips it, so a tall
    // (multi-product) one would poke out of the map's top, clipping its header
    // and close button. Bound its (scrolling) content by the room above the
    // point minus the popup chrome (content margins 26 + wrapper 2 + tip 20 +
    // offset 4 + margin 8 = 60). The map's maxBounds can block autoPan, so the
    // bound is what guarantees the fit. The floor only keeps a sliver visible:
    // a point within ~100px of the top has no room above it by construction.
    const fitHeight = () => Math.max(40, map.latLngToContainerPoint([info.lat, info.lng]).y - 60);
    const popup = L.popup({
      closeButton: true,
      maxHeight: fitHeight(),
      autoPan: true,
      autoPanPadding: [16, 16],
      offset: [0, -4],
    })
      .setLatLng([info.lat, info.lng])
      .setContent(content)
      .openOn(map);

    const handleClose = (e: L.PopupEvent) => {
      if (e.popup === popup) onClose();
    };
    map.on("popupclose", handleClose);
    // The point moves on zoom, so the room above it does too. autoPan only on
    // zoomend: on moveend/resize, update()'s autoPan stops the map's in-flight
    // pan, which fires moveend synchronously; maxBounds starts a new pan and
    // refit stops it again — unbounded recursion (Sentry SCND_STUDIO-4/5).
    const refit = (e: L.LeafletEvent) => {
      popup.options.maxHeight = fitHeight();
      popup.options.autoPan = e.type === "zoomend";
      popup.update();
    };
    map.on("zoomend moveend resize", refit);

    return () => {
      map.off("popupclose", handleClose);
      map.off("zoomend moveend resize", refit);
      map.closePopup(popup);
    };
  }, [info.customerCity, info.warehouses.join("|"), displayDistance, info.band, resolvedUnitLabel, info.bandLabelText, JSON.stringify(info.products)]);

  return null;
}

interface NetworkMapProps {
  /** RRT-2 — decoded road shapes keyed "<leg ?? ''>|<fromId>|<toId>"; a lane with one is drawn along it (only `positions` change). */
  roadShapes?: ReadonlyMap<string, [number, number][]>;
  dataset: Dataset;
  warehouseStatuses: WarehouseStatusEntry[];
  result: SolveResult | null;
  showRoutes: boolean;
  // E1.1: bands are presentation state — route/marker colors are
  // recomputed from these client-side, not from each edge's stored
  // `.band` (which reflects the bands at solve time and goes stale the
  // moment a student edits them without re-solving).
  bands: number[];
  // DU-2.2 (PR2-3) — canonical boundaries used ONLY for band range LABELS
  // (popup, hover); falls back to `bands`. Colour/dash classification stays
  // on `bands`, which is [] in Leg/None lane modes.
  labelBands?: number[];
  // DU-4.1 — inbound-leg band set (two-echelon), classified per edge via
  // bandsForLeg. Absent/[] -> inbound edges use `bands` (today's behaviour).
  inboundBands?: number[];
  // E5.1: the active model's manifest countryBounds — falls back to a
  // continental-US default when not yet loaded/available.
  countryBounds?: CountryBounds;
  // Multi-select (shift/ctrl-click) is lifted state, independent of this
  // component's own single-select filter/inspect state above — Studio.tsx
  // owns it so it can render a bulk-edit toolbar outside this component.
  multiSelectedWarehouseIds: string[];
  multiSelectedCustomerIds: string[];
  onToggleWarehouseMultiSelect: (id: string) => void;
  onToggleCustomerMultiSelect: (id: string) => void;
  // A3.1 (Output Map tab) — independent marker-visibility toggles. Deliberately
  // NOT dataset filtering: a route's endpoints are looked up via
  // dataset.warehouses.find()/dataset.customers.find() below, so emptying
  // either array to hide markers would also silently drop every route
  // touching that entity — exactly the "Lanes on, Warehouses off" combination
  // the Output Map tab's independently-toggleable layers require. These props
  // gate ONLY marker rendering; route/tooltip/popup lookups keep using the
  // full dataset regardless. Both default to true (undefined = on) so every
  // existing caller (Studio.tsx, tests) is unaffected without passing them.
  showWarehouseMarkers?: boolean;
  showCustomerMarkers?: boolean;
  // T6/R7 (Output Map only) — when true, renders only warehouses the solver
  // actually opened (getStatus resolves "open"/"forced_open"); every other
  // candidate's MARKER is omitted. Deliberately narrower than
  // showWarehouseMarkers: routes/tooltips/popups still resolve against the
  // full `dataset` regardless (an opened warehouse's route always finds its
  // endpoint), and closed warehouses never have routes in the first place
  // (the solver only ever emits edges from opened ones), so this can't
  // orphan a polyline the way filtering `dataset` itself would. Defaults to
  // false so every existing caller (Studio.tsx, Input Map, tests) renders
  // every candidate exactly as before.
  hideClosedWarehouses?: boolean;
  // B2.2-T4 (A4) — CANONICAL unit each edge's `distance` is reported in,
  // sourced from the active model's manifest (ModelInfo.distanceUnit) by the
  // caller. chen-bands-units, Part D "No fallback unit — reads":
  // `undefined`/`null` means the canonical unit hasn't resolved yet — every
  // distance VALUE and unit LABEL this component renders (route hover
  // tooltip, customer popup, legend) shows a loading placeholder instead of
  // ever guessing "mi". This is the model's canonical unit, NOT necessarily
  // what's shown on screen — useDisplayUnit() (the global auto/km/mi toggle)
  // decides the actually-rendered unit from this value.
  distanceUnit?: CanonicalUnit | null;
  // jade-T13 — per-leg lane visibility (the notebook's inbound/outbound/
  // combined layer toggles generalize to "which legs are visible"). When
  // undefined (every existing caller/model), every route renders exactly as
  // before — this is additive-only. When provided, an edge renders only if
  // its `leg` is included; an edge with no `leg` (single-echelon models)
  // still renders unconditionally, since the leg concept doesn't apply to
  // it. Wiring the actual checkboxes into the Output Map tab is T15.5's job
  // (Workspace.tsx integration) — this prop is the seam it consumes.
  visibleLegs?: string[];
  // jade-B1 (#2) — Chapter 9 JADE's third map-entity kind (square marker,
  // supply role, no status/open-close decision — see spec §3 "Approach").
  // A SEPARATE prop, NOT a `kind: "plant"` warehouses variant: the generated
  // WarehouseCandidateKind permits only "mine" | "facility", so folding
  // plants into `dataset.warehouses` with a 3rd kind would force an
  // OpenAPI/codegen change for no benefit. Optional, default `[]` — every
  // non-JADE caller (and every existing test literal) renders exactly as
  // before. Authoritative for plant markers AND for resolving an inbound
  // (`plant_to_warehouse`) edge's `fromId` — the pre-existing
  // `dataset.warehouses`-fold lookup (Workspace.tsx's
  // jadePlantsAsWarehouseCandidates) remains only as a compatibility
  // fallback below, not the marker source.
  plants?: Plant[];
  // jade-B1 (#2) — independent layer-visibility toggle for plant markers,
  // mirroring showWarehouseMarkers/showCustomerMarkers. Deliberately NOT
  // folded into showWarehouseMarkers: a plant is never subject to
  // hideClosedWarehouses either (it's not a facility-location choice), so it
  // needs its own toggle, not the warehouse one. Default `true`.
  showPlantMarkers?: boolean;
  // T5 (workspace-fixups-2, item 4) — the active model's id, used ONLY to
  // resolve a marker's `<Type>` tooltip label (gold-au facility -> Refinery,
  // transport-coal customer-role -> Station) when `kind` alone can't
  // disambiguate. Optional, default undefined -> every existing caller
  // (Studio.tsx, tests, OutputMapTab pre-T9) renders today's generic
  // Warehouse/Customer labels unchanged.
  modelId?: string;
  // T5 (workspace-fixups-2, item 4) — canonical id -> human display id
  // (item-2 fallback contract: prefer a scenario-added entity's display
  // code, else the canonical id). Optional, default `{}` so every existing
  // caller renders `displayIdById[id] ?? id` = `id`, unchanged from today's
  // raw-id tooltip. INT (T9) feeds this from the solved-snapshot
  // `outputIdentityById`.
  displayIdById?: Record<string, string>;
  // DU-3.3 — fires (from an effect) with the filtered warehouse id, or null,
  // so the Output Map tab's narrative can follow the selection.
  onWarehouseSelectionChange?: (id: string | null) => void;
  // MUX-5 (D-24) — band toggles: keys from bandKey(). A hidden band's lanes are
  // not drawn and the customers it serves are faded. The bar renders only when
  // onToggleBand is given (so it is inside the element the PNG export captures).
  hiddenBands?: ReadonlySet<string>;
  onToggleBand?: (key: string) => void;
  /** MMO-3: rendered at the very bottom of the bottom stack, below the band bar (the result summary box). */
  bottomSlot?: ReactNode;
}

const NO_HIDDEN_BANDS: ReadonlySet<string> = new Set();

export function NetworkMap({
  dataset, warehouseStatuses, result, showRoutes, bands, labelBands, inboundBands, countryBounds,
  multiSelectedWarehouseIds, multiSelectedCustomerIds,
  onToggleWarehouseMultiSelect, onToggleCustomerMultiSelect,
  showWarehouseMarkers = true, showCustomerMarkers = true,
  hideClosedWarehouses = false, distanceUnit, visibleLegs,
  plants = [], showPlantMarkers = true, modelId, displayIdById = {}, onWarehouseSelectionChange,
  hiddenBands = NO_HIDDEN_BANDS, onToggleBand, bottomSlot, roadShapes,
}: NetworkMapProps) {
  const displayUnit = useDisplayUnit();
  const bottomStackRef = useRef<HTMLDivElement>(null);
  useToastClearance(bottomStackRef);
  // chen-bands-units, Part D "No fallback unit — reads" — resolved once here
  // and reused by both the route hover tooltip and the customer popup below,
  // so there is exactly one place that decides "unresolved" for this
  // component. `null` propagates through unconverted (never "mi").
  const canonicalResolved = distanceUnit != null;
  const effectiveDistanceUnitLabel = canonicalResolved ? displayUnit.effectiveUnit(distanceUnit) : null;
  const formatEdgeDistance = (raw: number): string =>
    canonicalResolved ? `${formatDistanceDisplay(displayUnit.toDisplay(raw, distanceUnit))} ${effectiveDistanceUnitLabel}` : "—";
  const rangeText = (distance: number): string => {
    const lb = labelBands ?? bands;
    return canonicalResolved
      ? bandRangeLabel(assignBandOrOverflow(distance, lb), lb.map((b) => displayUnit.toDisplay(b, distanceUnit)), effectiveDistanceUnitLabel!)
      : "—";
  };
  const mapBounds = getMapBoundsProps(countryBounds);
  // react-leaflet's MapContainer only applies center/maxBounds/minZoom at
  // construction — they are NOT reactive props. GET /api/models (the source
  // of countryBounds) and GET /dataset are independent queries with no
  // guaranteed ordering; if dataset resolves first, NetworkMap's first mount
  // captures FALLBACK_BOUNDS (continental US) into an immutable Leaflet
  // maxBounds. FitBounds's imperative fitBounds() call below DOES fire once
  // the real bounds arrive, but with maxBoundsViscosity=1.0 the frozen US
  // maxBounds fights it and clamps the view back — the map effectively gets
  // stuck showing the US even for an Australia-bounded model. Keying the
  // MapContainer on the resolved bounds forces a full remount (fresh Leaflet
  // instance, correct init props) the moment the real countryBounds lands,
  // instead of trying to mutate a Leaflet option that was never designed to
  // be mutated after construction.
  //
  // jade-B1 (#2, spec §3 "Bounds constraint") — the effective bounds/mapKey
  // below now derive from the union of marker coordinates rather than
  // `countryBounds` alone (computed further down, once `getStatus` exists);
  // `mapBounds.maxBounds`/`.minZoom` from `countryBounds` remain the
  // degenerate-guard's LAST-resort fallback tier.
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string | null>(null);
  // A re-solve may close the selected warehouse; its filter would dim every lane.
  useEffect(() => { setSelectedWarehouseId(null); }, [result]);
  useEffect(() => { onWarehouseSelectionChange?.(selectedWarehouseId); }, [selectedWarehouseId, onWarehouseSelectionChange]);

  const { maxDemand, minDemand } = useMemo(() => {
    let max = 0;
    let min = Infinity;
    dataset.customers.forEach((c) => {
      if (c.demand > max) max = c.demand;
      if (c.demand < min) min = c.demand;
    });
    return { maxDemand: max, minDemand: min };
  }, [dataset.customers]);

  const scaleDemand = (demand: number) => {
    if (maxDemand === minDemand) return 5;
    return 3 + ((demand - minDemand) / (maxDemand - minDemand)) * 5;
  };

  const openWarehouseIds = (result?.details as { openWarehouseIds?: string[] } | undefined)?.openWarehouseIds;

  const getStatus = (whId: string) => {
    const entry = warehouseStatuses.find((w) => w.warehouseId === whId);
    if (result && openWarehouseIds?.includes(whId)) return "open";
    return entry ? entry.status : "potential";
  };

  // jade-B1 (#2, spec §3 "Bounds constraint" + review R-plan-4) — mirrors the
  // route-pane/marker-loop's own hideClosedWarehouses predicate exactly (a
  // mine is always visible; every other candidate only when open/forced_open
  // under hideClosedWarehouses), so the bounds union never disagrees with
  // what's actually rendered.
  const isWarehouseRenderedForBounds = (w: { id: string; kind?: string }) => {
    if (!hideClosedWarehouses) return true;
    if (w.kind === "mine") return true;
    const status = getStatus(w.id);
    return status === "open" || status === "forced_open";
  };

  // Tier 1: union of the coordinates actually being rendered right now
  // (respects every layer toggle + hideClosedWarehouses) — "every plant is
  // visible" (OQ-1) without a wider fitBounds() call being clamped back by
  // maxBoundsViscosity=1.0 (P2-6), since this same union also becomes
  // maxBounds itself below.
  const renderedCoords: LatLngTuple[] = [
    ...(showPlantMarkers ? plants.map((p): LatLngTuple => [p.lat, p.lng]) : []),
    ...(showWarehouseMarkers
      ? dataset.warehouses.filter(isWarehouseRenderedForBounds).map((w): LatLngTuple => [w.lat, w.lng])
      : []),
    ...(showCustomerMarkers ? dataset.customers.map((c): LatLngTuple => [c.lat, c.lng]) : []),
  ];
  // Tier 2 (degenerate-bounds guard, review R-plan-4): every effective
  // entity's coordinates regardless of toggle state — used only when Tier 1
  // has fewer than 2 valid coords (every layer off, or a single marker).
  const allEntityCoords: LatLngTuple[] = [
    ...plants.map((p): LatLngTuple => [p.lat, p.lng]),
    ...dataset.warehouses.map((w): LatLngTuple => [w.lat, w.lng]),
    ...dataset.customers.map((c): LatLngTuple => [c.lat, c.lng]),
  ];
  // Tier 3: the manifest's own countryBounds (or the continental-US
  // fallback), used only when even Tier 2 can't form a real box (e.g. a
  // dataset with a single total entity).
  const rawBounds = boundsFromCoords(renderedCoords) ?? boundsFromCoords(allEntityCoords) ?? mapBounds.maxBounds;
  const effectiveBounds = padBounds(rawBounds);
  const effectiveCenter: LatLngTuple = [
    (effectiveBounds[0][0] + effectiveBounds[1][0]) / 2,
    (effectiveBounds[0][1] + effectiveBounds[1][1]) / 2,
  ];
  // This union — not countryBounds alone — now drives maxBounds, FitBounds's
  // target, AND the remount key together (P2-6): react-leaflet's maxBounds
  // is construction-time-only, so a genuinely different box requires a full
  // MapContainer remount, exactly like the pre-existing countryBounds-keyed
  // remount this replaces/generalizes.
  const mapKey = `${effectiveBounds[0].join(",")}_${effectiveBounds[1].join(",")}`;

  // Edges: fromId=warehouseId, toId=customerId (Phase 3.5 G2.1 model-agnostic shape).
  const assignmentMap = useMemo(() => {
    if (!result) return new Map<string, Edge>();
    return new Map(result.edges.map((e) => [e.toId, e]));
  }, [result]);

  // Set of customer IDs assigned to the currently selected warehouse
  const warehouseCustomerIds = useMemo(() => {
    if (!selectedWarehouseId || !result) return null;
    const ids = new Set<string>();
    result.edges.forEach((e) => {
      if (e.fromId === selectedWarehouseId) ids.add(e.toId);
    });
    return ids;
  }, [selectedWarehouseId, result]);

  // jade-T13 — routes actually drawn on the map: result.edges, filtered by
  // visibleLegs (undefined = show all, unchanged for every existing model),
  // then coalesced by (leg,fromId,toId) summing flow. JADE's envelope emits
  // one inbound edge per positive (plant,warehouse,product) flow, so two
  // products shipped between the same plant->warehouse pair would otherwise
  // draw two overlapping polylines with a colliding React key — the
  // underlying result and the Flows grid stay per-product; this coalescing
  // is purely a map-rendering concern (spec §4). For every other model this
  // is a no-op (each (leg,fromId,toId) triple is already unique).
  const routeEdges = useMemo(() => {
    if (!result) return [];
    const grouped = new Map<string, Edge>();
    for (const edge of result.edges) {
      if (visibleLegs !== undefined && edge.leg != null && !visibleLegs.includes(edge.leg)) continue;
      const key = `${edge.leg ?? ""}|${edge.fromId}|${edge.toId}`;
      const existing = grouped.get(key);
      if (existing) {
        grouped.set(key, { ...existing, flow: existing.flow + edge.flow, productId: undefined });
      } else {
        grouped.set(key, edge);
      }
    }
    return Array.from(grouped.values());
  }, [result, visibleLegs]);

  // Build popup info for the selected customer
  const popupBase = useMemo<Omit<PopupInfo, "bandLabelText" | "products"> | null>(() => {
    if (!selectedCustomerId || !result) return null;
    const edge = assignmentMap.get(selectedCustomerId);
    if (!edge) return null;
    const customer = dataset.customers.find((c) => c.id === selectedCustomerId);
    const warehouse = dataset.warehouses.find((w) => w.id === edge.fromId);
    if (!customer || !warehouse) return null;
    const warehouses = servingWarehouseIds(result, selectedCustomerId).flatMap((id) => {
      const w = dataset.warehouses.find((x) => x.id === id);
      return w ? [formatCityState(w.city, w.state)] : [];
    });
    return {
      lat: customer.lat,
      lng: customer.lng,
      customerCity: (customer as unknown as { city?: string }).city ?? "",
      customerState: (customer as unknown as { state?: string }).state ?? "",
      warehouses,
      distanceMi: edge.distance,
      // jade-B1 (#1 all-site overflow) — assignBandOrOverflow so a
      // beyond-highest-boundary distance gets the OVERFLOW_BAND sentinel
      // (-1) here too, not folded into the last real band.
      band: assignBandOrOverflow(edge.distance, bands),
    };
  }, [selectedCustomerId, result, assignmentMap, dataset, bands]);
  const productRoutes = useMemo(
    () => (selectedCustomerId && result ? productRoutesFor(result, dataset, selectedCustomerId) : []),
    [selectedCustomerId, result, dataset],
  );
  const placeName = (id: string): string => {
    const p = dataset.warehouses.find((w) => w.id === id) ?? plants.find((x) => x.id === id);
    return p ? formatCityState(p.city, p.state) : id;
  };
  const popupInfo: PopupInfo | null = popupBase && {
    ...popupBase,
    bandLabelText: rangeText(popupBase.distanceMi),
    products: productRoutes.map((r) => ({
      name: r.productName,
      warehouse: placeName(r.warehouseId),
      outbound: `${formatEdgeDistance(r.outboundDistance)} · ${rangeText(r.outboundDistance)}`,
      sources: r.sources.map((src) => `from ${placeName(src.sourceId)}: ${src.flow.toLocaleString()} (${formatEdgeDistance(src.distance)})`),
    })),
  };

  const hasCustomerSelection = selectedCustomerId !== null && popupInfo !== null;
  const hasWarehouseFilter = selectedWarehouseId !== null && warehouseCustomerIds !== null;

  const handleDeselect = () => {
    setSelectedCustomerId(null);
    setSelectedWarehouseId(null);
  };

  const handleWarehouseClick = (whId: string, status: string, e: L.LeafletMouseEvent) => {
    L.DomEvent.stopPropagation(e);
    if (e.originalEvent.shiftKey || e.originalEvent.ctrlKey || e.originalEvent.metaKey) {
      // The mine (kind="mine", two-echelon only) is not an overridable entity,
      // so it is excluded from multi-select; it still renders as a marker.
      const wh = dataset.warehouses.find(w => w.id === whId);
      if (wh?.kind !== "mine") onToggleWarehouseMultiSelect(whId);
      return;
    }
    // Only filter by open/forced_open warehouses that have assignments
    if (status !== "open" && status !== "forced_open") return;
    setSelectedCustomerId(null);
    setSelectedWarehouseId((prev) => (prev === whId ? null : whId));
  };

  // Determine if a customer is "in focus" based on the active selection mode
  const selectCustomer = (id: string, multi: boolean) => {
    if (multi) {
      onToggleCustomerMultiSelect(id);
      return;
    }
    setSelectedWarehouseId(null);
    setSelectedCustomerId((prev) => (prev === id ? null : id));
  };

  const isCustomerFocused = (customerId: string) => {
    if (hasWarehouseFilter) return warehouseCustomerIds!.has(customerId);
    if (hasCustomerSelection) return customerId === selectedCustomerId;
    return true;
  };

  const anySelection = hasCustomerSelection || hasWarehouseFilter;

  // DU-3.3 — the lanes kept bright per selection, on ALL legs (Q3): a
  // warehouse keeps its outbound lanes + the inbound lanes into it; a
  // customer keeps its own lanes + the inbound lanes into every warehouse
  // serving it (split sourcing included). `touchedIds` = their endpoints, so
  // an unconnected mine/plant dims.
  const { focusEdgeKeys, touchedIds } = useMemo(() => {
    const keys = new Set<string>();
    const ids = new Set<string>();
    if (!result) return { focusEdgeKeys: keys, touchedIds: ids };
    let wanted: Set<string> | null = null;
    if (selectedWarehouseId) wanted = new Set([selectedWarehouseId]);
    else if (selectedCustomerId) wanted = new Set(servingWarehouseIds(result, selectedCustomerId));
    if (!wanted) return { focusEdgeKeys: keys, touchedIds: ids };
    for (const e of result.edges) {
      const inbound = isInboundLeg(e.leg);
      const hit = inbound
        ? wanted.has(e.toId)
        : selectedWarehouseId ? e.fromId === selectedWarehouseId : e.toId === selectedCustomerId;
      if (hit) { keys.add(`${e.fromId}|${e.toId}`); ids.add(e.fromId); ids.add(e.toId); }
    }
    return { focusEdgeKeys: keys, touchedIds: ids };
  }, [result, selectedWarehouseId, selectedCustomerId]);

  const separateInbound = !!inboundBands && inboundBands.length > 0 && JSON.stringify(inboundBands) !== JSON.stringify(bands);

  const hintText = (() => {
    if (hasWarehouseFilter) return "Click warehouse again or map background to reset";
    if (showRoutes && result) return "Click a warehouse to filter its customers · Click a customer to inspect its route";
    return null;
  })();

  return (
    <div className="relative w-full h-full flex flex-col min-h-0 bg-card border rounded-lg overflow-hidden shadow-sm">
      <MapContainer
        key={mapKey}
        center={effectiveCenter}
        zoom={4}
        minZoom={mapBounds.minZoom}
        maxBounds={effectiveBounds}
        maxBoundsViscosity={1.0}
        className="w-full flex-1 z-0"
        zoomControl={false}
        boxZoom={false}
      >
        <RovingMarkerFocus />
        {/* a zero-area box (every marker on one point) would zoom to the max; use the padded box then */}
        <FitBounds
          bounds={rawBounds[0][0] < rawBounds[1][0] || rawBounds[0][1] < rawBounds[1][1] ? rawBounds : effectiveBounds}
          // the bar's height + its 28 px bottom offset + the 8 px stack gap (bottom-7, gap-2): markers fit above it
          reserveBottom={() => { const q = (id: string) => bottomStackRef.current?.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.offsetHeight ?? 0; const h = q("distance-band-bar") + q("result-summary-box"); return h > 0 ? h + 36 : 0; }}
        />
        <InvalidateOnResize />
        <MapClickDeselect onDeselect={handleDeselect} />

        {popupInfo && (
          <CustomerPopup
            info={popupInfo}
            onClose={() => setSelectedCustomerId(null)}
            distanceUnit={distanceUnit}
          />
        )}

        <TileLayer
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution="© OpenStreetMap contributors"
        />

        {/* Route lines in a dedicated pane below customer circles (z-index 350) */}
        <Pane name="routePane" style={{ zIndex: 350 }}>
          {showRoutes &&
            routeEdges.map((edge) => {
              // Two-echelon models' first/"inbound" leg (mine_to_refinery,
              // and jade-T13's plant_to_warehouse) has fromId=source,
              // toId=facility — BOTH warehouse-role entities in
              // dataset.warehouses, not dataset.customers. Every other edge
              // (every single-echelon model, and each model's own second/
              // "outbound" leg) is the usual fromId=warehouse, toId=customer
              // shape. Looking an inbound leg's toId up in dataset.customers
              // always fails (no such customer id), silently dropping the
              // route from the map — classify by semantic role
              // (isInboundLeg), never a per-model/per-leg-string ternary.
              const isInboundEdge = isInboundLeg(edge.leg);
              const toEntity = isInboundEdge
                ? dataset.warehouses.find((w) => w.id === edge.toId)
                : dataset.customers.find((c) => c.id === edge.toId);
              // jade-B1 (#2, spec §3 "Effective plants incl. scenario-added")
              // — an inbound edge's fromId is a plant for JADE. `plants` (the
              // new prop) is now authoritative; dataset.warehouses.find(...)
              // remains only as a compatibility fallback for callers that
              // still fold plants into dataset.warehouses (pre-INT
              // Workspace.tsx) or for every non-JADE two-echelon model (Ch10
              // mine_to_refinery), whose source entity genuinely does live in
              // dataset.warehouses and has no `plants` prop at all.
              const fromEntity = isInboundEdge
                ? (plants.find((p) => p.id === edge.fromId) ?? dataset.warehouses.find((w) => w.id === edge.fromId))
                : dataset.warehouses.find((w) => w.id === edge.fromId);
              if (!toEntity || !fromEntity) return null;

              // DU-3.3 — every leg dims unless it is in the selection's focus set.
              const focused = !anySelection || focusEdgeKeys.has(`${edge.fromId}|${edge.toId}`);
              const dimmed = anySelection && !focused;

              // jade-B1 (#1 all-site overflow + JADE leg-vs-band coloring
              // resolution, spec §2) — the "Color lanes: Distance band"
              // toggle governs a two-echelon edge's color, using the SAME
              // empty-bands-array-means-off encoding OutputMapTab already
              // uses for every model's own "Plain" lane mode (laneColour
              // "leg"/"none" -> bands=[]): when bands is non-empty (laneColour "band",
              // the default post-solve state), distance-band coloring wins
              // for EVERY edge, JADE/Ch10 included, via assignBandOrOverflow
              // so an out-of-range lane gets the distinct overflow color
              // instead of folding into the last band. When bands is empty
              // (laneColour "leg"/"none"), a two-echelon edge falls back to its leg
              // color (green inbound / red outbound) exactly as before; a
              // single-echelon edge (no leg) still resolves via
              // assignBandOrOverflow(distance, []), which returns band 0 —
              // unchanged "Plain" behavior.
              // DU-4.1 — each leg classifies against ITS OWN set (bandsForLeg). In
              // leg/plain mode bands is [] and so is inboundBands (OutputMapTab).
              const edgeBands = bandsForLeg(edge.leg, { distanceBands: bands, inboundDistanceBands: inboundBands });
              const bandIndex = assignBandOrOverflow(edge.distance, edgeBands);
              if (edgeBands.length > 0 && hiddenBands.has(bandKey(separateInbound && isInboundEdge, bandIndex))) return null;
              const bandColor = getBandColor(bandIndex);
              // DU-1.2: pattern only when lanes are coloured by band; leg/plain
              // mode (bands = []) stays solid.
              const bandDash = edgeBands.length > 0 ? getBandDash(bandIndex) : undefined;
              const legColor = getLegColor(edge.leg);
              const routeColor = legColor != null && edgeBands.length === 0 ? legColor : bandColor;

              return (
                <Polyline
                  key={`route-${edge.leg ?? "none"}-${edge.fromId}-${edge.toId}`}
                  positions={(() => {
                    // RRT-2 (RT-5): the true endpoints bracket the shape, since a routing point can sit far from its marker.
                    const shape = roadShapes?.get(`${edge.leg ?? ""}|${edge.fromId}|${edge.toId}`);
                    return shape ? [[fromEntity.lat, fromEntity.lng], ...shape, [toEntity.lat, toEntity.lng]] : [[toEntity.lat, toEntity.lng], [fromEntity.lat, fromEntity.lng]];
                  })() as [number, number][]}
                  pathOptions={{
                    color: routeColor,
                    weight: focused && hasCustomerSelection ? 4 : 2,
                    opacity: dimmed ? 0.1 : focused && hasCustomerSelection ? 1 : 0.75,
                    dashArray: bandDash,
                  }}
                >
                  {/* B2.2-T4 (A4) — hover tooltip: cities + length in the
                      active model's own distance unit (never hardcoded
                      "mi"). Solid (nos-map-tooltip) + pointer-events-none so it never
                      blocks clicks/hover on the polyline itself or on
                      markers underneath it. Deliberately does not touch the
                      click-based CustomerPopup above. OMQ-2: pane="tooltipPane" is required —
                      react-leaflet gives a child layer its enclosing <Pane>
                      (routePane, z 350), where later lanes and markers paint
                      over the box. */}
                  <Tooltip
                    direction="center"
                    pane="tooltipPane"
                    opacity={1}
                    className="nos-map-tooltip pointer-events-none"
                    sticky
                  >
                    <span className="text-xs">
                      {formatCityState(fromEntity.city, fromEntity.state)} → {formatCityState(toEntity.city, toEntity.state)}
                      <br />
                      <span className="font-mono">{formatEdgeDistance(edge.distance)}</span>
                    </span>
                  </Tooltip>
                </Polyline>
              );
            })}
        </Pane>

        {showCustomerMarkers && dataset.customers.map((c) => {
          const assignment = assignmentMap.get(c.id);
          // jade-B1 (#1 all-site overflow) — assignBandOrOverflow so a
          // customer beyond the highest boundary highlights with the
          // distinct overflow color/label, not the last band's.
          const assignmentBand = assignment ? assignBandOrOverflow(assignment.distance, bands) : 0;
          const focused = isCustomerFocused(c.id);
          // D-24 — a customer served in a switched-off band fades like a dimmed one (still focusable + named).
          const bandOff = bands.length > 0 && showRoutes && hiddenBands.has(bandKey(false, assignmentBand));
          const dimmed = (anySelection && !focused) || bandOff;
          const isCustomerSelected = c.id === selectedCustomerId;
          const isWarehouseHighlighted = hasWarehouseFilter && focused;

          const fillColor = isCustomerSelected
            ? getBandColor(assignmentBand)
            : isWarehouseHighlighted
              ? getBandColor(assignmentBand)
              : "var(--map-customer)";

          return (
            <Marker
              key={c.id}
              position={[c.lat, c.lng]}
              title={markerName(customerTypeLabel(modelId), c)}
              icon={createCustomerIcon(
                // scaleDemand is 3-8 px of radius; spread it over 14-26 px of glyph so the S-10 floor does not flatten the small half
                Math.round(CUSTOMER_GLYPH_MIN_PX + ((scaleDemand(c.demand) - 3) / 5) * 12),
                fillColor,
                multiSelectedCustomerIds.includes(c.id)
                  ? "var(--map-ring-multiselect)"
                  : isCustomerSelected || isWarehouseHighlighted
                    ? getBandColor(assignmentBand)
                    : "var(--map-customer-stroke)",
                multiSelectedCustomerIds.includes(c.id) ? 3 : isCustomerSelected ? 2.5 : isWarehouseHighlighted ? 1.5 : 1,
                dimmed,
              )}
              eventHandlers={{
                // MMO-1 (Sentry SCND_STUDIO-6): the <Tooltip> below stays bound for the marker's whole life —
                // Leaflet 1.9.4's focus listener dereferences marker._tooltip unguarded and unbindTooltip never
                // removes it, so unmounting it made the next focus throw. A selected customer shows its popup,
                // not the hover label, so close the label instead of unbinding it.
                tooltipopen: (e) => { if (isCustomerSelected && popupInfo) e.target.closeTooltip(); },
                click: (e) => {
                  L.DomEvent.stopPropagation(e);
                  e.target.closeTooltip();
                  selectCustomer(c.id, e.originalEvent.shiftKey || e.originalEvent.ctrlKey || e.originalEvent.metaKey);
                },
                // Leaflet 1.9.4 gives a focused marker a `keypress`, never a `click`, on Enter/Space.
                keypress: (e) => {
                  const k = e.originalEvent.key;
                  if (k !== "Enter" && k !== " ") return;
                  e.originalEvent.preventDefault(); // Space would scroll the page
                  e.target.closeTooltip(); // focus opened the label; tooltipopen will not refire
                  selectCustomer(c.id, e.originalEvent.shiftKey || e.originalEvent.ctrlKey || e.originalEvent.metaKey);
                },
              }}
            >
              <Tooltip direction="top" offset={[0, -4]} opacity={1} className="nos-map-tooltip">
                <span className="font-semibold text-xs">
                  <EntityName
                    type={customerTypeLabel(modelId)}
                    name={formatCityState(
                      (c as unknown as { city?: string }).city ?? "",
                      (c as unknown as { state?: string }).state ?? "",
                    )}
                    id={displayIdById[c.id] ?? c.id}
                  />
                  {" · "}
                  <span className="font-mono">{c.demand.toLocaleString()} {assignment ? `· ${rangeText(assignment.distance)}` : ""}</span>
                </span>
              </Tooltip>
            </Marker>
          );
        })}

        {showWarehouseMarkers && dataset.warehouses.map((w) => {
          const status = getStatus(w.id);
          const isOpen = status === "open" || status === "forced_open";
          // R7 (Bundle 2, Task T4) — the fixed mine (two-echelon-gold-au,
          // kind==="mine") is never a facility-location choice, so it's
          // never in openWarehouseIds and isOpen is always false for it —
          // hideClosedWarehouses would otherwise hide it exactly like a
          // genuinely closed candidate, even though it's not one.
          if (hideClosedWarehouses && w.kind !== "mine" && !isOpen) return null;
          const isHighlighted = w.id === selectedWarehouseId;
          const isDimmed = anySelection && !isHighlighted && !touchedIds.has(w.id) && (w.kind === "mine" || (hasWarehouseFilter && isOpen));

          return (
            <Marker
              key={w.id}
              position={[w.lat, w.lng]}
              title={markerName(warehouseTypeLabel(w.kind, modelId), w)}
              zIndexOffset={1000} // above every customer glyph (they are markers now, not overlay paths)
              icon={w.kind === "mine"
                ? createStarIcon(status, isHighlighted, isDimmed, multiSelectedWarehouseIds.includes(w.id))
                : createWarehouseIcon(status, isHighlighted, isDimmed, multiSelectedWarehouseIds.includes(w.id))}
              eventHandlers={
                isOpen
                  ? {
                      click: (e) => handleWarehouseClick(w.id, status, e),
                    }
                  : undefined
              }
            >
              {/* Hover details for every warehouse-role marker (mine, refinery,
                  warehouse) regardless of status — previously gated on
                  isOpen, so a "potential" candidate (most markers, especially
                  pre-solve) or the fixed mine (never in openWarehouseIds,
                  since it's not a facility-location choice — so isOpen was
                  always false for it) showed nothing on hover at all. */}
              <Tooltip direction="top" offset={[0, -10]} opacity={1} className="nos-map-tooltip">
                <span className="font-semibold text-xs">
                  <EntityName type={warehouseTypeLabel(w.kind, modelId)} name={formatCityState(w.city, w.state)} id={displayIdById[w.id] ?? w.id} />
                  {result && isOpen ? (
                    <span className="font-mono"> · {warehouseCustomerIds && w.id === selectedWarehouseId ? warehouseCustomerIds.size : (result.edges.filter((e) => e.fromId === w.id).length)} customers</span>
                  ) : ""}
                </span>
              </Tooltip>
            </Marker>
          );
        })}

        {/* jade-B1 (#2) — plant markers: reuse the input-map square symbol,
            NEVER subject to hideClosedWarehouses (a plant is a fixed supply
            source, not a facility-location open/close decision). Gated only
            on the independent showPlantMarkers toggle. */}
        {showPlantMarkers && plants.map((p) => (
          <Marker key={p.id} position={[p.lat, p.lng]} zIndexOffset={1000} title={markerName("Plant", p)} icon={createPlantIcon(anySelection && !touchedIds.has(p.id))}>
            <Tooltip direction="top" offset={[0, -10]} opacity={1} className="nos-map-tooltip">
              <span className="font-semibold text-xs">
                <EntityName type="Plant" name={formatCityState(p.city, p.state)} id={displayIdById[p.id] ?? p.id} />
              </span>
            </Tooltip>
          </Marker>
        ))}
      </MapContainer>

      {/* MUX-5 — bottom stack: legend pill above the distance-band bar; attribution (~18 px) stays clear. */}
      <div ref={bottomStackRef} className="pointer-events-none absolute inset-x-2 bottom-7 z-10 flex flex-col items-end gap-2" data-testid="map-bottom-stack">
        <MapLegend
          variant="output"
          inFlow
          modelId={modelId}
          hasMine={dataset.warehouses.some((w) => w.kind === "mine")}
          hasCandidates={!hideClosedWarehouses && dataset.warehouses.some((w) => w.kind !== "mine" && getStatus(w.id) === "potential")}
          showWarehouseLayer={showWarehouseMarkers}
          showCustomerLayer={showCustomerMarkers}
          hintText={hintText}
          hasPlants={plants.length > 0}
          showPlantLayer={showPlantMarkers}
        />
        {showRoutes && result && bands.length > 0 && onToggleBand && (
          <div className="max-w-full self-start">
            <DistanceBandBar
              bands={bands}
              inboundBands={separateInbound ? inboundBands : undefined}
              distanceUnit={distanceUnit}
              hidden={hiddenBands}
              onToggle={onToggleBand}
            />
          </div>
        )}
        {/* MMO-3 (M-3) — the summary box: the very bottom of the map, below the band bar. */}
        {bottomSlot && <div className="pointer-events-auto self-stretch">{bottomSlot}</div>}
      </div>
    </div>
  );
}
