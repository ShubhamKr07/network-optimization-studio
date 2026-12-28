import { useEffect, useState } from "react";
import { READ_ONLY_TITLE } from "@/components/data-table/entityCells";
import { roundForFile, type CanonicalUnit } from "@workspace/units";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/data-table/DataTable";
import type { ColumnDef } from "@/components/data-table/types";
import { HEADER } from "@/components/data-table/vocabulary";
import { useDisplayUnit } from "@/contexts/UnitContext";
import { useDistanceDraft, type DraftConversion } from "@/hooks/useDistanceDraft";
import { stripGrouping } from "@/lib/formatDistanceDisplay";
import {
  IDENTITY_CONVERSION,
  UI_MIN_CHARGE_MAX,
  UI_RATE_MAX,
  rateConversion,
  rateUnitLabel,
  type TransportCosts,
} from "@/lib/transportCosts";

// ch9-tc — Chapter 9's four transportation cost parameters (spec §5.1).
// Four global scalars, not a lane grid: the per-lane $/ton is always
// DERIVED (JadeDistancesTab's two columns), never stored.
//
// Canonical storage is always $/ton-mile. The display toggle converts a
// RATE reciprocally (see lib/transportCosts.ts) and leaves a $/ton minimum
// charge alone — which is why the two field kinds pass different
// `convert` pairs into the one shared draft hook rather than this file
// re-implementing the draft state machine.


interface TransportCostsTabProps {
  canonicalUnit: CanonicalUnit | null;
  /** Effective values — the scenario's own, or the textbook defaults. */
  transportCosts: TransportCosts;
  /** True when the scenario actually carries rates (enables Reset). */
  isCustom: boolean;
  /** Always called with ALL FOUR fields (the schema is all-or-nothing). */
  onChange(next: TransportCosts): void;
  /** Clears the key entirely — never writes the textbook literals, so a
   *  reset scenario is indistinguishable from one never edited. */
  onReset(): void;
  /** True while the result-history stepper is parked on a non-latest entry.
   *  Workspace's `updateInputsField` guard is the real write barrier; this
   *  is the visible half of the same rule. */
  disabled?: boolean;
  scenarioId?: number;
}

function TransportCostField({
  canonicalUnit,
  value,
  max,
  convert,
  disabled,
  resetKey,
  onCommitValid,
  inputTestId,
  errorTestId,
  label,
}: {
  canonicalUnit: CanonicalUnit | null;
  value: number;
  max: number;
  convert: DraftConversion;
  disabled: boolean;
  resetKey: unknown;
  onCommitValid: (canonicalValue: number) => void;
  inputTestId: string;
  errorTestId: string;
  label: string;
}) {
  const [rejected, setRejected] = useState<string | null>(null);
  useEffect(() => setRejected(null), [resetKey, value]);
  const draft = useDistanceDraft({
    canonicalUnit,
    value,
    convert,
    resetKey,
    onCommit: v => {
      // Domain validation lives HERE, not in the hook: the hook commits any
      // grammar-complete draft, and ten existing call sites share it.
      if (!Number.isFinite(v) || v < 0) {
        setRejected("Must be a number of 0 or more.");
        return;
      }
      // The committed value is canonical, so this is the authoritative
      // server-equivalent bound check even when the field displays km.
      if (v > max) {
        setRejected(`Must be ${max.toLocaleString()} or less.`);
        return;
      }
      setRejected(null);
      onCommitValid(v);
    },
  });

  // Live, as-you-type validation, independent of the commit grammar (same
  // pattern as JadeDistancesTab's own override cell).
  const trimmed = stripGrouping(draft.text).trim();
  const numeric = trimmed === "" ? null : Number(trimmed);
  const displayMax = canonicalUnit == null ? null : roundForFile(convert.toDisplay(max, canonicalUnit));
  const liveError =
    trimmed === "" || numeric === null || Number.isNaN(numeric)
      ? trimmed === ""
        ? null
        : "Must be a number."
      : numeric < 0
        ? "Must be 0 or more."
        : displayMax != null && numeric > displayMax
          ? // `displayMax` is already rounded to the field's 4 dp via
            // `roundForFile`; `toLocaleString()` would re-round it to its
            // default 3 fraction digits (6.2137 -> "6.214"), silently
            // misstating the actual live-validation boundary.
            `Must be ${displayMax} or less.`
          : null;
  const error = liveError ?? rejected;

  return (
    <div className="flex flex-col items-end gap-0.5">
      <Input
        type="text"
        inputMode="decimal"
        aria-label={label}
        value={draft.text}
        disabled={disabled || draft.disabled}
        title={disabled ? READ_ONLY_TITLE : undefined}
        onChange={e => {
          setRejected(null);
          draft.onChange(e.target.value);
        }}
        onBlur={draft.commit}
        onKeyDown={e => {
          if (e.key === "Enter") draft.commit();
          else if (e.key === "Escape") draft.discard();
        }}
        className="h-7 w-[13ch] text-xs text-right tabular-nums"
        data-testid={inputTestId}
      />
      {error && (
        <span className="text-2xs text-destructive" data-testid={errorTestId}>
          {error}
        </span>
      )}
    </div>
  );
}

export type Leg = {
  key: "ic" | "ob";
  label: string;
  lane: string;
  rateField: "icTransCost" | "obTransCost";
  minField: "icMinTrans" | "obMinTrans";
};

export interface TransportCostColumnCtx {
  canonicalUnit: CanonicalUnit | null;
  transportCosts: TransportCosts;
  rateConvert: DraftConversion;
  rateLabel: string | null;
  disabled: boolean;
  scenarioId?: number;
  commitField: (field: keyof TransportCosts, incoming: number, convert: DraftConversion) => void;
}

/** Pure column set, registered in `TABLE_TABS`. */
export function transportCostColumns(c: TransportCostColumnCtx): ColumnDef<Leg>[] {
  return [
    {
      id: "leg",
      header: HEADER.leg,
      kind: "name",
      value: leg => leg.label,
      cell: leg => (
        <>
          <div className="font-medium">{leg.label}</div>
          <div className="text-muted-foreground">{leg.lane}</div>
        </>
      ),
    },
    {
      id: "rate",
      header: HEADER.rate,
      unit: c.rateLabel || null,
      headerTestId: "label-transport-rate-unit-head",
      kind: "editNumber",
      value: leg => c.transportCosts[leg.rateField],
      cell: leg => (
        <TransportCostField
          canonicalUnit={c.canonicalUnit}
          value={c.transportCosts[leg.rateField]}
          max={UI_RATE_MAX}
          convert={c.rateConvert}
          disabled={c.disabled}
          resetKey={c.scenarioId}
          onCommitValid={v => c.commitField(leg.rateField, v, c.rateConvert)}
          inputTestId={`input-transport-${leg.key}-rate`}
          errorTestId={`error-transport-${leg.key}-rate`}
          label={`${leg.label} rate`}
        />
      ),
    },
    {
      id: "min",
      header: HEADER.minimum,
      unit: "$/ton",
      kind: "editNumber",
      value: leg => c.transportCosts[leg.minField],
      cell: leg => (
        <TransportCostField
          canonicalUnit={c.canonicalUnit}
          value={c.transportCosts[leg.minField]}
          max={UI_MIN_CHARGE_MAX}
          convert={IDENTITY_CONVERSION}
          disabled={c.disabled}
          resetKey={c.scenarioId}
          onCommitValid={v => c.commitField(leg.minField, v, IDENTITY_CONVERSION)}
          inputTestId={`input-transport-${leg.key}-min`}
          errorTestId={`error-transport-${leg.key}-min`}
          label={`${leg.label} minimum charge`}
        />
      ),
    },
  ];
}

export function TransportCostsTab({
  canonicalUnit,
  transportCosts,
  isCustom,
  onChange,
  onReset,
  disabled = false,
  scenarioId,
}: TransportCostsTabProps) {
  const unit = useDisplayUnit();
  const rateConvert = rateConversion(unit);
  const rateLabel = rateUnitLabel(canonicalUnit, unit);

  /**
   * The semantic no-op guard (spec §2.4), in DISPLAY space at the same 4 dp
   * the field renders. A same-unit equivalent spelling ("0.0700") is already
   * bit-identical through `fromDisplay`, but a cross-unit round trip lands on
   * 0.069999…/0.070006…, and only the display-space comparison sees that as
   * unchanged. Raw string comparison is forbidden — "0.0700" and "0.07" are
   * the same value and must not stale the scenario.
   *
   * WF-6 correction: this comment used to say the guard lives here "not in
   * the hook", because moving it inside would change behaviour for every
   * caller. WF-6 did exactly that — `useDistanceDraft.commit()` now carries
   * its own no-op guard, so all 15 call sites inherit one. This guard is
   * therefore reached only after the hook's has already passed, and the two
   * stack as an AND of two independent no-op detectors.
   *
   * It is kept because it is NOT equivalent to the hook's, despite looking
   * like it. The hook compares `roundForFile` of two CANONICAL values (1e-4
   * canonical); this compares `roundForFile` of two DISPLAY values, and for a
   * rate `toDisplay` DIVIDES by the unit factor, so 1e-4 in display space is
   * ~1.6e-4 in canonical space. This guard is strictly the coarser of the two
   * for the rate fields and suppresses commits the hook's would let through.
   * Deleting it would widen what counts as a change — a behaviour change, not
   * a cleanup. (For the min-charge fields, which pass `IDENTITY_CONVERSION`,
   * the two guards genuinely do coincide.)
   */
  function commitField(field: keyof TransportCosts, incoming: number, convert: DraftConversion) {
    if (canonicalUnit != null) {
      const stored = transportCosts[field];
      if (roundForFile(convert.toDisplay(incoming, canonicalUnit)) === roundForFile(convert.toDisplay(stored, canonicalUnit))) {
        return;
      }
    }
    onChange({ ...transportCosts, [field]: incoming });
  }

  const legs: Leg[] = [
    { key: "ic", label: "Inbound", lane: "plant → warehouse", rateField: "icTransCost", minField: "icMinTrans" },
    { key: "ob", label: "Outbound", lane: "warehouse → customer", rateField: "obTransCost", minField: "obMinTrans" },
  ];

  const columns = transportCostColumns({ canonicalUnit, transportCosts, rateConvert, rateLabel, disabled, scenarioId, commitField });

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-4" data-testid="transport-costs-tab">
      <DataTable<Leg>
        rows={legs}
        tableId="transport-costs"
        countNoun="legs"
        rowKey={leg => leg.key}
        columns={columns}
        testIds={{ row: leg => `row-transport-${leg.key}` }}
        toolbar={{
          extra: (
            <Button
              size="sm"
              variant="outline"
              className="h-auto min-h-7 whitespace-normal px-2 py-1 text-xs"
              disabled={disabled || !isCustom}
              title={disabled ? READ_ONLY_TITLE : undefined}
              onClick={onReset}
              data-testid="button-transport-reset"
            >
              Reset to Textbook Values
            </Button>
          ),
        }}
      />

      <p className="text-xs text-muted-foreground" data-testid="text-transport-formula">
        cost per ton = max(rate × distance, min)
      </p>
    </div>
  );
}
