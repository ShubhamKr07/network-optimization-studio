import { useEffect, useRef, useState, type ReactNode } from "react";
import { AskChip } from "@/components/workspace/watbot/AskChip";
import type { GetDatasetParams, Scenario, SolveResult } from "@workspace/api-client-react";
import { getGetDatasetQueryKey, useGetDataset, useListModels } from "@workspace/api-client-react";
import { formatChenObjective, formatMoney, formatObjective, objectiveModeOfDetails, scenarioObjectiveMode } from "@/lib/formatObjective";
import { compareRuntimeText } from "@/lib/solveRunTime";
import { buildEntityIdentityById } from "@/lib/entityIdentity";
import { UnverifiedInfo } from "@/components/UnverifiedInfo";
import { classifyResultOutcome, hasIncumbent, resultQualityText } from "@/lib/resultOutcome";
import { useDisplayUnit } from "@/contexts/UnitContext";
import { DISTANCE_METHOD_LABELS, distanceMethodOf } from "@/lib/distanceMethod";
import { bandRangeLabel, objectiveDimension, type CanonicalUnit } from "@workspace/units";
import { rateConversion, rateUnitLabel } from "@/lib/transportCosts";
import { OVERFLOW_BAND, bandDecimals, frozenBandCoverageToExclusive, frozenBandShape } from "@/lib/bands";
import { buildCompareCsv, buildCompareJson } from "@/lib/compareCsv";
import { downloadAs } from "@/lib/clientCsv";
import { toast } from "@/hooks/use-toast";
import { describeWriteError } from "@/lib/describeWriteError";
import { COMPARE_NEEDS_TWO, solvedCount } from "@/lib/compareGate";
import { MetricLabel } from "@/components/workspace/ResultCard";
import { DataTable } from "@/components/data-table/DataTable";
import { DownloadMenu } from "@/components/data-table/DownloadMenu";
import type { ColumnDef } from "@/components/data-table/types";
import {
  JADE_MODEL_ID, LEGACY_RATE_LABEL, MAX_COVERAGE_MODEL_ID, SUPER_METRIC_ROWS, SUPER_MODEL_ID,
  bandBoundaries, distanceUnitLabel, extractAddedFacilities, facilityCityLabel, formatBandList, formatDistance,
  formatDistanceValueOnly, formatRate, money, openFacilityIds, solvedAtRates, superMetric, type BaseFacilityLike,
} from "@/components/workspace/tabs/CostSummaryTab";

// MPR-6 (F7, F12) — Compare scenarios is its own result view. The row model
// was extracted from CostSummaryTab's compare mode; one row model still drives
// both the table and its CSV/JSON so the two can never disagree.

const MAX_COMPARE = 4;

// `display` is the on-screen cell (formatted, may be JSX); `raw` is the CSV
// value (unformatted number or string; null -> empty cell, the on-screen "—"
// is display-only).
interface CompareCell {
  raw: number | string | boolean | null;
  display: ReactNode;
}

interface CompareRow {
  key: string;
  label: ReactNode;
  /** The CSV metric label — carries the unit when the value has one. */
  csvLabel: string | null;
  testId: (scenarioId: number) => string;
  cells: CompareCell[];
  /** In the CSV/JSON but not on screen (the reused flag; the runtime cell already says so in words). */
  csvOnly?: boolean;
}

// Compare is TRANSPOSED: the metric column, then one value column per compared
// scenario (current first, then selection order). Value columns are centred
// numbers; no column is filterable (spec B2.2 exception).
function compareColumns(scenarios: Array<{ id: number; name: string }>, currentId: number): ColumnDef<CompareRow>[] {
  return [
    {
      id: "metric",
      header: "",
      sortable: false,
      kind: "text",
      filter: false,
      cellClassName: "min-w-60 whitespace-nowrap text-left text-muted-foreground", // MUX-15 (N9): labels never wrap
      value: r => (typeof r.label === "string" ? r.label : r.csvLabel),
      cell: r => (typeof r.label === "string" ? <MetricLabel label={r.label} /> : r.label),
    },
    ...scenarios.map((sc, col): ColumnDef<CompareRow> => ({
      id: `scenario-${sc.id}`,
      header: sc.id === currentId ? `${sc.name} (current)` : sc.name,
      headerTestId: `cost-summary-compare-column-${sc.id}`,
      kind: "money",
      unit: null,
      filter: false,
      sortable: false,
      cellTestId: r => r.testId(sc.id),
      value: r => { const raw = r.cells[col].raw; return typeof raw === "boolean" ? String(raw) : raw; },
      cell: r => r.cells[col].display,
    })),
  ];
}

// R6+R8 — per-band coverage is only shown when every selected scenario's
// SOLVED bands are identical (band-for-band); R5 makes bands a per-scenario
// solve input, and re-bucketing one onto another's axis would misrepresent it.
function scenariosShareBands(results: SolveResult[]): boolean {
  if (results.length === 0) return false;
  const first = bandBoundaries(results[0]);
  if (first.length === 0) return false;
  const firstKey = JSON.stringify(first);
  return results.every(r => JSON.stringify(bandBoundaries(r)) === firstKey);
}

/** "(-19.0%)" — a column's objective against the pinned current one. */
function deltaText(value: number, current: number): string | null {
  if (!Number.isFinite(current) || current === 0) return null;
  const pct = ((value - current) / Math.abs(current)) * 100;
  return `(${pct > 0 ? "+" : ""}${pct.toFixed(1)}%)`;
}

interface CompareTabProps {
  scenarioId: number;
  modelId?: string;
  /** The active model's own scenarios (Workspace's `useListScenarios({ modelId })`). */
  scenarios?: Scenario[];
  /** True while the result-history stepper is parked on a non-latest entry: a historical result must never silently become a column. */
  isBrowsingHistory?: boolean;
  /** JADE/Super — presence selects the per-id chip layout (values are resolved per column from its own inputs). */
  locationById?: Record<string, { city: string; state: string }>;
}

export function compareEligibility(s: Scenario): { eligible: boolean; hint: string | null } {
  if (s.result == null) return { eligible: false, hint: "(not solved yet)" };
  if (s.stale) return { eligible: false, hint: "(inputs changed, run again)" };
  if (!hasIncumbent(classifyResultOutcome(s.result))) return { eligible: false, hint: "(no plan to compare)" };
  return { eligible: true, hint: null };
}

export function CompareTab({ scenarioId, modelId, scenarios = [], isBrowsingHistory = false, locationById }: CompareTabProps) {
  const unit = useDisplayUnit();
  const { data: models } = useListModels();
  const activeModel = models?.find(m => m.id === modelId) as
    | { distanceUnit?: CanonicalUnit; capabilities?: { supportsFacilityStatus?: boolean; supportsP?: boolean; distanceMethods?: string[] } }
    | undefined;
  const canonicalDistanceUnit = activeModel?.distanceUnit;
  const unitLabel = distanceUnitLabel(canonicalDistanceUnit, unit);
  const supportsFacilityStatus = activeModel?.capabilities?.supportsFacilityStatus ?? false;
  const supportsP = activeModel?.capabilities?.supportsP ?? false;

  const datasetParams: GetDatasetParams = { modelId: modelId as GetDatasetParams["modelId"] };
  const { data: dataset } = useGetDataset(datasetParams, { query: { queryKey: getGetDatasetQueryKey(datasetParams) } });
  const baseFacilities: BaseFacilityLike[] = dataset?.warehouses ?? [];

  // R6+R8 — cross-model compare is impossible by construction: only rows of the active model are ever offered.
  const sameModelScenarios = scenarios.filter(s => s.modelId === modelId);
  const [selectedIds, setSelectedIds] = useState<number[]>(() => [scenarioId]);

  function toggleScenario(id: number, checked: boolean) {
    setSelectedIds(prev => {
      if (id === scenarioId) return prev; // the current scenario is pinned
      if (checked) return prev.includes(id) || prev.length >= MAX_COMPARE ? prev : [...prev, id];
      return prev.filter(x => x !== id);
    });
  }

  // Current first, then selection order. A scenario without a result has no column.
  const compareScenarios = [scenarioId, ...selectedIds.filter(id => id !== scenarioId)]
    .map(id => sameModelScenarios.find(s => s.id === id))
    .filter((s): s is Scenario => !!s && s.result != null);
  const current = compareScenarios.find(s => s.id === scenarioId);

  const picker = (
    <div className="p-2 border-b flex-shrink-0" data-testid="compare-picker">
      <div className="text-xs font-medium mb-1">Compare scenarios (up to {MAX_COMPARE})</div>
      {isBrowsingHistory && (
        <p className="text-xs text-muted-foreground mb-1" data-testid="compare-history-hint">
          Return to the latest result to compare scenarios.
        </p>
      )}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-x-4 gap-y-1" data-testid="compare-picker-grid">
        {sameModelScenarios.map(s => {
          const pinned = s.id === scenarioId;
          const checked = pinned || selectedIds.includes(s.id);
          const { eligible, hint } = compareEligibility(s);
          const disabled = pinned || isBrowsingHistory || (!checked && (!eligible || selectedIds.length >= MAX_COMPARE));
          return (
            <label key={s.id} className="flex min-h-6 items-center gap-1.5 text-xs" data-testid={`compare-toggle-${s.id}`}>
              <input type="checkbox" checked={checked} disabled={disabled} onChange={e => toggleScenario(s.id, e.target.checked)} />
              {s.name}
              {pinned && <span className="text-muted-foreground" data-testid={`compare-current-${s.id}`}>(current)</span>}
              {!pinned && hint && <span className="text-muted-foreground" data-testid={`compare-hint-${s.id}`}>{hint}</span>}
            </label>
          );
        })}
      </div>
    </div>
  );

  const noticeRef = useRef<HTMLDivElement>(null);
  const locked = !isBrowsingHistory && solvedCount(sameModelScenarios, modelId ?? "") < 2;
  useEffect(() => { if (locked) noticeRef.current?.focus(); }, [locked]);

  const bar = (download: ReactNode) => (
    <div className="flex items-center justify-between gap-2 p-2 border-b flex-shrink-0" data-testid="compare-bar">
      <span className="text-sm font-medium">Compare scenarios</span>
      {download}
    </div>
  );

  // MUX-2 (D-8, N14): fewer than two SOLVED scenarios -> nothing to compare; say how to get one.
  // The notice takes focus on open so a keyboard user lands on it, not on the page top.
  if (locked) {
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-testid="compare-tab">
        {bar(null)}
        <div
          ref={noticeRef}
          tabIndex={-1}
          role="status"
          className="m-4 max-w-prose rounded-md border border-dashed p-4 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-testid="compare-locked-notice"
        >
          <p className="font-medium">{COMPARE_NEEDS_TWO}</p>
          <p className="mt-1 text-muted-foreground">
            Duplicate this scenario from its ⋯ menu in the sidebar (or use New scenario), change an input, and solve it.
            Both runs then appear here side by side.
          </p>
        </div>
      </div>
    );
  }

  if (isBrowsingHistory || compareScenarios.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-testid="compare-tab">
        {bar(null)}
        {picker}
        <div className="p-4 text-sm text-muted-foreground" data-testid="compare-empty">
          {isBrowsingHistory ? "Return to the latest result to compare scenarios." : "No solved result yet."}
        </div>
      </div>
    );
  }

  const results = compareScenarios.map(s => s.result!);
  const sharedBands = scenariosShareBands(results);
  const noIncumbentFor = (s: Scenario) =>
    modelId === MAX_COVERAGE_MODEL_ID && !hasIncumbent(classifyResultOutcome(s.result!));
  const compareShowCoverageRows = compareScenarios.some(
    s => typeof (s.result!.details as { coveragePct?: number } | undefined)?.coveragePct === "number" || noIncumbentFor(s),
  );

  // Raw CSV values for distance-bearing rows are in the DISPLAY unit, named in the label.
  const toDisplayOrNull = (v: number | null | undefined): number | null =>
    v == null || canonicalDistanceUnit == null ? null : unit.toDisplay(v, canonicalDistanceUnit);
  const unitSuffix = unitLabel ? ` (${unitLabel})` : "";
  const rateLabel = rateUnitLabel(canonicalDistanceUnit, unit);
  const rateSuffix = rateLabel ? ` (${rateLabel})` : "";
  const legacyNote = <span className="ml-1 text-2xs font-sans text-muted-foreground">{LEGACY_RATE_LABEL}</span>;
  const EMPTY: CompareCell = { raw: null, display: "—" };

  const compareRows: CompareRow[] = [];
  const pushRow = (row: Omit<CompareRow, "cells">, cell: (s: Scenario) => CompareCell) =>
    compareRows.push({ ...row, cells: compareScenarios.map(cell) });

  // The decision rows lead (F7): how many sites opened, and which — with the
  // sites a column adds (highlighted) or drops (struck through) against the pinned current one.
  if (supportsP) {
    pushRow(
      { key: "opened-count", label: "Warehouses opened (P)", csvLabel: "Warehouses opened (P)", testId: id => `cost-summary-compare-opened-count-${id}` },
      s => ({ raw: openFacilityIds(s.result!).size, display: String(openFacilityIds(s.result!).size) }),
    );
  }
  if (supportsFacilityStatus) {
    const identityFor = (s: Scenario) => (locationById ? buildEntityIdentityById(modelId, dataset, s.inputs) : null);
    const labelFor = (s: Scenario, id: string): string => {
      const entry = identityFor(s)?.[id];
      return entry && (entry.city || entry.state) ? `${entry.city}, ${entry.state}` : facilityCityLabel(id, baseFacilities, extractAddedFacilities(s.inputs));
    };
    const currentIds = current ? openFacilityIds(current.result!) : new Set<string>();
    pushRow(
      { key: "open-facilities", label: "Open sites", csvLabel: "Open sites", testId: id => `cost-summary-compare-open-facilities-cities-${id}` },
      s => {
        const ids = [...openFacilityIds(s.result!)].sort();
        const isCurrent = s.id === scenarioId;
        const dropped = isCurrent ? [] : [...currentIds].filter(id => !ids.includes(id)).sort();
        const identity = identityFor(s);
        const chip = (id: string, diff: "added" | "dropped" | null, from: Scenario) => (
          <span
            key={`${diff ?? "kept"}-${id}`}
            className={`flex flex-col rounded px-1 ${diff === "added" ? "bg-success-bg text-success" : diff === "dropped" ? "line-through text-muted-foreground" : ""}`}
            data-testid={`cost-summary-compare-open-facility-${s.id}-${id}`}
            {...(diff ? { "data-diff": diff } : {})}
          >
            <span>{labelFor(from, id)}</span>
            {identity && <span className="font-mono text-2xs text-muted-foreground">{identity[id]?.displayId ?? id}</span>}
          </span>
        );
        const labels = ids.map(id => labelFor(s, id));
        const display = (
          <div className="flex flex-wrap gap-x-2 gap-y-1">
            {ids.map(id => chip(id, isCurrent || currentIds.has(id) ? null : "added", s))}
            {dropped.map(id => chip(id, "dropped", current!))}
            {ids.length === 0 && dropped.length === 0 && "—"}
          </div>
        );
        return { raw: labels.length > 0 ? labels.join("; ") : null, display };
      },
    );
  }

  // Asymmetric conversion is CORRECT, not a bug: objectiveDimension maps
  // coverage to "percent" (non-converting) and min_distance to
  // "demand-distance" (converting). The CSV takes the solver's raw objective.
  const currentMode = current ? scenarioObjectiveMode(current) : null;
  const currentDim = modelId ? objectiveDimension(modelId, currentMode) : null;
  pushRow(
    { key: "objective", label: "Objective", csvLabel: "Objective", testId: id => `cost-summary-compare-objective-${id}` },
    s => {
      if (noIncumbentFor(s)) return { raw: null, display: resultQualityText(s.result!) };
      const obj = s.result!.objective;
      const text = modelId != null && canonicalDistanceUnit != null
        ? formatObjective(modelId, scenarioObjectiveMode(s), obj, canonicalDistanceUnit, unit)
        : formatChenObjective(obj, scenarioObjectiveMode(s)) ?? obj.toLocaleString("en-US");
      // A percentage delta only means something between like-for-like objectives.
      const comparable = s.id !== scenarioId && current != null && !noIncumbentFor(current) && currentDim !== "percent"
        && modelId != null && objectiveDimension(modelId, scenarioObjectiveMode(s)) === currentDim;
      const delta = comparable ? deltaText(obj, current!.result!.objective) : null;
      return {
        raw: obj,
        display: delta ? <>{text} <span className="text-muted-foreground" data-testid={`cost-summary-compare-delta-${s.id}`}>{delta}</span></> : text,
      };
    },
  );

  // CH4O-10 (decisions 5-8) — Chapter 4's coverage rows; decision 10 lets a cross-mode selection reach them.
  if (compareShowCoverageRows) {
    pushRow(
      { key: "high-service-cutoff", label: "High service cutoff", csvLabel: `High service cutoff${unitSuffix}`, testId: id => `cost-summary-compare-high-service-cutoff-${id}` },
      s => {
        const v = (s.result!.details as { highServiceDistMi?: number } | undefined)?.highServiceDistMi;
        return typeof v === "number" ? { raw: toDisplayOrNull(v), display: formatDistance(v, canonicalDistanceUnit, unit) } : EMPTY;
      },
    );
    pushRow(
      { key: "coverage-pct", label: "% of demand within high service", csvLabel: "% of demand within high service", testId: id => `cost-summary-compare-coverage-pct-${id}` },
      s => {
        const v = (s.result!.details as { coveragePct?: number } | undefined)?.coveragePct;
        return typeof v === "number" && !noIncumbentFor(s) ? { raw: v, display: `${v.toFixed(2)} %` } : EMPTY;
      },
    );
    pushRow(
      { key: "covered-demand", label: "Total demand within high service", csvLabel: "Total demand within high service", testId: id => `cost-summary-compare-covered-demand-${id}` },
      s => {
        const v = (s.result!.details as { coveredDemand?: number } | undefined)?.coveredDemand;
        return typeof v === "number" && !noIncumbentFor(s) ? { raw: v, display: v.toLocaleString() } : EMPTY;
      },
    );
  }

  // CH4OS (spec §6.2) — Model 1's max coverable demand; a not-proven value is a lower bound, never "the maximum".
  if (compareScenarios.some(s => typeof (s.result!.details as { maxCoverableDemand?: unknown } | undefined)?.maxCoverableDemand === "number")) {
    pushRow(
      { key: "max-coverable-demand", label: "Max coverable demand (Model 1)", csvLabel: "Max coverable demand (Model 1)", testId: id => `cost-summary-compare-max-coverable-demand-${id}` },
      s => {
        const d = s.result!.details as { maxCoverableDemand?: number; model1?: { optimal?: boolean } } | undefined;
        return typeof d?.maxCoverableDemand === "number"
          ? { raw: d.maxCoverableDemand, display: `${d.maxCoverableDemand.toLocaleString()}${d.model1?.optimal === false ? " (best found)" : ""}` }
          : { raw: null, display: "" };
      },
    );
  }

  const isSuperCompare = modelId === SUPER_MODEL_ID;
  if (isSuperCompare) {
    for (const [key, label, kind] of SUPER_METRIC_ROWS) {
      const suffix = kind === "dist" ? unitSuffix : "";
      pushRow(
        { key, label, csvLabel: `${label}${suffix}`, testId: id => `cost-summary-compare-${key}-${id}` },
        s => {
          const v = superMetric(s.result!, key);
          if (v == null) return EMPTY;
          return kind === "money"
            ? { raw: v, display: money(v) }
            : { raw: toDisplayOrNull(v), display: formatDistanceValueOnly(v, canonicalDistanceUnit, unit) };
        },
      );
    }
  }
  if (!isSuperCompare && compareScenarios.some(s => s.result!.metrics.inboundCost != null)) {
    pushRow(
      { key: "inbound", label: "Inbound cost", csvLabel: "Inbound cost", testId: id => `cost-summary-compare-inbound-${id}` },
      s => s.result!.metrics.inboundCost != null ? { raw: s.result!.metrics.inboundCost, display: formatMoney(s.result!.metrics.inboundCost) } : EMPTY,
    );
  }
  if (!isSuperCompare && compareScenarios.some(s => s.result!.metrics.outboundCost != null)) {
    pushRow(
      { key: "outbound", label: "Outbound cost", csvLabel: "Outbound cost", testId: id => `cost-summary-compare-outbound-${id}` },
      s => s.result!.metrics.outboundCost != null ? { raw: s.result!.metrics.outboundCost, display: formatMoney(s.result!.metrics.outboundCost) } : EMPTY,
    );
  }

  // ch9-tc-9 (point 12) — the four rates EACH column's own result was SOLVED AT.
  if (modelId === JADE_MODEL_ID) {
    const rateRaw = (rate: number) =>
      canonicalDistanceUnit == null ? null : rateConversion(unit).toDisplay(rate, canonicalDistanceUnit);
    pushRow(
      { key: "rate-ic", label: `Inbound rate${rateSuffix}`, csvLabel: `Inbound rate${rateSuffix}`, testId: id => `cost-summary-compare-rate-ic-${id}` },
      s => {
        const { rates, legacy } = solvedAtRates(s.result);
        return { raw: rateRaw(rates.icTransCost), display: <>{formatRate(rates.icTransCost, canonicalDistanceUnit, unit)}{legacy && legacyNote}</> };
      },
    );
    pushRow(
      { key: "min-ic", label: "Inbound min ($/ton)", csvLabel: "Inbound min ($/ton)", testId: id => `cost-summary-compare-min-ic-${id}` },
      s => {
        const { rates, legacy } = solvedAtRates(s.result);
        return { raw: rates.icMinTrans, display: <>{rates.icMinTrans.toLocaleString("en-US")}{legacy && legacyNote}</> };
      },
    );
    pushRow(
      { key: "rate-ob", label: `Outbound rate${rateSuffix}`, csvLabel: `Outbound rate${rateSuffix}`, testId: id => `cost-summary-compare-rate-ob-${id}` },
      s => {
        const { rates, legacy } = solvedAtRates(s.result);
        return { raw: rateRaw(rates.obTransCost), display: <>{formatRate(rates.obTransCost, canonicalDistanceUnit, unit)}{legacy && legacyNote}</> };
      },
    );
    pushRow(
      { key: "min-ob", label: "Outbound min ($/ton)", csvLabel: "Outbound min ($/ton)", testId: id => `cost-summary-compare-min-ob-${id}` },
      s => {
        const { rates, legacy } = solvedAtRates(s.result);
        return { raw: rates.obMinTrans, display: <>{rates.obMinTrans.toLocaleString("en-US")}{legacy && legacyNote}</> };
      },
    );
  }

  const distanceLabel = `${compareShowCoverageRows ? "Avg distance to customers" : "Weighted avg. distance"}${unitSuffix}`;
  if (!isSuperCompare) pushRow(
    { key: "distance", label: distanceLabel, csvLabel: distanceLabel, testId: id => `cost-summary-compare-distance-${id}` },
    s => noIncumbentFor(s)
      ? EMPTY
      : { raw: toDisplayOrNull(s.result!.metrics.weightedAvgDistance), display: formatDistanceValueOnly(s.result!.metrics.weightedAvgDistance, canonicalDistanceUnit, unit) },
  );

  // MUX-10 (7.6) — each column's method comes from its result's stamp (an unstamped result was always Textbook).
  const methodOf = (s: Scenario) => distanceMethodOf(null, (s.result!.details ?? {}) as Record<string, unknown>);
  const showMethod = !!activeModel?.capabilities?.distanceMethods?.length;
  const methodsDiffer = showMethod && new Set(compareScenarios.map(methodOf)).size > 1;
  if (showMethod) pushRow(
    { key: "distance-method", label: "Distance method", csvLabel: "Distance method", testId: id => `cost-summary-compare-distance-method-${id}` },
    s => ({ raw: DISTANCE_METHOD_LABELS[methodOf(s)], display: DISTANCE_METHOD_LABELS[methodOf(s)] }),
  );

  // O13 — a cache-served result reads in plain words (its time is the ORIGINAL
  // solve's); the CSV keeps runtime numeric and carries yes/no in its own row.
  pushRow(
    { key: "runtime", label: "Runtime", csvLabel: "Runtime (s)", testId: id => `cost-summary-compare-runtime-${id}` },
    s => ({
      raw: s.result!.runTimeSec,
      display: compareRuntimeText(s.result!),
    }),
  );
  pushRow(
    { key: "reused", label: "Reused", csvLabel: "reused", csvOnly: true, testId: id => `cost-summary-compare-reused-${id}` },
    s => ({ raw: s.result!.reused ? "yes" : "no", display: s.result!.reused ? "yes" : "no" }),
  );
  pushRow(
    { key: "quality", label: "Quality", csvLabel: "Quality", testId: id => `cost-summary-compare-quality-${id}` },
    s => ({
      raw: resultQualityText(s.result!),
      display: (
        <>
          {resultQualityText(s.result!)}
          {classifyResultOutcome(s.result!) === "legacy_unverified" && <UnverifiedInfo />}
        </>
      ),
    }),
  );

  // SCU-1.2/1.3 (spec B1.9) — EXCLUSIVE band rows + overflow, only when every column shares the same real boundaries.
  if (sharedBands) {
    const boundaries = bandBoundaries(results[0]);
    const display = unitLabel == null ? null : [...boundaries].sort((a, b) => a - b).map(v => unit.toDisplay(v, canonicalDistanceUnit!));
    const labels = [...boundaries.keys(), OVERFLOW_BAND].map(i => (display ? bandRangeLabel(i, display, unitLabel!) : "—"));
    const exclusiveByColumn = compareScenarios.map(s =>
      frozenBandCoverageToExclusive(s.result!.metrics.bandCoverage, bandDecimals(modelId), frozenBandShape(modelId)));
    [...boundaries, OVERFLOW_BAND].forEach((band, i) => {
      compareRows.push({
        key: `band-${band}`,
        label: labels[i],
        // Unit unresolved -> every label is "—"; omit rather than emit duplicate metric cells.
        csvLabel: unitLabel == null ? null : `${labels[i]} (%)`,
        testId: id => `cost-summary-compare-band-${band}-${id}`,
        cells: exclusiveByColumn.map(rows => {
          const coverage = rows?.find(b => b.band === band);
          return coverage ? { raw: coverage.percent, display: `${coverage.percent}%` } : EMPTY;
        }),
      });
    });
  }

  const names = compareScenarios.map(s => s.name);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="compare-tab">
      {bar(
        <DownloadMenu
          testId="button-download-cost-summary"
          itemTestIds={{ csv: "button-download-cost-summary-csv", json: "button-download-cost-summary-json", xlsx: "button-download-cost-summary-xlsx" }}
          onDownload={format =>
            void downloadAs(
              "cost-summary-compare",
              format,
              format === "json" ? buildCompareJson(compareRows, compareScenarios, unitLabel) : buildCompareCsv(compareRows, compareScenarios),
            ).catch(err =>
              toast({ title: "Export failed", description: describeWriteError(err, "Could not export the table."), variant: "destructive" }),
            )
          }
        />,
      )}
      {picker}
      <div className="flex min-h-0 flex-1 flex-col p-2" data-testid="cost-summary-compare-table">
        <DataTable<CompareRow>
          rows={compareRows.filter(r => !r.csvOnly)}
          rowKey={r => r.key}
          columns={compareColumns(compareScenarios, scenarioId)}
          tableId="cost-summary-compare"
          countNoun="metrics"
          hideSearch
          footer={
            <>
              {/* F12: only when two or more columns carry bands that disagree; a lone column or a bandless model has no mismatch. */}
              {!sharedBands && compareScenarios.length >= 2 && results.some(r => bandBoundaries(r).length > 0) && (
                <p className="text-xs text-muted-foreground p-2" data-testid="cost-summary-compare-bands-note">
                  Selected scenarios use different distance bands — band coverage isn't shown side by side.{" "}
                  {compareScenarios.map(s => `${s.name}: ${formatBandList(bandBoundaries(s.result!), canonicalDistanceUnit, unit)}`).join("; ")}
                </p>
              )}
              {methodsDiffer && (
                <p className="text-xs text-muted-foreground p-2" data-testid="cost-summary-compare-methods-note">
                  Selected scenarios use different distance methods, so their objectives are not directly comparable.
                </p>
              )}
            </>
          }
        />
        {compareScenarios.length >= 2 && (
          <AskChip question={`Explain the difference between ${names.join(", ")}.`} data-testid="button-ask-compare" className="mt-2 self-start">
            Ask WatBot to explain the difference
          </AskChip>
        )}
      </div>
    </div>
  );
}
