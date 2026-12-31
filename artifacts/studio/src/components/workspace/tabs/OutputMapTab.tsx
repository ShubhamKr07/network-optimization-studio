import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { Copy, Download } from "lucide-react";
import { formatChenObjective, formatObjective, objectiveModeOfDetails } from "@/lib/formatObjective";
import { formatDistanceDisplay } from "@/lib/formatDistanceDisplay";
import type { Dataset, Plant, SolveResult } from "@workspace/api-client-react";
import { useListModels } from "@workspace/api-client-react";
import { DISTANCE_METHOD_LABELS, distanceMethodOf } from "@/lib/distanceMethod";
import { NO_ROAD_ROUTES, RoadRoutesSync, type RoadRoutesState } from "@/hooks/useRoadRoutes";
import type { CanonicalUnit } from "@workspace/units";
import { NetworkMap } from "@/components/NetworkMap";
import { useDisplayUnit } from "@/contexts/UnitContext";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { DEFAULT_DISTANCE_BANDS } from "@/lib/bands";
import type { CountryBounds } from "@/lib/mapBounds";
import { copyMapToClipboard, downloadMapAsPng, isClipboardImageWriteSupported } from "@/lib/copyMapToClipboard";
import { toast } from "@/hooks/use-toast";
import { classifyResultOutcome, hasIncumbent, resultQualityText } from "@/lib/resultOutcome";
import { FloorExceedsMaxAlert } from "@/components/workspace/FloorExceedsMaxAlert";
import { buildResultFacts, buildResultNarrative, legLabel } from "@/lib/resultNarrative";
import { formatCityState } from "@/lib/formatLocation";
import type { EntityIdentity } from "@/lib/entityIdentity";
import { ObjectiveBox, ResultCard, SummaryBox, Term } from "@/components/workspace/ResultCard";
import { GENERIC_NO_PLAN_CAUSE } from "@/lib/pPresets";
import { chapterForModelId } from "@/lib/chapters";
import { MINE_ROLE, STATION_ROLE, PLANT_ROLE } from "@/components/workspace/map/types";
import { reusedResultLabel } from "@/lib/solveRunTime";
import { solveBounds } from "@/lib/solveBounds";
import { LAYER_BAR_BOX } from "@/components/workspace/map/mapControls";

const ICON_BUTTON =
  "grid size-8 place-items-center rounded border hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

// jade-B1 (#8 timing overlay, spec §9) — a frozen, per-history-entry solve
// timing. Optional/no default — when the caller (eventually INT) has no
// matching timing for the displayed result, the timing line is simply
// suppressed (renders nothing) rather than showing a mismatched value.
export interface SolveTiming {
  totalSec: number;
  queuedSec: number;
  activeSec: number;
}

// Local — mirrors NetworkMap's own (unexported) WarehouseStatusEntry shape;
// Studio.tsx derives the same inline shape at its call site rather than
// importing a type NetworkMap doesn't expose (D0.1: warehouseStatuses became
// a purely local rendering concept once Scenario.inputs went opaque).
interface WarehouseStatusEntry {
  warehouseId: string;
  status: "forced_open" | "inactive";
}

// T6/R7 — the minimal shape this tab needs from a scenario's
// addedWarehouses/addedCustomers (Workspace.tsx's own AddedWarehouse/
// AddedCustomer types carry extra fields — capacity/status/displayCode —
// this tab doesn't need any of them; a route/marker only needs id+coords,
// a customer marker also needs demand).
interface EffectiveAddedWarehouse {
  id: string;
  city: string;
  state: string;
  lat: number;
  lng: number;
}

interface EffectiveAddedCustomer extends EffectiveAddedWarehouse {
  demand: number;
}

interface OutputMapTabProps {
  /** RRT-2 — road-shaped lanes: the scenario and the displayed history entry's job id (absent = the current result). */
  scenarioId?: number;
  resultJobId?: number;
  /** MUX-3 — the WatBot launcher, top-right inside the map; the copy/export cluster sits to its left. */
  mapCornerSlot?: ReactNode;
  /** MQF-1: inputs changed after the displayed solve; the Objective box turns red with an explanation. */
  stale?: boolean;
  // T5 (Bundle 2) — required for every model now: p-median-brazil got its
  // own GET /dataset endpoint (T3) and migrated off the BrazilMap branch
  // this prop's own optionality used to carve out (see this file's own
  // NetworkMap-migration comment below). Workspace.tsx's call site still
  // waits on its own `!dataset` loading guard before rendering this tab.
  dataset: Dataset;
  warehouseStatuses: WarehouseStatusEntry[];
  // Null both pre-solve and whenever this tab isn't the active one — the
  // caller (Workspace.tsx) is responsible for that gating (mirrors Studio.
  // tsx's `activeTab === "output" ? result : null` pattern), so a stale
  // result never bleeds in from an unrelated tab even if this component were
  // ever kept mounted off-screen.
  result: SolveResult | null;
  // Reuses Workspace.tsx's distanceBandsFromInputs(localInputs) — same
  // source of truth as the Optimization Parameters tab, never recomputed a
  // second way. Empty when the scenario hasn't configured bands yet; DD-5's
  // 250/500/750 default is applied here, once, purely for lane-coloring
  // display — it is never written back onto the scenario.
  bands: number[];
  /** DU-4.1 — the inbound-lane lens (two-echelon). Absent = inbound lanes use `bands`. */
  inboundBands?: number[];
  countryBounds?: CountryBounds;
  // T6/R7 (fast-followed to p-median-brazil by T5) — Workspace.tsx's own
  // addedWarehousesFromInputs/addedCustomersFromInputs applied to the
  // DISPLAYED solve's inputs snapshot (displayedInputs), never the editable
  // localInputs draft — so an unsaved add/move, or stepping the
  // result-history stepper to an older entry, always shows the geometry
  // that solve actually used. Unioned onto `dataset` below to build R7's
  // "effective output dataset" (base + added) — filtering `dataset` alone
  // would silently drop an opened added warehouse (and its route), since it
  // doesn't exist in the base dataset.
  addedWarehouses?: EffectiveAddedWarehouse[];
  addedCustomers?: EffectiveAddedCustomer[];
  // T6/R7 (fast-followed to p-median-brazil by T5) — when true, the map
  // renders only warehouses the solver actually opened; closed candidates
  // are omitted. Every other model's Output Map is unaffected (defaults to
  // false, same as NetworkMap's own prop).
  hideClosedWarehouses?: boolean;
  // B2.1-T2 (item 2) — resolves the metric overlay's distance unit via
  // useListModels(), same pattern as ServiceStatsTab's own optional
  // modelId prop. Optional/defaults to "mi" so any call site that hasn't
  // threaded it through yet keeps compiling unchanged.
  modelId?: string;
  // jade-B1 (#2) — Chapter 9 JADE's plant echelon. Optional, default `[]` —
  // every non-JADE caller (and every existing test literal) is unaffected.
  // Passed straight through to NetworkMap's own `plants` prop (INT is
  // responsible for supplying `effectivePlants = dataset.plants ∪
  // displayedInputs.addedPlants`, per spec §3's review R2-4 — this tab
  // itself has no opinion on where the array comes from).
  plants?: Plant[];
  // jade-B1 (#8 timing overlay) — optional frozen solve timing for the
  // DISPLAYED result/history entry. Suppressed entirely when absent (e.g.
  // no caller has wired it yet, or the displayed entry has no matching
  // timing — INT's job, per spec §9).
  timing?: SolveTiming;
  // T9 (workspace-fixups-2, item 4) — canonical id -> human display id,
  // forwarded verbatim to NetworkMap's own `displayIdById` prop (T5). This
  // tab has no opinion on where the map comes from — INT is responsible
  // for supplying it from the solved-snapshot `outputIdentityById` (which
  // already covers plants). Optional, default `{}` so every existing call
  // site that hasn't wired it yet renders unchanged raw-id tooltips.
  displayIdById?: Record<string, string>;
  // NAR-1 — the SOLVED snapshot's canonical id -> {city, state} identity
  // (Workspace's outputIdentityById); the narrative names sites "City, ST".
  identityById?: Record<string, EntityIdentity>;
  /** Super model — the scenario's products, so the narrative names them (never shows ids). */
  products?: { id: string; name: string }[];
  // NAR-1 — the newest EARLIER result-history entry of the same objective
  // (Workspace picks it from its in-memory history; no fetch), for the
  // narrative's "vs your previous run" parenthetical. Absent = no comparison.
  previousResult?: SolveResult | null;
  // MPR-10c (F2) — a result with no plan: the likely cause (known where the studio can know it) and the
  // way back to Optimization Parameters. Without a plan there is nothing to draw, so the map is not rendered.
  noPlanCause?: string;
  onChangeSettings?: () => void;
  /** MPR-6 — the result card's "Ask why these sites" chip. Absent = the chip does nothing. */
}

// A3.1 — Output Map tab: re-homes NetworkMap with independent layer toggles
// (warehouses / customers / lanes) and a plain-vs-distance-band lane-coloring
// control (DD-5). NetworkMap itself is reused as-is aside from two minimal,
// justified prop additions (showWarehouseMarkers/showCustomerMarkers — see
// NetworkMap.tsx's own comment for why dataset-filtering couldn't achieve
// the same result for those two layers without also silently dropping
// routes). The "Lanes" toggle needs no NetworkMap change at all — it maps
// directly onto the existing showRoutes prop. "Plain" lane coloring needs no
// NetworkMap change either — passing an empty bands array makes
// assignBand()/getBandColor() resolve every edge to the same band-0 color,
// which NetworkMap already does unmodified.
export function OutputMapTab({
  dataset, warehouseStatuses, result, bands, inboundBands, countryBounds,
  addedWarehouses = [], addedCustomers = [], hideClosedWarehouses = false, modelId,
  plants = [], scenarioId, resultJobId, mapCornerSlot, stale, timing, displayIdById = {}, identityById = {}, products = [], previousResult = null, noPlanCause, onChangeSettings,
}: OutputMapTabProps) {
  const unit = useDisplayUnit();
  // RRT-2 — Super results are never stamped, so the server decides applicability; the studio only asks when a Road result is possible.
  const roadScope = `${scenarioId}|${resultJobId ?? ""}`;
  const [roadState, setRoadState] = useState<{ scope: string; rr: RoadRoutesState }>({ scope: "", rr: NO_ROAD_ROUTES });
  const roadRoutes = roadState.scope === roadScope ? roadState.rr : NO_ROAD_ROUTES;
  const askRoadRoutes = scenarioId !== undefined && !!result && (modelId === "super-model" || distanceMethodOf(null, (result.details ?? {}) as Record<string, unknown>) === "road");
  const onRoadRoutes = useCallback((rr: RoadRoutesState) => setRoadState({ scope: roadScope, rr }), [roadScope]);
  // MPR-9b F5 — transport-coal's facilities are mines and its customers are stations.
  const plural = (n: string) => `${n[0].toUpperCase()}${n.slice(1)}s`;
  const facilityToggleLabel = modelId === "transport-coal" ? plural(MINE_ROLE.label) : "Warehouses";
  const customerToggleLabel = modelId === "transport-coal" ? plural(STATION_ROLE.label) : "Customers";
  const [showWarehouses, setShowWarehouses] = useState(true);
  const [showCustomers, setShowCustomers] = useState(true);
  const [showLanes, setShowLanes] = useState(true);
  const [showPlants, setShowPlants] = useState(true);
  const [laneColour, setLaneColour] = useState<"band" | "leg" | "none">("band");
  const mapRef = useRef<HTMLDivElement>(null);
  const [clipboardSupported] = useState(() => isClipboardImageWriteSupported());

  // jade-T15.6 — per-leg lane visibility. Two-echelon models (two-echelon-
  // gold-au, two-echelon-jade-us) tag each edge with a `leg`; every
  // single-echelon model's edges have no `leg` at all. Distinct legs are
  // derived from the RESULT itself (never a modelId check), in first-
  // appearance order (solve.py emits inbound edges before outbound ones, so
  // this naturally orders "Plant → Warehouse" before "Warehouse →
  // Customer" with no extra sort). A result with fewer than 2 distinct legs
  // (every single-echelon model, or pre-solve/no result) shows no per-leg
  // toggles at all — unchanged behavior, not a regression.
  const distinctLegs = useMemo(() => {
    if (!result) return [];
    const seen: string[] = [];
    for (const edge of result.edges) {
      if (edge.leg != null && !seen.includes(edge.leg)) seen.push(edge.leg);
    }
    return seen;
  }, [result]);
  // MUX-5 (D-24) — distance-band toggles (keys from bandKey); owned here, applied inside NetworkMap.
  const [hiddenBands, setHiddenBands] = useState<ReadonlySet<string>>(new Set());
  const toggleBand = (key: string) =>
    setHiddenBands((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const [hiddenLegs, setHiddenLegs] = useState<Set<string>>(new Set());
  const showLegToggles = distinctLegs.length >= 2;
  // undefined (show every leg, NetworkMap's own "no filtering" default) when
  // there's no multi-leg concept for this result — only meaningfully
  // restrict once real per-leg toggles are shown.
  const visibleLegs = showLegToggles
    ? distinctLegs.filter(leg => !hiddenLegs.has(leg))
    : undefined;

  function toggleLeg(leg: string, checked: boolean) {
    setHiddenLegs(prev => {
      const next = new Set(prev);
      if (checked) next.delete(leg);
      else next.add(leg);
      return next;
    });
  }

  // chen-bands-units, Part D "No fallback unit — reads": the canonical unit
  // comes from the active model's manifest (G1.1) via GET /api/models and is
  // `null` until it genuinely resolves. There is deliberately no
  // unconditional mi-defaulting fallback here: Chen is a km model, so a
  // fallback would not render a slightly-wrong label, it would render a
  // CORRECT number under a WRONG unit — which a student reads as fact.
  // Unresolved renders a placeholder instead.
  const { data: models } = useListModels();
  const activeModel = models?.find(m => m.id === modelId) as { distanceUnit?: string; capabilities?: { distanceMethods?: string[] } } | undefined;
  const distanceUnit: CanonicalUnit | null =
    activeModel?.distanceUnit === "km" || activeModel?.distanceUnit === "mi"
      ? activeModel.distanceUnit
      : null;
  /** A canonical distance rendered in the current display unit, or `—` while
   *  the canonical unit is unresolved. Never falls back to a unit. */
  const showDistance = (canonicalValue: number): string =>
    distanceUnit == null
      ? "—"
      : `${formatDistanceDisplay(unit.toDisplay(canonicalValue, distanceUnit))} ${unit.effectiveUnit(distanceUnit)}`;

  const effectiveBands = bands.length > 0 ? bands : DEFAULT_DISTANCE_BANDS;
  const otherLaneColour = modelId === "two-echelon-gold-au" || modelId === "two-echelon-jade-us" || modelId === "super-model" ? "leg" : "none";
  const mapBands = laneColour === "band" ? effectiveBands : [];
  // DU-4.1 — the narrative below is outbound-only (serviceEdgesFor), so it stays on effectiveBands.
  const effectiveInbound = inboundBands && inboundBands.length > 0 ? inboundBands : effectiveBands;
  const mapInbound = laneColour === "band" ? effectiveInbound : [];

  // ch5-edit-12 — infeasible/no_solution/unbounded/error all carry a
  // meaningless `objective: 0`/`weightedAvgDistance: 0` sentinel from
  // solve.py (see resultOutcome.ts's own comment); rendering those as a
  // real "Objective: 0" reads as a $0-cost success to a student. Gated on
  // the shared classification, never on `result.objective === 0` (a
  // genuinely zero objective on a real incumbent must still render
  // normally) and never on modelId (every model shares this overlay).
  // resultQualityText is reused verbatim so this overlay and Solution
  // Summary's "Quality" row never disagree on wording.
  const outcome = result ? classifyResultOutcome(result) : null;
  const showIncumbent = result != null && outcome != null && hasIncumbent(outcome);

  // OMQ-1 — one formatter for the metric box and the bounds box.
  const fmtObjective = (v: number) =>
    result == null
      ? ""
      : modelId != null && distanceUnit != null
        ? formatObjective(modelId, objectiveModeOfDetails(result.details), v, distanceUnit, unit)
        : formatChenObjective(v, objectiveModeOfDetails(result.details)) ?? v.toLocaleString("en-US");
  const bounds = result ? solveBounds(result) : null;

  // NAR-1 — the narrative reads the SAME band lens the lanes are coloured
  // with (effectiveBands, not mapBands: unticking "Color lanes" must not
  // change the sentence) and names sites "City, ST".
  const nameById = useMemo(
    () => Object.fromEntries(Object.entries(identityById).map(([id, i]) => [id, formatCityState(i.city, i.state)])),
    [identityById],
  );
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string | null>(null);
  const narrative =
    result && modelId
      ? buildResultNarrative(modelId, result, {
          bands: effectiveBands,
          distance: distanceUnit == null
            ? null
            : { toDisplay: v => unit.toDisplay(v, distanceUnit), unit: unit.effectiveUnit(distanceUnit) },
          nameById,
          previous: previousResult,
          selectedWarehouseId,
          demandUnit: chapterForModelId(modelId)?.demandUnit,
          productNameById: Object.fromEntries(products.map(p => [p.id, p.name])),
          sourceRole: modelId === "two-echelon-gold-au" ? MINE_ROLE.label : PLANT_ROLE.label,
        })
      : null;

  async function handleCopy() {
    if (!mapRef.current) return;
    try {
      const outcome = await copyMapToClipboard(mapRef.current);
      toast({
        title: outcome === "copied" ? "Map copied to clipboard" : "Clipboard unavailable — exported as PNG instead",
      });
    } catch (err) {
      // Both the clipboard write AND its own download fallback failed
      // (e.g. the underlying capture itself threw) — surface it rather
      // than leaving an unhandled rejection.
      toast({
        title: "Copy failed",
        description: err instanceof Error ? err.message : "Could not capture the map.",
        variant: "destructive",
      });
    }
  }

  async function handleDownload() {
    if (!mapRef.current) return;
    try {
      await downloadMapAsPng(mapRef.current);
    } catch (err) {
      toast({
        title: "Export failed",
        description: err instanceof Error ? err.message : "Could not capture the map.",
        variant: "destructive",
      });
    }
  }

  const copyDownloadButtons = (
    <div className="flex items-center gap-2">
      <button
        type="button"
        data-testid="button-download-map-png"
        aria-label="Export PNG"
        title="Export PNG"
        className={ICON_BUTTON}
        onClick={handleDownload}
      >
        <Download className="size-4" aria-hidden="true" />
      </button>
      {clipboardSupported && (
        <button
          type="button"
          data-testid="button-copy-map-clipboard"
          aria-label="Copy to clipboard"
          title="Copy to clipboard"
          className={ICON_BUTTON}
          onClick={handleCopy}
        >
          <Copy className="size-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );

  // T6/R7 — effective output dataset: base dataset ∪ this solve snapshot's
  // added warehouses/customers, at THEIR solve-time coordinates
  // (addedWarehouses/addedCustomers are already sourced from
  // displayedInputs by the caller — see this prop's own comment). Both
  // default to [] for every model that doesn't pass them, so this is a
  // no-op merge (dataset unchanged) everywhere except p-median-us/
  // p-median-brazil.
  const effectiveDataset: Dataset = {
    products: dataset.products,
    warehouses: [
      ...dataset.warehouses,
      ...addedWarehouses.map(w => ({ id: w.id, city: w.city, state: w.state, lat: w.lat, lng: w.lng })),
    ],
    customers: [
      ...dataset.customers,
      ...addedCustomers.map(c => ({ id: c.id, city: c.city, state: c.state, lat: c.lat, lng: c.lng, demand: c.demand })),
    ],
  };

  // MUX-4 (spec §4): which lines are always visible is decided by the result's shape, never by modelId.
  // Two or more legs: first and last leg; otherwise one weighted-average line, labelled for coverage results.
  const legs = result?.metrics.avgDistanceByLeg ?? [];
  const avgLine = (key: string, label: string, v: number) => (
    <span key={key} data-testid={`output-map-leg-avg-${key}`}>
      <span className="text-muted-foreground">{label}: </span>
      <span className="font-medium font-mono">{showDistance(v)}</span>
    </span>
  );
  const isCoverage = typeof (result?.details as { coveragePct?: unknown } | undefined)?.coveragePct === "number";
  const metrics = result && showIncumbent && (
    <span data-testid="output-map-metric-overlay" className="contents">
      {legs.length >= 2
        ? [legs[0], legs[legs.length - 1]].map(l => avgLine(l.leg, `${legLabel(l.leg)} avg distance`, l.avgDistance))
        : (
          <span>
            <span className="text-muted-foreground">{isCoverage ? "Avg distance to customers" : "Weighted avg distance"}: </span>
            <span className="font-medium font-mono">
              {result.metrics.weightedAvgDistance != null ? showDistance(result.metrics.weightedAvgDistance) : "—"}
            </span>
          </span>
        )}
    </span>
  );

  const solverDetails = (
    <>
    {/* OMQ-1 — solver bounds + gap, left (zoom control is off). */}
    {bounds && (
      <div
        data-testid="output-map-bounds"
        className="flex flex-wrap gap-x-4 leading-tight"
      >
        <div><span className="text-muted-foreground"><Term term="bounds">Upper bound</Term>: </span><span className="font-medium font-mono" data-testid="output-map-bound-upper">{bounds.upper == null ? "—" : fmtObjective(bounds.upper)}</span></div>
        <div><span className="text-muted-foreground"><Term term="bounds">Lower bound</Term>: </span><span className="font-medium font-mono" data-testid="output-map-bound-lower">{bounds.lower == null ? "—" : fmtObjective(bounds.lower)}</span></div>
        <div><span className="text-muted-foreground"><Term term="gap">Gap</Term>: </span><span className="font-medium font-mono" data-testid="output-map-bound-gap">{bounds.gap == null ? "—" : `${(bounds.gap * 100).toFixed(2)}%`}{bounds.provenOptimal && " (proven optimal)"}</span></div>
      </div>
    )}
    {result && showIncumbent && (
      // MUX-4: the headline Objective is the card's rounded fact; the exact figure (the one the bounds are quoted in) sits here.
      <div data-testid="output-map-objective-exact">
        <span className="text-muted-foreground">Objective (exact): </span>
        <span className="font-medium font-mono">{fmtObjective(result.objective)}</span>
      </div>
    )}
    {result && !showIncumbent && (
      // ch5-edit-12 — no incumbent to report (infeasible/no_solution/
      // unbounded/error). Truthful text, not a 0/— number that reads
      // as a real result — matches resultQualityText's own wording
      // (CostSummaryTab's "Quality" row) so the two surfaces agree.
      <div data-testid="output-map-no-incumbent">
        <span className="text-muted-foreground">Objective: </span>
        <span className="font-medium text-warning">{resultQualityText(result)}</span>
      </div>
    )}
    {result && activeModel?.capabilities?.distanceMethods?.length ? (
      // MUX-10: the result's own stamp, never the scenario's current inputs.
      <div data-testid="output-map-distance-method">
        <span className="text-muted-foreground">Distances: </span>
        <span className="font-medium">{DISTANCE_METHOD_LABELS[distanceMethodOf(null, (result.details ?? {}) as Record<string, unknown>)]}</span>
        {typeof (result.details as { roadFetchedAt?: unknown } | undefined)?.roadFetchedAt === "string" && (
          <span className="text-muted-foreground">, fetched {((result.details as { roadFetchedAt: string }).roadFetchedAt).slice(0, 10)}</span>
        )}
      </div>
    ) : null}
    {result && (
      <>
        {/* MUX-4: the overall average sits in Solver details. */}
        {showIncumbent && legs.length >= 2 && (
          <div data-testid="output-map-overall-avg">
            <span className="text-muted-foreground">Overall avg distance: </span>
            <span className="font-medium font-mono">
              {result.metrics.weightedAvgDistance != null ? showDistance(result.metrics.weightedAvgDistance) : "—"}
            </span>
          </div>
        )}
        <div data-testid="output-map-solver"><span className="text-muted-foreground">Solver: </span><span className="font-medium">{result.solverUsed}</span></div>
        {/* jade-B1 (#8 timing overlay, spec §9) — suppressed entirely
            (no DOM at all) when the caller has no matching timing for
            the displayed result, per the spec's explicit "suppress
            rather than show a mismatched value" resolution. */}
        {reusedResultLabel(result) ? (
          // MPR-4c — a cache-served result: the per-run queued/active
          // timing is meaningless (0.0 s); same label as the other surfaces.
          <div data-testid="output-map-timing" className="font-medium">{reusedResultLabel(result)}</div>
        ) : timing && (
          <div data-testid="output-map-timing">
            <span className="text-muted-foreground">Solve time: </span>
            <span className="font-medium font-mono">{timing.totalSec.toFixed(1)}s</span>
            <span className="text-muted-foreground"> (queued {timing.queuedSec.toFixed(1)}s · active {timing.activeSec.toFixed(1)}s)</span>
          </div>
        )}
      </>
    )}
    </>
  );

  return (
    <div className="h-full flex flex-col gap-3" data-testid="output-map-tab">
      {result && !showIncumbent && (
        <ResultCard
          narrative={narrative}
          facts={buildResultFacts(modelId ?? "", result, distanceUnit == null ? null : unit.effectiveUnit(distanceUnit))}
          metrics={metrics}
          details={solverDetails}
          askQuestion="Why did the solver choose these sites?"
          noPlan={{ cause: noPlanCause ?? GENERIC_NO_PLAN_CAUSE, onChangeSettings }}
        />
      )}
      {/* CH4OS (spec §6.3) — same alert as Solution Summary, above the map so
          it never covers it; self-gated, renders nothing otherwise. */}
      <FloorExceedsMaxAlert result={result} formatDistance={showDistance} className="mx-2 mt-2" />

      {/* MPR-10c (F2): no plan, nothing to draw: the card above carries the cause and the way back. */}
      {!(result && !showIncumbent) && <div className="flex-1 min-h-0 relative" ref={mapRef}>
        {/* MMO-3: one floating stack, top-left: the layer bar, then the objective box under it (the layer bar opts out of the PNG export, the objective box stays in it; first in DOM so Tab order matches the top-to-bottom visuals). maxWidth leaves the copy/export cluster and corner slot clear. */}
        <div className="pointer-events-none absolute left-2 top-2 z-50 flex flex-col items-start gap-2" style={{ maxWidth: "calc(100% - 15rem)" }}>
        <div
          // MPR-10b (F21): the layer toggles sit ON the map instead of a row above it.
          className={`pointer-events-auto max-w-full ${LAYER_BAR_BOX}`}
          data-testid="output-map-toggles"
          data-export-exclude=""
        >
        <div className="flex items-center gap-1.5">
          <label className="inline-flex h-6 w-6 items-center justify-center">
            <Checkbox
              id="output-map-toggle-warehouses"
              checked={showWarehouses}
              onCheckedChange={checked => setShowWarehouses(checked === true)}
              data-testid="checkbox-toggle-warehouses"
            />
          </label>
          <Label htmlFor="output-map-toggle-warehouses" className="text-xs inline-flex min-h-6 items-center">{facilityToggleLabel}</Label>
        </div>
        <div className="flex items-center gap-1.5">
          <label className="inline-flex h-6 w-6 items-center justify-center">
            <Checkbox
              id="output-map-toggle-customers"
              checked={showCustomers}
              onCheckedChange={checked => setShowCustomers(checked === true)}
              data-testid="checkbox-toggle-customers"
            />
          </label>
          <Label htmlFor="output-map-toggle-customers" className="text-xs inline-flex min-h-6 items-center">{customerToggleLabel}</Label>
        </div>
        <div className="flex items-center gap-1.5">
          <label className="inline-flex h-6 w-6 items-center justify-center">
            <Checkbox
              id="output-map-toggle-lanes"
              checked={showLanes}
              onCheckedChange={checked => setShowLanes(checked === true)}
              data-testid="checkbox-toggle-lanes"
            />
          </label>
          <Label htmlFor="output-map-toggle-lanes" className="text-xs inline-flex min-h-6 items-center">Lanes</Label>
        </div>
        {/* jade-B1 (#2) — only shown when there's a plant echelon to toggle
            at all (mirrors showLegToggles' distinctLegs.length>=2 gate), so
            no non-JADE model ever shows an irrelevant "Plants" checkbox. */}
        {plants.length > 0 && (
          <div className="flex items-center gap-1.5">
            <label className="inline-flex h-6 w-6 items-center justify-center">
              <Checkbox
                id="output-map-toggle-plants"
                checked={showPlants}
                onCheckedChange={checked => setShowPlants(checked === true)}
                data-testid="checkbox-toggle-plants"
              />
            </label>
            <Label htmlFor="output-map-toggle-plants" className="text-xs inline-flex min-h-6 items-center">Plants</Label>
          </div>
        )}
        <div role="group" aria-label="Lane colour" data-testid="segmented-lane-colour" className="flex flex-wrap items-center gap-1.5 border-l pl-2">
          <span className="text-xs">Lane colour</span>
          <div className="inline-flex rounded-md border overflow-hidden">
            {([["band", "Distance band"], [otherLaneColour, otherLaneColour === "leg" ? "Leg" : "None"]] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={laneColour === value}
                disabled={!showLanes}
                onClick={() => setLaneColour(value)}
                data-testid={`segment-lane-colour-${value}`}
                className={`min-h-6 px-2 text-xs disabled:opacity-50 ${laneColour === value ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {showLegToggles && (
          <div className="flex flex-wrap items-center gap-2 border-l pl-2" data-testid="output-map-leg-toggles">
            {distinctLegs.map(leg => (
              <div key={leg} className="flex items-center gap-1.5">
                <label className="inline-flex h-6 w-6 items-center justify-center">
                  <Checkbox
                    id={`output-map-toggle-leg-${leg}`}
                    checked={!hiddenLegs.has(leg)}
                    onCheckedChange={checked => toggleLeg(leg, checked === true)}
                    data-testid={`checkbox-toggle-leg-${leg}`}
                  />
                </label>
                <Label htmlFor={`output-map-toggle-leg-${leg}`} className="text-xs inline-flex min-h-6 items-center">{legLabel(leg)}</Label>
              </div>
            ))}
          </div>
        )}
        {!result && (
          <span className="max-w-48 text-xs text-muted-foreground" data-testid="output-map-no-result">
            No solve result yet — showing the input network.
          </span>
        )}
      </div>
        {result && (
          <ObjectiveBox
            className="pointer-events-auto max-w-full"
            facts={buildResultFacts(modelId ?? "", result, distanceUnit == null ? null : unit.effectiveUnit(distanceUnit))}
            metrics={metrics}
            details={solverDetails}
            askQuestion="Why did the solver choose these sites?"
            stale={stale}
          />
        )}
        {roadRoutes.applicable && (roadRoutes.polling || roadRoutes.straight > 0) && (
          // RRT-6b (T-11): a chip under the objective box, visible with Solver Details collapsed. The loading text is transient (left out of the PNG); the straight-lane caption is true of the picture, so it stays.
          <div data-testid="road-shapes-note" className="pointer-events-auto rounded-md border border-border bg-card/95 px-2 py-1 text-xs text-muted-foreground shadow" {...(roadRoutes.polling ? { "data-export-exclude": "" } : {})}>
            {roadRoutes.polling ? `Loading road shapes… ${roadRoutes.pending} left` : "Some lanes shown straight: road shapes unavailable"}
          </div>
        )}
        </div>
        <div className="absolute inset-0">
        {askRoadRoutes && <RoadRoutesSync key={roadScope} scenarioId={scenarioId!} jobId={resultJobId} onChange={onRoadRoutes} />}
        <NetworkMap
          dataset={effectiveDataset}
          warehouseStatuses={warehouseStatuses}
          result={result}
          showRoutes={showLanes}
          bands={mapBands}
          inboundBands={mapInbound}
          labelBands={effectiveBands}
          countryBounds={countryBounds}
          showWarehouseMarkers={showWarehouses}
          showCustomerMarkers={showCustomers}
          multiSelectedWarehouseIds={[]}
          multiSelectedCustomerIds={[]}
          onToggleWarehouseMultiSelect={() => {}}
          onToggleCustomerMultiSelect={() => {}}
          hideClosedWarehouses={hideClosedWarehouses}
          distanceUnit={distanceUnit}
          visibleLegs={visibleLegs}
          plants={plants}
          showPlantMarkers={showPlants}
          modelId={modelId}
          displayIdById={displayIdById}
          onWarehouseSelectionChange={setSelectedWarehouseId}
          hiddenBands={hiddenBands}
          onToggleBand={toggleBand}
          bottomSlot={narrative && <SummaryBox narrative={narrative} />}
          roadShapes={roadRoutes.shapes}
        />
        </div>
        {mapCornerSlot && <div data-export-exclude="" className="absolute right-2 top-2 z-20">{mapCornerSlot}</div>}
        <div data-export-exclude="" className="absolute right-16 top-2 z-20 rounded-md border border-border bg-card/95 p-1 shadow">{copyDownloadButtons}</div>
      </div>}
    </div>
  );
}
