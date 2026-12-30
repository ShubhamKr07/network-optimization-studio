// ROAD (D-18, spec §8.3) — enter a distance for each pair the road network cannot route. Lists ONLY those pairs; the
// grid stays read only. Values are typed in the display unit and handed up as CANONICAL miles (`UnitApi.fromDisplay`);
// the caller maps rows to its model's live override shape (RS-10).
import { useEffect, useState } from "react";
import type { RoadPairRef } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { READ_ONLY_TITLE } from "@/components/data-table/entityCells";
import { useDisplayUnit } from "@/contexts/UnitContext";

export interface UnroutableRow { fromId: string; toId: string; value: number; leg?: string }
export interface UnroutablePairsFormProps {
  pairs: ReadonlyArray<RoadPairRef>;
  labelOf: (id: string) => { name: string; id: string };
  onSaveOverrides: (rows: UnroutableRow[]) => void;
  readOnly: boolean;
}

const keyOf = (p: RoadPairRef) => `${p.leg ?? ""}|${p.fromId}|${p.toId}`;

export function UnroutablePairsForm({ pairs, labelOf, onSaveOverrides, readOnly }: UnroutablePairsFormProps) {
  const { effectiveUnit, fromDisplay } = useDisplayUnit();
  const unit = effectiveUnit("mi");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [saved, setSaved] = useState<ReadonlySet<string>>(new Set());
  // New list from the server (reload, Clear Overrides): forget what this form hid.
  const listKey = pairs.map(keyOf).join(",");
  useEffect(() => { setSaved(new Set()); }, [listKey]);

  const open = pairs.filter(p => !saved.has(keyOf(p)));
  if (open.length === 0) return null;
  const parsed = (p: RoadPairRef) => {
    const raw = (draft[keyOf(p)] ?? "").trim();
    const n = raw === "" ? NaN : Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const allValid = open.every(p => parsed(p) != null);
  const save = () => {
    onSaveOverrides(open.map(p => ({ fromId: p.fromId, toId: p.toId, value: fromDisplay(parsed(p)!, "mi"), ...(p.leg ? { leg: p.leg } : {}) })));
    setSaved(new Set([...saved, ...open.map(keyOf)]));
  };
  return (
    <div className="space-y-2" data-testid="unroutable-pairs-form">
      <div className="flex flex-wrap gap-3 text-xs font-medium text-muted-foreground" aria-hidden="true" data-testid="unroutable-headings">
        <span className="min-w-[10rem]">From</span><span className="min-w-[10rem]">To</span><span>Distance ({unit})</span>
      </div>
      <ul className="space-y-2">
        {open.map(p => {
          const k = keyOf(p);
          const from = labelOf(p.fromId);
          const to = labelOf(p.toId);
          const bad = touched[k] && parsed(p) == null;
          return (
            <li key={k} className="flex flex-wrap items-start gap-3 text-xs" data-testid={`unroutable-row-${p.fromId}-${p.toId}`}>
              <div className="min-w-[10rem]">{from.name}<div className="text-muted-foreground">{from.id}</div></div>
              <div className="min-w-[10rem]">{to.name}<div className="text-muted-foreground">{to.id}</div></div>
              <div>
                <Input
                  inputMode="decimal"
                  className="h-8 w-28 px-1.5 text-xs md:text-xs"
                  aria-label={`Distance from ${from.name} to ${to.name} (${unit})`}
                  aria-invalid={bad}
                  value={draft[k] ?? ""}
                  disabled={readOnly}
                  title={readOnly ? READ_ONLY_TITLE : undefined}
                  data-testid={`unroutable-input-${p.fromId}-${p.toId}`}
                  onChange={e => { setDraft({ ...draft, [k]: e.target.value }); setTouched({ ...touched, [k]: true }); }}
                />
                {bad && <p className="mt-1 text-xs text-destructive" data-testid={`unroutable-error-${p.fromId}-${p.toId}`}>Enter a distance greater than zero.</p>}
              </div>
            </li>
          );
        })}
      </ul>
      <Button size="sm" disabled={readOnly || !allValid} title={readOnly ? READ_ONLY_TITLE : undefined} onClick={save} data-testid="unroutable-save">Save</Button>
    </div>
  );
}
