// SCU-2.P1 (spec B2.1/B2.2) — the one rendering shell every Workspace table
// is migrated onto in P3/P4. The adapter supplies effective rows, columns and
// a literal testid map; the shell owns search → filter → sort → clamp → slice 100, the search box +
// filter menu (> 10 rows), the pager (> 100 filtered rows), focus jumps and layout.
// It renders real <table>/<thead>/<th>/<tr>/<td> (e2e reads `thead th` text),
// puts `cell()` output directly in the <td> (no wrapper element), and never
// adds a column of its own.

import { ChevronsUpDown, Info } from "lucide-react";
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FilterMenu } from "@/components/tables/FilterMenu";
import { useTableFilters } from "@/lib/useTableFilters";
import { cn } from "@/lib/utils";
import { Term } from "@/components/workspace/ResultCard";
import { deriveFilterDescriptors, FILTER_ROW_THRESHOLD } from "./deriveFilterDescriptors";
import { PAGE_SIZE, pageResetKey, usePagedRows } from "./usePagedRows";
import { ColumnsMenu, readShown } from "./ColumnsMenu";
import { formatQuantity } from "./formatCell";
import { TablePager } from "./TablePager";
import { ToolbarActionSlot } from "./ToolbarActionSlot";
import { CellLabelContext } from "./cellLabel";
import { NUMERIC_KINDS, type CellValue, type ColumnDef, type ColumnKind, type DataTableProps, type DataTableSection } from "./types";

function DataTableSkeleton({ cols, testId }: { cols: number; testId: string }) {
  return (
    <div className="space-y-2 animate-pulse" data-testid={testId}>
      {Array.from({ length: 5 }, (_, r) => (
        <div key={r} className="flex gap-3 px-3 py-1.5">
          {Array.from({ length: Math.max(cols, 1) }, (_, c) => (
            <div key={c} className="h-3 flex-1 rounded bg-muted" />
          ))}
        </div>
      ))}
    </div>
  );
}

// MPF-6 (F20) — which edges of the scroll body still hide content; `overflow` gates the keyboard tab stop.
function useScrollMore(ref: React.RefObject<HTMLElement | null>, deps: unknown[]) {
  const [state, setState] = useState<{ overflow: boolean; more: "none" | "right" | "left" | "both" }>({ overflow: false, more: "none" });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const overflow = el.scrollWidth > el.clientWidth + 1;
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setState({ overflow, more: !overflow ? "none" : left && right ? "both" : right ? "right" : left ? "left" : "none" });
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      el.removeEventListener("scroll", measure);
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

const unitSuffix = (c: { unit?: string | null }) =>
  c.unit ? <span className="font-normal text-muted-foreground"> ({c.unit})</span> : null;

const KEY_SEP = "\u0000";

// QFX-4 — one sorted column at a time; dir 1 = ascending, -1 = descending.
type SortState = { id: string; dir: 1 | -1 };
const sortKey = (s: SortState | null) => (s ? `${s.id}:${s.dir}` : "");
const isBlank = (v: CellValue) => v === null || v === "" || Number.isNaN(v);

/** Blank/null last in BOTH directions; numbers numerically; strings natural and
 * case-insensitive. 0 = tie (the caller keeps input order). */
function compareCells(a: CellValue, b: CellValue, dir: 1 | -1): number {
  const blankA = isBlank(a);
  const blankB = isBlank(b);
  if (blankA || blankB) return Number(blankA) - Number(blankB);
  const c =
    typeof a === "number" && typeof b === "number"
      ? a - b
      : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
  return dir * c;
}

/** Sorts decorated `{ row, originalIndex }` items, never the input array, so every
 * cell()/rowKey() callback still receives the adapter's own row (super tables carry
 * their original index inside it, `superTables.tsx` `Item`). With sections, a row's
 * section index sorts first: rows sort within their section, section order is
 * unchanged and paging still runs base-first. Ties keep input order (stable). */
function sortRows<T>(rows: T[], sort: SortState | null, columns: ColumnDef<T>[], sections?: DataTableSection<T>[]): T[] {
  if (!sort) return rows;
  const decorated = rows.map((row, originalIndex) => {
    const found = sections ? sections.findIndex(s => s.includes(row)) : 0;
    const sec = found < 0 ? (sections?.length ?? 0) : found;
    const cols = sections?.[sec]?.columns ?? columns;
    const col = cols.find(c => c.id === sort.id);
    return { row, originalIndex, sec, v: col ? col.value(row) : null };
  });
  decorated.sort((x, y) => x.sec - y.sec || compareCells(x.v, y.v, sort.dir) || x.originalIndex - y.originalIndex);
  return decorated.map(d => d.row);
}

// MPR-1 (spec §4.2) — alignment is the shell's job: numeric kinds right with tabular figures.
const align = (k: ColumnKind) => (NUMERIC_KINDS.has(k) ? "text-right tabular-nums" : k === "actions" ? "text-right" : "text-left");

export function DataTable<T>({
  rows,
  rowKey,
  columns,
  testIds = {},
  rowLabel,
  rowClassName,
  toolbar,
  emptyState,
  noMatchText = "No rows match the current filter.",
  sections,
  focus,
  loading,
  footer,
  belowToolbar,
  countNoun,
  renderToolbarAction,
  tableId,
  search,
  searchNoun,
  hideSearch,
  defaultSort,
}: DataTableProps<T>) {
  const actionSlot = useContext(ToolbarActionSlot);
  // Pipeline (B2.2 + QFX-4, fixed order): effective rows (adapter) → filter → sort → clamp page → slice 100.
  const descriptors = useMemo(() => deriveFilterDescriptors(columns, rows), [columns, rows]);
  const tableFilters = useTableFilters(rows, descriptors);
  const { filteredRows: filterMatched, filterState, setFilter, clearAll } = tableFilters;
  // MPR-1 (D3) — search narrows before sort and paging; part of the page reset key.
  const [q, setQ] = useState("");
  const hay = search ?? ((r: T) => columns.filter(c => !c.hidden).map(c => String(c.value(r) ?? "")).join(" "));
  const needle = q.trim().toLowerCase();
  const filteredRows = needle ? filterMatched.filter(r => hay(r).toLowerCase().includes(needle)) : filterMatched;
  // MPR-1 (D4) — optional columns, per table, per viewer.
  const [shown, setShown] = useState(
    () => new Set(columns.filter(c => c.optional && tableId && readShown(tableId, c.id)).map(c => c.id)),
  );
  const optionalCols = columns.filter(c => c.optional && !c.hidden).map(c => ({ id: c.id, label: typeof c.header === "string" ? c.header : c.id }));
  // QFX-4 — component-local (resets on unmount); asc → desc → off, another column starts asc.
  const [sort, setSort] = useState<SortState | null>(defaultSort ?? null);
  const cycleSort = (id: string) =>
    setSort(s => (!s || s.id !== id ? { id, dir: 1 } : s.dir === 1 ? { id, dir: -1 } : null));
  // Reset key = canonical filter state + sorted key set of ALL effective rows
  // (pageResetKey) + the sort: any filter or sort change, or add/delete, resets to
  // page 1; a cell edit or a reorder does not.
  const resetKey = useMemo(
    () => pageResetKey(rows, rowKey, filterState) + KEY_SEP + sortKey(sort) + KEY_SEP + needle,
    [rows, rowKey, filterState, sort, needle],
  );
  // QFX-R1 — the order is frozen between resetKey changes: editable cells commit per
  // keystroke, and re-sorting then would make the edited row jump while typing.
  const frozenOrder = useRef<{ key: string; rank: Map<string, number> } | null>(null);
  let sortedRows = filteredRows;
  if (!sort) frozenOrder.current = null; // a later sort must recompute, never reuse ranks from before the clear
  else {
    if (frozenOrder.current?.key !== resetKey) {
      sortedRows = sortRows(filteredRows, sort, columns, sections);
      frozenOrder.current = { key: resetKey, rank: new Map(sortedRows.map((r, i) => [rowKey(r), i])) };
    } else {
      const { rank } = frozenOrder.current;
      sortedRows = [...filteredRows].sort((a, b) => (rank.get(rowKey(a)) ?? rank.size) - (rank.get(rowKey(b)) ?? rank.size));
    }
  }
  // The key the table will have once a focus jump has cleared every filter and the sort.
  const clearedKey = useMemo(() => pageResetKey(rows, rowKey, {}) + KEY_SEP + sortKey(null) + KEY_SEP, [rows, rowKey]);
  const paged = usePagedRows(sortedRows, resetKey);

  // Per-column filter reset: a changed `filterResetKey` clears only that column's filter.
  const resetSignature = columns.map(c => `${c.id}=${c.filterResetKey ?? ""}`).join(KEY_SEP);
  const lastReset = useRef<Record<string, string | number>>({});
  useEffect(() => {
    for (const c of columns) {
      if (c.filterResetKey === undefined) continue;
      const prev = lastReset.current[c.id];
      if (prev !== undefined && prev !== c.filterResetKey) setFilter(c.id, undefined);
      lastReset.current[c.id] = c.filterResetKey;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetSignature]);

  // Focus jump (today's behaviour, DistancesTab.tsx:459-467): clear every filter (and the QFX-4 sort),
  // go to the page of the first matching row in the now-unfiltered list, then
  // scroll that row into view once its page has rendered.
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const scroll = useScrollMore(scrollRef, [columns.length, rows.length, shown, loading]);
  const pendingScrollKey = useRef<string | null>(null);
  const consumedToken = useRef<string | null>(null);
  // Re-runs on `rows` so a focus whose row arrives later is retried. A jump is
  // consumed per (token, target page): a late-loading base block that pushes
  // the target to another page re-aims it, while an unrelated add/delete that
  // leaves the target on its page does not re-fire or clear the user's filters.
  useEffect(() => {
    if (!focus) return;
    const idx = rows.findIndex(focus.matches);
    if (idx < 0) return;
    const consumed = `${focus.token}|${Math.floor(idx / PAGE_SIZE)}`;
    if (consumedToken.current === consumed) return;
    consumedToken.current = consumed;
    clearAll();
    setQ("");
    setSort(null);
    paged.setPage(Math.floor(idx / PAGE_SIZE) + 1, clearedKey);
    pendingScrollKey.current = rowKey(rows[idx]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.token, rows]);
  useEffect(() => {
    const key = pendingScrollKey.current;
    if (key === null || !rootRef.current) return;
    const el = Array.from(rootRef.current.querySelectorAll("tr[data-row-key]")).find(
      tr => tr.getAttribute("data-row-key") === key,
    );
    if (el) {
      el.scrollIntoView({ block: "center" });
      pendingScrollKey.current = null;
    } else if (paged.pageRows.some(r => rowKey(r) === key)) {
      // On the current page yet never rendered (row belongs to no section): give up.
      pendingScrollKey.current = null;
    }
  });

  const noMatch = rows.length > 0 && filteredRows.length === 0;
  // SCU-2.P3.7 (spec B2.2 exception) — no filterable column, no filter menu.
  const showFilter = rows.length > FILTER_ROW_THRESHOLD && descriptors.length > 0;
  const showSearch = !hideSearch && rows.length > FILTER_ROW_THRESHOLD;
  const noun = searchNoun ?? countNoun ?? "rows";

  const renderTable = (
    allCols: ColumnDef<T>[],
    bodyRows: T[],
    opts: { tableTestId?: string; rowTestId?: (row: T) => string; showNoMatch: boolean },
  ) => {
    const cols = allCols.filter(c => !c.hidden && (!c.optional || shown.has(c.id)));
    return (
      <Table className="table-auto" containerClassName="overflow-visible" data-testid={opts.tableTestId}>
        <TableHeader>
          <TableRow>
            {cols.map(c => {
              const sortable = c.sortable !== false;
              const dir = sort?.id === c.id ? sort.dir : 0;
              return (
                <TableHead
                  key={c.id}
                  className={cn("h-auto px-3 py-1.5 whitespace-nowrap sticky top-0 z-10 bg-background", align(c.kind))}
                  data-testid={c.headerTestId}
                  aria-sort={!sortable ? undefined : dir === 1 ? "ascending" : dir === -1 ? "descending" : "none"}
                >
                  <span className="inline-flex items-center gap-1">
                  {sortable ? (
                    <button
                      type="button"
                      className="inline-flex min-h-6 items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      onClick={() => cycleSort(c.id)}
                    >
                      {c.header}
                      {unitSuffix(c)}
                      {dir !== 0
                        ? <span aria-hidden="true">{dir === 1 ? "▲" : "▼"}</span>
                        // MPR-10b (F11): an idle sortable header still shows it can be sorted.
                        : <ChevronsUpDown className="size-3 text-muted-foreground/70" aria-hidden="true" />}
                    </button>
                  ) : (
                    <>
                      {c.header}
                      {unitSuffix(c)}
                    </>
                  )}
                  {c.term && <Term term={c.term} ariaLabel={`What ${c.term} means`}><Info className="size-3.5 text-muted-foreground" aria-hidden="true" /></Term>}
                  </span>
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {bodyRows.map(row => {
            const key = rowKey(row);
            return (
              <TableRow key={key} data-row-key={key} data-testid={opts.rowTestId?.(row)} className={rowClassName?.(row)}>
                {cols.map(c => (
                  <TableCell
                    key={c.id}
                    className={cn("px-3 py-1.5", align(c.kind), c.kind === "editNumber" && "[&_input]:ml-auto", c.cellClassName)}
                    data-testid={c.cellTestId?.(row)}
                  >
                    <CellLabelContext.Provider value={`${typeof c.header === "string" && c.header ? c.header : c.id} for ${rowLabel ? rowLabel(row) : String(cols[0]?.value(row) ?? "")}`}>
                      {c.cell(row)}
                    </CellLabelContext.Provider>
                  </TableCell>
                ))}
              </TableRow>
            );
          })}
          {opts.showNoMatch && (
            <TableRow>
              <TableCell colSpan={cols.length} className="px-3 py-3 text-xs text-muted-foreground text-center" data-testid={testIds.noMatch}>
                {noMatchText}{" "}
                <button type="button" className="underline" onClick={() => { setQ(""); clearAll(); }}>
                  {needle ? "Clear search" : "Clear filter"}
                </button>
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    );
  };

  const renderSections = (list: DataTableSection<T>[]) => {
    const firstSection = (row: T) => list.find(s => s.includes(row));
    const onPage = new Map<string, T[]>(list.map(s => [s.id, []]));
    for (const row of paged.pageRows) {
      const s = firstSection(row);
      if (s) onPage.get(s.id)!.push(row);
    }
    const owners = new Set(rows.map(r => firstSection(r)?.id));
    const noMatchSectionId = list.find(s => owners.has(s.id))?.id;
    return list.map(s => {
      const pageRows = onPage.get(s.id)!;
      const owned = owners.has(s.id);
      const showNoMatch = noMatch && s.id === noMatchSectionId;
      let content: ReactNode = null;
      if (!owned) content = s.emptyState ?? null;
      else if (pageRows.length > 0 || showNoMatch)
        content = (
          <div data-testid={s.scrollTestId}>
            {renderTable(s.columns ?? columns, pageRows, {
              tableTestId: s.tableTestId,
              rowTestId: s.rowTestId ?? testIds.row,
              showNoMatch,
            })}
          </div>
        );
      if (content === null && !s.footer) return null;
      return (
        <div key={s.id} data-testid={s.testId} className="space-y-1">
          {s.title && <div className="px-1 text-xs font-medium text-muted-foreground">{s.title}</div>}
          {content}
          {s.footer}
        </div>
      );
    });
  };

  const pager = paged.showPager && (
    <TablePager
      page={paged.page}
      pageCount={paged.pageCount}
      total={filteredRows.length}
      onPageChange={p => paged.setPage(p)}
      className="sticky bottom-0 z-10 bg-background py-1"
      testIds={{ pager: testIds.pager, prev: testIds.pagerPrev, next: testIds.pagerNext, indicator: testIds.pageIndicator }}
    />
  );
  let body: ReactNode;
  if (loading) {
    body = <DataTableSkeleton cols={columns.filter(c => !c.hidden).length} testId={testIds.loading ?? "data-table-loading"} />;
  } else if (rows.length === 0 && emptyState !== undefined) {
    body = <div data-testid={testIds.empty}>{emptyState}</div>;
  } else {
    // One scroll ancestor for thead (sticky top-0) and pager (sticky bottom-0), in both modes.
    // Sections render inside it and never scroll themselves (nested scrollers break sticky).
    body = (
      <div className="relative flex min-h-0 flex-1 flex-col" data-scroll-more={scroll.more}>
        <div
          ref={scrollRef}
          className="min-h-[240px] flex-1 overflow-auto"
          data-testid={testIds.scroll}
          {...(scroll.overflow ? { role: "region", tabIndex: 0, "aria-label": "Table, scrolls sideways" } : {})}
        >
          {sections ? (
            <div className="space-y-3">{renderSections(sections)}</div>
          ) : (
            renderTable(columns, paged.pageRows, { tableTestId: testIds.table, rowTestId: testIds.row, showNoMatch: noMatch })
          )}
          {pager}
        </div>
        {(scroll.more === "right" || scroll.more === "both") && (
          // MPF-9 (F20): a wider, stronger fade plus a words-and-arrow hint; the hint sits on the fade, never under the sticky header.
          <div data-testid="data-table-scroll-cue" aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-16 bg-gradient-to-l from-background via-background/90 to-transparent">
            <span data-testid="data-table-scroll-hint" className="absolute right-1.5 top-10 whitespace-nowrap rounded-full border bg-card px-2 py-0.5 text-xs font-medium text-foreground shadow-sm">Scroll →</span>
          </div>
        )}
        {(scroll.more === "left" || scroll.more === "both") && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-background to-transparent" />
        )}
      </div>
    );
  }

  const hasToolbar = Boolean(
    toolbar?.upload || toolbar?.download || toolbar?.add || toolbar?.extra || showFilter || showSearch || actionSlot != null ||
      renderToolbarAction != null || countNoun || testIds.count || testIds.toolbar,
  );
  const narrowed = filteredRows.length !== rows.length;
  const countText = countNoun && !narrowed
    ? `${formatQuantity(filteredRows.length)} ${countNoun}`
    : `${formatQuantity(filteredRows.length)} of ${formatQuantity(rows.length)}${countNoun ? ` ${countNoun}` : ""}`;

  // D7 — fixed toolbar order. Left: search, filter, count. Right: Columns, action, extra, upload, download, save slot, add.
  return (
    <div ref={rootRef} className="flex min-h-0 flex-1 flex-col" data-testid={testIds.root}>
      {hasToolbar && (
        <div className="mb-2 flex flex-wrap items-center gap-2" data-testid={testIds.toolbar}>
          {showSearch && (
            <input
              type="search"
              aria-label={`Search ${noun}`}
              placeholder={`Search ${noun}`}
              value={q}
              onChange={e => setQ(e.target.value)}
              className="h-8 w-60 rounded-md border border-border bg-card px-2.5 text-sm placeholder:text-muted-foreground"
            />
          )}
          {showFilter && <FilterMenu descriptors={descriptors} tableFilters={tableFilters} triggerTestId={testIds.filterTrigger} />}
          {(countNoun || testIds.count) && (
            <span className="text-xs text-muted-foreground" data-testid={testIds.count}>
              {countText}
            </span>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {optionalCols.length > 0 && tableId && <ColumnsMenu tableId={tableId} columns={optionalCols} shown={shown} onChange={setShown} />}
            {renderToolbarAction?.(filteredRows)}
            {toolbar?.extra}
            {toolbar?.upload}
            {toolbar?.download}
            {actionSlot != null && <div className="contents" data-testid="data-table-action-slot">{actionSlot}</div>}
            {toolbar?.add}
          </div>
        </div>
      )}
      {belowToolbar}
      {body}
      {footer}
    </div>
  );
}
