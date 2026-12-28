# Later phase: MUX P3s + road distances (backlog stub)

**Status:** backlog. Owner decision 2026-12-28: bundle the open MUX P3s and the deferred MUX Push 2 into one later phase; the full end-to-end plan is written when the phase starts, against the code at that time.

## Scope

1. **Road distances (deferred MUX Push 2).** Design: `docs/superpowers/plans/2026-12-28-map-tables-ux.md`, "Cycle B: Push 2" (MUX-11 road cache table + fetch endpoint + schema, MUX-12 road UI and Super onto the shared cache, MUX-19 QA), spec `docs/superpowers/specs/2026-12-28-map-tables-ux-design.md` D-4, D-16, D-18 (OQ-2 unroutable-pair form), Codex CX-2 (DB-backed single-flight and rate limit). Owner prerequisites: manual schema push before the nos-api deploy, `ORS_API_KEY` on nos-api, empty solve queue at deploy.
2. **Open P3s from the MUX re-critique (30/40),** listed in `docs/CHANGELOG-implementation.md` `### MUX-18c`: A5–A8, A10–A16, plus the light Legend pill contrast (4.55:1) and F32 (loose initial map fit, accepted by the owner for now). Re-check each against the code first: MMO (map overlays) may already have changed some of them.

## Before planning

Re-read the two docs above, the changelog entries from `### MUX-1` onward, and check what MMO changed on the maps.
