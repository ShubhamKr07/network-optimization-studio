import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Plus, MoreHorizontal, Menu, ChevronDown } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { iconForEntity, SCENARIOS_ICON } from "@/components/workspace/entityIcons";

export interface SidebarScenarioItem {
  id: number;
  name: string;
  /** F8 — the scenario's P, shown as a "P n" tag on models that have one. */
  p?: number | null;
}

export interface SidebarEntry {
  id: string;
  label: string;
}

interface SidebarTreeProps {
  scenarios: SidebarScenarioItem[];
  activeScenarioId: number | null;
  onSelectScenario: (id: number) => void;
  onCreateScenario: () => void;
  inputs: SidebarEntry[];
  outputs: SidebarEntry[];
  /**
   * Results entries are disabled only until the scenario has ANY run (O3 / MPR-5): a stale
   * result stays viewable, so staleness is no longer part of this gate. `stale` only adds the
   * "inputs changed" tag on the Results heading.
   */
  hasAnyRun: boolean;
  /** MUX-2: entry id -> why it cannot be used yet. Muted, described and still focusable/clickable (like the pre-run Results). */
  outputReasons?: Record<string, string>;
  stale?: boolean;
  /** Tablet widths: expanding overlays the content instead of pushing it (F35). */
  overlay?: boolean;
  /** Bumped by the parent to start renaming the ACTIVE scenario (the name-vs-P notice's Rename action). */
  renameSignal?: number;
  /**
   * SCU-1.6 (spec B1.5) — CONTROLLED collapsed state, owned by the parent
   * (Workspace): expanded on every model-page mount, collapsed when Run
   * Optimizer opens the solve dialog. The hamburger and the collapsed
   * Scenarios rail icon only REQUEST a change through `onCollapsedChange`.
   * Nothing is persisted (the old `nos:sidebar-collapsed` key is retired).
   */
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  /** Currently-open/active tab's entity id, for highlighting. */
  activeEntityId?: string | null;
  onOpenInput: (entry: SidebarEntry) => void;
  onOpenOutput: (entry: SidebarEntry) => void;

  // A4.1 — per-scenario-row operations. Rename fires immediately (its own
  // isolated `{name}`-only PATCH) rather than deferring to any tab's Save
  // toolbar — see Workspace.tsx's handleRenameScenario for the rationale
  // (a sibling row's rename has no "active scenario" editing context to
  // defer to). Clone is immediate (matches Studio.tsx — no confirm step);
  // Delete requires an explicit confirm click (matches Studio.tsx's
  // confirmDeleteId pattern) before the callback fires.
  onRenameScenario: (id: number, name: string) => void;
  onCloneScenario: (id: number) => void;
  onDeleteScenario: (id: number) => void;
}

/**
 * MPR-10b — the collapsed rail's Inputs/Results list scrolls (overflow-y-auto), so a short window below 1024 px
 * no longer clips the longest rail (jade, 14 entries). `overflow-y-auto` forces overflow-x to clip too, so the
 * label pills are `fixed`, placed from the row's rect when it is hovered or focused, and the scenario flyout
 * stays outside the scroller. Rail entries use an inset focus ring so the scroller never clips it.
 */

/**
 * The hidden-until-hovered label pill. Four rules here are load-bearing:
 *  - it is a CHILD of the entry <button>, so toHaveTextContent (which reads the
 *    button's own subtree) keeps passing for the four pre-existing assertions;
 *  - `opacity-0`, never `invisible`: Playwright's visibility check ignores
 *    opacity, and e2e/empty-first-run-workspace.spec.ts:53 calls .toBeVisible()
 *    on sidebar content;
 *  - `pointer-events-none` is what actually stops a click landing on a
 *    non-hovered pill;
 *  - it is positioned against the <li class="group/row relative">, so `left-full`
 *    means "just past the rail's right edge".
 */
const labelPillClass =
  "fixed z-50 whitespace-nowrap rounded border bg-popover px-2 py-1.5 " +
  "text-foreground shadow-md opacity-0 pointer-events-none translate-x-1 " +
  "transition-[opacity,transform] duration-150 motion-reduce:transition-none " +
  "group-hover/row:opacity-100 group-hover/row:translate-x-0 " +
  "group-focus-within/row:opacity-100 group-focus-within/row:translate-x-0";

const NO_RESULTS_REASON = "No results yet. Open it to see how to get them.";

function entryClass({
  collapsed,
  active,
  disabled,
}: {
  collapsed: boolean;
  active: boolean;
  disabled: boolean;
}): string {
  // NOTE: no `truncate` in either branch. `truncate` is overflow:hidden, which
  // clips the absolutely positioned pill; in expanded mode the truncation lives
  // on the label <span> instead (see EntryRow).
  const base = collapsed
    // The rail list scrolls (MPR-10b); see the module note above.
    ? "w-full min-h-11 flex items-center justify-center py-1.5 border-l-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    : "w-full min-h-11 flex items-center text-left px-3 py-1.5 border-l-2";
  // F7 — a pre-run Results entry is muted but readable and still clickable (it opens "No results yet").
  if (disabled) return `${base} border-transparent text-muted-foreground cursor-pointer hover:bg-muted/60`;
  return active
    ? `${base} bg-[color:var(--surface-selected)] text-[color:var(--primary-hover)] font-medium border-[color:var(--focus-ring)]`
    : `${base} border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground`;
}

/** Rail tooltip pill position: just right of the row, set when the row is hovered or focused (the pill is `fixed`). */
function useRailPill(enabled: boolean) {
  const [pillPos, setPillPos] = useState<{ top: number; left: number } | null>(null);
  const place = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setPillPos({ top: r.top, left: r.right + 4 });
  };
  return {
    pillStyle: enabled && pillPos ? pillPos : undefined,
    rowHandlers: enabled
      ? { onPointerEnter: (e: React.PointerEvent<HTMLElement>) => place(e.currentTarget), onFocusCapture: (e: React.FocusEvent<HTMLElement>) => place(e.currentTarget) }
      : {},
  };
}

/** One Inputs/Outputs row, in either state. */
function EntryRow({
  entry,
  kind,
  collapsed,
  active,
  disabled,
  reason,
  onOpen,
  tabStop,
}: {
  entry: SidebarEntry;
  kind: "input" | "output";
  collapsed: boolean;
  active: boolean;
  disabled: boolean;
  /** Why the entry is muted (title + sr-only description); only set when `disabled`. */
  reason?: string;
  onOpen: (entry: SidebarEntry) => void;
  /** F22 — roving tabindex: is this the sidebar's single tab stop. */
  tabStop: boolean;
}) {
  const Icon = iconForEntity(entry.id);
  const reasonId = `sidebar-reason-${kind}-${entry.id}`;
  const { pillStyle, rowHandlers } = useRailPill(collapsed);
  return (
    <li className="group/row relative" {...rowHandlers}>
      <button
        type="button"
        data-testid={`sidebar-${kind}-${entry.id}`}
        title={disabled ? reason : undefined}
        aria-describedby={disabled ? reasonId : undefined}
        aria-current={active}
        data-roving
        data-roving-key={`${kind[0]}:${entry.id}`}
        tabIndex={tabStop ? 0 : -1}
        onClick={() => onOpen(entry)}
        className={entryClass({ collapsed, active, disabled })}
      >
        <Icon className={`w-3.5 h-3.5 flex-shrink-0 ${collapsed ? "" : "mr-2"}`} aria-hidden="true" />
        <span role={collapsed ? "tooltip" : undefined} className={collapsed ? labelPillClass : "truncate"} style={pillStyle}>{entry.label}</span>
      </button>
      {disabled && <span id={reasonId} className="sr-only">{reason}</span>}
    </li>
  );
}

// A0.1 — left sidebar shell: Scenarios (+ create), Inputs, Outputs
// (greyed pre-solve). A4.1 adds real per-row scenario operations (rename,
// clone, delete) — see ScenarioRow below. SBR-2 makes the whole thing
// collapsible to an icon rail behind a hamburger.
export function SidebarTree({
  scenarios,
  activeScenarioId,
  onSelectScenario,
  onCreateScenario,
  inputs,
  outputs,
  hasAnyRun,
  outputReasons,
  stale = false,
  overlay = false,
  renameSignal,
  collapsed,
  onCollapsedChange,
  activeEntityId = null,
  onOpenInput,
  onOpenOutput,
  onRenameScenario,
  onCloneScenario,
  onDeleteScenario,
}: SidebarTreeProps) {
  function toggleCollapsed() {
    onCollapsedChange(!collapsed);
  }

  // D6 — the Scenarios flyout is hover-driven, but ScenarioRow's rename input
  // commits on blur (see ScenarioRow's own comment). Moving the cursor off a
  // hover-only flyout mid-rename would therefore unmount the input and commit a
  // half-typed name — a path that does not exist in the expanded panel. While
  // any row is renaming or confirming a delete, the flyout is pinned open and
  // ignores mouse-out. A Set, not a boolean, because `scenarios` is a list and
  // two rows could in principle be mid-interaction.
  const [interactingRows, setInteractingRows] = useState<ReadonlySet<number>>(() => new Set());
  const scenariosFlyoutPinned = interactingRows.size > 0;

  // Stable identity (it touches nothing but the setter), so ScenarioRow can list
  // it in an effect's deps AND run a cleanup without looping. With an unstable
  // callback, a cleanup that clears the flag would re-add it on the next render,
  // forever. The `active === previous.has(id)` bail-out returns the IDENTICAL Set
  // so React drops the re-render — do not "simplify" it away.
  const setRowInteracting = useCallback((id: number, active: boolean) => {
    setInteractingRows(previous => {
      if (active === previous.has(id)) return previous;
      const next = new Set(previous);
      if (active) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  // SBR-6 (review finding 1) — the latch above has no self-release for a delete
  // that is STARTED and then abandoned. A rename self-heals, because the input's
  // onBlur fires commitRename; a delete-confirm has no equivalent. Without this,
  // clicking a trash icon and then moving the mouse away leaves the flyout
  // pinned forever — and the pinned branch deliberately drops
  // `pointer-events-none`, so a 224px-wide interactive panel sits over the
  // content column swallowing clicks on the map and grids beneath it. There is
  // no outside-click or Escape path, by design, so nothing else would release
  // it. Leaving the flyout therefore cancels any pending confirm; renames are
  // left alone, since blur already handles them and cancelling mid-rename could
  // discard typing.
  const [cancelConfirmSignal, setCancelConfirmSignal] = useState(0);
  const releasePendingConfirms = useCallback(() => setCancelConfirmSignal(n => n + 1), []);

  const createScenarioButton = (
    <button
      type="button"
      data-testid="button-create-scenario"
      aria-label="New scenario"
      onClick={onCreateScenario}
      className={`inline-flex min-h-11 items-center justify-center gap-1 rounded text-muted-foreground hover:text-foreground ${collapsed ? "w-11" : "px-2 text-xs normal-case tracking-normal"}`}
    >
      <Plus className="w-4 h-4" />
      {!collapsed && "New scenario"}
    </button>
  );

  // F22 — ONE roving tab stop across scenario rows and Inputs/Results entries (F24 did scenarios only).
  // Arrow keys move focus through every enabled entry in DOM order; Tab leaves the sidebar.
  const [rovingKey, setRovingKey] = useState<string | null>(null);
  useEffect(() => setRovingKey(null), [activeScenarioId]);
  const validKeys = new Set<string>([
    ...scenarios.map(s => `s:${s.id}`),
    ...inputs.map(e => `i:${e.id}`),
    ...outputs.map(e => `o:${e.id}`),
  ]);
  const tabStopKey =
    rovingKey && validKeys.has(rovingKey)
      ? rovingKey
      : validKeys.has(`s:${activeScenarioId}`)
        ? `s:${activeScenarioId}`
        : (validKeys.values().next().value ?? null);

  function onNavKeyDown(e: React.KeyboardEvent<HTMLElement>) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("[data-roving]:not(:disabled)"));
    const at = rows.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
  }

  // MUX-16 (N8): the rail list scrolls, so say so when Results (or more) sit below the fold.
  const entriesRef = useRef<HTMLDivElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  const updateMoreBelow = useCallback(() => {
    const el = entriesRef.current;
    setMoreBelow(!!el && el.scrollHeight - el.scrollTop - el.clientHeight > 1);
  }, []);
  useEffect(() => {
    updateMoreBelow();
    window.addEventListener("resize", updateMoreBelow);
    return () => window.removeEventListener("resize", updateMoreBelow);
  }, [collapsed, inputs.length, outputs.length, updateMoreBelow]);

  // MPR-10c (F6) — keep the active scenario visible inside the capped list.
  const expandedListRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    expandedListRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [activeScenarioId, collapsed, scenarios.length]);

  const scenarioList = (
    <ul aria-label="Scenarios">
      {scenarios.map(s => (
        <ScenarioRow
          key={s.id}
          scenario={s}
          isActive={s.id === activeScenarioId}
          roving={!collapsed}
          tabStop={`s:${s.id}` === tabStopKey}
          renameSignal={s.id === activeScenarioId ? renameSignal : undefined}
          onSelect={() => onSelectScenario(s.id)}
          onRename={name => onRenameScenario(s.id, name)}
          onClone={() => onCloneScenario(s.id)}
          onDelete={() => onDeleteScenario(s.id)}
          onInteractionStateChange={setRowInteracting}
          cancelConfirmSignal={cancelConfirmSignal}
        />
      ))}
      {scenarios.length === 0 && (
        <li className="px-3 py-1.5 text-xs text-muted-foreground">No scenarios yet</li>
      )}
    </ul>
  );

  const overlaying = overlay && !collapsed;
  return (
    // The wrapper holds the rail's 48px in the layout when the expanded panel overlays the content.
    <div className={`relative z-50 flex flex-shrink-0 ${overlaying ? "w-12" : ""}`}>
    <nav
      id="workspace-sidebar"
      data-testid="sidebar-tree"
      aria-label="Scenarios, inputs and results"
      data-collapsed={collapsed}
      onKeyDown={onNavKeyDown}
      onFocus={e => { const k = (e.target as HTMLElement).dataset.rovingKey; if (k) setRovingKey(k); }}
      // `relative z-50`: .leaflet-container carries an explicit z-index:0
      // (index.css:16-18) and the nav precedes the content column in DOM order,
      // so without this the label pills paint UNDER the map on the auto-opened
      // Input Map tab. Content-column overlays sit at z-40.
      //
      // Collapsed: only the Inputs/Results list scrolls (an inner wrapper), so the scenario flyout is never clipped.
      className={`z-50 border-r flex flex-col flex-shrink-0 text-sm bg-background transition-[width] duration-200 motion-reduce:transition-none ${
        collapsed ? "relative w-12 min-h-0 overflow-visible" : overlaying ? "absolute inset-y-0 left-0 w-56 overflow-y-auto shadow-xl" : "relative w-56 overflow-y-auto"
      }`}
    >
      <div className={`border-b flex items-center ${collapsed ? "justify-center" : "px-1"}`}>
        <button
          type="button"
          data-testid="button-toggle-sidebar"
          aria-expanded={!collapsed}
          aria-controls="workspace-sidebar"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          onClick={toggleCollapsed}
          className="flex h-11 w-11 items-center justify-center text-muted-foreground hover:text-foreground"
        >
          <Menu className="w-3.5 h-3.5" />
        </button>
      </div>

      {collapsed ? (
        <SidebarSection
          title="Scenarios"
          testid="sidebar-section-scenarios"
          collapsed
          className="group/scenarios relative"
          onMouseLeave={releasePendingConfirms}
        >
          <div className="flex flex-col items-center gap-1">
            {createScenarioButton}
            {scenarios.map(s => (
              <RailScenarioButton
                key={s.id}
                scenario={s}
                active={s.id === activeScenarioId}
                tabStop={`s:${s.id}` === tabStopKey}
                onSelect={() => onSelectScenario(s.id)}
              />
            ))}
          </div>
          <div
            data-testid="sidebar-scenarios-flyout"
            data-pinned={scenariosFlyoutPinned}
            // `pl-1` rather than `ml-1`: a margin would leave a 4px dead gap
            // between the rail and the flyout that belongs to no element, so
            // the cursor crossing it would drop :hover and close the flyout
            // mid-travel. Padding keeps the hover box touching the rail.
            className={`absolute left-full top-0 z-50 pl-1 w-56 transition-[opacity,transform] duration-150 motion-reduce:transition-none ${
              scenariosFlyoutPinned
                ? "opacity-100 translate-x-0"
                : "opacity-0 pointer-events-none translate-x-1 group-hover/scenarios:opacity-100 group-hover/scenarios:translate-x-0 group-hover/scenarios:pointer-events-auto group-focus-within/scenarios:opacity-100 group-focus-within/scenarios:translate-x-0 group-focus-within/scenarios:pointer-events-auto"
            }`}
          >
            <div className="rounded border bg-popover shadow-md">
              {/* The flyout itself must never clip what it exists to show, so a
                  long scenario list scrolls INSIDE it. */}
              <div
                data-testid="sidebar-scenarios-flyout-scroll"
                className="max-h-[calc(100vh-8rem)] overflow-y-auto"
              >
                {scenarioList}
              </div>
            </div>
          </div>
        </SidebarSection>
      ) : (
        <SidebarSection
          title="Scenarios"
          testid="sidebar-section-scenarios"
          action={createScenarioButton}
        >
          {/* MPR-10c (F6): ~4.5 rows then scroll, so Inputs and Results stay near the top however many scenarios exist. */}
          <div ref={expandedListRef} data-testid="sidebar-scenarios-scroll" className="max-h-[12.5rem] overflow-y-auto">
            {scenarioList}
          </div>
        </SidebarSection>
      )}

      <div ref={entriesRef} onScroll={updateMoreBelow} className={collapsed ? "min-h-0 flex-1 overflow-y-auto overflow-x-hidden" : "contents"} data-testid="sidebar-entries-scroll">
      <SidebarSection title="Inputs" testid="sidebar-section-inputs" collapsed={collapsed}>
        <ul aria-label="Inputs">
          {inputs.map(entry => (
            <EntryRow
              key={entry.id}
              entry={entry}
              kind="input"
              collapsed={collapsed}
              active={entry.id === activeEntityId}
              disabled={false}
              tabStop={`i:${entry.id}` === tabStopKey}
              onOpen={onOpenInput}
            />
          ))}
        </ul>
      </SidebarSection>

      <SidebarSection
        title="Results"
        testid="sidebar-section-outputs"
        collapsed={collapsed}
        action={stale && !collapsed ? (
          <span data-testid="sidebar-results-stale-tag" className="rounded border border-warning/40 bg-warning/10 px-1 normal-case tracking-normal text-warning-fg">
            inputs changed
          </span>
        ) : undefined}
      >
        <ul aria-label="Results">
          {outputs.map(entry => (
            <EntryRow
              key={entry.id}
              entry={entry}
              kind="output"
              collapsed={collapsed}
              active={entry.id === activeEntityId}
              disabled={!hasAnyRun || !!outputReasons?.[entry.id]}
              reason={[!hasAnyRun && NO_RESULTS_REASON, outputReasons?.[entry.id]].filter(Boolean).join(" ")}
              tabStop={`o:${entry.id}` === tabStopKey}
              onOpen={onOpenOutput}
            />
          ))}
        </ul>
      </SidebarSection>
      {collapsed && moreBelow && (
        <div data-testid="sidebar-rail-more-below" className="pointer-events-none sticky bottom-0 -mt-8 flex h-8 items-end justify-center bg-gradient-to-t from-background to-transparent text-muted-foreground">
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
          <span className="sr-only">More below</span>
        </div>
      )}
      </div>
    </nav>
    </div>
  );
}

/** A rail scenario icon: the initials are visual only, the name is the accessible name and the hover/focus tooltip. */
function RailScenarioButton({ scenario, active, tabStop, onSelect }: { scenario: SidebarScenarioItem; active: boolean; tabStop: boolean; onSelect: () => void }) {
  const { pillStyle, rowHandlers } = useRailPill(true);
  return (
    <div className="group/row relative" {...rowHandlers}>
      <button
        type="button"
        data-testid={`sidebar-rail-scenario-${scenario.id}`}
        aria-current={active}
        data-roving
        data-roving-key={`s:${scenario.id}`}
        tabIndex={tabStop ? 0 : -1}
        title={scenario.name}
        aria-label={scenario.name}
        onClick={onSelect}
        className={`h-11 w-11 rounded text-2xs font-mono font-semibold ${
          active
            ? "bg-[color:var(--surface-selected)] text-[color:var(--primary-hover)]"
            : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
        }`}
      >
        {initials(scenario.name)}
      </button>
      <span role="tooltip" className={labelPillClass} style={pillStyle}>{scenario.name}</span>
    </div>
  );
}

/** F35 — "Scenario 2" -> "S2", "Baseline run" -> "BR". */
function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2)).toUpperCase();
}

function rowClass(active: boolean): string {
  return `w-full min-h-11 text-left px-3 py-1.5 border-l-2 ${
    active
      ? "bg-[color:var(--surface-selected)] text-[color:var(--primary-hover)] font-medium border-[color:var(--focus-ring)]"
      : "border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground"
  }`;
}

// A4.1 — one scenario row, with two mutually-exclusive states beyond the
// plain "select" row: renaming (inline input), confirming delete.
// `committedRef` guards against a rename firing twice (once from the Enter
// keydown, once from the input's blur as it unmounts) — both events can
// land in the same synchronous stack, before React's state update for
// `editing=null` has taken effect.
// MPR-5 — the row's actions are one "⋯" menu (always visible on the active row, revealed on
// hover/focus on the others), opened by click, Shift+F10 or the ContextMenu key.
function ScenarioRow({
  scenario,
  isActive,
  roving,
  tabStop,
  renameSignal,
  onSelect,
  onRename,
  onClone,
  onDelete,
  onInteractionStateChange,
  cancelConfirmSignal,
}: {
  scenario: SidebarScenarioItem;
  isActive: boolean;
  /** Part of the sidebar's roving group (false for the collapsed flyout's copy of the rows). */
  roving: boolean;
  /** Roving tabindex: is this row the sidebar's single tab stop. */
  tabStop: boolean;
  /** Bumped by the parent to start a rename (active row only). */
  renameSignal?: number;
  onSelect: () => void;
  onRename: (name: string) => void;
  onClone: () => void;
  onDelete: () => void;
  /** D6 — reports "this row is mid-rename or mid-delete-confirm" upward so the
   *  collapsed Scenarios flyout can pin itself open. Takes the id, so the row can
   *  also clear its own flag on unmount without the parent tracking which row
   *  reported what. */
  onInteractionStateChange?: (id: number, active: boolean) => void;
  /** SBR-6 — bumped by the parent when the pointer leaves the collapsed
   *  Scenarios flyout. Clears a started-then-abandoned delete confirm, which
   *  has no self-release of its own (a rename's blur is its own release). */
  cancelConfirmSignal?: number;
}) {
  const [editing, setEditing] = useState(false);
  const [editingValue, setEditingValue] = useState(scenario.name);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const committedRef = useRef(false);

  // An open menu or a pending delete-confirm pins the collapsed flyout (SBR-6/D6). The confirm starts from a
  // portaled menu, so the pointer may never re-enter the flyout and no mouse-leave would release the pin (the
  // MPR-5 stuck panel). It therefore also releases on Escape, a pointer-down outside the confirm bar, and
  // its own Confirm/Cancel buttons (effect below).
  const interacting = editing || menuOpen || confirmingDelete;
  useEffect(() => {
    onInteractionStateChange?.(scenario.id, interacting);
    // The cleanup matters: a row that unmounts mid-rename or mid-confirm — a
    // scenario-list refetch drops it — would otherwise leave its id in the
    // parent's Set and pin the flyout open until something else toggled it.
    // Safe from looping ONLY because onInteractionStateChange is a stable
    // useCallback; an inline arrow here would re-add the flag every render.
    return () => onInteractionStateChange?.(scenario.id, false);
  }, [scenario.id, interacting, onInteractionStateChange]);

  const confirmRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!confirmingDelete) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setConfirmingDelete(false); };
    const onDown = (e: PointerEvent) => {
      if (!confirmRef.current?.contains(e.target as Node)) setConfirmingDelete(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [confirmingDelete]);

  // Deliberately keyed on the signal alone: this must fire when the parent
  // bumps it, not when confirmingDelete changes.
  useEffect(() => {
    if (cancelConfirmSignal === undefined) return;
    setConfirmingDelete(false);
  }, [cancelConfirmSignal]);

  // Rename requested from outside (the name-vs-P notice). Skips the initial value.
  const lastRenameSignal = useRef(renameSignal);
  useEffect(() => {
    if (renameSignal === undefined || renameSignal === lastRenameSignal.current) return;
    lastRenameSignal.current = renameSignal;
    startRename();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renameSignal]);

  function startRename() {
    committedRef.current = false;
    setEditingValue(scenario.name);
    setEditing(true);
  }

  function commitRename() {
    if (committedRef.current) return;
    committedRef.current = true;
    setEditing(false);
    const trimmed = editingValue.trim();
    if (trimmed) onRename(trimmed);
  }

  function cancelRename() {
    committedRef.current = true;
    setEditing(false);
  }

  if (confirmingDelete) {
    return (
      <li>
        <div ref={confirmRef} className="flex items-center gap-1 px-3 py-1.5 bg-danger-bg" data-testid={`sidebar-scenario-confirm-delete-${scenario.id}`}>
          <span className="text-xs text-danger flex-1 truncate">Delete &quot;{scenario.name}&quot;?</span>
          <button
            type="button"
            data-testid={`button-confirm-delete-${scenario.id}`}
            onClick={() => { onDelete(); setConfirmingDelete(false); }}
            className="min-h-6 px-1 text-xs font-semibold text-danger hover:underline flex-shrink-0"
          >
            Delete
          </button>
          <button
            type="button"
            data-testid={`button-cancel-delete-${scenario.id}`}
            onClick={() => setConfirmingDelete(false)}
            className="min-h-6 px-1 text-xs text-muted-foreground hover:text-foreground flex-shrink-0"
          >
            Cancel
          </button>
        </div>
      </li>
    );
  }

  if (editing) {
    return (
      <li>
        <div className="px-3 py-1">
          <input
            data-testid={`input-rename-scenario-${scenario.id}`}
            aria-label={`Rename ${scenario.name}`}
            className="w-full text-sm border rounded px-1.5 py-0.5 bg-background text-foreground"
            value={editingValue}
            onChange={e => setEditingValue(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter") commitRename();
              if (e.key === "Escape") cancelRename();
            }}
            onBlur={commitRename}
            autoFocus
          />
        </div>
      </li>
    );
  }

  return (
    <li>
      <div className={`group flex items-center ${isActive ? "bg-[color:var(--surface-selected)]" : ""}`}>
        <button
          type="button"
          data-testid={`sidebar-scenario-${scenario.id}`}
          {...(roving ? { "data-roving": true, "data-roving-key": `s:${scenario.id}` } : {})}
          aria-current={isActive}
          tabIndex={roving && tabStop ? 0 : -1}
          title={scenario.name}
          onClick={onSelect}
          onKeyDown={e => {
            if ((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") {
              e.preventDefault();
              setMenuOpen(true);
            }
          }}
          className={`${rowClass(isActive)} flex flex-1 min-w-0 items-center gap-2`}
        >
          <span className="truncate">{scenario.name}</span>
          {scenario.p != null && (
            <span data-testid={`sidebar-scenario-p-${scenario.id}`} className="ml-auto flex-shrink-0 rounded border px-1 font-mono text-2xs">
              P {scenario.p}
            </span>
          )}
        </button>
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              data-testid={`button-scenario-menu-${scenario.id}`}
              aria-label={`Actions for ${scenario.name}`}
              title="Rename, duplicate or delete"
              // F14 — always visible; a tab stop only on the roving row (F22 keeps one stop per sidebar).
              tabIndex={roving && tabStop ? 0 : -1}
              className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="z-[80]">
            <DropdownMenuItem data-testid={`button-rename-scenario-${scenario.id}`} onSelect={startRename}>Rename</DropdownMenuItem>
            <DropdownMenuItem data-testid={`button-clone-scenario-${scenario.id}`} onSelect={onClone}>Duplicate</DropdownMenuItem>
            <DropdownMenuItem
              data-testid={`button-delete-scenario-${scenario.id}`}
              className="text-destructive focus:text-destructive"
              onSelect={() => setConfirmingDelete(true)}
            >
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

function SidebarSection({
  title,
  testid,
  action,
  collapsed = false,
  className,
  onMouseLeave,
  children,
}: {
  title: string;
  testid: string;
  action?: ReactNode;
  /** Collapsed hides the title text but KEEPS the wrapper + its testid. */
  collapsed?: boolean;
  className?: string;
  onMouseLeave?: () => void;
  children: ReactNode;
}) {
  return (
    <div data-testid={testid} className={`border-b py-1.5 ${className ?? ""}`} onMouseLeave={onMouseLeave}>
      {!collapsed && (
        <div className="flex items-center justify-between px-3 py-1 text-2xs font-mono font-semibold uppercase tracking-wide text-muted-foreground">
          <span>{title}</span>
          {action}
        </div>
      )}
      {children}
    </div>
  );
}
