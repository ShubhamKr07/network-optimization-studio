import { useEffect, useRef, useState } from "react";
import { ChartCard } from "./ChartCard";
import { heatBins, num } from "@/lib/adminMetrics";
import { CellQuestions, type CellRange } from "./CellQuestions";
import type { GetAdminWatBotQuestionsMessageType } from "@workspace/api-client-react";

const SHORT: Record<string, string> = { "Incorrect attempt": "Incorrect", "Correct attempt": "Correct" };
const TINY: Record<string, string> = { Incorrect: "Incorr.", Correct: "Corr.", "Off-topic": "Off-top.", Unrecorded: "Unrec." };

export function Heatmap({ rows, cols, counts, rowIds, colKeys, range }: {
  rows: string[]; cols: string[]; counts: number[][];
  rowIds: string[]; colKeys: GetAdminWatBotQuestionsMessageType[]; range: CellRange;
}) {
  const [focus, setFocus] = useState<string | null>(null);
  const [sel, setSel] = useState<{ modelId: string; messageType: string } | null>(null);
  const cellBtns = useRef<Record<string, HTMLButtonElement | null>>({});
  const selI = sel ? rowIds.indexOf(sel.modelId) : -1, selJ = sel ? colKeys.indexOf(sel.messageType as GetAdminWatBotQuestionsMessageType) : -1;
  // a filter change can remove the selected cell; drop the selection rather than show a panel for a cell that is gone
  useEffect(() => { if (sel && (selI < 0 || selJ < 0)) setSel(null); }, [sel, selI, selJ]);
  const closePanel = () => { const k = `${selI}-${selJ}`; setSel(null); cellBtns.current[k]?.focus(); };
  const wrap = useRef<HTMLDivElement>(null);
  const [tiny, setTiny] = useState(false);
  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    // cell width = (card width - label column) / columns; abbreviate below 60px
    const ro = new ResizeObserver(() => setTiny((el.clientWidth * 0.7) / cols.length < 60));
    ro.observe(el);
    return () => ro.disconnect();
  }, [cols.length]);
  const bins = heatBins(counts.flat());
  const empty = !counts.flat().some((v) => v > 0);
  return (
    <ChartCard id="heat" title="Chapter × message type" meta="Answered questions; see the key below"
      table={{ cols: ["Chapter", ...cols], rows: rows.map((r, i) => [r, ...counts[i].map(num)]) }} empty={empty}>
      <div ref={wrap} className="overflow-x-auto">
      <div role="group" aria-label="Questions by chapter and message type; stronger colour means more"
        className="grid gap-0.5" style={{ minWidth: 120 + cols.length * 44, gridTemplateColumns: `minmax(80px,min(30%,200px)) repeat(${cols.length}, minmax(44px,1fr))` }}>
        <span />
        {cols.map((c) => {
          const short = SHORT[c] ?? c;
          return (
            <span key={c} title={c} aria-label={c} className="text-center text-[11px] text-muted-foreground">
              {tiny ? TINY[short] ?? short : short}
            </span>
          );
        })}
        {rows.map((r, i) => (
          <div key={r} className="contents">
            <span title={r} className="line-clamp-2 self-center break-words pr-2 text-[13px]">{r}</span>
            {cols.map((c, j) => {
              const b = bins[i * cols.length + j];
              return (
                <button key={c} type="button" ref={(el) => { cellBtns.current[`${i}-${j}`] = el; }} aria-pressed={selI === i && selJ === j}
                  onClick={() => setSel(selI === i && selJ === j ? null : { modelId: rowIds[i], messageType: colKeys[j] })} aria-label={`${r}, ${c}: ${counts[i][j]} questions`}
                  onFocus={() => setFocus(`${r} · ${c}: ${num(counts[i][j])} questions`)} onBlur={() => setFocus(null)}
                  onMouseEnter={() => setFocus(`${r} · ${c}: ${num(counts[i][j])} questions`)} onMouseLeave={() => setFocus(null)}
                  className={`h-8 rounded text-xs font-semibold tabular-nums hover:opacity-80 ${selI === i && selJ === j ? "ring-2 ring-foreground ring-offset-1" : ""}`}
                  style={b < 0 ? { background: "var(--surface-sunken)", color: "hsl(var(--muted-foreground))" } : { background: `var(--heat-${b})`, color: `var(--heat-ink-${b})` }}>
                  {num(counts[i][j])}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      </div>
      <div className="mt-2 min-h-4 text-xs text-foreground" role="status" aria-live="polite">{focus}</div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span>None</span><i className="inline-block h-3 w-5 rounded-sm border border-border" style={{ background: "var(--surface-sunken)" }} />
        <span>· fewer</span>
        {[0, 1, 2, 3, 4].map((s) => <i key={s} className="inline-block h-3 w-5 rounded-sm" style={{ background: `var(--heat-${s})` }} />)}
        <span>more</span>
      </div>
      {sel && selI >= 0 && selJ >= 0 && (
        <CellQuestions key={`${selI}-${selJ}`} modelId={sel.modelId} modelLabel={rows[selI]} messageType={colKeys[selJ]} typeLabel={cols[selJ]} range={range} onClose={closePanel} />
      )}
    </ChartCard>
  );
}
