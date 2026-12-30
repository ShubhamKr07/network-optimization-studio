# Map Quick Fixes (MQF) — short plan

**Bundle branch:** `map-quick-fixes` (off `main` fcf2e588). Agent-team dispatch per `AGENTS.md`: pre-created locked worktrees, no `isolation`, first command `cd` + branch check.
**Owner decisions (2026-12-30):** Q-1 export = Objective box as on screen; Q-2 Super summary adds volume per product + per-warehouse product mix; Q-3 Super service levels become exclusive bands; Q-4 stale = red Objective box + info tooltip, amber banner removed; Q-5 gap = drop the empty status row only; Q-6 short plan, straight to execution.

Paths below are under `artifacts/studio/src/`.

## MQF-1 — output map & workspace chrome (frontend-engineer)

1. **Header gap (all models).** `components/workspace/RunStatusStrip.tsx:7` renders an always-present `min-h-7 border-b` spacer when there is no reason. Render nothing instead; keep the strip when it has a message. `main`'s `p-4` stays. Update tests/e2e referencing `run-status-strip-spacer`.
2. **WatBot overlaps copy/download.** `tabs/OutputMapTab.tsx:618-619`: launcher `absolute right-2 top-2` is 44px (`size-11`), copy cluster sits at `right-12` (overlap ~0.25rem). Move the cluster clear of the launcher with a visible gap; re-check the top-left stack's `maxWidth: calc(100% - 15rem)` still avoids both at 768–1440 px.
3. **Objective in the exported image.** `lib/copyMapToClipboard.ts` `toBlob(mapRef.current)` captures only the map div (`OutputMapTab.tsx:589`). Capture the map container so `ObjectiveBox` is included **exactly as on screen** (collapsed or expanded); exclude the layer bar (`output-map-toggles`), WatBot launcher and the copy/download cluster (html-to-image `filter`, keyed on a data attribute, not class names). Applies to both Copy and Download.
4. **Ch. 10 (`two-echelon-gold-au`) Objective box extra whitespace.** Reproduce in a real browser at 1440 and 1024; find the cause (candidates: `#solver-details` `hidden` vs Tailwind `flex` — `ResultCard.tsx:78-106`; wrapped `ml-auto` Ask chip; stack `gap-2`). Fix the root cause in the shared component so every model benefits; before/after screenshots in the report.
5. **Stale Objective box.** Thread `stale` (Workspace `hasAnyRun && !hasFreshSolvedRun`) to `OutputMapTab` → `ObjectiveBox`. When stale: light-red box (`border-destructive/50 bg-destructive/10`), lucide `Info` icon wrapped in the existing `Term`/Radix tooltip pattern (`ResultCard.tsx:42-55`), text: "Inputs changed after this solve, so these results are out of date. Run the optimizer again to update them." Accessible name on the icon button. **Remove `StaleOutputBanner`** (component, its `renderView` wrap at `Workspace.tsx:3594-3600`, tests, e2e references); Run Optimizer stays in the sidebar. History-browsing view must keep working.

Tests: RTL for 1, 3 (filter excludes the three controls, includes ObjectiveBox), 5 (stale → red + tooltip; fresh → normal; no banner). Grep `e2e/` for every changed testid/string and rewrite sibling specs.

## MQF-2 — Super model summary & service levels (frontend-engineer)

1. **Summary narrative** (`lib/resultNarrative.ts:137`). Match the other models' structure: `Open <named warehouses list>.` → cost/distance sentence (keep plant→warehouse and warehouse→customer averages) → **volume per product** (`Ships X units of <Product A>, Y of <Product B>…`, from `details.assignments[]` `productId`/`flow`, product names from inputs). Use the existing `list()`/`nameById` helpers.
2. **Selected-warehouse sentence** (`:125`): add that warehouse's **product mix** (products handled and units each).
3. **Service levels exclusive** (`super/SuperResultTabs.tsx:178-210`): replace the inline cumulative `distanceMi <= t` with the shared `computeExclusiveBandCoverage` over `SUPER_BANDS` (≤200, 200–400, 400–800, 800–1600, >1600 mi), flow-weighted, summing to 100%. Labels via `bandRangeLabel`; caption reworded to per-band. Update testids/tests/e2e.

Tests: narrative unit tests with ≥2 products and a populated fixture from a real Super result shape; exclusive bands sum to 100 (± rounding) and a boundary value (exactly 200) lands in ≤200.

## MQF-3 — real-browser QA (qa-sdet)

Local two-server run (`artifacts/studio/e2e/CLAUDE.md`). Every model's output map at 1440 and 1024: no header gap, no WatBot/copy overlap, exported PNG contains the Objective box and not the controls, Ch. 10 box tight, stale flow (edit an input → red box + tooltip, banner gone, re-run → normal), Super summary + service levels. Targeted e2e for touched specs with `E2E_BASE_URL`.

## Close-out (lead)

Gate (`pnpm gate`, `e2e_accuracy.py` 99/99 untouched) → finishing-a-development-branch → **stop for merge approval** → merge to local main → whole-branch review → PR + CI → **stop for PR-merge approval** (deploys both services; API restart resets WatBot cap flag) → changelog, `/harness-retro MQF`, cleanup on approval.
