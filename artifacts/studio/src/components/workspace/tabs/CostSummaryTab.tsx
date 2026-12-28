import type { ReactNode } from "react";
import type { GetDatasetParams, SolveResult } from "@workspace/api-client-react";
import { getGetDatasetQueryKey, useGetDataset, useListModels } from "@workspace/api-client-react";
import { useExport } from "@/contexts/ExportContext";
import { formatChenObjective, formatMoney, formatObjective, objectiveModeOfDetails } from "@/lib/formatObjective";
import { reusedResultLabel } from "@/lib/solveRunTime";
import { UnverifiedInfo } from "@/components/UnverifiedInfo";
import { classifyResultOutcome, hasIncumbent, resultQualityText } from "@/lib/resultOutcome";
import { FloorExceedsMaxAlert } from "@/components/workspace/FloorExceedsMaxAlert";
import { useDisplayUnit, type UnitApi } from "@/contexts/UnitContext";
import { bandRangeLabel, type CanonicalUnit } from "@workspace/units";
import { TEXTBOOK_TRANSPORT_COSTS, rateConversion, rateUnitLabel, type TransportCosts } from "@/lib/transportCosts";
import { OVERFLOW_BAND, bandDecimals, frozenBandCoverageToExclusive, frozenBandShape } from "@/lib/bands";
import { MetricLabel } from "@/components/workspace/ResultCard";
import { DataTable } from "@/components/data-table/DataTable";
import { DownloadMenu } from "@/components/data-table/DownloadMenu";
import type { ColumnDef } from "@/components/data-table/types";
import { formatDistanceDisplay } from "@/lib/formatDistanceDisplay";
import { formatCityState } from "@/lib/formatLocation";

// chen-bands-units, Part D "No fallback unit — reads". `formatDistance*`/
// `distanceUnitLabel` below are this file's single choke point for turning a
// CANONICAL distance number into display text — every call site routes
// through one of them instead of hand-rolling `${value} ${distanceUnit}`, so
// there is exactly one place that can ever render "—" instead of a guessed
// unit. `canonical` is `undefined` while GET /api/models hasn't resolved yet
// (or the active model id has no matching manifest entry) — in that window
// every one of these returns the placeholder, never a number under a
// guessed label.
export function formatDistance(raw: number | null | undefined, canonical: CanonicalUnit | undefined, unit: UnitApi): string {
  if (raw == null || canonical == null) return "—";
  return `${formatDistanceDisplay(unit.toDisplay(raw, canonical))} ${unit.effectiveUnit(canonical)}`;
}

export function formatDistanceValueOnly(raw: number | null | undefined, canonical: CanonicalUnit | undefined, unit: UnitApi): string {
  if (raw == null || canonical == null) return "—";
  return formatDistanceDisplay(unit.toDisplay(raw, canonical));
}

export function formatBandList(boundaries: number[], canonical: CanonicalUnit | undefined, unit: UnitApi): string {
  if (boundaries.length === 0) return "no bands";
  if (canonical == null) return "—";
  const converted = boundaries.map(b => formatDistanceDisplay(unit.toDisplay(b, canonical))).join("/");
  return `${converted} ${unit.effectiveUnit(canonical)}`;
}

export function distanceUnitLabel(canonical: CanonicalUnit | undefined, unit: UnitApi): CanonicalUnit | null {
  return canonical == null ? null : unit.effectiveUnit(canonical);
}

// ch9-tc-9 (point 12) — the four rates a result was SOLVED AT. Read from the
// RESULT ENVELOPE's `metrics.transportRates`, never from the scenario's live
// `inputs` — for a stale scenario the inputs no longer match what the cached
// result was solved at, and sourcing from inputs would make this panel lie.
//
// Gated on `modelId`, deliberately NOT on presence — presence-only gating
// cannot render a fallback when EVERY selected envelope is a legacy one.
export const JADE_MODEL_ID = "two-echelon-jade-us";
export const SUPER_MODEL_ID = "super-model";
// SM-8 / C1 — super costs are cents-precise in storage; DU-2.1 (Q1) displays whole dollars.
export const money = (v: number): string => formatMoney(v);
// The seven summary lines; [key, label, value]. Distances are the unrounded
// metrics (C1), converted/rounded only by formatDistance at render.
export const SUPER_METRIC_ROWS: Array<[string, string, "money" | "dist"]> = [
  ["total-cost", "Total Cost", "money"],
  ["inbound", "Total Inbound Transportation Cost", "money"],
  ["outbound", "Total Outbound Transportation Cost", "money"],
  ["plant-variable-cost", "Total Plant Variable Cost", "money"],
  ["dist-plant-wh", "Weighted Avg Distance — Plant to WH", "dist"],
  ["dist-wh-customer", "Weighted Avg Distance — WH to Customer", "dist"],
];
export const superMetric = (r: SolveResult, key: string): number | undefined => {
  const m = r.metrics;
  return { "total-cost": m.totalCost, inbound: m.inboundCost, outbound: m.outboundCost, "plant-variable-cost": m.plantVariableCost, "dist-plant-wh": m.avgDistPlantToWh, "dist-wh-customer": m.avgDistWhToCustomer }[key];
};
export const MAX_COVERAGE_MODEL_ID = "max-coverage-us";
const DELIVERY_MODEL_ID = "delivery-teaching-us";

interface SolvedAtRates {
  rates: TransportCosts;
  legacy: boolean;
}

export function solvedAtRates(result: { metrics?: { transportRates?: TransportCosts } } | null | undefined): SolvedAtRates {
  const stored = result?.metrics?.transportRates;
  return stored == null
    ? { rates: TEXTBOOK_TRANSPORT_COSTS, legacy: true }
    : { rates: stored, legacy: false };
}

export const LEGACY_RATE_LABEL = "textbook default";

/** A rate renders in the active display unit (reciprocal conversion); a
 *  minimum charge is $/ton and never converts. Follows this file's existing
 *  no-fallback-unit convention: an unresolved canonical unit renders the
 *  shared "—" placeholder, never a guessed unit. */
export function formatRate(rate: number, canonical: CanonicalUnit | undefined, unit: UnitApi): string {
  if (canonical == null) return "—";
  return rateConversion(unit).toDisplay(rate, canonical).toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
}

interface CostSummaryTabProps {
  result: SolveResult | null;
  /** The open scenario's name: the value column's header. */
  scenarioName?: string;
  // R6+R8 — `modelId` sources the canonical distance unit + the capability
  // flags off GET /api/models (same pattern as ServiceStatsTab). Optional so
  // older call sites keep compiling; chen-bands-units, Part D — an absent/
  // unresolved modelId means every distance-bearing cell shows "—", NEVER a
  // guessed "mi" (see `formatDistance`/`distanceUnitLabel`).
  modelId?: string;
  /** The open scenario's persisted inputs, for the names of sites it added itself. */
  inputs?: unknown;
}

// SCU-2.P3.7 (spec B2.1) — the single-scenario Solution Summary is a
// TRANSPOSED table: one row per metric, one value column (the open
// scenario). Values arrive pre-formatted; `testId` is the value cell's
// literal testid (explicit override, else the slug of the label). No column
// is filterable, so the shell never shows a filter menu here (spec B2.2).
interface SummaryRow {
  label: string;
  value: string;
  testId: string;
  unverified?: boolean;
}

/** Pure column set, registered in `TABLE_TABS`. The value header is the scenario's own name (allow-listed in tableStandard.test.ts). */
export function summaryColumns(ownName: string): ColumnDef<SummaryRow>[] {
  return [
    {
      id: "metric",
      header: "",
      sortable: false,
      kind: "text",
      // Metric tables are never filtered (user decision 2026-10-17, spec B2.2 exception).
      filter: false,
      cellClassName: "text-muted-foreground",
      value: r => r.label,
      cell: r => <MetricLabel label={r.label} />,
    },
    {
      id: "value",
      header: ownName,
      headerTestId: "cost-summary-single-column",
      // Pre-formatted money / distance / count strings, units in the text; never filtered (spec B2.2 exception).
      kind: "money",
      unit: null,
      filter: false,
      sortable: false,
      cellTestId: r => r.testId,
      value: r => r.value,
      cell: r => (
        <>
          {r.value}
          {r.unverified && <UnverifiedInfo />}
        </>
      ),
    },
  ];
}

// Mirrors OpenWarehousesTab.tsx's/templates.ts's own `buildOpenWarehouseRows`
// derivation (distinct `fromId` across non-source->facility-leg edges) so
// "open facility count" here never disagrees with the Open Warehouses tab.
//
// jade-T14 — prefers the authoritative `metrics.openFacilityIds` (Chapter 9
// JADE) when present, which correctly includes a forced-open warehouse
// serving zero outbound flow (never derivable from edges alone, since a
// zero-flow warehouse never appears as a `fromId`). Falls back to the
// edge-derived Set when the field is absent — every pre-existing model never
// populates it, so this is byte-identical to before this task for them.
export function openFacilityIds(result: SolveResult): Set<string> {
  if (result.metrics.openFacilityIds) return new Set(result.metrics.openFacilityIds);
  const ids = new Set<string>();
  for (const e of result.edges) {
    if (e.leg === "mine_to_refinery" || e.leg === "plant_to_warehouse") continue;
    ids.add(e.fromId);
  }
  return ids;
}

// SCU-1.2 (deviation 5) — REAL boundaries only. A `-1` overflow row is not a
// boundary: comparing it would make two scenarios with identical boundaries
// "different" whenever only one had overflow, and print "-1 mi" in the note.
export function bandBoundaries(result: SolveResult): number[] {
  return (result.metrics.bandCoverage ?? []).filter(b => b.band !== OVERFLOW_BAND).map(b => b.band);
}

// C4.14 (D14) — a solved scenario's objective MODE, read off its own envelope
// `details.objective` ("coverage" | "min_distance" for Chen; null for every
// other model, which has no such discriminator). Used both to LABEL the
// objective mode-aware and to block comparing two Chen scenarios solved under
// different modes (their objectives are in different units — a coverage % and
// a demand-mi total can't share a column).
// CH4O-2 — the CH4-12-aware adapter this comment used to describe
// (`scenarioObjectiveModeCh4Aware`, which preferred `steps.*.summary` over
// `scenario.result` for max-coverage-us) is deleted along with the rest of
// the two-step machinery it supported. `scenarioObjectiveMode` (imported
// above, from `@/lib/formatObjective`) now reads `result.details.objective`
// directly, uniformly for every model including max-coverage-us — there is
// no longer a `steps`-aware branch to be byte-identical relative to.
// T5 (B5) — a scenario's own scenario-local added facilities, read directly
// off the OPAQUE `Scenario.inputs` (never `localInputs` — compare columns
// are other scenarios' own persisted state, not the currently-open one).
// p-median models store these under `addedWarehouses`; two-echelon under
// `addedRefineries` (never `addedMines` — the mine is fixed, non-overridable,
// and never appears in `openFacilityIds()` since its only edges are the
// excluded `mine_to_refinery` leg). Both keys are checked unconditionally —
// a scenario only ever populates the one its own model actually uses.
export interface AddedFacilityLike {
  id: string;
  city?: string;
  state?: string;
  displayCode?: string;
}

export function extractAddedFacilities(inputs: unknown): AddedFacilityLike[] {
  if (!inputs || typeof inputs !== "object") return [];
  const obj = inputs as Record<string, unknown>;
  const addedWarehouses = Array.isArray(obj.addedWarehouses) ? (obj.addedWarehouses as AddedFacilityLike[]) : [];
  const addedRefineries = Array.isArray(obj.addedRefineries) ? (obj.addedRefineries as AddedFacilityLike[]) : [];
  return [...addedWarehouses, ...addedRefineries];
}

export interface BaseFacilityLike {
  id: string;
  city?: string;
  state?: string;
}

// Base facility -> dataset city/state; added facility -> city/state from
// that column's OWN persisted inputs (added facilities never appear in the
// shared base dataset). Unknown/unresolvable id (or dataset not loaded yet)
// falls back to the raw id — never blank.
export function facilityCityLabel(id: string, baseFacilities: BaseFacilityLike[], addedFacilities: AddedFacilityLike[]): string {
  const added = addedFacilities.find(f => f.id === id);
  if (added) {
    if (added.city) return formatCityState(added.city, added.state ?? "");
    return added.displayCode ?? id;
  }
  const base = baseFacilities.find(f => f.id === id);
  if (base?.city) return formatCityState(base.city, base.state ?? "");
  return id;
}

export function openFacilityCityList(result: SolveResult, scenarioInputs: unknown, baseFacilities: BaseFacilityLike[]): string {
  const addedFacilities = extractAddedFacilities(scenarioInputs);
  const ids = [...openFacilityIds(result)].sort();
  if (ids.length === 0) return "—";
  return ids.map(id => facilityCityLabel(id, baseFacilities, addedFacilities)).join("; ");
}

export function CostSummaryTab({ result, scenarioName, modelId, inputs }: CostSummaryTabProps) {
  const unit = useDisplayUnit();
  const { download, disabledReasonFor } = useExport();
  // R9/R6+R8 — same lookup ServiceStatsTab.tsx already does: GET /api/models
  // is independent of everything else on this page. chen-bands-units, Part D
  // "No fallback unit — reads": `canonicalDistanceUnit` is `undefined` while
  // this hasn't resolved yet (or `modelId` has no manifest entry) — every
  // distance-bearing cell below routes through `formatDistance*`, which
  // renders "—" in that window rather than ever guessing "mi".
  const { data: models } = useListModels();
  const activeModel = models?.find(m => m.id === modelId) as
    | { distanceUnit?: CanonicalUnit; capabilities?: { supportsFacilityStatus?: boolean; supportsP?: boolean } }
    | undefined;
  const canonicalDistanceUnit = activeModel?.distanceUnit;
  const unitLabel = distanceUnitLabel(canonicalDistanceUnit, unit);
  // T5 (B5) — the open-sites row is gated on the real open/closed facility-status concept.
  const supportsFacilityStatus = activeModel?.capabilities?.supportsFacilityStatus ?? false;
  const supportsP = activeModel?.capabilities?.supportsP ?? false;

  // Base facility id -> city/state. Shares its query cache key with
  // Workspace.tsx's own `useGetDataset` fetch for the same modelId.
  const datasetParams: GetDatasetParams = { modelId: modelId as GetDatasetParams["modelId"] };
  const { data: dataset } = useGetDataset(datasetParams, {
    query: { queryKey: getGetDatasetQueryKey(datasetParams) },
  });
  // F3 — the super model has no dataset: its warehouses (with city/state) live in the scenario inputs.
  const inputWarehouses = (inputs as { warehouses?: BaseFacilityLike[] } | null | undefined)?.warehouses;
  const baseFacilities: BaseFacilityLike[] =
    modelId === SUPER_MODEL_ID && Array.isArray(inputWarehouses) ? inputWarehouses : (dataset?.warehouses ?? []);
  const ownName = scenarioName ?? "Current";

  // MPR-6 (F7) — the bar only carries the download now; Compare is its own view.
  const summaryBar = (download: ReactNode) => (
    <div className="flex items-center justify-end gap-2 p-2 border-b flex-shrink-0" data-testid="cost-summary-bar">
      {download}
    </div>
  );

  // QFX-5 — the ONE band-row builder (labels + exclusive percentages), used by the Chapter 5 single view.
  const bandRowLabels = (boundaries: number[]): string[] => {
    const sorted = [...boundaries].sort((a, b) => a - b);
    if (unitLabel == null) return [...sorted, OVERFLOW_BAND].map(() => "—");
    const display = sorted.map(v => unit.toDisplay(v, canonicalDistanceUnit!));
    return [...sorted.keys(), OVERFLOW_BAND].map(i => bandRangeLabel(i, display, unitLabel));
  };
  const exclusiveBands = (r: SolveResult) =>
    frozenBandCoverageToExclusive(r.metrics.bandCoverage, bandDecimals(modelId), frozenBandShape(modelId));

  if (!result) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {summaryBar(null)}
        <div className="p-4 text-sm text-muted-foreground" data-testid="cost-summary-empty">No solved result yet.</div>
      </div>
    );
  }

  // jade-T14 — Chapter 9 JADE inbound/outbound cost split. Purely additive:
  // gated on the presence of each optional metric, never on modelId — the
  // fields are simply absent for every pre-existing model's envelope, so
  // these two rows never appear for them (byte-identical row set to before
  // this task).
  // C4.14 (D14) — mode-aware objective (coverage % / min-distance demand-mi).
  // chen-bands-units, Part D decision 6 — `formatObjective` (the six-model,
  // unit-aware contract) is used ONLY once BOTH `modelId` and the model's
  // canonical distance unit are genuinely resolved; a wrong/guessed
  // `modelId` or unit would silently mislabel the objective's DIMENSION
  // (not just its number), which is worse than briefly keeping the
  // pre-existing Chen-only/no-unit formatting while the manifest loads.
  // CH4OS (spec §6.2) — a max-coverage result with no incumbent (infeasible/
  // no_solution/unbounded/error) carries solve.py's sentinel objective 0 /
  // weightedAvgDistance 0; show "No incumbent"/"—", never a fake 0. Scoped
  // to max-coverage-us (spec §11: no change to other models).
  const noIncumbent = modelId === MAX_COVERAGE_MODEL_ID && !hasIncumbent(classifyResultOutcome(result));
  const objectiveMode = objectiveModeOfDetails(result.details);
  const objectiveText = noIncumbent
    ? resultQualityText(result)
    : modelId != null && canonicalDistanceUnit != null
      ? formatObjective(modelId, objectiveMode, result.objective, canonicalDistanceUnit, unit)
      : formatChenObjective(result.objective, objectiveMode) ?? result.objective.toLocaleString("en-US");
  // MPR-6 (F7) — the decision rows lead: how many sites opened, and which.
  const openIds = supportsFacilityStatus ? openFacilityIds(result) : null;
  const rows: Array<[string, string, string?]> = [];
  if (supportsP && openIds) rows.push(["Warehouses opened (P)", String(openIds.size), "cost-summary-opened-count"]);
  if (openIds) rows.push(["Open sites", openFacilityCityList(result, inputs, baseFacilities), "cost-summary-open-sites"]);
  rows.push(["Objective", objectiveText]);
  // CH4O-10 (decisions 5-8) — Chapter 4's high-service-cutoff/coverage%/
  // covered-demand rows, moved here from Service Stats. Envelope-shape
  // gate, not a modelId check -- the convention this codebase already
  // uses (supportsFacilityStatus/supportsReferenceDistances/
  // supportsPlantProductCapability are all capability/shape checks), and
  // the same test that selects the avg-distance label below.
  const ch4 = result.details as {
    coveragePct?: number; coveredDemand?: number; highServiceDistMi?: number;
    maxCoverableDemand?: number; model1?: { optimal?: boolean };
  } | undefined;
  const showCoverageRows = typeof ch4?.coveragePct === "number" || noIncumbent;
  if (showCoverageRows) {
    rows.push(
      // The SOLVED SNAPSHOT's cutoff, never localInputs: a student who
      // edits the cutoff without re-solving must still see which cutoff
      // produced the numbers beside it.
      ["High service cutoff", formatDistance(ch4?.highServiceDistMi, canonicalDistanceUnit, unit), "cost-summary-high-service-cutoff"],
      ["% of demand within high service", noIncumbent || ch4?.coveragePct == null ? "—" : `${ch4.coveragePct.toFixed(2)} %`, "cost-summary-coverage-pct"],
      ["Total demand within high service", noIncumbent ? "—" : (ch4?.coveredDemand ?? 0).toLocaleString(), "cost-summary-covered-demand"],
    );
  }
  // CH4OS — Model 1's result rides along on a sequential run, including an
  // infeasible one (it comes from Model 1, not Model 2).
  if (typeof ch4?.maxCoverableDemand === "number") {
    rows.push([
      ch4.model1?.optimal === false ? "Best coverable demand found (Model 1)" : "Max coverable demand (Model 1)",
      ch4.maxCoverableDemand.toLocaleString(),
      "cost-summary-max-coverable-demand",
    ]);
  }
  const isSuper = modelId === SUPER_MODEL_ID;
  if (isSuper) {
    for (const [key, label, kind] of SUPER_METRIC_ROWS) {
      const v = superMetric(result, key);
      // MPR-10b (F13): Total Cost is the Objective row above; a $0 cost line is noise.
      if (key === "total-cost" || (kind === "money" && v === 0)) continue;
      rows.push([label, v == null ? "—" : kind === "money" ? money(v) : formatDistance(v, canonicalDistanceUnit, unit)]);
    }
  }
  if (!isSuper && result.metrics.inboundCost) {
    rows.push(["Inbound cost", formatMoney(result.metrics.inboundCost)]);
  }
  if (!isSuper && result.metrics.outboundCost) {
    rows.push(["Outbound cost", formatMoney(result.metrics.outboundCost)]);
  }
  if (!isSuper) rows.push(
    [showCoverageRows ? "Avg distance to customers" : "Weighted avg. distance",
     noIncumbent ? "—" : formatDistance(result.metrics.weightedAvgDistance, canonicalDistanceUnit, unit)],
  );
  // MPR-10b (F13): the 2-3 figures the book checks lead and are emphasised; the
  // rest follow in their existing order, run details (Runtime ...) last.
  const headline = new Set<string>(
    showCoverageRows
      ? ["Warehouses opened (P)", "% of demand within high service", "Total demand within high service"]
      : ["Warehouses opened (P)", "Objective", "Weighted avg. distance"],
  );
  // QFX-5 — Chapter 5's % of demand per distance band (+ overflow). Skipped
  // while the unit is unresolved: labels would all be "—" (the row key).
  const ch5Boundaries = modelId === DELIVERY_MODEL_ID && unitLabel != null ? bandBoundaries(result) : [];
  if (ch5Boundaries.length > 0) {
    const labels = bandRowLabels(ch5Boundaries);
    const exclusive = exclusiveBands(result);
    [...ch5Boundaries, OVERFLOW_BAND].forEach((band, i) => {
      const coverage = exclusive?.find(b => b.band === band);
      rows.push([labels[i], coverage ? `${coverage.percent}%` : "—", `cost-summary-band-${band}`]);
    });
  }
  rows.push(
    ["Runtime", reusedResultLabel(result) ?? `${result.runTimeSec.toFixed(2)}s`],
    // B4.1 — the truthful outcome (never the raw solver `result.quality`,
    // which was hardcoded "optimal" pre-B2 regardless of a gap/time-limit
    // stop). This is the live, reachable rendering path — every chapter
    // routes through Workspace.tsx, never Studio.tsx.
    ["Quality", resultQualityText(result)],
    ["Solver", result.solverUsed],
  );
  // ch9-tc-9 (point 12) — the four rates this result was SOLVED AT. Gated
  // on modelId, not metric presence (see solvedAtRates' own comment).
  if (modelId === JADE_MODEL_ID) {
    const { rates, legacy } = solvedAtRates(result);
    const suffix = legacy ? ` ${LEGACY_RATE_LABEL}` : "";
    const rl = rateUnitLabel(canonicalDistanceUnit, unit);
    rows.push(
      [`Inbound rate${rl ? ` (${rl})` : ""}`, `${formatRate(rates.icTransCost, canonicalDistanceUnit, unit)}${suffix}`, "cost-summary-rate-ic"],
      [`Inbound min ($/ton)`, `${rates.icMinTrans.toLocaleString("en-US")}${suffix}`, "cost-summary-min-ic"],
      [`Outbound rate${rl ? ` (${rl})` : ""}`, `${formatRate(rates.obTransCost, canonicalDistanceUnit, unit)}${suffix}`, "cost-summary-rate-ob"],
      [`Outbound min ($/ton)`, `${rates.obMinTrans.toLocaleString("en-US")}${suffix}`, "cost-summary-min-ob"],
    );
  }

  // ch4-fixes item 3 — single-scenario now renders the SAME <table> shell
  // compare mode uses (metric column + one column per scenario), so
  // selecting a 2nd scenario only ADDS a column instead of swapping the
  // whole layout from a <dl> to a table. Applies to every model.
  //
  // The ROW SET still differs per mode by explicit decision: this mode
  // keeps "Solver" (compare has no room for it and it's near-constant),
  // and compare keeps its Open-facilities + per-band rows. Only the shell
  // and typography are shared.
  const isLead = (r: (typeof rows)[number]) => headline.has(r[0]) || r[0] === "Open sites";
  const summaryRows: SummaryRow[] = [...rows.filter(isLead), ...rows.filter(r => !isLead(r))].map(([label, value, testId]) => ({
    label,
    value,
    testId: testId ?? `cost-summary-value-${label.toLowerCase().replace(/[^a-z]+/g, "-")}`,
    unverified: label === "Quality" && classifyResultOutcome(result) === "legacy_unverified",
  }));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {summaryBar(
        <DownloadMenu
          testId="button-download-cost-summary"
          itemTestIds={{ csv: "button-download-cost-summary-csv", json: "button-download-cost-summary-json", xlsx: "button-download-cost-summary-xlsx" }}
          onDownload={format => download("costSummary", format)}
          disabledReason={disabledReasonFor("costSummary")}
        />,
      )}
      <div className="flex min-h-0 flex-1 flex-col p-2">
        <FloorExceedsMaxAlert
          result={result}
          formatDistance={v => formatDistance(v, canonicalDistanceUnit, unit)}
        />
        <DataTable<SummaryRow>
          rows={summaryRows}
          rowKey={r => r.label}
          columns={summaryColumns(ownName)}
          tableId="cost-summary"
          countNoun="metrics"
          rowClassName={r =>
            headline.has(r.label) ? "bg-muted/40 [&_td:last-child]:text-base [&_td:last-child]:font-semibold"
              : r.label === "Runtime" ? "border-t-2 border-border" : undefined}
          testIds={{ table: "cost-summary-list" }}
        />
      </div>
    </div>
  );
}
