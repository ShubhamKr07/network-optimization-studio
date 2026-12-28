# Map Overlays (MMO) Plan

**Goal:** fix Sentry issue `SCND_STUDIO-6` (marker focus crash) and re-lay the map overlays the owner asked for on 2026-12-28.

**Process (owner, 2026-12-28):** short plan, straight to execution. No Codex/Lavish round (UI-only: no API, contract or schema change). Agent-team dispatch, one task at a time, one locked worktree per task (`/Users/shubhamkr/nos-mmo-N`, branch `mmo-N-work`), accepted onto bundle branch `map-overlays`. Real-browser QA task and whole-branch review before merge. Merge, push and deploy each need their own owner approval.

## Global constraints

- Applies to every model sharing the maps (Input Map, Super input map, Output Map/NetworkMap), all 8 models, at 1440 and 768–1180 (no phone), light and dark.
- MUX floors stay green: 12 px minimum text and 24 px minimum targets (`densityFloor.test.ts`), Title Case buttons (D-11), the vocabulary guard, one roving marker tab stop per map (MPF O17).
- No overlay may cover another at 1440, 1024 or 768: layer toggles, objective bar, Legend pill, WatBot launcher, band bar, summary box, the copy/export cluster, Leaflet zoom and attribution.
- Failing-first tests for every task; sweep `e2e/` for changed testids and strings and rewrite sibling specs.

## Owner decisions (2026-12-28, binding)

| ID | Decision |
|---|---|
| M-1 | Layer toggles ("checkboxes") become one floating bar at the **top-left inside the map**, above every other overlay, on both the Input Map (incl. Super's) and the Result map. |
| M-2 | Result map: the objective and solver details move into their **own box at the top, directly under the layer toggles**. Collapsed: a bar showing the objective plus Plant→Warehouse and Warehouse→Customer average distances. Expanded: the remaining solver details open **horizontally** as a row of items, wrapping to the next line only when the row is full. A "not proven optimal" state is clearly indicated in the bar (collapsed and expanded). Open sites are **not** in this box (the summary covers them). |
| M-3 | Result map: the summary is its **own separate box, inside the map, below the distance band bar** (bottom of the map). Stays collapsible, 13 px. |
| M-4 | Distance band bar: remove its extra white space. |
| M-5 | WatBot launcher: a **solid dark-blue circle, about 44 px, white icon**, soft shadow; a dark-blue token with at least 4.5:1 contrast for the icon in light and dark mode. Placement unchanged (top-right inside the two maps). |
| M-6 | The open MUX P3s and the deferred MUX Push 2 (road distances) become one later phase: backlog stub `docs/superpowers/plans/2026-12-28-phase-later-p3-road.md`. Full plan written when that phase starts. |

## Tasks

### MMO-1 — Sentry SCND_STUDIO-6: marker focus crash
Cause (verified in `leaflet@1.9.4` `dist/leaflet-src.js`): `_addFocusListenersOnLayer` (:10987-10996) adds a `focus` listener that runs `this._tooltip._source = layer` with no null check; `unbindTooltip` (:10885-10892) never removes it. `NetworkMap.tsx:966` unmounts a selected customer's `<Tooltip>` (`!(isCustomerSelected && popupInfo)`) while its `<Marker>` stays, so the next focus (click, or arrow keys via `RovingMarkerFocus`) throws. Same pattern may exist on other markers.
Fix the root cause for every marker on every map (keep the tooltip bound and hide/close it instead of unmounting, or the minimal equivalent); add a guard only if a path remains. Test that fails today: select a customer on the Output Map, then focus that marker (click again and arrow-key roving) — no error, and the label behaves. Grep every `<Tooltip>` that mounts conditionally under a persistent `<Marker>`.

### MMO-2 — Floating layer toggles (M-1)
Input Map (`InputMapTab.tsx` "Layers:" strip, all model variants), Super input map, Output Map (`OutputMapTab.tsx` layer checkboxes). One floating bar top-left inside the map, highest overlay z-order, keyboard and screen-reader names kept, does not block map panning more than its own footprint. Leaflet zoom control moves if it collides.

### MMO-3 — Result map: objective bar, summary box, band bar (M-2, M-3, M-4)
`OutputMapTab.tsx`, `ResultCard.tsx`, `DistanceBandBar.tsx`, `NetworkMap.tsx`. Objective bar under the toggles (collapsed/expanded horizontal, wrap only when full, clear not-proven-optimal indicator, no open sites). Summary box separate, inside the map below the band bar, collapsible. Band bar tightened. Per-model metric rules from MUX-4 (D-1) still apply (single-leg models show one distance line).

### MMO-4 — WatBot launcher (M-5)
`WatBotLauncher.tsx` (+ glyph). Circle, ~44 px, solid dark blue, white icon, shadow, focus ring visible on dark blue, both themes.

### MMO-5 — QA, re-check and close-out
qa-sdet real-browser walk: 8 models × 1440/1024/768 × light/dark; checklist M-1..M-5 and no overlap between overlays; the MMO-1 repro (select a customer, click it again, arrow back onto it) with the console clean. Then `pnpm gate`, one `e2e:gate`, `e2e_accuracy.py`. Changelog `### MMO-5`.

### Process steps (tracked)
P1 finishing skill → owner merge approval → merge to local main → whole-branch review → fixes on a branch → PRIV-1 scan + `deploy:preflight` → owner push approval → push → `list_deploys` + smoke → Sentry check that `SCND_STUDIO-6` stops → deploy record + harness retro.
