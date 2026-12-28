import { formatCoord } from "@/lib/formatLocation";
import { useRef, useState } from "react";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { statusSegment } from "@/components/workspace/map/statusPresentation";

export interface CustomerOverride { id: string; demand?: number | null; status: "active" | "excluded"; }

interface CustomerRow { id: string; city: string; state: string; lat: number; lng: number; zip?: string; demand: number; }

interface CustomerTableProps {
  customers: CustomerRow[];
  overrides: CustomerOverride[];
  onChange: (next: CustomerOverride[]) => void;
  /** T5 (Bundle 2, Step 2b) — the active model's `capabilities.demandEditable`.
   * false (p-median-brazil — textbook-fixed region demand) makes this row's
   * demand field read-only; status (Active/Excluded) stays editable
   * regardless. Defaults true — every other existing caller (p-median-us,
   * two-echelon-gold-au) is unaffected. Mirrors EditCustomerDialog.tsx's own
   * Step 1b gate on the Input Map side — same locked decision, second
   * surface. */
  demandEditable?: boolean;
  /** Originally written for chens-cosmetics-cn's retired China dataset,
   * where every row's `state` was "". Defensive, not currently true of any
   * shipped dataset — measured 2026-09-28: every base warehouse/customer
   * row across all six models carries a non-blank state (max-coverage-us
   * included, since its US dataset swap). Gates the State column on/off for
   * a future dataset (or a scenario-added entity) that omits state;
   * defaults true (every existing caller has real state data and is
   * unaffected). */
  hasStateColumn?: boolean;
  /** chen-bands-units follow-up (QA defect) — decision 1h says ordinary
   * editors are disabled while browsing result history; that was only true
   * at the write layer (Workspace.tsx's `updateInputsField` already no-ops
   * while `isBrowsingHistoryNow`), never surfaced visually here, so a
   * keystroke typed while browsing history looked like it "took" even
   * though nothing was ever persisted. `true` disables every demand input
   * outright (regardless of `demandEditable`) and ignores any in-progress
   * draft for display. Defaults false — every existing caller is
   * unaffected. */
  disabled?: boolean;
}

export function CustomerTable({ customers, overrides, onChange, demandEditable = true, hasStateColumn = true, disabled = false }: CustomerTableProps) {
  // Local draft text, keyed by customer id — decoupled from the committed
  // override so an in-progress invalid keystroke (e.g. typing "-5" one
  // character at a time) isn't snapped back to the last valid value before
  // the user finishes typing.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const getOverride = (id: string) => overrides.find(o => o.id === id);

  // chen-bands-units follow-up (QA defect) — per-id "what we last actually
  // committed" (as the exact string the display formula below would render
  // for it), recorded synchronously in handleDemandChange, NOT derived from
  // props. A draft is only ever cleared when the incoming effective value
  // diverges from this ref — i.e. from an EXTERNAL mutation of `overrides`
  // (Discard reverting to `savedInputsRef`, or a result-history step), never
  // from the user's own keystroke, because that keystroke's own commit is
  // exactly what set this ref to match. An id with no entry here has never
  // been committed by this component and is deliberately never
  // auto-cleared — otherwise a row's very first (still-invalid, e.g. "-5"
  // mid-type) keystroke would be wiped before the student finishes typing,
  // since there'd be nothing yet to compare the untouched baseline against.
  const lastCommittedRef = useRef<Record<string, string>>({});

  function upsert(id: string, patch: Partial<CustomerOverride>) {
    // chen-bands-units review Minor 2 — the status toggles route here, so the
    // read-only-while-browsing-history rule lives at the mutation itself, not
    // only on each button's `disabled`. Previously a click was a *silent*
    // no-op: the write was dropped upstream and the button re-read unchanged
    // state, so nothing moved and nothing explained why — next to a demand
    // field that does say "Read-only while browsing result history."
    if (disabled) return;
    const existing = getOverride(id);
    const merged: CustomerOverride = {
      id,
      status: existing?.status ?? "active",
      demand: existing?.demand,
      ...patch,
    };
    const rest = overrides.filter(o => o.id !== id);
    const isNoOp = merged.status === "active" && merged.demand == null;
    onChange(isNoOp ? rest : [...rest, merged]);
  }

  function handleDemandChange(id: string, raw: string) {
    if (disabled) return;
    setDrafts(prev => ({ ...prev, [id]: raw }));
    if (raw === "") {
      setErrors(prev => { const next = { ...prev }; delete next[id]; return next; });
      upsert(id, { demand: null });
      // A cleared field always collapses to the row's textbook baseline
      // (see `upsert`'s isNoOp/getOverride('??') fallback) regardless of
      // status, so that's the effective value props will echo back.
      const c = customers.find(x => x.id === id);
      if (c) lastCommittedRef.current[id] = String(c.demand);
      return;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setErrors(prev => ({ ...prev, [id]: "Demand must be ≥ 0" }));
      return;
    }
    setErrors(prev => { const next = { ...prev }; delete next[id]; return next; });
    upsert(id, { demand: parsed });
    lastCommittedRef.current[id] = String(parsed);
  }

  // React-sanctioned "adjust state during render in response to a prop
  // change" pattern (see useDistanceDraft.ts's own use of this same
  // pattern) — no effect, no extra paint. Runs once per divergence: after
  // the stale ids are cleared from `drafts`, the very next render finds
  // nothing left to compare against `lastCommittedRef`, so this can't loop.
  const staleDraftIds = Object.keys(drafts).filter(id => {
    const committed = lastCommittedRef.current[id];
    if (committed === undefined) return false;
    const c = customers.find(x => x.id === id);
    if (!c) return false;
    const effective = String(getOverride(id)?.demand ?? c.demand);
    return committed !== effective;
  });
  if (staleDraftIds.length > 0) {
    setDrafts(prev => {
      const next = { ...prev };
      for (const id of staleDraftIds) delete next[id];
      return next;
    });
    setErrors(prev => {
      const next = { ...prev };
      for (const id of staleDraftIds) delete next[id];
      return next;
    });
  }

  return (
    <div className="max-h-[60vh] overflow-y-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>ID</TableHead>
            <TableHead>City</TableHead>
            {hasStateColumn && <TableHead>State</TableHead>}
            <TableHead>Latitude</TableHead>
            <TableHead>Longitude</TableHead>
            {customers.some(c => c.zip) && <TableHead>Zip</TableHead>}
            <TableHead>Demand</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {customers.map(c => {
            const o = getOverride(c.id);
            const status = o?.status ?? "active";
            const error = errors[c.id];
            return (
              <TableRow key={c.id}>
                <TableCell className="font-mono text-xs">{c.id}</TableCell>
                <TableCell className="text-xs">{c.city}</TableCell>
                {hasStateColumn && <TableCell className="text-xs">{c.state}</TableCell>}
                <TableCell className="text-xs font-mono">{formatCoord(c.lat)}</TableCell>
                <TableCell className="text-xs font-mono">{formatCoord(c.lng)}</TableCell>
                {customers.some(x => x.zip) && <TableCell className="text-xs font-mono">{c.zip ?? "—"}</TableCell>}
                <TableCell>
                  <Input
                    type="number"
                    min={0}
                    value={disabled ? String(o?.demand ?? c.demand) : drafts[c.id] ?? String(o?.demand ?? c.demand)}
                    onChange={e => handleDemandChange(c.id, e.target.value)}
                    disabled={disabled || !demandEditable}
                    title={disabled ? "Read-only while browsing result history." : demandEditable ? undefined : "Demand for this row is fixed by the textbook dataset and can't be edited."}
                    className="h-7 text-xs w-28 font-mono"
                    data-testid={`input-customer-demand-${c.id}`}
                  />
                  {!disabled && error && <p className="text-2xs text-destructive mt-0.5" data-testid={`error-customer-demand-${c.id}`}>{error}</p>}
                </TableCell>
                <TableCell>
                  <div className="flex rounded border border-border overflow-hidden text-2xs w-fit">
                    {(["active", "excluded"] as const).map(s => (
                      <button
                        key={s}
                        data-testid={`button-customer-${c.id}-${s}`}
                        onClick={() => upsert(c.id, { status: s })}
                        disabled={disabled}
                        title={disabled ? "Read-only while browsing result history." : undefined}
                        className={`px-2 py-1 transition-colors whitespace-nowrap ${
                          status === s
                            ? s === "excluded" ? "bg-foreground text-background" : statusSegment.active.className
                            : "bg-card text-muted-foreground hover:bg-muted"
                        } ${disabled ? "opacity-50 cursor-not-allowed" : ""}`}
                      >
                        {s === "active" ? "Active" : "Excluded"}
                      </button>
                    ))}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
