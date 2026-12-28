import { Fragment, useRef, useState } from "react";
import { useToastClearance } from "@/lib/useToastClearance";
import { ChevronDown, ChevronUp } from "lucide-react";
import { warehouseStatusPresentation, type WhStatus } from "./statusPresentation";
import { makeQuintileRadius } from "./types";
import { customerTypeLabel, warehouseTypeLabel } from "./EntityMarkers";
import { factoryGlyph, warehouseGlyph, customerGlyph, CUSTOMER_GLYPH_MIN_PX } from "./markerGlyphs";

const NO_REF = { current: null };
const STATUSES: WhStatus[] = ["active", "forced_open", "inactive"];

// Fallback demo population, used only when no real `customers` prop is
// supplied (today's only call site, InputMapTab.tsx, doesn't wire this yet
// — a later task threads the scenario's real customers through). Chosen to
// populate all 5 quintile buckets distinctly so the legend still shows 5
// meaningful reference rows rather than one collapsed row.
const FALLBACK_DEMANDS = [1000, 4000, 8000, 12000, 18000, 25000, 35000, 50000];

// MUX-6 — legend glyphs step linearly from the S-10 floor to LEGEND_GLYPH_MAX_PX across the five buckets: the
// real marker range (10-34 px) would overflow the swatch cell and the floor would collapse the small buckets.
// Only the size argument differs from the marker; the builder is the same one.
const LEGEND_GLYPH_MAX_PX = 24;
export const legendGlyphPx = (bucket: number) => CUSTOMER_GLYPH_MIN_PX + (bucket * (LEGEND_GLYPH_MAX_PX - CUSTOMER_GLYPH_MIN_PX)) / 4;

// Bundle 6.1 (T1, resolution #7) — Output-variant-only SVG builders, moved
// here from NetworkMap.tsx's old inline legend so the shared legend can
// never drift from what the map actually renders for a solved-result view.
export const MINE_STAR_SVG = `<svg width="22" height="22" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 2L14.2 8.9L21.5 8.9L15.6 13.2L17.9 20.1L12 15.8L6.1 20.1L8.4 13.2L2.5 8.9L9.8 8.9Z" fill="none" stroke="var(--map-default-stroke)" stroke-width="2" /></svg>`;

// Output "Potential" candidates and customers are painted differently from the Input Map's (grey outline;
// 0.8 fill / 1 px stroke); NetworkMap passes the same arguments to the same builders.
export const OUTPUT_POTENTIAL_STROKE = "var(--map-default-stroke)";
export const OUTPUT_CUSTOMER_PAINT = { fillOpacity: 0.8, strokeWidth: 1 };

function formatDemand(n: number): string {
  return Math.round(n).toLocaleString();
}

// bucket 0 = "<= p20"; bucket k (1-3) = "p_{20k} - p_{20(k+1)}"; bucket 4 = "> p80" —
// mirrors makeQuintileRadius's own lower-inclusive/upper-exclusive-of-next-threshold bucketing (types.ts).
function bucketLabel(bucket: number, thresholds: readonly [number, number, number, number]): string {
  if (bucket === 0) return `≤ ${formatDemand(thresholds[0])}`;
  if (bucket === 4) return `> ${formatDemand(thresholds[3])}`;
  return `${formatDemand(thresholds[bucket - 1])} – ${formatDemand(thresholds[bucket])}`;
}

interface StatusItem {
  key: string;
  testid: string;
  svg: string;
  label: string;
}

export interface MapLegendProps {
  /** Bundle 6.1 (T1) — which group set to render. "input" (default):
   * status (Candidate/Force open/Excluded) + the size-encoding demand ramp.
   * "output": the states `NetworkMap`'s `getStatus` actually renders
   * (Potential/Open/Customer/Mine) + the distance-band route swatches; NO
   * demand ramp (Output has no size-by-demand toggle to show a scale for). */
  variant?: "input" | "output";
  /** Bundle 6.1 (T1) — which map corner the legend anchors to.
   *
   * ch4-fixes item 2 — default flipped "bl" -> "br": every legend in the app
   * now anchors bottom-right. Output (`NetworkMap`) already passed "br"
   * explicitly and is unaffected; the four Input Map call sites relied on
   * this default and move with it. The "bl" value is kept (not deleted) so a
   * future caller with a genuine bottom-right conflict can still opt out. */
  corner?: "bl" | "br";
  /** Full scenario customer-demand population (base + added, INCLUDING
   * excluded) — same population EntityMarkers computes its scale from.
   * Optional; falls back to a static demo population when omitted. */
  customers?: { demand: number }[];
  /** T4 (Bundle 2) — capability gate seam (R3): the Candidate/Force open/
   * Inactive status row only makes sense for a model whose warehouse-role
   * entity actually has a status field (capabilities.supportsFacilityStatus).
   * Defaults to true — today's exact p-median-us behavior, unchanged.
   * Input variant only — the Output variant's status set is fixed. */
  showStatusLegend?: boolean;
  /** T3 (Bundle 2.2, A1) / Bundle 6.1 (T1, resolution #3) — the LIVE
   * warehouse/mine/refinery layer-checkbox state. Input: ANDed with
   * `showStatusLegend`. Output: gates the facility (Potential/Open) and
   * Mine entries independently of the Customer entry — so toggling the
   * Warehouses layer off removes those legend rows without touching
   * Customer. Optional, default `true`. */
  showWarehouseLayer?: boolean;
  /** T3 (Bundle 2.2, A1) / Bundle 6.1 (T1, resolution #3) — the LIVE
   * customer/station layer-checkbox state. Input: ANDed with `sizeByDemand`
   * for the demand-bucket group. Output: gates the Customer status entry
   * independently of the warehouse/mine entries. Optional, default `true`. */
  showCustomerLayer?: boolean;
  /** T3 (Bundle 2.2, A2) — mirrors the "Size customers by demand" toggle.
   * Input variant only. `false` means every demand-bearing marker is now a
   * fixed radius, so there is no varying scale left to show a legend for —
   * the whole demand-bucket section is hidden. Optional, default `true`. */
  sizeByDemand?: boolean;
  /** Bundle 6.1 (T1) — Output variant only: whether the dataset has a fixed
   * mine (two-echelon-gold-au). Gates the "Mine (fixed)" status entry
   * (ANDed with `showWarehouseLayer` — a mine is a warehouse-role marker).
   * Optional, default `false`. */
  hasMine?: boolean;
  /** Contextual hint line rendered under every group, e.g. selection-mode
   * instructions. Optional, default `null`. */
  hintText?: string | null;
  /** jade-T12 (Chapter 9 JADE) — Input variant only: whether to show a
   * "Plant" row (square marker) in the Sites group. Two-echelon-jade-us is
   * the only model with a genuinely separate plant echelon (no status
   * vocabulary of its own — see PLANT_ROLE) so this is additive, not folded
   * into `showStatusLegend`'s status-vocabulary rows. Optional, default
   * `false` (every other model's call site is unaffected). */
  showPlantLayer?: boolean;
  /** jade-B1 (#2) — Output variant only: whether the dataset has plant
   * entities (two-echelon-jade-us). Gates the "Plant" status entry (ANDed
   * with `showPlantLayer`, the live Plants-layer-toggle state) — mirrors
   * `hasMine`'s data-driven gate, kept separate from `showWarehouseLayer`
   * since Plants has its own independent layer toggle. Optional, default
   * `false`. */
  hasPlants?: boolean;
  /** MUX-5 — render in normal flow (the caller stacks it above the distance-band bar) instead of absolutely positioned. */
  inFlow?: boolean;
  /** QA-1 — the model's own entity names (Mine/Station on transport-coal); default is the Warehouse/Customer vocabulary. */
  modelId?: string;
  /** MUX-18c (A9) — Output variant: whether any drawn marker is candidate-styled; false drops the Candidate row. Default true. */
  hasCandidates?: boolean;
}

// Static overlay — status swatches + demand reference bubbles (Input) or
// solved-result status/route swatches (Output). Reuses the same
// markerGlyphs/makeQuintileRadius/getBandColor
// EntityMarkers/NetworkMap use (rather than a second hand-drawn copy) so the
// legend can never drift from what's actually rendered on the map. Styled
// with the semantic bg-card/border-border/text-muted-foreground utilities
// (resolve via the :root book-cover tokens in index.css).
export function MapLegend({
  variant = "input",
  corner = "br",
  customers,
  showStatusLegend = true,
  showWarehouseLayer = true,
  showCustomerLayer = true,
  sizeByDemand = false,
  hasMine = false,
  hintText = null,
  showPlantLayer = false,
  hasPlants = false,
  inFlow = false,
  modelId,
  hasCandidates = true,
}: MapLegendProps = {}) {
  const rootRef = useRef<HTMLDivElement>(null);
  useToastClearance(inFlow ? NO_REF : rootRef); // an in-flow legend sits in NetworkMap's stack, which handles clearance
  // MPR-6 — the legend can be collapsed to its title bar.
  const [collapsed, setCollapsed] = useState(() => variant === "output" && window.matchMedia?.("(max-width: 1180px)")?.matches === true);
  const demands = (customers ?? FALLBACK_DEMANDS.map((demand) => ({ demand }))).map((c) => c.demand);
  const scale = makeQuintileRadius(demands);

  // Bundle 6.1 (T1, resolution #7) — Output's status set is the states
  // `NetworkMap`'s `getStatus` actually renders: Potential/Open/Customer,
  // plus Mine when the dataset has one. Deliberately NO separate
  // "Forced Open" entry — a forced-open facility resolves to `open` in a
  // solved result, so a distinct entry would be misleading. Facility/mine
  // entries gate on `showWarehouseLayer`; Customer gates independently on
  // `showCustomerLayer` (resolution #3 — toggling a layer off removes its
  // legend entry).
  const statusItems: StatusItem[] = variant === "output"
    ? [
        ...(showWarehouseLayer && hasMine
          ? [{ key: "mine", testid: "legend-output-mine", svg: MINE_STAR_SVG, label: "Mine (fixed)" }]
          : []),
        ...(showWarehouseLayer && hasCandidates
          ? [{ key: "potential", testid: "legend-output-potential", svg: warehouseGlyph("outline", false, OUTPUT_POTENTIAL_STROKE), label: "Candidate" }]
          : []),
        ...(showWarehouseLayer
          ? [{ key: "open", testid: "legend-output-open", svg: warehouseGlyph("filled"), label: "Open" }]
          : []),
        ...(showCustomerLayer
          ? [{ key: "customer", testid: "legend-output-customer", svg: customerGlyph(CUSTOMER_GLYPH_MIN_PX, undefined, false, OUTPUT_CUSTOMER_PAINT), label: customerTypeLabel(modelId) }]
          : []),
        // jade-B1 (#2) — Plants has its own independent layer toggle
        // (showPlantLayer), separate from showWarehouseLayer; gated by
        // hasPlants (data-driven, mirrors hasMine) so non-JADE output maps
        // never show this row.
        ...(hasPlants && showPlantLayer
          ? [{ key: "plant", testid: "legend-output-plant", svg: factoryGlyph(), label: "Plant" }]
          : []),
      ]
    : [
        ...(showStatusLegend && showWarehouseLayer
          ? STATUSES.map((status) => {
              const { label, marker } = warehouseStatusPresentation[status];
              return { key: status, testid: `legend-status-${status}`, svg: warehouseGlyph(marker), label };
            })
          : showWarehouseLayer
            // QA-1 — a model with no facility status (transport-coal mines) still shows its warehouse-glyph row.
            ? [{ key: "mine", testid: "legend-mine", svg: warehouseGlyph("outline"), label: warehouseTypeLabel(modelId) }]
            : []),
        // QA-1 — the gold fixed mine is drawn on the Input Map too (hasMine gates it, same as Output).
        ...(showWarehouseLayer && hasMine
          ? [{ key: "fixed-mine", testid: "legend-mine-fixed", svg: MINE_STAR_SVG, label: "Mine (fixed)" }]
          : []),
        // jade-T12 (Chapter 9 JADE) — additive: a plant has no status
        // vocabulary of its own (see PLANT_ROLE), so this is its own row,
        // not folded into the STATUSES map above.
        ...(showPlantLayer
          ? [{ key: "plant", testid: "legend-plant", svg: factoryGlyph(), label: "Plant" }]
          : []),
        // MUX-6 — the customer glyph is always in the legend; the size rows below stay conditional.
        ...(showCustomerLayer
          ? [{ key: "customer", testid: "legend-customer", svg: customerGlyph(CUSTOMER_GLYPH_MIN_PX), label: customerTypeLabel(modelId) }]
          : []),
      ];

  const showStatusGroup = statusItems.length > 0;
  // Demand size ramp is INPUT-ONLY (resolution #1): Output has no
  // "size customers by demand" toggle at all, so there is never a varying
  // scale to show a legend for.
  const showDemandGroup = variant === "input" && showCustomerLayer && sizeByDemand;
  return (
    <div
      ref={rootRef}
      // pointer-events-none: the legend is a purely informational overlay —
      // without this its corner rect intercepts map clicks (swallowing a
      // "+ Add on map" pin drop near the corner). Only the collapse button
      // opts back in. MPR-6 (F30): it never dims under a tooltip.
      className={`${inFlow ? "relative self-end" : `absolute bottom-5 ${corner === "br" ? "right-4" : "left-4"}`} ${collapsed ? "" : "bg-card border border-border rounded-md shadow p-2"} z-10 text-xs pointer-events-none w-fit max-w-[260px] flex flex-col items-start gap-2`}
      data-testid="map-legend"
    >
      <button
        type="button"
        data-testid="map-legend-toggle"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed(c => !c)}
        className="pointer-events-auto inline-flex min-h-6 items-center gap-1.5 rounded-full bg-primary px-3 text-xs font-medium text-primary-foreground shadow hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
      >
        Legend
        {collapsed ? <ChevronUp className="size-3" aria-hidden="true" /> : <ChevronDown className="size-3" aria-hidden="true" />}
      </button>
      {!collapsed && (<>
      {showStatusGroup && (
        <div>
          <div className="text-xs uppercase tracking-wide text-muted-foreground mb-1">Sites</div>
          <div className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 items-center">
            {statusItems.map((it) => (
              <Fragment key={it.key}>
                {/* cell >= the 22px glyph/star SVG so it never clips/overlaps (resolution #1) */}
                <span
                  className="w-6 h-6 flex items-center justify-center"
                  data-testid={it.testid}
                  // eslint-disable-next-line react/no-danger -- static, locally-built SVG string, no user input
                  dangerouslySetInnerHTML={{ __html: it.svg }}
                />
                <span className="text-muted-foreground">{it.label}</span>
              </Fragment>
            ))}
          </div>
        </div>
      )}
      {showDemandGroup && (
        <div>
          <div className="text-xs uppercase tracking-wide text-muted-foreground mb-1">Demand</div>
          <div className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 items-center">
            {/* R2: only buckets a real customer actually occupies get a row — a
                collapsed/degenerate population (e.g. every demand identical)
                never renders an empty bucket row. */}
            {scale.usedBuckets.map((bucket) => (
              <Fragment key={bucket}>
                {/* legendGlyphPx keeps relative sizing AND fits the 28px cell */}
                <span
                  className="w-7 h-7 flex items-center justify-center"
                  data-testid={`legend-demand-bucket-${bucket}`}
                  // eslint-disable-next-line react/no-danger -- static, locally-built SVG string, no user input
                  dangerouslySetInnerHTML={{ __html: customerGlyph(legendGlyphPx(bucket)) }}
                />
                <span className="text-muted-foreground font-mono">{bucketLabel(bucket, scale.thresholds)}</span>
              </Fragment>
            ))}
          </div>
        </div>
      )}
      {hintText && <div className="text-[13px] text-muted-foreground pt-0.5">{hintText}</div>}
      </>)}
    </div>
  );
}
