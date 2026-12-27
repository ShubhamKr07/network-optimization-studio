# Model Page Follow-up (MPF) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Execution in this repo** is agent-team dispatch per `AGENTS.md`, as in the MPR bundle, not generic subagent-driven development.
> - **Worktrees:** the lead pre-creates one locked worktree per task, from the current bundle tip:
>   ```bash
>   git worktree add --lock /Users/shubhamkr/nos-mpf-N -b mpf-N-work <mpf tip>
>   ```
>   The lead dispatches **without** `isolation` (root Gotcha: `isolation: "worktree"` is racy). The agent's first Bash command is `cd /Users/shubhamkr/nos-mpf-N && git rev-parse --abbrev-ref HEAD`, which must print `mpf-N-work`, else STOP. Keep the base guard `git merge-base --is-ancestor <tip> HEAD`. The lead cherry-picks each commit onto the bundle branch `model-page-followup` and re-gates.
> - **Roles:** MPF-1 to MPF-7 use `frontend-engineer` (Sonnet), reviewed by the lead on Opus plus `ponytail:ponytail-review`. MPF-8 uses `qa-sdet`, reviewed by a separate `fable` reviewer agent. No task needs `backend-engineer`, `solver-engineer` or `devops-engineer`.
> - **Never delegate to GLM** (root hard rule #10).
> - Tasks run in the listed order; every commit is green on its own.
> - If an agent stalls on the 600 s watchdog, inspect its worktree read-only (`git status --short`, `git log -1`) and resume it with `SendMessage`. Never re-dispatch.

**Goal:** fix the 14 P2 findings of the second MPR-9 re-critique (`recritique2`, 26/40): F7, F8, F9, F10, F11, F13, F14, F15, F16, F17, F18, F19, F20 and N1. The P3s (F21–F33, N2–N6) stay deferred, except that F13 forces naming the Result-map warehouse and plant markers (the P3 N2's marker half), which the owner asked for.

**Architecture:** every fix lives in the component that already owns the surface, and the table fixes live in the shared `DataTable`:
- **Run and solve status:** one pure function, `lib/runReason.ts`, decides why Run is disabled; Workspace renders it as one visible strip, and the scenario chip and overlay read the same solve state.
- **Shell:** `SidebarTree` stops using native `disabled` and gets landmarks; the header gives the title a guaranteed track.
- **Maps:** one `RovingMarkerFocus` component, mounted inside every `MapContainer`, turns N marker tab stops into one.
- **Tables:** `DataTable` gains a scroll cue, a `rowLabel` prop and a `belowToolbar` slot; one shared `EntityPicker` replaces typed ids in the five add-override forms.
- **Help text:** MPR-6's `TERMS`/`Term` are reused; WatBot starters are ordered by one pure function.

**Tech stack:** React 18 + Vite, TanStack Query v5 (Orval client, read-only), Tailwind, Leaflet/react-leaflet, Radix (existing `ui/popover`, `ui/command`), vitest + RTL (jsdom), Playwright. No API, DB, schema or solver change.

## Global Constraints

The MPR spec (`docs/superpowers/specs/2026-12-25-model-page-redesign-design.md`) §1, §4 and §6.2 still bind every task. Owner decisions O1–O15 bind this bundle (O5 desktop and tablet only; O10 standards bind every model sharing a layout or component; O11 no backend cancel; O14 sidebar open down to 1024 px). Three decisions were added on 2026-12-26 and bind MPF:

| ID | Owner decision (2026-12-26) | Tasks |
|---|---|---|
| O16 | **F10:** keep O11 (no backend cancel). While a solve runs in the background after Keep working, Run shows a visible reason ("Solving… (started n s ago)") and the scenario chip's Solving indicator reopens the progress overlay. No backend change. | MPF-1 |
| O17 | **F13:** Input Map markers become ONE tab stop with arrow-key roving focus between markers. Enter still opens the marker's actions; Escape returns focus to the map container. Applies to every model's Input Map (226–398 markers). Result-map markers are named too. | MPF-3 |
| O18 | **F17:** "+ Add distance override" opens inline directly under its button with searchable warehouse/customer pickers that show city names (ids as the quiet second line per the table standard), not typed ids. The same pattern applies to every sibling add-override form that shares the component. | MPF-7 |

**Rules**
- No per-model alignment, copy, layout or pickers. Extend the shared component (`DataTable`, `SidebarTree`, `MapLegend`, `EntityMarkers`/`NetworkMap`, `ResultCard`'s `Term`) so every model gets the fix (O10).
- Desktop (1440) and tablet (768–1180 px) only; no phone layouts (O5).
- Never hand-edit `lib/api-zod/src/generated/**` or `lib/api-client-react/src/generated/**`. No task needs a regen.
- No OpenAPI, DB, schema or solver change. If a step seems to need one, STOP and report; do not widen scope.
- Every user-visible write failure goes through `describeWriteError` (`lib/describeWriteError.ts`), never `err.message`.
- Header vocabulary comes only from `components/data-table/vocabulary.ts`; headers are sentence case. Term definitions come only from `TERMS` in `components/workspace/ResultCard.tsx`.
- Every new testid is kebab-case and unique; a testid a task renames or removes is swept (below).

**Repo guards** (keep green, never loosen a regex): `mutationErrorSurface.test.ts`, `historyReadOnlyGuards.test.ts`, `themeSurfaceGuard.test.ts`, `Workspace.TabCoverage.test.tsx`, `sortableEmptyHeaders.test.ts`, `tableStandard.test.ts`, `rawErrorMessageSurface.test.ts`. New guards name their exceptions in an asserted allow-list (root Gotcha: an enumeration built from a syntactic pattern defines its own blind spot — walk the tree, do not name files).

**Per-task obligations**
- **Skills:** invoke `andrej-karpathy-skills:karpathy-guidelines` and `ponytail:ponytail` before writing code, and `ponytail:ponytail-review` before committing (root hard rule #12; qa-sdet exempt). Neither licenses cutting validation, accessibility or error handling.
- **Failing first:** every behaviour change starts with a test that is run and seen to FAIL for the stated reason, then the minimal code, then PASS. The task report quotes the failing output line.
- **Sweep:** `rg` `artifacts/studio/src` and `artifacts/studio/e2e/` for every testid, string and prop the task removes, renames or re-types. Fix every `src/` hit in the same commit AND every e2e hit in the same task (CX3 rule from MPR: the affected specs are rewritten and run green inside the task; MPF-8 is the final full sweep, not the first fix). No guard test is deleted or loosened to make a commit green.
- **Changelog:** append `### MPF-N — …` to `docs/CHANGELOG-implementation.md` (at the bottom, most recent last) in the same commit. Measured numbers only; an unmeasured value is the literal `unknown`. Never write the narrative into `CLAUDE.md` (hard rule #9).
- **Gate (per task), in this order:**
  1. Zero concurrent vitest, checked without a `&&` chain:
     ```bash
     cnt=$(ps aux | grep "[v]itest" | grep -v "zsh -c" | wc -l | tr -d ' '); [ "$cnt" = "0" ] || echo "vitest busy: $cnt"
     ```
  2. Machine quiet: `uptime` (a load average above ~10 measures the machine, not the code: wait), and stop leftover dev servers from earlier runs (`lsof -nP -iTCP -sTCP:LISTEN | grep -E ':(5[0-9]{3}|6[0-9]{3}|7[0-9]{3})'`, stop only processes you started, never `pkill`).
  3. `pnpm run typecheck`
  4. `pnpm --filter studio test` — **check the vitest EXIT CODE and the unhandled-error count, not just the pass count.** Run it as `pnpm --filter studio test; echo "exit=$?"` and read the summary for `Unhandled Errors` / `Unhandled Rejection`. A green pass count with exit 1 or any unhandled error is a failed gate (MPR-3d was exactly this class). Exit 3 from `pnpm gate` means a timeout measured load: re-run serially.
  5. `pnpm --filter studio run typecheck:e2e`
  6. The task's affected e2e specs, **one Playwright run at a time** (never two concurrent runs; they share `nos_dev`, the dispatcher and the ports), always with `E2E_BASE_URL=http://localhost:<studio-port>` (without it the run silently tests a remote Replit deployment), using the two-server recipe in `artifacts/studio/e2e/CLAUDE.md`.

  Check `docs/superpowers/flake-registry.md` before calling a failure a regression; re-run a failing file twice in isolation; record new sightings there.
- **Commit:**
  1. `[ "$(git rev-parse --abbrev-ref HEAD)" != "main" ] || { echo "ON MAIN — commit refused"; exit 1; }`
  2. Build a static path list `P`, then `git add -A -- ${=P}` and check `git diff --cached --name-only` equals `P`.
  3. `git commit --only ${=P} -m "[MPF-N] …"`. The message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. One task = one commit (hard rule #4).

## Overkill check (root rule #11) and technical decisions

Is the bundle as designed overkill? No. Every item is a finding with a measured defect, each fix reuses an existing component or helper, and the only new components are the three the findings cannot be closed without: `RovingMarkerFocus` (O17 asks for it by name), `EntityPicker` (O18 asks for searchable pickers; `ui/command` and `ui/popover` already exist, `cmdk` is already a dependency) and `RunStatusStrip` (F8/F10 need a visible, non-header surface). Alternatives that were simpler and rejected, with the gap each leaves:

| ID | Decision | Simpler alternative and why it does not bridge the gap |
|---|---|---|
| D1 | **Run reason is a strip under the header, not text in the header.** F16 shows the header has no spare width at 1024; a reason inside it would reopen F16. The strip also gives "Solving… (started n s ago)" a home that survives Keep working. | A longer button label ("Solving… 12 s") covers F10 only; F8's history and blocked reasons need prose. |
| D2 | **`runDisabledReason` is one pure function** (`lib/runReason.ts`); the button's `title`, `aria-describedby`, the strip and `NoResultsNotice` all read it. | Duplicating the ladder in three places is how the sr-only span and the `title` drifted in the first place. |
| D3 | **F7: Results entries keep `aria-disabled` but lose native `disabled`**, so a click opens the view, which already renders `NoResultsNotice` (`Workspace.tsx:4210`, `:4362`). Playwright's `toBeDisabled()` also honours `aria-disabled`, so the three specs that assert it keep passing. | Adding a tooltip to a `disabled` button does not work (disabled buttons get no pointer or focus events), so the notice stays unreachable. |
| D4 | **F14: no `role="tree"`.** The sidebar is a flat roving list, not a hierarchy; a real tree needs `treeitem`/`aria-level`/`aria-expanded` and a different key model. It gets `nav` + `aria-label` and a labelled `ul` per section. The kebab becomes always visible and joins the roving row as its own tab stop (one extra Tab stop, only on the row that holds the tab stop). | `role="tree"` without treeitem semantics is a worse a11y bug than the one fixed. |
| D5 | **F13 is one component, not a per-map patch:** `RovingMarkerFocus` runs inside any `MapContainer`, finds `.leaflet-marker-icon[tabindex]`, and keeps one at `tabindex=0`. A source-walking guard test fails if any `<MapContainer` lacks it. | Passing `keyboard: false` to each `Marker` removes the only keyboard route into marker actions (MPR-10a F23 rejected that). |
| D6 | **F15: collapsed by default only for `variant="output"` at ≤ 1180 px** (the shared `TABLET_QUERY`). Input-map legends stay expanded. | Always-collapsed hides the legend from desktop users who have room for it. |
| D7 | **F16: move "Save this run as a new scenario" out of the header into `OlderRunBanner`** (it is only shown while viewing an older run, which the banner already explains), and give the title a guaranteed `minmax(14rem, 1fr)` track. | Shrinking the stepper text alone does not return enough width at 1024 with a 13-scenario name chip. |
| D8 | **F18: no new instructor-authored questions in manifests.** `orderStarters` orders this-view, then untagged, then other-view-tagged (badged "For another view"), and adds ONE generic per-view starter when no tagged starter matches, so every view leads with a "For this view" starter. | Authoring ~23 view-tagged questions per model changes WatBot's corpus and its drift guards; that is content owned by the instructor (see "Open product decisions"). |
| D9 | **F19: reuse `TERMS`/`Term` verbatim**; add entries to `TERMS`, add one `MetricLabel` that renders `Term` when the label has a definition. Table column headers are sort buttons, so terms go on metric-row labels and on the Service levels intro, never inside a `<th>`. | Header tooltips need a second control beside the sort button (a DataTable API change); the metric tables have no sortable headers, so they do not need it. |
| D10 | **N1/F17 share one `DataTable` change:** `rowLabel?: (row: T) => string` replaces "first column value" in the `CellLabelContext` string. **F20** adds an edge shadow plus `role="region"` and `tabIndex={0}` on the scroll body only while it overflows. | Per-cell `aria-label` props in five tabs would re-create the F27 inconsistency. |

## Writer and file inventory (verified on `41c9dca4`)

| Area | Files |
|---|---|
| Run and solve | `pages/Workspace.tsx` (`solveBlockedReason` `:2398`, `runOptimizerReason` `:2401`, `resetSolveState` `:3068`, `adjustAndResolve` `:3093`, `enqueueSolve` `:3114`, poll effect `:3255-3345`, header Run `:4716-4728`, chip `:4690-4697`, overlay `:4902-4910`), `components/workspace/{SolveProgressOverlay,ScenarioChip,StaleOutputBanner}.tsx` |
| Shell | `components/workspace/SidebarTree.tsx` (`EntryRow` `:112-153`, `nav` `:297`, `ScenarioRow` kebab `:648-663`), `pages/Workspace.tsx` header `:4640-4700` |
| Maps | `components/workspace/map/{EntityMarkers,MapLegend}.tsx`, `components/NetworkMap.tsx` (`<Marker>` `:950`, `:987`, `<MapContainer>` `:742`), `components/workspace/tabs/InputMapTab.tsx` (`<MapContainer>` `:701`, `:1168`, `:1639`, `:2199`; `<MapLegend>` same four), `components/workspace/super/SuperInputMap.tsx:107` |
| Results help | `components/workspace/ResultCard.tsx` (`TERMS` `:11`, `Term` `:20`), `components/workspace/tabs/{CostSummaryTab,CompareTab,ServiceStatsTab}.tsx` |
| WatBot | `components/workspace/watbot/{WatBotStarters,WatBotPanel,contextChip}.tsx`; tab ids come from `@workspace/dataset-schema` `WORKSPACE_TAB_IDS` (`lib/dataset-schema/src/index.ts:227`) |
| Tables | `components/data-table/{DataTable,types,cellLabel,entityCells}.tsx`, `components/workspace/tabs/{Distances,JadeDistances,LegDistances,LaneCosts,DeliveryCosts}Tab.tsx` (the five add-override forms), `components/workspace/super/{SuperAddRowDialog.tsx,superAddForms.ts,SuperTableTab.tsx}` (Super's add-row flow, in scope, see MPF-7) |

Re-run `rg -n` for every `file:line` above at task time; line numbers drift. Pre-existing e2e hits measured on `41c9dca4` (`rg -l` over `artifacts/studio/e2e`): `sidebar-output` 30 specs (3 assert `toBeDisabled`: `input-map-v2.spec.ts:220`, `empty-first-run-workspace.spec.ts:91`, `tab-coverage.spec.ts:148`), `button-save-as-scenario` 1, `solve-progress-adjust` 1, `scenario-chip-solving` 1, the five add-form `input-new-*-from/to` testids 3 specs (`input-tables-qa`, `chen-bands-units-qa`, `max-coverage`), `map-legend` 5, `leaflet-marker` 10, `button-scenario-menu` 4, `workspace-chapter-title` 2.

---

### Task MPF-1: Run status and solve surfaces (F8, F10, F9)

**Role:** frontend-engineer. **Finds:** F8 Run's blocked reason only in `title`, null while solving or browsing history; F10 background solve (O16); F9 two surfaces and a wrong action for a connectivity error.

**Files:**
- Create: `artifacts/studio/src/lib/runReason.ts`, `artifacts/studio/src/components/workspace/RunStatusStrip.tsx`
- Modify: `artifacts/studio/src/pages/Workspace.tsx`, `components/workspace/{SolveProgressOverlay,ScenarioChip,StaleOutputBanner}.tsx`
- Test: create `src/__tests__/runReason.test.ts`; modify `src/__tests__/{Workspace.Header,SolveProgressOverlay,ScenarioChip,StaleOutputBanner}.test.tsx`; e2e: modify `e2e/solve-overlay-contract.spec.ts`, create `e2e/mpf-p2-fixes.spec.ts` (shared by MPF-1…7: each task appends its own `test.describe`)

**Interfaces (Produces):**
```ts
// lib/runReason.ts
export type RunReasonKind = "no-scenario" | "solving" | "other-solving" | "history" | "blocked";
export interface RunReasonInput {
  hasScenario: boolean;
  browsingHistory: boolean;
  /** A solve is active (saving or solving), including one hidden by Keep working. */
  solveActive: boolean;
  /** The active solve belongs to the open scenario. */
  solveIsHere: boolean;
  solveSeconds: number;
  /** Workspace's existing solveBlockedReason (autosave error, objective hint, draft, P limit, Super readiness). */
  blocked: string | null;
}
export function runDisabledReason(i: RunReasonInput): { kind: RunReasonKind; text: string } | null;

// RunStatusStrip.tsx
export function RunStatusStrip(props: { reason: { kind: RunReasonKind; text: string } | null }): JSX.Element | null;

// ScenarioChip.tsx — new optional prop
onShowProgress?: () => void;

// SolveProgressOverlay.tsx — new optional props
errorKind?: "solver" | "connection";   // default "solver"
onTryAgain?: () => void;
// StaleOutputBanner.tsx
NoResultsNotice({ onRunOptimizer, disabledReason }: { onRunOptimizer: () => void; disabledReason?: string | null })
```

- [ ] **Step 1: Failing pure test** `src/__tests__/runReason.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { runDisabledReason, type RunReasonInput } from "@/lib/runReason";

const base: RunReasonInput = { hasScenario: true, browsingHistory: false, solveActive: false, solveIsHere: false, solveSeconds: 0, blocked: null };

describe("runDisabledReason (MPF-1, F8/F10)", () => {
  it("is null when Run is allowed", () => expect(runDisabledReason(base)).toBeNull());
  it("no scenario", () => expect(runDisabledReason({ ...base, hasScenario: false })).toEqual({ kind: "no-scenario", text: "Create a scenario first" }));
  it("a solve here names its age (O16)", () =>
    expect(runDisabledReason({ ...base, solveActive: true, solveIsHere: true, solveSeconds: 12 })).toEqual({ kind: "solving", text: "Solving… (started 12 s ago)" }));
  it("a solve elsewhere says so (the solve lock is global)", () =>
    expect(runDisabledReason({ ...base, solveActive: true, solveIsHere: false, solveSeconds: 3 })?.text).toBe("Another scenario is solving (started 3 s ago)"));
  it("history", () =>
    expect(runDisabledReason({ ...base, browsingHistory: true })).toEqual({ kind: "history", text: "You're viewing an earlier run. Go to the latest run to run the optimizer." }));
  it("blocked passes the existing sentence through", () =>
    expect(runDisabledReason({ ...base, blocked: "Max time must be above 0." })).toEqual({ kind: "blocked", text: "Max time must be above 0." }));
  it("a solve outranks history and blocked", () =>
    expect(runDisabledReason({ ...base, solveActive: true, solveIsHere: true, browsingHistory: true, blocked: "x" })?.kind).toBe("solving"));
});
```
Run: `pnpm --filter studio exec vitest run src/__tests__/runReason.test.ts` → FAIL ("Failed to resolve import @/lib/runReason").

- [ ] **Step 2: Implement** `src/lib/runReason.ts` (pure, no React):
```ts
export type RunReasonKind = "no-scenario" | "solving" | "other-solving" | "history" | "blocked";
export interface RunReasonInput { hasScenario: boolean; browsingHistory: boolean; solveActive: boolean; solveIsHere: boolean; solveSeconds: number; blocked: string | null }

export function runDisabledReason(i: RunReasonInput): { kind: RunReasonKind; text: string } | null {
  if (!i.hasScenario) return { kind: "no-scenario", text: "Create a scenario first" };
  if (i.solveActive) {
    return i.solveIsHere
      ? { kind: "solving", text: `Solving… (started ${i.solveSeconds} s ago)` }
      : { kind: "other-solving", text: `Another scenario is solving (started ${i.solveSeconds} s ago)` };
  }
  if (i.browsingHistory) return { kind: "history", text: "You're viewing an earlier run. Go to the latest run to run the optimizer." };
  if (i.blocked) return { kind: "blocked", text: i.blocked };
  return null;
}
```
Run the test: PASS.

- [ ] **Step 3: Failing RTL tests** appended to `Workspace.Header.test.tsx` as `describe("Workspace header — Run status and solve surfaces (MPF-1)")`, reusing the file's `mockScenario`, `renderWorkspace`, `mockSolveScenario`, `failedJob`, `toast` mock:
```tsx
it("F8/F10: after Keep working, Run shows a visible reason with the solve's age", () => {
  mockScenario(unsolvedScenario);
  renderWorkspace();
  fireEvent.click(screen.getByTestId("button-run-optimizer"));
  fireEvent.click(screen.getByTestId("solve-progress-keep-working"));
  const reason = screen.getByTestId("run-optimizer-reason");
  expect(reason).toHaveTextContent(/^Solving… \(started \d+ s ago\)/);
  expect(reason.className).not.toContain("sr-only");
  expect(screen.getByTestId("button-run-optimizer")).toHaveAttribute("aria-describedby", "run-optimizer-reason");
});
it("F10: the chip's Solving indicator reopens the progress overlay", () => {
  mockScenario(unsolvedScenario);
  renderWorkspace();
  fireEvent.click(screen.getByTestId("button-run-optimizer"));
  fireEvent.click(screen.getByTestId("solve-progress-keep-working"));
  expect(screen.queryByTestId("solve-progress-overlay")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show solve progress" }));
  expect(screen.getByTestId("solve-progress-overlay")).toBeInTheDocument();
});
it("F8: browsing an earlier run says why Run is off (visible, not only title)", () => { /* build two runs as in 'shows Save this run only while viewing an older run' (:231), click button-result-back, then: */
  expect(screen.getByTestId("run-optimizer-reason")).toHaveTextContent("You're viewing an earlier run.");
  expect(screen.getByTestId("run-optimizer-reason").className).not.toContain("sr-only");
});
it("F9: a connectivity failure is ONE surface (the card, no toast) with Try again and no Adjust", () => {
  mockScenario(unsolvedScenario);
  const net = Object.assign(new Error("fetch failed"), { name: "NetworkError" });
  mockSolveScenario.mutate.mockImplementation((_v: unknown, opts: { onError: (e: unknown) => void }) => opts.onError(net));
  renderWorkspace();
  fireEvent.click(screen.getByTestId("button-run-optimizer"));
  expect(screen.getByTestId("solve-progress-error")).toHaveTextContent("Couldn't reach the server");
  expect(screen.getByTestId("solve-progress-try-again")).toBeInTheDocument();
  expect(screen.queryByTestId("solve-progress-adjust")).toBeNull();
  expect(toast).not.toHaveBeenCalled();
});
it("F9: Try again runs the optimizer again", () => {
  /* same setup; first mutate call errors with the NetworkError, the second succeeds */
  fireEvent.click(screen.getByTestId("solve-progress-try-again"));
  expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(2);
});
it("F9: a solver failure keeps Adjust & re-solve and its toast (unchanged)", () => { /* the existing failedJob setup */ expect(screen.getByTestId("solve-progress-adjust")).toBeInTheDocument(); });
```
Write the three elided bodies out in full from the neighbouring tests they copy (`:231-253`, `:184-194`). Also add: `SolveProgressOverlay.test.tsx` (connection card has `solve-progress-try-again` autofocused, no `solve-progress-adjust`; solver card unchanged), `ScenarioChip.test.tsx` (solving + `onShowProgress` renders a `button` named "Show solve progress"; without the handler it stays a `span`), `StaleOutputBanner.test.tsx` (`NoResultsNotice` with `disabledReason` disables the button and shows `no-results-reason`). Run: all FAIL for the stated reasons (no strip, no button, toast called, no `try-again`).

- [ ] **Step 4: Implement.**
  1. `RunStatusStrip.tsx`:
     ```tsx
     import type { RunReasonKind } from "@/lib/runReason";
     /** MPF-1 (F8/F10) — the one visible home of "why can't I run": under the header, never a live region (the seconds tick). */
     export function RunStatusStrip({ reason }: { reason: { kind: RunReasonKind; text: string } | null }) {
       if (!reason) return null;
       return (
         <div id="run-optimizer-reason" data-testid="run-optimizer-reason" data-reason-kind={reason.kind}
           className="flex-shrink-0 border-b bg-muted/40 px-4 py-1 text-xs text-[color:var(--text-body)]">
           {reason.text}
         </div>
       );
     }
     ```
  2. `Workspace.tsx`: replace `runOptimizerReason` (`:2401`) with `const runReason = runDisabledReason({ hasScenario: !!currentScenario, browsingHistory: isBrowsingHistoryNow, solveActive, solveIsHere: solveScenarioId === currentScenario?.id, solveSeconds, blocked: solveBlockedReason }); const runOptimizerReason = runReason?.text ?? null;` (`solveActive`/`solveSeconds` are declared at `:3050-3051`, below `:2401`; move this block below them, never reorder hooks). Delete the sr-only span at `:4728`; render `<RunStatusStrip reason={runReason} />` between `</header>` and `<WatBotAskContext.Provider>`. Keep `title`, `aria-describedby` and the Run `disabled` expression unchanged (`:4718-4723`). Pass `disabledReason={runOptimizerReason}` to both `NoResultsNotice` calls (`:4210`, `:4362`).
  3. `ScenarioChip.tsx`: when `solving` and `onShowProgress`, render `<button type="button" data-testid="scenario-chip-solving" aria-label="Show solve progress" onClick={onShowProgress} className="shrink-0 rounded px-1 text-[color:var(--ink-300)] underline decoration-dotted underline-offset-2 hover:text-[color:var(--surface-band-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Solving… {solving.seconds} s</button>`; keep the plain span when no handler. Workspace passes `onShowProgress={() => setOverlayHidden(false)}`.
  4. `SolveProgressOverlay.tsx`: add `errorKind` and `onTryAgain`. In the failed branch, title is "Couldn't reach the server" when `errorKind === "connection"`, else unchanged; footer renders `Close` + `<Button autoFocus data-testid="solve-progress-try-again" onClick={onTryAgain}>Try again</Button>` for `connection`, else the existing `Close` + `Adjust & re-solve`. The description keeps `data-testid="solve-progress-error"` and shows `errorMessage`.
  5. `Workspace.tsx` state: `const [solveErrorKind, setSolveErrorKind] = useState<"solver" | "connection">("solver");` reset to `"solver"` in `resetSolveState` and at the start of `enqueueSolve`/`runOptimizer`. Helper `const isConnectionFailure = (err: unknown) => (err as { name?: unknown } | null)?.name === "NetworkError";` (duck-typed, same reason as `describeWriteError`: `NetworkError` is not re-exported). Set `"connection"` and **skip the `toast(...)`** in: `enqueueSolve`'s `onError` (`:3140-3152`), the flush rejection (`:3210-3220`) and the `jobPollFailed` branch (`:3262-3272`). Solver failures (`jobStatus.status === "failed"`, `:3333-3345`) keep their toast.
  6. Retry without a stale closure (`runOptimizer` reads the render's `solvePhase`): 
     ```tsx
     const retryAfterResetRef = useRef(false);
     function tryAgain() { retryAfterResetRef.current = true; resetSolveState(); }
     useEffect(() => {
       if (solvePhase === "idle" && retryAfterResetRef.current) { retryAfterResetRef.current = false; runOptimizerRef.current(); }
     }, [solvePhase]);
     ```
     Pass `errorKind={solveErrorKind}` and `onTryAgain={tryAgain}` to the overlay.
  Run the new tests: PASS. Run `Workspace.Header`, `SolveProgressOverlay`, `ScenarioChip`, `StaleOutputBanner` files in full.

- [ ] **Step 5: Sweep.** `rg -n "run-optimizer-reason|scenario-chip-solving|solve-progress-adjust|Solve failed to start" artifacts/studio/src artifacts/studio/e2e`. Update `solve-overlay-contract.spec.ts` (its `solve-progress-adjust` use must be on a solver failure; add the connection case with `page.route("**/api/scenarios/*/solve", r => r.abort("failed"))` expecting `solve-progress-try-again`). Add to `e2e/mpf-p2-fixes.spec.ts` a `describe("MPF-1")`: real solve, Keep working, assert the visible `run-optimizer-reason` reads "Solving… (started" and that clicking the chip button reopens `solve-progress-overlay`, at 1440 and 1024. Run the touched specs green (one Playwright run at a time).

- [ ] **Step 6: Gate** (see Per-task obligations), changelog `### MPF-1`, commit `[MPF-1] visible Run reason, background-solve chip, one connection-failure surface`.

---

### Task MPF-2: Sidebar and header (F7, F14, F16)

**Role:** frontend-engineer.

**Files:**
- Modify: `components/workspace/SidebarTree.tsx`, `components/workspace/StaleOutputBanner.tsx` (`OlderRunBanner`), `pages/Workspace.tsx` (header `:4640-4700`, `OlderRunBanner` mount `:3524-3540`)
- Test: modify `src/__tests__/{SidebarTree,StaleOutputBanner,Workspace.Header}.test.tsx` (the `shows Save this run only while viewing an older run` test at `:231`); create `src/__tests__/Workspace.ResultsReachable.test.tsx`; e2e: `input-map-v2.spec.ts:220`, `empty-first-run-workspace.spec.ts:91`, `tab-coverage.spec.ts:148`, `design-upgrade-p5.spec.ts:1101`, `sidebar-rail.spec.ts:180`, plus the `mpf-p2-fixes.spec.ts` block

**Interfaces (Produces):**
```ts
// OlderRunBanner gains
onSaveAsScenario?: () => void;
saveDisabled?: boolean;   // testid "button-save-as-scenario" moves here; its text is unchanged
```

- [ ] **Step 1: Failing tests.**
  - `SidebarTree.test.tsx` (collapsed `baseProps()` has `hasAnyRun: false`):
    ```tsx
    it("F7: a Results entry before the first run is aria-disabled but still clickable, with a reason", async () => {
      const props = baseProps();
      render(<SidebarTree {...props} hasAnyRun={false} />);
      const output = screen.getByTestId("sidebar-output-open-warehouses");
      expect(output).toHaveAttribute("aria-disabled", "true");
      expect(output).not.toBeDisabled(); // native disabled swallowed the click, so NoResultsNotice was unreachable
      expect(output).toHaveAttribute("title", expect.stringContaining("No results yet"));
      await userEvent.click(output);
      expect(props.onOpenOutput).toHaveBeenCalledTimes(1);
    });
    it("F7: Results entries are in the roving walk before a run", async () => { /* expandedProps with hasAnyRun:false: ArrowDown from the last Input reaches sidebar-output-open-warehouses */ });
    it("F14: the nav and every section list are named", () => {
      render(<SidebarTree {...baseProps()} collapsed={false} />);
      expect(screen.getByRole("navigation", { name: "Scenarios, inputs and results" })).toBeInTheDocument();
      for (const name of ["Scenarios", "Inputs", "Results"]) expect(screen.getByRole("list", { name })).toBeInTheDocument();
    });
    it("F14: the scenario menu button is always visible and is a tab stop only on the roving row", () => {
      render(<SidebarTree {...baseProps()} collapsed={false} activeScenarioId={1} />);
      const kebab1 = screen.getByTestId("button-scenario-menu-1");
      const kebab2 = screen.getByTestId("button-scenario-menu-2");
      expect(kebab1.className).not.toMatch(/opacity-0/);
      expect(kebab2.className).not.toMatch(/opacity-0/);
      expect(kebab1).toHaveAttribute("tabindex", "0");
      expect(kebab2).toHaveAttribute("tabindex", "-1");
    });
    ```
    Rewrite the existing `:562` test ("disabled results are skipped") to the new contract (results are reachable). Keep `:94-97` and `:291-294` (`aria-disabled`).
  - `Workspace.ResultsReachable.test.tsx` (copy the mock block and `renderWorkspace` from `Workspace.Header.test.tsx:1-142`): with an unsolved scenario, for every `[data-testid^="sidebar-output-"]` entry present, click it and assert `no-results-notice` renders (a loop, so a result view that forgot the gate fails here: this is the "walk the tree, do not name files" rule).
  - `StaleOutputBanner.test.tsx`: `OlderRunBanner` with `onSaveAsScenario` renders `button-save-as-scenario`, disabled when `saveDisabled`.
  - `Workspace.Header.test.tsx`: the existing older-run test now finds `button-save-as-scenario` inside `older-run-banner` and NOT inside the `Runs of this scenario` group.
  Run: FAIL for the stated reasons.

- [ ] **Step 2: Implement.**
  1. `SidebarTree.tsx` `EntryRow` (`:112-153`): delete `disabled={disabled}`; keep `aria-disabled={disabled}`; add `title={disabled ? "No results yet. Open it to see how to get them." : undefined}`; in `entryClass` replace the `disabled` branch with `text-muted-foreground cursor-pointer hover:bg-muted/60` (the `/40` opacity fails contrast and signals "dead"). In `validKeys` (`:243-247`) always include `outputs`. Outputs `ul` keeps working through `onNavKeyDown`'s `:not(:disabled)` selector because nothing is natively disabled now.
  2. `ScenarioRow` kebab (`:648-663`): `tabIndex={roving && tabStop ? 0 : -1}`, class `... text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring`, drop the `opacity-0 group-hover:opacity-100` branch entirely; add `title="Rename, duplicate or delete"`.
  3. Landmarks: `<nav aria-label="Scenarios, inputs and results" …>` (`:297`); `aria-label="Scenarios"` on the `scenarioList` `<ul>` (`:270`), `"Inputs"` (`:399`), `"Results"` (`:425`).
  4. `OlderRunBanner`: add the optional button after "Go to latest run": `<Button size="sm" variant="outline" data-testid="button-save-as-scenario" onClick={onSaveAsScenario} disabled={saveDisabled}>Save this run as a new scenario</Button>`. In `Workspace.tsx` delete the header button (`:4676-4681`) and pass `onSaveAsScenario={handleSaveAsScenario}` and `saveDisabled={createScenario.isPending || solvePhase !== "idle"}` where the banner is mounted.
  5. Header title track (`:4650`): `md:grid-cols-[minmax(14rem,1fr)_auto]`; `<h1>` classes: replace `truncate` with `line-clamp-2 break-words`; chip `max-w-xs` → `max-w-[12rem]` in `ScenarioChip.tsx`. The right cluster already wraps (`flex-wrap`).
  Run: PASS.

- [ ] **Step 3: Real-browser measurement test** in `e2e/mpf-p2-fixes.spec.ts` `describe("MPF-2")`, at 1024×768 AND 1440×900, for each of the 8 chapters' `workspace-chapter-title` with a two-run stepper visible: `expect(await h1.evaluate(el => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1)).toBe(true)` (the title is whole, wrapped at most to two lines, never ellipsised). Plus: an unsolved scenario's `sidebar-output-output-map` click shows `no-results-notice`; Tab from the active scenario row reaches `button-scenario-menu-<id>`.

- [ ] **Step 4: Sweep and e2e.** `rg -n "sidebar-output-.*(toBeDisabled|toBeEnabled)|button-save-as-scenario|button-scenario-menu|workspace-chapter-title" artifacts/studio/e2e artifacts/studio/src`. The three `toBeDisabled` specs keep passing because Playwright treats `aria-disabled="true"` as disabled; confirm by running them, and if any fails, rewrite it to assert `aria-disabled` explicitly. `design-upgrade-p5.spec.ts:1101` used `{ force: true }` to click the hidden kebab: remove the `force`. Update `sidebar-rail.spec.ts:180` if it hovered first. Run every touched spec green.

- [ ] **Step 5: Gate**, changelog `### MPF-2`, commit `[MPF-2] results entries reachable with a reason, visible scenario menu, named sidebar, header title track`.

---

### Task MPF-3: Maps (F13, F15, and the Result-map marker names)

**Role:** frontend-engineer. O17 binds.

**Files:**
- Create: `components/workspace/map/RovingMarkerFocus.tsx`
- Modify: `components/workspace/map/{EntityMarkers,MapLegend}.tsx`, `components/NetworkMap.tsx`, `components/workspace/tabs/InputMapTab.tsx` (four `<MapContainer>`), `components/workspace/super/SuperInputMap.tsx`
- Test: create `src/__tests__/RovingMarkerFocus.test.tsx`, `src/__tests__/mapContainerRoving.test.ts`; modify `src/__tests__/{MapLegend,NetworkMap,EntityMarkers}.test.tsx`; e2e: the 10 `leaflet-marker` specs, the 5 `map-legend` specs, plus the `mpf-p2-fixes.spec.ts` block

**Interfaces (Produces):**
```ts
// RovingMarkerFocus.tsx
export type Arrow = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";
/** Index of the marker nearest to `from` in the arrow's direction (screen space), or `from` when none lies that way. */
export function nextMarkerIndex(points: { x: number; y: number }[], from: number, key: Arrow): number;
/** Mount as a child of a <MapContainer>. Renders nothing. */
export function RovingMarkerFocus(): null;
// EntityMarkers.tsx: `markerName` becomes exported (was module-private).
```

- [ ] **Step 1: Failing pure test** `RovingMarkerFocus.test.tsx` (first block):
```ts
import { nextMarkerIndex } from "@/components/workspace/map/RovingMarkerFocus";
const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 100 }, { x: 200, y: 10 }];
it("moves to the nearest marker in the arrow's direction", () => {
  expect(nextMarkerIndex(pts, 0, "ArrowRight")).toBe(1);
  expect(nextMarkerIndex(pts, 0, "ArrowDown")).toBe(2);
  expect(nextMarkerIndex(pts, 1, "ArrowRight")).toBe(3);
  expect(nextMarkerIndex(pts, 3, "ArrowLeft")).toBe(1);
});
it("stays put when nothing lies that way", () => {
  expect(nextMarkerIndex(pts, 0, "ArrowLeft")).toBe(0);
  expect(nextMarkerIndex(pts, 0, "ArrowUp")).toBe(0);
});
```
FAIL (module missing). Implement:
```ts
export function nextMarkerIndex(points: { x: number; y: number }[], from: number, key: Arrow): number {
  const p = points[from];
  if (!p) return from;
  const [dx, dy] = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[key];
  let best = from, bestScore = Infinity;
  points.forEach((q, i) => {
    if (i === from) return;
    const along = (q.x - p.x) * dx + (q.y - p.y) * dy;
    if (along <= 0) return;
    const across = Math.abs((q.x - p.x) * dy - (q.y - p.y) * dx);
    const score = Math.hypot(along, across * 2); // off-axis counts double, so ArrowRight prefers the marker in its row
    if (score < bestScore) { bestScore = score; best = i; }
  });
  return best;
}
```
PASS.

- [ ] **Step 2: Failing DOM test** (same file, second block), real `MapContainer` + `EntityMarkers` with five customers exactly as `EntityMarkers.test.tsx:41-62` does (`renderMarkers`), plus `<RovingMarkerFocus />` as a child:
```tsx
it("F13: exactly one marker is a tab stop; arrows move it; Escape returns to the map container", () => {
  const { container } = renderWithRoving(fiveCustomers);
  const icons = () => Array.from(container.querySelectorAll<HTMLElement>(".leaflet-marker-icon[tabindex]"));
  expect(icons().filter(el => el.tabIndex === 0)).toHaveLength(1);
  expect(icons().filter(el => el.tabIndex === -1)).toHaveLength(4);
  const first = icons().find(el => el.tabIndex === 0)!;
  first.focus();
  fireEvent.keyDown(first, { key: "ArrowRight" });
  expect(document.activeElement).not.toBe(first);
  expect(icons().filter(el => el.tabIndex === 0)).toHaveLength(1);       // the stop travelled with focus
  expect((document.activeElement as HTMLElement).tabIndex).toBe(0);
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(document.activeElement).toBe(container.querySelector(".leaflet-container"));
});
it("F13: Enter still selects the focused marker (the existing keypress path)", () => { /* onLeftClick called once after fireEvent.keyPress(icon, { key: "Enter" }) — copy the assertion style at EntityMarkers.test.tsx's keypress test */ });
it("F13: markers added later join the single stop (a layer toggle)", () => { /* rerender with a sixth customer: still exactly one tabindex=0 */ });
```
jsdom has no layout, so `getBoundingClientRect()` is all zeros: stub it per icon in the test (`vi.spyOn(el, "getBoundingClientRect").mockReturnValue(...)`), as in Step 1's `pts`. FAIL: today all five are `tabindex=0`.

- [ ] **Step 3: Implement `RovingMarkerFocus`:**
```tsx
import { useEffect } from "react";
import { useMap } from "react-leaflet";

const ICON = ".leaflet-marker-icon[tabindex]";

export function RovingMarkerFocus() {
  const map = useMap();
  useEffect(() => {
    const container = map.getContainer();
    let stop: HTMLElement | null = null;
    const icons = () => Array.from(container.querySelectorAll<HTMLElement>(ICON));
    const sync = () => {
      const all = icons();
      if (!stop || !all.includes(stop)) stop = all[0] ?? null;
      all.forEach(el => el.setAttribute("tabindex", el === stop ? "0" : "-1"));
    };
    const onFocusIn = (e: FocusEvent) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>(ICON);
      if (el && el !== stop) { stop = el; sync(); }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>(ICON);
      if (!el) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); container.focus(); return; }
      if (!/^Arrow(Up|Down|Left|Right)$/.test(e.key)) return;
      e.preventDefault(); e.stopPropagation();   // the map's own handler would pan on arrows
      const all = icons();
      const pts = all.map(m => { const r = m.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      const next = nextMarkerIndex(pts, all.indexOf(el), e.key as Arrow);
      all[next]?.focus();
    };
    const pane = container.querySelector(".leaflet-marker-pane");
    const observer = new MutationObserver(sync);
    if (pane) observer.observe(pane, { childList: true });
    container.addEventListener("focusin", onFocusIn);
    container.addEventListener("keydown", onKeyDown, true);   // capture: before Leaflet's keyboard handler
    sync();
    return () => { observer.disconnect(); container.removeEventListener("focusin", onFocusIn); container.removeEventListener("keydown", onKeyDown, true); };
  }, [map]);
  return null;
}
```
(`nextMarkerIndex` and `Arrow` in the same file.) Mount `<RovingMarkerFocus />` as the first child inside each of the six `<MapContainer>` sites: `InputMapTab.tsx` `:701`, `:1168`, `:1639`, `:2199`; `SuperInputMap.tsx:107`; `NetworkMap.tsx:742`. Run Step 2's tests: PASS.

  The leaflet container itself keeps `tabindex=0` (`keyboard: true`), so the map has two stops: the container and one marker. Do not remove either.

- [ ] **Step 4: Guard.** `mapContainerRoving.test.ts` walks `artifacts/studio/src` with `readdirSync(..., { recursive: true })`, skips `__tests__`, and for every file containing `<MapContainer` asserts that the number of `<MapContainer` equals the number of `<RovingMarkerFocus` (an asserted allow-list `ALLOWED_WITHOUT: []`). It must FAIL if you delete one mount (prove it by deleting one, running, restoring).

- [ ] **Step 5: Name the Result-map markers.** Export `markerName` from `EntityMarkers.tsx`. In `NetworkMap.tsx` give the warehouse `<Marker>` (`:950`) `title={markerName(warehouseTypeLabel(w.kind, modelId), w)}` and the plant `<Marker>` (`:987`) `title={markerName("Plant", p)}` (check the arguments against the local `warehouseTypeLabel(kind, modelId)` signature at the top of `NetworkMap.tsx`; the helper takes `{id, city?, state?, displayCode?}`). Customer `CircleMarker`s are SVG paths, not tab stops: leave them. `NetworkMap.test.tsx`: warehouse and plant icons have `title` "Warehouse Allentown, PA" / "Plant …".

- [ ] **Step 6: F15 legend.** Failing test in `MapLegend.test.tsx`: with `window.matchMedia = q => ({ matches: q === "(max-width: 1180px)", addEventListener() {}, removeEventListener() {} })`, `<MapLegend variant="output" />` renders collapsed (`map-legend-toggle` has `aria-expanded="false"`, "Candidate" absent); `variant="input"` at the same width stays expanded; with `matches: false` output is expanded; without `matchMedia` (jsdom default) it stays expanded (so the existing test at `MapLegend.test.tsx:14` is unchanged). Implement at `MapLegend.tsx:186`:
```tsx
const [collapsed, setCollapsed] = useState(() => variant === "output" && window.matchMedia?.("(max-width: 1180px)")?.matches === true);
```
The student's own toggle always wins afterwards. Do not add a resize listener (a resize must not undo a student's choice).

- [ ] **Step 7: Real-browser test** (`mpf-p2-fixes.spec.ts` `describe("MPF-3")`) on `/chapter-3` (the 398-marker customer layer): the count of `.leaflet-marker-icon[tabindex="0"]` is 1; Tab from the previous control lands on it; ArrowRight moves focus to another marker; Escape focuses `.leaflet-container`; the Result map warehouse icons expose `title`; at 1024 the Result-map `map-legend-toggle` reads `aria-expanded="false"` before any click and the legend's bounding box covers no marker (`elementFromPoint` is the WRONG tool here, root e2e Gotcha: compare bounding boxes).

- [ ] **Step 8: Sweep and e2e.** `rg -n "leaflet-marker|map-legend|Tab\b.*marker|keyboard.press\(\"Tab\"\)" artifacts/studio/e2e`; any spec that Tab-walks markers, or reads the legend's content at ≤ 1180 px without expanding it, is rewritten here. Run them green.

- [ ] **Step 9: Gate**, changelog `### MPF-3`, commit `[MPF-3] one roving tab stop across map markers, collapsed result legend on tablet, named result markers`.

---

### Task MPF-4: Compare picker and term tooltips (F11, F19)

**Role:** frontend-engineer.

**Files:**
- Modify: `components/workspace/ResultCard.tsx` (`TERMS`, new `MetricLabel`), `components/workspace/tabs/{CompareTab,CostSummaryTab,ServiceStatsTab}.tsx`
- Test: modify `src/__tests__/CompareTab.test.tsx` (`:304-306`), `CostSummaryTab` and `ServiceStatsTab` tests, `ResultCard.test.tsx`; e2e: `e2e/mpf-p2-fixes.spec.ts` block (no existing e2e reads `compare-hint`)

**Interfaces (Produces):**
```ts
// CompareTab.tsx
export function compareEligibility(s: Scenario): { eligible: boolean; hint: string | null };
// ResultCard.tsx
export function MetricLabel({ label }: { label: string }): JSX.Element;   // <Term term={label}/> when TERMS[label] exists, else the plain label
```

- [ ] **Step 1: Failing tests (F11).** Replace the test at `CompareTab.test.tsx:300-309` and add an infeasible scenario. The fixtures `unsolved` (`result: null`) and `stale` exist; add `infeasible = scenario({ id: 6, name: "No plan", modelId: "p-median-us", result: { ...result, status: "infeasible", solutionStatus: "infeasible" } })`:
```tsx
it("F11: each ineligible scenario says WHY, and an infeasible one is not offered", () => {
  render(<UnitProvider><ExportProvider value={makeExportProviderValue()}><CompareTab scenarioId={1} modelId="p-median-us" scenarios={[s1, s2, unsolved, stale, infeasible]} /></ExportProvider></UnitProvider>);
  expect(screen.getByTestId("compare-hint-3")).toHaveTextContent("(not solved yet)");
  expect(screen.getByTestId("compare-hint-4")).toHaveTextContent("(inputs changed, run again)");
  expect(screen.getByTestId("compare-hint-6")).toHaveTextContent("(no plan to compare)");
  for (const id of [3, 4, 6]) expect(compareToggle(`compare-toggle-${id}`).querySelector("input")).toBeDisabled();
  expect(compareToggle("compare-toggle-2").querySelector("input")).not.toBeDisabled();
});
```
Run: FAIL (today stale shows "(solve first)", infeasible has no hint and is enabled). Pure tests for `compareEligibility` for the four states.

- [ ] **Step 2: Implement.** At `CompareTab.tsx` (above `CompareTab`):
```ts
export function compareEligibility(s: Scenario): { eligible: boolean; hint: string | null } {
  if (s.result == null) return { eligible: false, hint: "(not solved yet)" };
  if (s.stale) return { eligible: false, hint: "(inputs changed, run again)" };
  if (!hasIncumbent(classifyResultOutcome(s.result))) return { eligible: false, hint: "(no plan to compare)" };
  return { eligible: true, hint: null };
}
```
`hasIncumbent`/`classifyResultOutcome` are already imported (`:10`). In the picker map (`:155-166`) replace `const eligible = …` with `const { eligible, hint } = compareEligibility(s);` and the hint span with `{!pinned && hint && <span … data-testid={`compare-hint-${s.id}`}>{hint}</span>}`. The pinned current scenario stays pinned even when infeasible. PASS.

- [ ] **Step 3: Failing tests (F19).**
```tsx
// ResultCard.test.tsx
it("MetricLabel renders a Term for a defined label and plain text otherwise", () => {
  render(<><MetricLabel label="Quality" /><MetricLabel label="Open sites" /></>);
  expect(screen.getByTestId("term-quality")).toBeInTheDocument();
  expect(screen.getByText("Open sites").closest("button")).toBeNull();
});
```
and, in the CostSummaryTab, CompareTab and ServiceStatsTab tests, with the p-median-us fixtures they already render: Summary shows `term-quality` and `term-weighted-avg-distance`; Compare shows `term-quality` (the table's metric column); Service levels shows `term-distance-band` in its intro. FAIL (no `MetricLabel`).

- [ ] **Step 4: Implement.**
  1. Extend `TERMS` (`ResultCard.tsx:11`), one line each, plain words, no jargon, same register as the existing five:
     ```ts
     "Warehouses opened (P)": "P is how many sites the plan opens. You set it on Optimization Parameters.",
     "Weighted avg. distance": "The average distance between a customer and its serving site, counting each customer by its demand.",
     "Avg distance to customers": "The average distance between a customer and its serving site, counting each customer by its demand.",
     Quality: "Whether the solver proved this plan is the best possible, or stopped early with a close one.",
     Runtime: "How long the solver ran.",
     "% of demand within high service": "The share of all demand served from a site inside the high-service distance.",
     "Distance band": "A range of distances from a site, such as 0 to 200 miles. Each bar is the share of demand served inside it.",
     ```
  2. `MetricLabel`:
     ```tsx
     export function MetricLabel({ label }: { label: string }) {
       return TERMS[label] ? <Term term={label} /> : <>{label}</>;
     }
     ```
  3. `CostSummaryTab.tsx` `summaryColumns` metric cell (`:138`): `cell: r => <MetricLabel label={r.label} />` (`value` stays `r.label`, so sort/search/CSV are untouched). `CompareTab.tsx` `compareColumns` metric cell (`:56`): `cell: r => (typeof r.label === "string" ? <MetricLabel label={r.label} /> : r.label)`. `ServiceStatsTab.tsx:352`: `Percent of demand served within the selected <Term term="Distance band">distance bands</Term>` (the sentence's text content is unchanged, so existing text assertions hold).
  4. A `Term` button inside a `<td>` that is not a header is valid; a `Term` inside a `<th>`/sort button is not (D9): do not add one there.
  PASS; run the three tab test files and `termsDrift`-style guards in full.

- [ ] **Step 5: Real-browser check** (`describe("MPF-4")`): a solved `p-median-us` scenario: Summary, Service levels and Compare each expose a focusable term whose tooltip text appears on keyboard focus (`page.keyboard.press("Tab")` until focused, expect `role=tooltip` text). Compare picker: a stale second scenario shows "(inputs changed, run again)".

- [ ] **Step 6: Sweep, gate**, changelog `### MPF-4`, commit `[MPF-4] Compare picker explains ineligible scenarios, term tooltips on Summary, Service levels and Compare`.

---

### Task MPF-5: WatBot starters per view (F18)

**Role:** frontend-engineer.

**Files:**
- Create: `artifacts/studio/src/lib/watbotStarters.ts`
- Modify: `components/workspace/watbot/{WatBotStarters,WatBotPanel}.tsx`
- Test: create `src/__tests__/watbotStarters.test.ts`; modify `src/__tests__/WatBotPanel.test.tsx`; e2e: `e2e/watbot.spec.ts` if it reads starter order (`rg -n "starter|For this view" artifacts/studio/e2e`: 0 hits at plan time) and the `mpf-p2-fixes.spec.ts` block

**Interfaces (Produces):**
```ts
// lib/watbotStarters.ts
export interface StarterQ { id: string; text: string; tab?: string | null }
export type StarterBadge = "this-view" | "other-view" | null;
export interface OrderedStarter { id: string; text: string; badge: StarterBadge }
/** viewLabel is the open view's sidebar label ("Distances"); used only for the generic fallback starter. */
export function orderStarters(questions: StarterQ[], activeTab: string | null, viewLabel: string | null): OrderedStarter[];
```
`WatBotStarters` gains `viewLabel: string | null`; `WatBotPanel` passes `props.view?.label ?? null`.

- [ ] **Step 1: Failing test** `watbotStarters.test.ts`. The tab ids are the 23 `WORKSPACE_TAB_IDS` (`lib/dataset-schema/src/index.ts:227`; studio does not depend on that package, so the test carries a literal copy, and the api-server drift test `watbotTutorManifest.test.ts:41` already pins the real list):
```ts
import { describe, it, expect } from "vitest";
import { orderStarters } from "@/lib/watbotStarters";

const TAB_IDS = ["input-map","products","plants","warehouses","customers","demand","distances","optimization-parameters","mines","stations","refineries","capability-matrix","output-map","cost-summary","open-warehouses","customer-assignments","flows","service-stats","plantProducts","transportCosts","deliveryCosts","laneCosts","compare"];
// p-median-us's real shape: three questions, two tagged.
const QS = [
  { id: "q1", text: "What is P?", tab: "optimization-parameters" },
  { id: "q2", text: "Why these sites?", tab: "output-map" },
  { id: "q3", text: "What is a facility-location model?", tab: null },
];

describe("orderStarters (MPF-5, F18)", () => {
  it.each(TAB_IDS)("every view leads with a 'this view' starter: %s", tab => {
    const out = orderStarters(QS, tab, "Some view");
    expect(out[0].badge).toBe("this-view");
  });
  it("a matching tagged question leads and no generic one is added", () => {
    const out = orderStarters(QS, "output-map", "Result map");
    expect(out.map(o => o.id)).toEqual(["q2", "q3", "q1"]);
    expect(out[0].badge).toBe("this-view");
  });
  it("questions tagged for ANOTHER view are demoted below untagged ones and badged", () => {
    const out = orderStarters(QS, "distances", "Distances");
    expect(out.map(o => o.badge)).toEqual(["this-view", null, "other-view", "other-view"]);
    expect(out[0].text).toBe("Explain what Distances shows and how I should read it.");
    expect(out[1].id).toBe("q3");
  });
  it("no active view: chapter order, no badges, no generic question", () => {
    expect(orderStarters(QS, null, null).map(o => o.id)).toEqual(["q1", "q2", "q3"]);
    expect(orderStarters(QS, null, null).every(o => o.badge === null)).toBe(true);
  });
  it("at most two matching starters lead", () => {
    const many = [1, 2, 3].map(i => ({ id: `m${i}`, text: `t${i}`, tab: "flows" }));
    expect(orderStarters(many, "flows", "Flows").filter(o => o.badge === "this-view")).toHaveLength(2);
  });
});
```
Run: FAIL (module missing).

- [ ] **Step 2: Implement:**
```ts
export function orderStarters(questions: StarterQ[], activeTab: string | null, viewLabel: string | null): OrderedStarter[] {
  if (!activeTab) return questions.map(q => ({ id: q.id, text: q.text, badge: null }));
  const here = questions.filter(q => q.tab === activeTab).slice(0, 2);
  const rest = questions.filter(q => !here.includes(q));
  const untagged = rest.filter(q => !q.tab);
  const elsewhere = rest.filter(q => q.tab);
  const lead: OrderedStarter[] = here.length
    ? here.map(q => ({ id: q.id, text: q.text, badge: "this-view" as const }))
    : [{ id: `view:${activeTab}`, text: `Explain what ${viewLabel ?? "this view"} shows and how I should read it.`, badge: "this-view" as const }];
  return [
    ...lead,
    ...untagged.map(q => ({ id: q.id, text: q.text, badge: null })),
    ...elsewhere.map(q => ({ id: q.id, text: q.text, badge: "other-view" as const })),
  ];
}
```
PASS. Then `WatBotStarters.tsx`: call `orderStarters(tutor.fixedQuestions, activeTab, viewLabel)`; keep the `Q{i+1}` numbering and the existing `For this view` pill (`this-view`); add the quiet pill `For another view` for `other-view`; keep the `if (!tutor.fixedQuestions.length) return null`. `WatBotPanel.tsx:74` passes `viewLabel={props.view?.label ?? null}`.

- [ ] **Step 3: Panel test** in `WatBotPanel.test.tsx` (same render helper): on a `distances` view the first starter button has "For this view" and the generic text; clicking it calls `onAsk` with that text and `{ tab: "distances", includeContext: … }`; on `output-map` an `optimization-parameters`-tagged question shows "For another view". Run the file: PASS.

- [ ] **Step 4: Real-browser check** (`describe("MPF-5")`): open WatBot (do not send), on Distances then Result map then Optimization Parameters the first starter carries "For this view". Do not send messages (cap and cost).

- [ ] **Step 5: Gate**, changelog `### MPF-5` (and the open product decision on question wording, below), commit `[MPF-5] every view leads its WatBot starters, other-view starters demoted`.

---

### Task MPF-6: Table shell: scroll cue and row-aware names (F20, N1)

**Role:** frontend-engineer. O10 binds: this changes `DataTable`, so every table in every model gets it.

**Files:**
- Modify: `components/data-table/{DataTable.tsx,types.ts}`, `components/workspace/tabs/{Distances,JadeDistances,LegDistances,LaneCosts,DeliveryCosts}Tab.tsx`
- Test: create `src/__tests__/DataTable.scrollCue.test.tsx`; modify `src/__tests__/{DataTable,DataTable.standard,DistancesTab.dataTable,JadeDistancesTab.dataTable,LegDistancesTab.dataTable,LaneCostsTab.dataTable,DeliveryCostsTab.dataTable}.test.tsx`; e2e: `e2e/mpf-p2-fixes.spec.ts` block, `e2e/input-tables-qa.spec.ts` and `e2e/bundle5-homepage-distances.spec.ts` if they locate override inputs by label (`rg -n "getByLabel|aria-label" artifacts/studio/e2e | rg -i "distance|override"`)

**Interfaces (Produces):**
```ts
// types.ts — DataTableProps<T> gains:
/** Names a row in each cell's accessible name ("<column> for <rowLabel>"). Defaults to the first column's value. Needed when the first column is not unique (pair tables: many rows share one From). */
rowLabel?: (row: T) => string;
```

- [ ] **Step 1: Failing tests.**
  - `DataTable.scrollCue.test.tsx`: render a `DataTable` with five columns; define `scrollWidth: 800`, `clientWidth: 400`, `scrollLeft: 0` on the element with `data-testid="data-table-scroll"` (use the table's existing `testIds.scroll` or add the default id `data-table-scroll`; `DataTable.tsx:337` has `testIds.scroll`) via `Object.defineProperty`, then `fireEvent.scroll`/`act` to trigger measure. Assert: `data-scroll-more="right"` is on the wrapper, the edge shadow `data-testid="data-table-scroll-cue"` exists, the scroll body has `role="region"`, `tabIndex=0` and an `aria-label` containing "scrolls sideways". After setting `scrollLeft = 400` and scrolling: no cue, `data-scroll-more="none"`. With `scrollWidth === clientWidth`: no cue, no `role="region"`, no `tabindex` (a non-overflowing table adds no tab stop).
  - `DataTable.test.tsx`: with `rowLabel`, an editable cell's `useCellLabel()` reads "Override for Allentown, PA to Dallas, TX"; without it, the first column's value (unchanged).
  - `DistancesTab.dataTable.test.tsx`: every override input in a 3-row fixture has a non-empty accessible name AND the three names are distinct (`getAllByRole("textbox")` mapped to `accessibleName`; `new Set(names).size === names.length`). Same distinctness test for `JadeDistancesTab`, `LegDistancesTab`, `LaneCostsTab`, `DeliveryCostsTab`.
  Run: FAIL (no cue; Distances override inputs unnamed — `DistanceOverrideCell` at `DistancesTab.tsx:127` never reads `useCellLabel`).

- [ ] **Step 2: Implement `DataTable`.**
  1. Context string (`:259`): `` `${header} for ${rowLabel ? rowLabel(row) : String(cols[0]?.value(row) ?? "")}` `` (`rowLabel` is destructured from props).
  2. Scroll cue, a small hook local to `DataTable.tsx`:
     ```tsx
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
         return () => { el.removeEventListener("scroll", measure); ro?.disconnect(); window.removeEventListener("resize", measure); };
         // eslint-disable-next-line react-hooks/exhaustive-deps
       }, deps);
       return state;
     }
     ```
     At the scroll body (`:337`): wrap it in `<div className="relative flex min-h-0 flex-1 flex-col" data-scroll-more={state.more}>`; give the scroll div the ref and, only while `state.overflow`, `role="region" tabIndex={0} aria-label="Table, scrolls sideways"`; render `{(state.more === "right" || state.more === "both") && <div data-testid="data-table-scroll-cue" aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background to-transparent" />}` and the mirror for the left edge. Deps for the hook: `[columns.length, rows.length, shown]` (re-measure when columns or rows change).
  3. `rowLabel` on the five pair tabs (they already hold `resolvedLocation(id)?.city` helpers; mirror the existing `search` prop at `DistancesTab.tsx:610`): `rowLabel={r => `${nameOf(r.fromId)} to ${nameOf(r.toId)}`}` where `nameOf = id => { const l = resolvedLocation(id); return l?.city ? `${l.city}, ${l.state}` : resolvedDisplayId(id); }`.
  4. `DistanceOverrideCell` (`DistancesTab.tsx:127`) and `JadeDistanceOverrideCell` (`JadeDistancesTab.tsx:164`): `const label = useCellLabel();` and `aria-label={label}` on their `<Input>` (the pattern at `entityCells.tsx:216`).
  PASS.

- [ ] **Step 3: Real-browser check** (`describe("MPF-6")`): `/super-model`, Plant capability tab at 1024×768: `[data-scroll-more="right"]` exists and the scroll body is focusable; after `scrollLeft = scrollWidth` the cue is gone and the fifth column header is fully inside the viewport. `/chapter-3` Distances: 100 override inputs, `new Set(accessible names).size === 100`.

- [ ] **Step 4: Sweep** `rg -n "scrollClassName|data-testid=\"data-table|getByLabel" artifacts/studio/src artifacts/studio/e2e` and fix hits; guard `tableStandard.test.ts` stays green untouched. Gate, changelog `### MPF-6`, commit `[MPF-6] DataTable scroll cue and row-aware cell names; named override inputs`.

---

### Task MPF-7: Add-override forms (F17)

**Role:** frontend-engineer. O18 binds. Depends on MPF-6 (`DataTable` is touched again, in a different region).

**Files:**
- Create: `components/data-table/EntityPicker.tsx`
- Modify: `components/data-table/{DataTable,types}.tsx`, `components/workspace/tabs/{Distances,JadeDistances,LegDistances,LaneCosts,DeliveryCosts}Tab.tsx`, `components/workspace/super/SuperAddRowDialog.tsx` (owned: native `<select>`s at `:49` become `EntityPicker`), `components/workspace/super/superAddForms.ts` (label helper, if needed), `src/__tests__/SuperAddRowDialog.test.tsx` (modify)
- Test: create `src/__tests__/EntityPicker.test.tsx`; modify the five `*Tab.dataTable.test.tsx` files and `DataTable.test.tsx`; e2e: every spec using the five forms' `input-new-<distance|lanecost|legdistance|deliverycost|jadedistance>-<from|to>` testids (`rg -lE "input-new-(distance|lanecost|legdistance|deliverycost|jadedistance)-(from|to)" artifacts/studio/e2e`, run at task time) plus the `mpf-p2-fixes.spec.ts` block

**Interfaces (Produces):**
```ts
// EntityPicker.tsx — a searchable combobox over ui/popover + ui/command (both exist; cmdk ^1.1.1 is a dependency)
export interface PickerOption { id: string; primary: string; secondary?: string }   // primary "Allentown, PA"; secondary the quiet id line, e.g. "WH-PA-ALL-01"
export function EntityPicker(props: {
  value: string;                       // canonical id, "" when unset
  onChange: (id: string) => void;
  options: PickerOption[];
  placeholder: string;                 // "Choose warehouse"
  ariaLabel: string;                   // "From (warehouse)"
  disabled?: boolean;
  testId: string;                      // goes on the trigger button
  invalid?: boolean;                   // aria-invalid on the trigger (Super's per-field errors)
  describedBy?: string;                // aria-describedby on the trigger
}): JSX.Element;
// DataTableProps<T> gains:
/** Rendered directly under the toolbar row, above the table: the inline add form. */
belowToolbar?: ReactNode;
```

- [ ] **Step 1: Failing picker test** `EntityPicker.test.tsx`:
```tsx
it("shows city names with the id as the quiet second line, filters by either, and returns the canonical id", async () => {
  const onChange = vi.fn();
  render(<EntityPicker value="" onChange={onChange} placeholder="Choose warehouse" ariaLabel="From (warehouse)" testId="pick-from"
    options={[{ id: "WH1", primary: "Allentown, PA", secondary: "WH-PA-ALL-01" }, { id: "WH2", primary: "Dallas, TX", secondary: "WH-TX-DAL-01" }]} />);
  await userEvent.click(screen.getByTestId("pick-from"));
  expect(screen.getByText("Allentown, PA")).toBeInTheDocument();
  expect(screen.getByText("WH-PA-ALL-01")).toHaveClass("font-mono");
  await userEvent.type(screen.getByPlaceholderText("Search"), "dal");
  expect(screen.queryByText("Allentown, PA")).toBeNull();
  await userEvent.type(screen.getByPlaceholderText("Search"), "{Escape}");   // closes without choosing
  await userEvent.click(screen.getByTestId("pick-from"));
  await userEvent.click(screen.getByText("Dallas, TX"));
  expect(onChange).toHaveBeenCalledWith("WH2");
});
it("the trigger shows the chosen city, is a labelled combobox, and a typed id never reaches onChange", () => { /* value="WH2": trigger text "Dallas, TX", role=combobox, accessible name "From (warehouse)" */ });
```
FAIL (module missing). (cmdk filters on item `value`; give each `CommandItem` `value={`${primary} ${secondary ?? ""} ${id}`}` so both city and id match.)

- [ ] **Step 2: Implement `EntityPicker`** on `Popover`/`PopoverTrigger asChild`/`PopoverContent` and `Command`/`CommandInput`/`CommandList`/`CommandEmpty`/`CommandItem` from `@/components/ui/{popover,command}` (read both files first for their exported names). Trigger: a `Button variant="outline"` with `role="combobox"`, `aria-expanded`, `aria-label={ariaLabel}`, `data-testid={testId}`, `className="h-7 w-48 justify-between text-xs"`, content = chosen option's `primary` (+ quiet `secondary`) or the placeholder. Items render `primary` then `<span className="font-mono text-xs text-muted-foreground">{secondary}</span>` (the table standard's quiet id line). Empty state "No match". Up to 398 options: `CommandList` scrolls (`max-h-60`); no virtualisation (YAGNI; `cmdk` filters in memory). PASS.

- [ ] **Step 3: Failing form tests + `belowToolbar` slot.**
  - `DataTable.test.tsx`: `belowToolbar` renders between the toolbar (`testIds.toolbar`) and the table, in DOM order (`compareDocumentPosition`).
  - In each of the five `*Tab.dataTable.test.tsx`: clicking `button-add-*-row` renders the form `add-*-row-form` **immediately after the toolbar** (the form's parent is the DataTable root, and it follows the toolbar node), contains no `<input>` with `placeholder` "From ID…"/"To ID…", contains two `combobox` elements, and choosing two options then a distance then "Add" calls `onChange` with the canonical ids (assert on the payload, not the label). Duplicate pair still shows the existing error text. FAIL today (typed `Input`s; form rendered after the table, `DistancesTab.tsx:641`).
  - Options come from each tab's existing id sets and resolvers: Distances `warehouseIdSet`/`customerIdSet` with `resolvedLocation`/`resolvedDisplayId` (`DistancesTab.tsx:180-190`); the other four use their `mineIdSet`/`stationIdSet`/`plantIds`/… equivalents. The helper to build options is one shared function in `EntityPicker.tsx`: `export function pickerOptions(ids: Iterable<string>, loc: (id: string) => { city?: string; state?: string } | undefined, display: (id: string) => string): PickerOption[]` (primary `City, ST` falling back to the display id; secondary the display id when a city exists), unit-tested in `EntityPicker.test.tsx`.

- [ ] **Step 4: Implement the five forms.** In each tab, keep `addingRow`, `newFrom`, `newTo`, the draft hook, `handleAddRow` and `cancelAddRow` exactly as they are; change only the JSX of `addRowUi`: replace the two `<Input>` From/To with `<EntityPicker … testId="input-new-<x>-from"/>` and `"-to"` (keeping the testids so existing specs find the controls; their `.fill()` use is rewritten in Step 6), `onChange={setNewFrom}`/`setNewTo`, and `placeholder`/`ariaLabel` from the old placeholders ("Choose warehouse", "Choose customer"; Lane: mine/station; Leg: "mine or refinery"/"refinery or customer"; Jade keeps its leg `<select>` first and filters the pickers to the chosen leg's endpoint kinds, which its current typed-id validation already encodes; read `JadeDistancesTab.tsx:601-668` and `handleAddRow`). `handleAddRow`'s existing required/duplicate/positive checks stay: they are the contract. Move `{addRowUi}` (and its `addError` line) out of the bottom of the component (`:641-648`) into `belowToolbar={<>{addRowUi}{addError && …}</>}` on the `DataTable`. Delete the now-unused `Input` imports only if unused.

- [ ] **Step 5: Super's add-row flow (in scope, O10/O18).** `SuperAddRowDialog.tsx` is an owned file of this task. Today `SuperTableTab.tsx:108` opens it as a `Dialog` (`data-testid="super-add-dialog"`) from the toolbar's "Add …" button (MPR-10b), and its id fields (`plantId`, `productId`, `customerId`, `fromId`, `toId`, from `superAddOptions`, `superAddForms.ts:49`) are native `<select>`s of bare ids (`SuperAddRowDialog.tsx:49-52`). Native selects have no search (up to 500 customers) and show only ids.
  - **Placement decision: keep the dialog; do not make it inline.** The five other forms are one fixed row of three fields. Super's add flow is one generic component over seven tables with up to ten fields each (a plant row has id, name, city, state, lat, lng and more) in a two-column grid with per-field validation errors and a form-level error (`:41-65`); an inline strip under the toolbar would need a multi-row layout and would push the table down by a screen on every Super tab. The dialog already opens from the toolbar button, centred, not far below it, so F17's "opens far below" defect does not exist for it. This is a deliberate exception and is listed under Open product decisions (item 5). What changes is the picker, not the placement.
  - **Failing-first test** in `SuperAddRowDialog.test.tsx` (extend its existing `base` network fixture so plants/warehouses/customers carry `city`/`state`):
    ```tsx
    it("F17: id fields are searchable pickers showing city names with the id as the quiet second line", async () => {
      render(<SuperAddRowDialog table="distanceOverrides" network={base} onAdd={onAdd} onCancel={vi.fn()} />);
      expect(document.querySelector("select#super-add-fromId")).toBeNull();               // no native select
      const from = screen.getByRole("combobox", { name: /From/ });
      await userEvent.click(from);
      expect(screen.getByText(/Allentown, PA/)).toBeInTheDocument();                       // city line
      expect(screen.getByText("WH1")).toHaveClass("font-mono");                            // quiet id line
      await userEvent.type(screen.getByPlaceholderText("Search"), "allen");
      await userEvent.click(screen.getByText(/Allentown, PA/));
      expect(from).toHaveTextContent("Allentown, PA");
      // To depends on From (superAddOptions): the To picker offers only what the server accepts
      await userEvent.click(screen.getByRole("combobox", { name: /To/ }));
      expect(screen.queryByText("WH1")).toBeNull();
    });
    it("F17: the picker's label is the field label and the submitted row carries the canonical id", async () => { /* choose From and To, type the distance, click super-add-confirm: onAdd called with { fromId: "WH1", toId: "C1", distance: 100 } (ids, never city text) */ });
    it("the required-field and duplicate-pair errors still render under their picker (aria-describedby intact)", () => { /* touch From without choosing: super-add-fromId-error is present and the trigger has aria-invalid */ });
    ```
    FAIL today (native `<select>` found). Keep the existing five tests green (rewrite their `userEvent.selectOptions(...)` calls into picker interactions; the status field `kind: "status"` stays a native select, it is a closed 3-value enum, not an entity).
  - **Implement.** In `SuperAddRowDialog.tsx` replace the `opts ? <select>` branch for `f.spec.kind === "select"` with `<EntityPicker value={values[f.key] ?? ""} onChange={v => set(f.key, v)} options={pickerOptions(opts, loc, display)} placeholder="Select…" ariaLabel={f.label} testId={id} disabled={false} />`, where `loc(id)` finds the row in `network.plants|warehouses|customers` by id and returns `{ city, state }` and `display` is `id` (Super ids are already the display ids, `nextFreeId`); `products` and `status` keep a plain list/select (products have names, not cities: give them `primary: name`, `secondary: id` if a `name` exists, else the id). Thread `aria-invalid` and `aria-describedby` through `EntityPicker` (add `invalid?: boolean; describedBy?: string` props to it in this task and cover them in `EntityPicker.test.tsx`). The `Popover` renders in a portal: confirm in the real browser that it stacks above `DialogContent` (`ui/popover` vs `ui/dialog` z-index) and fix with a `z-[100]` on the picker's `PopoverContent` if not. Keep the `fromId` to `toId` reset at `:27`.
  - **Real-browser assertion** in `mpf-p2-fixes.spec.ts` `describe("MPF-7")`: `/super-model`, Distances tab, open "Add distance override": `super-add-dialog` is visible, contains no `select#super-add-fromId`, the From combobox lists a city name with its id below, typing a city narrows the list, choosing From then To then a distance then Add puts a row in the table whose saved ids are the canonical ids (read back via the session API), and the pickers are usable by keyboard only (Enter on the trigger, type, ArrowDown, Enter).
  - `DeliveryCostsTab` has a "Base multiplier" input (`:340`) that is not an override form: leave it.

- [ ] **Step 6: Sweep and e2e.** `rg -n "input-new-.*(fill|type)" artifacts/studio/e2e` and rewrite each `.fill("WH1")` into a picker interaction (a helper in `e2e/helpers/entityPicker.ts`: `pickEntity(page, testId, search)` clicks the trigger, types in the search box, clicks the first match). Add `describe("MPF-7")` to `mpf-p2-fixes.spec.ts`: `/chapter-3` Distances: click `button-add-distance-row`; the form's bounding box top is within 80 px below the button's bottom (not below the table's last row); search "Dal" lists Dallas with its id as the second line; choose, enter a distance, Add: the new override appears and the server row (via the session API) holds the canonical ids. Repeat for the JADE (`/chapter-9`) Distances form and the Chapter 5 transport Lane costs form.

- [ ] **Step 7: Gate**, changelog `### MPF-7`, commit `[MPF-7] add-override forms (and Super's add-row dialog) use searchable named pickers; the five inline forms open under their button`.

---

### Task MPF-8: Real-browser QA and close-out gates

**Role:** qa-sdet (exempt from the simplicity skills). Reviewed by a separate `fable` reviewer agent.

- [ ] **Step 1: Prepare a quiet machine.** `uptime`; no leftover servers; vitest count 0 (the command in Per-task obligations); one set of local servers (api + studio) with `DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev"`, dev env with the dummy PostHog/Sentry values, per `artifacts/studio/e2e/CLAUDE.md`. **Never run two Playwright runs at once**; run every walk below as one run at a time.
- [ ] **Step 2: Real-browser walk** on the bundle tip, **all 8 models** (`p-median-us` `/chapter-3`, `max-coverage-us`, `transport-coal`, `p-median-brazil`, `delivery-teaching-us`, `two-echelon-gold-au`, `two-echelon-jade-us`, `super-model`) at 1440×900, 1024×768 and 768×1024, **light and dark**, covering where each component appears:
  1. **F7/F14:** unsolved scenario: every Results entry opens a `no-results-notice`; the scenario menu is visible without hover and reachable by Tab; the sidebar has a named navigation and lists.
  2. **F8/F10/F9:** run, Keep working: the strip reads "Solving… (started n s ago)", the chip reopens the overlay; step back to an earlier run: the strip says why; stop the API and run: one card, "Try again", no toast; restart and Try again succeeds.
  3. **F16:** header title whole at 1024 and 768 with the stepper showing; Save-this-run lives in the older-run banner.
  4. **F13/N2:** every model's Input Map: one marker tab stop, arrows rove, Escape leaves, Enter selects, Shift+F10 opens the action menu; Result map markers expose names (with a screen-reader-name check via `page.accessibility`/`getByRole("button", { name })`).
  5. **F15:** Result map legend collapsed by default at 1024/768 and open at 1440; covers no marker on first paint.
  6. **F11/F19:** Compare with stale, unsolved and infeasible scenarios; term tooltips on Summary, Service levels, Compare (keyboard focus shows them).
  7. **F18:** WatBot (do NOT send): first starter says "For this view" on every sidebar entry of every model.
  8. **F20/N1:** Super Plant capability at 1024: the cue shows and clears; Distances override inputs unique names (ch3 100 per page; JADE; Lane; Leg; Delivery cost).
  9. **F17:** every model that has an add-override form: it opens under its button, pickers search by city and by id, the saved row carries canonical ids; JADE leg `select` still constrains the pickers; on `/super-model` the Add dialog's id fields are searchable pickers (city name, quiet id) and the saved ids are canonical.
  Screenshots go to the session scratchpad, not the repo. File each defect with model, viewport, theme and steps.
- [ ] **Step 3: Sibling e2e sweep (root Gotcha).** `rg` every testid/string the bundle changed (`button-save-as-scenario`, `input-new-`, `scenario-chip-solving`, `run-optimizer-reason`, `compare-hint`, `map-legend`, `leaflet-marker`, `sidebar-output-`, `button-scenario-menu`, `solve-progress-adjust`) across `artifacts/studio/e2e/` and confirm each hit passes; rewrite any that still fail (the per-task obligation should have left none).
- [ ] **Step 4: Close-out gates**, in order, one at a time:
  1. `pnpm gate` (exit 3 means re-run serially with zero concurrent vitest; exit 1 is real). Read the vitest exit code and unhandled-error count from the output.
  2. `E2E_BASE_URL=http://localhost:<studio-port> pnpm e2e:gate` once, alone. Record passed/flaky/failed and host load; a first-attempt failure that passes on retry is a flake-registry entry, not a pass.
  3. `python3 artifacts/api-server/src/solver/tests/e2e_accuracy.py` (must pass unmodified; hard rule #2) and `python3 artifacts/api-server/src/solver/tests/e2e_journey.py <API_BASE_URL> <section>` for every section (`auth|dataset|pmedian|transport|delivery|brazil`).
- [ ] **Step 5: Impeccable re-critique** of `Workspace.tsx` on `/chapter-3` and `/super-model` (dual-agent). Expect P1 = 0 and P2 = 0 for the 14 findings, and a total above 26/40; record the measured scores. **Any unresolved P1 or P2 is a HARD BLOCKER** for finishing (P2), merge and push (P3): it is fixed in an `[MPF-8b]` commit on the bundle branch and the critique re-run, or the owner waives that specific finding explicitly, and each waiver is recorded in the changelog (`### MPF-8`, finding id, owner's words, date) in a commit on the bundle branch BEFORE the merge. There is no "listed as open" path and the lead must not infer a waiver.
- [ ] **Step 6:** changelog `### MPF-8` (gate numbers, host load, flake sightings). Commit `[MPF-8] QA sweep and close-out gates`.

---

### Process tasks (tracked; not optional). Seed these as `TaskCreate` entries at execution start.

- [ ] **P1. Bundle branch.** The lead creates `model-page-followup` from `mpf-plan` after the plan is approved (it carries this plan and the unpushed `mpr-retro` docs: `624bf12f [MPR-RETRO]`, `41c9dca4 [MPR-CLOSE] second-push deploy record`), asserts `git rev-parse --abbrev-ref HEAD` equals it, and creates each task worktree from the current bundle tip (`git worktree add --lock … -b mpf-N-work`). Set the upstream at the first stable checkpoint (branch discipline).
- [ ] **P2. Finishing.** After MPF-8, and only if the re-critique shows zero unresolved P1/P2 or every remaining one has an owner waiver recorded in the changelog (MPF-8 Step 5): invoke `superpowers:finishing-a-development-branch` (recommendation only), then **stop and ask the owner for merge approval** (Branch discipline step 3). Merge approval is not push approval.
- [ ] **P3. Merge, review, scan, push**, each step separately approved:
  1. Confirm local `main` is not stale vs `origin/main` (`git fetch`; `git merge-base --is-ancestor 84b5f1fb main`), then merge to local `main` (run `git checkout main` alone and read its output; never pipe a gating git command).
  1b. **Blocker check before the merge:** re-read the MPF-8 re-critique result and the changelog; any P1/P2 without a fix or a recorded waiver stops the pipeline here.
  2. Whole-branch review on the merged state (a `fable` reviewer). If it returns findings, **`git switch model-page-followup` before fixing** (Step 5a), commit there, re-merge.
  3. PRIV-1 scan: `git log origin/main..HEAD -p | grep -i -E '<pattern>'` and make the push conditional on it coming back empty. The range carries the `mpr-retro` docs: scan them too. Incident detail, emails, ids and security findings go to `nos-ops-private`, never to a public doc.
  4. `pnpm deploy:preflight -- <deployed-sha>..HEAD` (deployed SHA is `84b5f1fb`; re-read the live service, do not trust this plan) and put its checklist in the push request. Expected: no schema change, no migration, no new env var. If `lib/db/src/schema/**` appears in the diff, STOP (schema-push-before-deploy runbook).
  5. **A push deploys both services** (commit webhook fires; `nos-api` restart resets in-memory state such as WatBot's monthly-cap flag; the two services deploy in parallel). Ask for push approval saying exactly that, and list the undeployed code in `<live-sha>..HEAD` (this bundle plus the `mpr-retro` docs, which are docs only). Re-fetch `origin/main` immediately before pushing (another session may have pushed).
- [ ] **P4. Deploy record.** After the push, `list_deploys` for both services; verify `/`, `/chapter-3`, `/super-model`, `/api/healthz`, and that the served studio bundle contains `data-table-scroll-cue` and `scenario-chip-solving`. Append `### MPF deploy record` to the changelog on a branch and push it only with its own approval. No production login by the agent.
- [ ] **P5. Retro and cleanup.** Run `/harness-retro MPF` (a branch is not finished until it has run; a failure cause appearing twice drafts a gate and stops for approval). Remove the locked task worktrees and `mpf-N-work` branches only after read-only proof (`git cherry main <branch>`, clean status, exact-path validation, no live agent) and **explicit owner approval**; use `git worktree remove <exact-path>`, never `rm -rf`, never `git branch -D` without a second approval.

## Open product decisions (not settled by the spec; ask the owner before MPF-3, MPF-5, MPF-7; item 5 is a plan decision for the owner to confirm)

1. **F13, what "Enter opens the marker action menu" means in the current code.** Enter on a focused marker selects it and opens the *details card* (whose `Actions` group holds Edit/Move/Copy); the right-click *action menu* (`MapActionMenu`) opens on `contextmenu`, which a keyboard produces with Shift+F10 or the Menu key. MPF-3 preserves both and does not rewire Enter. If the owner meant Enter must open the right-click menu, that is a behaviour change to `bindEventHandlers` (`EntityMarkers.tsx`), not a roving-focus change: say so before MPF-3.
2. **F18, wording of the generic per-view starter.** D8 proposes "Explain what {view} shows and how I should read it." for views with no instructor-tagged question. It is student-facing WatBot copy in the instructor's voice. The alternative (author a view-tagged question per view per model in the manifests) changes WatBot's corpus and drift guards and needs instructor content; MPF-5 does not do it.
3. **F14, `role="tree"`.** The critique asked for a tree role. D4 gives the sidebar `nav` + named lists instead, because the structure is flat. If the owner wants a true ARIA tree, that is a larger keyboard-model change.
4. **F7, how a Results entry looks before the first run.** D3 keeps it muted-but-readable with a tooltip and opens `NoResultsNotice` on click. If the owner prefers it to look fully enabled, drop the muted class; the behaviour is unchanged.

5. **Super's add-row stays a dialog (MPF-7 Step 5).** Super's add flow is one generic component over seven tables with up to ten fields and per-field validation, so an inline strip would need a multi-row layout and push the table down; it already opens from the toolbar's "Add …" button, centred. Only its pickers change (searchable, city name plus quiet id). If the owner wants it inline like the other five, that is a layout rewrite of `SuperAddRowDialog` and should be a separate decision.

## Codex review (folded)

| ID | Finding | Resolution |
|---|---|---|
| CX1 (high) | Super's add-override flow (`SuperAddRowDialog.tsx`, native `<select>`s of bare ids) was not an owned file, although the design standards bind every model sharing the component (O10). | Super is in scope. `SuperAddRowDialog.tsx` (and its test) are listed owned files of MPF-7; Step 5 swaps its id selects for `EntityPicker` (city name, quiet id line, `aria-invalid`/`aria-describedby` kept), with a failing-first RTL test, a real-browser assertion on `/super-model` and a QA line. Placement: the dialog is kept, justified in Step 5 and listed as owner decision 5. |
| CX2 (medium) | Close-out let an unresolved P1/P2 from the re-critique be "listed as open". | MPF-8 Step 5, P2 and P3 (new step 1b) make any unresolved P1/P2 a hard blocker for finishing, merge and push unless the owner waives each one explicitly, recorded in the changelog before the merge. The escape is removed. |

## Self-review

**Spec coverage.** F7 → MPF-2; F8, F9, F10 → MPF-1; F11, F19 → MPF-4; F13 and the Result-map marker names → MPF-3; F14 and F16 → MPF-2; F15 → MPF-3; F17 → MPF-7; F18 → MPF-5; F20 and N1 → MPF-6; QA, gates, merge, review, PRIV scan, push approval (deploys both services), deploy record, `/harness-retro MPF`, cleanup → MPF-8 and P1–P5. All 14 findings have a failing-first test (unit and real-browser) and an e2e sweep. No P3 is in scope except the marker names O17 requires.

**Placeholder scan.** Three test bodies in MPF-1 Step 3 and two in MPF-3 Step 2 are written as "copy the neighbouring test at file:line" because they are a few lines of existing fixture; each names the exact source lines and the assertion to add. Everything else carries code or an exact command. No TBD.

**Type consistency.** `runDisabledReason`/`RunReasonKind`/`RunStatusStrip` (MPF-1) are used only in MPF-1. `OlderRunBanner.onSaveAsScenario` (MPF-2) is consumed in MPF-2 only. `nextMarkerIndex`/`Arrow`/`RovingMarkerFocus`/`markerName` (MPF-3) match across the test, the component and `NetworkMap`. `compareEligibility` and `MetricLabel` (MPF-4) match the tests. `orderStarters`/`OrderedStarter` (MPF-5) match. `rowLabel` (MPF-6) is consumed by the five tabs in MPF-6 and not redefined in MPF-7; `belowToolbar`, `EntityPicker`, `PickerOption`, `pickerOptions` (MPF-7) match their tests. Shared e2e file `e2e/mpf-p2-fixes.spec.ts` is created in MPF-1 and appended to by MPF-2…7 (sequential, so no merge conflict).

**Risks.** (1) MPF-3 is the one task where real-browser behaviour can differ from jsdom: Leaflet's own `keyboard` handler and `Marker` focus order are exercised only in Playwright (Step 7); do not accept the task on jsdom alone. (2) MPF-2 changes a 30-spec testid family's enabled state; Playwright treats `aria-disabled` as disabled, which is verified in Step 4 rather than assumed. (3) MPF-7 touches five forms that each have an e2e spec using `.fill()` on the old inputs; those rewrites are in-task. (4) The e2e gate is load-sensitive: the MPR-11 gate never produced an exit line on a machine at load above 100; MPF-8 Step 1 is a precondition, not a courtesy.

## Owner decisions on the open questions (Lavish review, 2026-12-26) — binding

Plan APPROVED for execution on 2026-12-26 (Codex adversarial review already folded above).

- **D-1 (F13):** keep Enter = details card (actions inside); the right-click action menu stays on Shift+F10 / the Menu key. No change to `bindEventHandlers`.
- **D-2 (F18):** generic per-view starter wording approved: "Explain what {view} shows and how I should read it." **Owner addition:** frame a response structure for the model to follow. The question sent to WatBot (studio-side only, no API change) appends a short structure request, e.g. "Answer in three short parts: what this view shows, how to read it, and one thing to try next." Keep it to the starter text the student sees in the chat; do not change the server prompt or the WatBot corpus. MPF-5 adds a unit test pinning the appended structure for every generated starter.
- **D-3 (F14):** `nav` + labelled lists (no ARIA tree).
- **D-4 (F7):** Results entries before the first run are muted-but-readable with a tooltip; clicking opens "No results yet".
- **D-5 (F17):** Super keeps the centred add-row dialog; only its pickers change to `EntityPicker`.

### D-2 clarified by the owner (2026-12-26) — supersedes the D-2 "owner addition" bullet above

- **What:** when a student clicks a **generic per-view starter** ("Explain what {view} shows and how I should read it."), WatBot's *answer* follows a fixed **3-part structure**: (1) what this view shows, (2) how to read it, (3) one thing to try next. Short headings; citations behave exactly as today.
- **Mechanism: hidden server instruction.** The student sees only their question. The studio marks the request as a generic view starter (a new optional field on the ask request context, e.g. `starter: "view-generic"`); the WatBot API appends the structure instruction to its system prompt for that request only. No visible appended text.
- **Scope:** generic view starters only. Authored manifest starters and free-typed questions answer as today. The Result map is excluded because it already has authored, tab-tagged starters (so it never gets a generic starter).
- **Consequences for the plan:**
  - MPF-5 becomes a **cross-layer task, one commit** (CLAUDE.md "a change crossing a layer boundary is ONE commit"): `lib/api-spec/openapi.yaml` (optional field on the ask request context, documented), Orval regen (generated code never hand-edited), the server-owned schema/route in `artifacts/api-server/src/routes/watbot.ts` (+ wherever the system prompt is built), and the studio starter click path. Role: backend-engineer (owns the API side) — may edit the studio side in the same commit.
  - Tests: server unit test that a `view-generic` request's system prompt contains the 3-part instruction and a normal request's does not; contract test that the field is optional and old clients still validate; WatBot drift guards (`watbotRoutes.test.ts` enum/schema guards, `watbotTutorManifest.test.ts`) stay green; studio RTL that clicking a generic starter sends the marker and an authored starter does not. No live LLM calls in tests.
  - **Deploy:** this bundle now changes `nos-api` too (WatBot route + contract). The push deploys both services; the API restart resets WatBot's in-memory monthly-cap flag. Update "What ships" accordingly.

## Owner decisions after the whole-branch review (2026-12-27) — binding (MPF-10)

- **D-2 map exclusion:** `orderStarters` never generates the generic starter on the Result map (`output-map`), regardless of authored starters. Only p-median-us and p-median-brazil author map starters; the other 6 models show only their untagged chapter starters there.
- **D-2 cache-safe placement:** the structure instruction goes in the uncached final user turn (like `NO_CONTEXT`), not a `system` block, so the cached prefix is identical for generic and plain asks.
- **D-2 format:** three short plain-prose paragraphs starting "What it shows:", "How to read it:", "Try next:"; no markdown, no headings.
- **D-4 a11y:** pre-run Results entries are not `aria-disabled`; reason via `title` + `aria-describedby`.
