# Road Distances (ROAD) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Execution in this repo** is agent-team dispatch per `AGENTS.md`.
> - **Bundle branch:** `road-distances` (worktree `/Users/shubhamkr/nos-road`, base `main` at `18054c07`). Every task commit lands on it by cherry-pick.
> - **Worktrees:** the lead pre-creates one locked worktree per task from the current bundle tip:
>   ```bash
>   git worktree add --lock /Users/shubhamkr/nos-road-N -b road-N-work <road-distances tip>
>   ```
>   The lead dispatches **without** `isolation` (root Gotcha: `isolation: "worktree"` is racy). The agent's FIRST Bash command is `cd /Users/shubhamkr/nos-road-N && git rev-parse --abbrev-ref HEAD`, which must print `road-N-work`, else STOP. Keep the base guard `git merge-base --is-ancestor <tip> HEAD`. The lead cherry-picks each task commit onto `road-distances` and re-gates.
> - **Roles:** ROAD-1, ROAD-2, ROAD-3 and ROAD-4 cross the contract boundary (OpenAPI/Orval, api-server and studio in one commit each) and use `backend-engineer` (Sonnet), who may edit the studio side of the same commit; ROAD-4 is studio-heavy and is dispatched to `frontend-engineer` (Sonnet) with the backend manifest edit named in its file list. ROAD-5 uses `qa-sdet` (Sonnet), reviewed by a separate `fable` reviewer agent. Every other task is reviewed by the lead on Opus plus `ponytail:ponytail-review`. No task needs `solver-engineer` (`solve.py` is not edited, root rule 6) or `devops-engineer` (the only `render.yaml` change is a comment, owned by ROAD-1 and reviewed by the lead).
> - **Never delegate to GLM** (root hard rule #10).
> - Tasks run in the listed order; every commit is green on its own.
> - If an agent stalls on the 600 s watchdog, inspect its worktree read-only (`git status --short`, `git log -1`) and resume it with `SendMessage`. Never re-dispatch.

**Goal:** a student can choose Road on the six distance models, fetch truck road distances once from hosted OpenRouteService into a server cache shared by all students, solve on them, and (Super too) use the same cache; a pair ORS cannot route blocks the solve and is entered in a small inline form.

**Architecture:** one new shared table `road_distance_cache` (immutable rows keyed by rounded coordinates) and one cooldown table; a DB-backed fetch endpoint `POST /scenarios/{id}/road-distances`; Road resolved server-side into the existing `ResolvedSolveInput` overlay at enqueue (the solve path only reads the cache); a Road precheck that reads the resolver's `missing`/`unroutable`; the studio gains a Road option, panel and unroutable form; Super's resolver reads the same cache, adopts legacy per-scenario data lazily, and its own endpoint is removed. Spec: `docs/superpowers/specs/2026-12-30-road-distances-design.md` (read it first; section numbers below refer to it).

**Tech stack:** Express + Drizzle (Postgres, `pg` pool, session advisory locks), Orval-generated client and Zod from `lib/api-spec/openapi.yaml`, React 18 + TanStack Query v5, vitest + RTL + supertest, Playwright. `solve.py` is not edited.

## Global Constraints

Owner decisions R-1..R-6 and the still-binding earlier decisions (spec §2) apply to every task. Verbatim rules:

- **R-1:** hosted ORS only; profile `driving-hgv`; no self-hosted engine, no offline precompute.
- **R-3:** base URL from env `ORS_BASE_URL`, default `https://api.openrouteservice.org`.
- **R-4:** the ORS path, the `Authorization` header and the 3,500-pair limit are UNVERIFIED until ROAD-V (post-deploy). Tests inject `fetch` (`setOrsFetchForTests`); no task calls the real service and none prints the key. The batch limit is the single constant `ORS_MAX_PAIRS`.
- **Root rule 1:** never hand-edit `lib/api-zod/src/generated/**` or `lib/api-client-react/src/generated/**`; change `lib/api-spec/openapi.yaml`, run `pnpm --filter @workspace/api-spec run codegen`, and commit spec plus regenerated output together.
- **Root rule 2:** `artifacts/api-server/src/solver/tests/e2e_accuracy.py` runs unmodified (99/99) in ROAD-1, ROAD-2, ROAD-3 and ROAD-5.
- **Root rule 5:** every scenario-scoped endpoint filters by the authenticated `user_id`; a non-owned scenario is 404, never 403.
- **Root rule 6:** `solve.py` is not edited; Road is data in the override channel.
- **MUX-9 overlay invariants (must stay true):** (i) `resolveOverlay` has exactly one caller, `services/solveInputResolver.ts`; (ii) the job hash, both result-cache keys, the stored `input_snapshot` (overlay stored IN FULL), `buildPayload`, the cache-hit path and recovery all consume the one `ResolvedSolveInput` and never recompute; (iii) a Textbook payload is byte-identical to before (golden test); (iv) `SOLVER_CONTRACT_IDENTITY` and `RECOVERY_CONTRACT_IDENTITY` are unchanged (this bundle edits none of `solve.py`, `cbc_termination.py`, `resultEnvelope.ts`, `solverProcessMessage.ts`); (v) saved non-estimated override rows win over the overlay.
- **Closed unions:** no new `RoadDistancesErrorCode` and no new precheck code (spec RS-3, §6.3). If a task finds it needs one, STOP: the change is the TS union, the OpenAPI enum and the regenerated client in ONE task, with the owner told first.
- **A change crossing a layer boundary is ONE commit** (root Gotcha): consumers move before producers, producers are removed last in the same commit.
- **`distanceMethod` is never added to a manifest `required[]`** (root Gotcha; absent means Textbook).
- **Test hygiene on the shared `nos_dev`:** a test must never run a destructive statement over rows it does not own. Cache rows are inserted and deleted by EXACT `pair_key` lists the test created (never `LIKE`, never a table-wide delete); the advisory-lock key is passed in by the test, never the production constant; cooldown rows use per-test user ids. Another session's dispatcher can claim a `queued` row: assert "either active status".
- **Write failures** go through `describeWriteError`/`describeRoadError`, never `err.message` (`rawErrorMessageSurface.test.ts`, `mutationErrorSurface.test.ts`). A new `.mutate()` has an `onError`.
- **Density floor:** new controls are at least 24 x 24 px and text at least 12 px. **Button casing:** Title Case ("Fetch Road Distances", "Send and Fetch"); everything else sentence case; table headers from `components/data-table/vocabulary.ts`.
- **Public repo:** no emails, IPs, production resource ids or secrets in any doc, test, fixture or commit message (verification SQL carries no ids).
- **Desktop and tablet only** (1440 and 768-1180 px; no phone).

**Per-task obligations (every task unless it says otherwise):**
- **Skills:** invoke `andrej-karpathy-skills:karpathy-guidelines` and `ponytail:ponytail` before writing code, and `ponytail:ponytail-review` before committing (root rule #12; qa-sdet exempt). Neither licenses cutting validation, security or accessibility.
- **Overkill check:** each task opens with a one-line check (root rule 11); the answers are in the table below.
- **Failing first:** every behaviour change starts with a test that is run and seen to FAIL for the stated reason, then the minimal code, then PASS. The task report quotes the failing line.
- **Sweep:** `rg` `artifacts/studio/src` and `artifacts/studio/e2e/` for every testid, string and prop the task removes, renames or re-types; fix every `src/` hit in the same commit and every e2e hit in the same task. No guard is loosened.
- **Changelog:** append `### ROAD-N: ...` to `docs/CHANGELOG-implementation.md` (bottom, most recent last) in the same commit. Measured numbers only; an unmeasured value is the literal `unknown`. Never write narrative into `CLAUDE.md` (rule #9).
- **Gate (per task), in this order:**
  1. Zero concurrent vitest, without a `&&` chain: `cnt=$(ps aux | grep "[v]itest" | grep -v "zsh -c" | wc -l | tr -d ' '); [ "$cnt" = "0" ] || echo "vitest busy: $cnt"`
  2. Machine quiet: `uptime` (load above ~10 measures the machine: wait); stop leftover dev servers you started (never `pkill`).
  3. `pnpm run typecheck`
  4. `pnpm --filter api-server test; echo "exit=$?"` (ROAD-1..3), `pnpm --filter studio test; echo "exit=$?"` (all tasks): check the exit code and the `Unhandled Errors` count, not only the pass count. `(cd artifacts/api-server/src/solver && python3 -m pytest tests/ -x)` for ROAD-1..3.
  5. `pnpm --filter studio run typecheck:e2e`
  6. The task's affected e2e specs, ONE Playwright run at a time, always with `E2E_BASE_URL=http://localhost:<studio-port>` (without it the run tests a remote deployment), two-server recipe in `artifacts/studio/e2e/CLAUDE.md`, `DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev"` inline.
  Check `docs/superpowers/flake-registry.md` before calling a failure a regression; re-run a failing file twice in isolation; record new sightings there.
- **Commit:** (1) `[ "$(git rev-parse --abbrev-ref HEAD)" != "main" ] || { echo "ON MAIN: commit refused"; exit 1; }`; (2) a static path list `P`, `git add -A -- ${=P}` and check `git diff --cached --name-only` equals `P`; (3) `git commit --only ${=P} -m "[ROAD-N] ..."` ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. One task = one commit (rule #4).

## Overkill check (root rule #11) and task table

**Is the bundle overkill? No** (spec §3 holds the alternatives table). The two cross-process guards (advisory lock, cooldown table) and the shared cache are what the owner asked for (D-4, D-16) and what CX-2 requires; each simpler variant fails to bridge the gap.

| Task | Overkill? | Simpler alternative and why it does not bridge the gap |
|---|---|---|
| ROAD-1 cache, fetch, guard | No | An in-process flag fails with two `nos-api` processes or a restart; the cache must be shared (D-16). |
| ROAD-2 Road resolution (six models) | No | Solving on cached numbers without a Road precheck would solve missing base pairs on the TEXTBOOK number (RS-2): a silent mixed basis. |
| ROAD-3 Super move | No | Keeping Super's blob leaves two road paths and refetches per scenario (D-16). The lazy adoption copies only matching legacy pairs and writes no user row. |
| ROAD-4 studio + capability flip | No | One toggle component already exists (MUX-10); the panel is the one new surface; the D-18 form writes through the existing scenario update (no new endpoint). |
| ROAD-5 QA | No | The standing QA rule. |
| ROAD-V post-deploy verification | No | R-4 makes it the only way the three unverified facts become verified. |

## File inventory (verified on `18054c07`; spec Appendix A lists corrected pointers)

| Area | Files |
|---|---|
| DB | `lib/db/src/schema/{result_cache,solve_jobs,watbot}.ts` (patterns), `lib/db/src/schema/index.ts` (six exports), `lib/db/src/index.ts` (`pool`, `db`) |
| ORS and cache services | `artifacts/api-server/src/services/orsClient.ts` (`ORS_MATRIX_URL` `:14`, `ORS_MAX_PAIRS` `:15`, `planBatches` `:27`, `fetchRoadPairs` `:39`, `runIfIdle` `:92`, `setOrsFetchForTests` `:100`), new `services/roadCache.ts`, new `services/roadFetchGuard.ts` |
| Resolution | `services/distanceMethod.ts` (`legsFor`, `resolveOverlay`, `buildDistanceTable`), `services/solveInputResolver.ts`, `solver/pmedian.ts` (`ResolvedOverlay` `:27`, `withOverlay` `:33`, Super payload `:246-247`), `solver/jobRunner.ts` (`overlayKey` `:231`, snapshot `:276`, `ResolvedOverlaySchema` `:286`, enqueue `:412-460`, stamp `:1909-1915`), `services/precheck.ts` (`withResolvedOverlay` `:1540`, `runNetworkEditsPrecheckForModel` `:1558`), `services/precheckSuper.ts`, `services/superRoad.ts`, `routes/scenarios.ts` (precheck GET `:596`, distance-table `:624`), `routes/superNetwork.ts` (road handler `:79`, replace-import clear `:54`), `services/scenarioInputWrite.ts` |
| Contract | `lib/api-spec/openapi.yaml` (`RoadDistancesErrorCode` `:2121`, Super op `:551`, distance-table `:418`, `DistanceTableRow` `:2412`, capabilities `:2319`), `lib/dataset-schema/src/index.ts` (`:285`, `:309`), `solvers/{p-median-us,p-median-brazil,max-coverage-us,two-echelon-gold-au,two-echelon-jade-us,transport-coal,super-model}/manifest.json`, `validation/inputs/{pMedian,maxCoverage,twoEchelon,jadeInputs,transportLp}.ts`, `routes/watbot.ts` (`summarizeScenario` `:415`) |
| Studio | `src/lib/distanceMethod.ts`, `src/components/workspace/tabs/{DistanceMethodToggle,Distances,JadeDistances,LegDistances,LaneCosts}Tab.tsx`, new `RoadDistancesPanel.tsx`, `src/components/data-table/entityCells.tsx` (`DistanceSource` `:203`), `src/components/workspace/super/{SuperRoadDistancesDialog,SuperDistancesTab,SuperReadinessPanel}.tsx`, `src/pages/Workspace.tsx` (`distanceMethodProps` `:2211`, Super road `:95,:4045,:4903,:5002`), `src/components/workspace/tabs/{CompareTab,OutputMapTab}.tsx` |
| Ops | `render.yaml` (`ORS_API_KEY` `:67`), `docs/ops/schema-push-before-deploy.md` |

Re-run `rg -n` for every pointer at task time. Pre-existing hits to sweep (measured with `rg -l` on `18054c07`): `super-road*` / `useFetchScenarioRoadDistances` in studio tests `SuperRoadDistancesDialog.test.tsx`, `Workspace.Super.test.tsx`, `SuperResultTabs.test.tsx`; api-server tests `superRoadRoute.test.ts`, `superRoadContract.test.ts`, `superRoad.test.ts`, `orsClient.test.ts`, `precheckSuper.test.ts`; e2e `super-model.spec.ts` (`:363-388`), `quick-fixes.spec.ts` (`:349-359`), `mux-ux.spec.ts` (MUX-10 case).

---

## Process tasks (tracked; seed as `TaskCreate` entries at execution start; not optional)

- [ ] **P0a. Codex adversarial review of this plan and the spec** (owner R-5). Dispatch `codex:codex-rescue` (or `/codex:adversarial-review`) against both docs and the code pointers. Fold every finding into the spec and plan (fold, do not append; zero open alternatives), commit on `road-distances` as `[ROAD-PLAN-2] fold Codex review`. Do not start P0b until folded.
- [ ] **P0b. Owner Lavish review** (feedback memory: manual review goes through the `lavish` skill). Render the plan for the owner; fold the owner's annotations (answer Q-1) and commit. Execution starts only after the owner approves.
- [ ] **P1. Worktrees and ledger.** Lead asserts `git rev-parse --abbrev-ref HEAD` equals `road-distances`, creates `/Users/shubhamkr/nos-road-N` per task from the current tip, sets the upstream at the first stable checkpoint (`git push -u origin road-distances`), and seeds `TaskCreate` for every task and process step here (untracked steps get skipped).

## Task ROAD-1: Shared cache, fetch endpoint, DB-backed guards (schema change)

**Role:** backend-engineer. **Overkill:** no (table above). **Schema change: two new tables; production schema push (P5) is MANDATORY before the deploy.** The commit is a new producer with no consumer: no studio code changes, no manifest `distanceMethods` change, no Road solve yet.

**Files:**
- Create: `lib/db/src/schema/road_distance_cache.ts`, `lib/db/src/schema/road_fetch_attempt.ts`; modify `lib/db/src/schema/index.ts` (two exports).
- Create: `artifacts/api-server/src/services/roadCache.ts`, `artifacts/api-server/src/services/roadFetchGuard.ts`.
- Modify: `artifacts/api-server/src/services/orsClient.ts`, `routes/scenarios.ts` (new `POST /scenarios/:scenarioId/road-distances`), `services/distanceMethod.ts` (add `enumerateRoadPairs`, exported; no other change), `lib/dataset-schema/src/index.ts` (`supportsRoadDistances` capability), the seven manifests (`"supportsRoadDistances": true`), `registry/modelRegistry.ts` if it re-maps capabilities, `lib/api-spec/openapi.yaml` (+ Orval regen), `render.yaml` (a comment block for `ORS_BASE_URL`; no key added), `docs/CHANGELOG-implementation.md`.
- Test: `src/__tests__/{roadCache,orsClientRoad,roadFetchGuard,roadDistancesRoute,roadDistancesIntegration}.test.ts`; update `orsClient.test.ts` (the `runIfIdle` and `planBatches` cases move or go).

**Interfaces (Produces):**
```ts
// roadCache.ts
export const ROAD_PROFILE = "driving-hgv";
export interface Coord { lat: number; lng: number }
export function pairKey(from: Coord, to: Coord): string;        // `${ROAD_PROFILE}|${lat5},${lng5}|${lat5},${lng5}`, -0.00000 normalised
export interface RoadCacheEntry { miles: number | null; fetchedAt: Date }
export async function lookupRoad(keys: string[]): Promise<Map<string, RoadCacheEntry>>;   // chunks of 5,000, `= ANY($1)`
export async function storeRoad(rows: { key: string; miles: number | null }[], fetchedAt?: Date): Promise<number>; // ON CONFLICT DO NOTHING, returns inserted count
// roadFetchGuard.ts
export const ROAD_FETCH_LOCK_KEY = 7_204_001;
export const ROAD_FETCH_COOLDOWN_SEC = 30;
export async function withRoadFetchLock<T>(fn: () => Promise<T>, key?: number): Promise<T>;         // 409 road_distances_busy when not acquired
export async function claimRoadCooldown(userId: string): Promise<{ ok: true } | { ok: false; waitSec: number }>;
// orsClient.ts
export const ORS_MAX_PAIRS = 3500;                               // THE batch constant (R-4c)
export const ROAD_MAX_PAIRS_PER_FETCH = 6000;
export function orsMatrixUrl(): string;                          // ORS_BASE_URL (https only in production) + /v2/matrix/driving-hgv
export interface RoadPairReq { from: Coord & { id: string }; to: Coord & { id: string }; leg?: string }
export function planMissingBatches(missing: RoadPairReq[]): OrsBatch[];
export async function fetchRoadMatrix(o: { apiKey: string; batches: OrsBatch[]; fetchImpl?: typeof fetch; requestTimeoutMs?: number; deadlineMs?: number;
  onBatch: (rows: { from: string; to: string; miles: number | null }[]) => Promise<void> }): Promise<{ done: boolean }>;  // done=false when the deadline ended it early
// distanceMethod.ts
export function enumerateRoadPairs(modelId: string, inputs: object): { from: Pt; to: Pt; leg?: PairLeg }[];
// OpenAPI: fetchRoadDistances (POST /scenarios/{scenarioId}/road-distances) -> RoadFetchResult {fetched, alreadyCached, unroutable, remaining}; ModelInfo.capabilities.supportsRoadDistances (optional boolean)
```

- [ ] **Step 1 (failing tests), in this order, each run and seen to fail for its stated reason:**
  (a) `roadCache`: `pairKey` is equal for coordinates differing below 5 decimals, differs for the reversed direction, and `-0.000001` and `0` give the same text; storing the same key twice keeps the FIRST value (immutability); a `null` miles round-trips as unroutable; `lookupRoad` of 12,000 keys works (chunking) and returns only the keys present. Real Postgres; every inserted key is recorded and deleted by EXACT key list in `afterAll` (coordinates at latitude 89.97xxx plus a per-run random fraction, so no real pair can collide).
  (b) `orsClientRoad` with an injected `fetch`: `orsMatrixUrl()` returns the default; with `ORS_BASE_URL=https://example.test/` it returns `https://example.test/v2/matrix/driving-hgv` (trailing slash stripped); an `http:` value in production mode and a non-URL both yield `road_distances_unavailable`; `planMissingBatches` for one new warehouse over 200 customers is ONE batch of 1 x 200, and for 26 warehouses missing one new customer is ONE batch of 26 x 1; no batch exceeds `ORS_MAX_PAIRS` routes (property test over random shapes); a response with a `null` entry is reported as `miles: null` through `onBatch` and the other pairs are still reported; HTTP 403 and 429 map to `road_distances_quota`; HTTP 500, a malformed body (rows wrong length, a string distance, a negative number) and a timeout map to `road_distances_failed`; the request body asks `units: "mi"` and `metrics: ["distance"]` and sends `[lng, lat]`; the `Authorization` header carries the key and the key never appears in any thrown message (assert on every error's text); a deadline hit mid-way returns `done: false` after calling `onBatch` for the batches that finished.
  (c0) `roadFetchGuard` DB-backed, from TWO independent `pg.Pool` instances (distinct backend sessions standing in for two `nos-api` processes), using a per-run lock key: while pool A holds the lock inside a slow fake ORS, pool B gets `road_distances_busy`; the lock is released after success, after a thrown error, and after `pg_terminate_backend` of A's session (a crash); two simultaneous `claimRoadCooldown` calls for one user in one instant give exactly one `ok: true` and one `ok: false` with `waitSec` between 1 and 30; a call after the row's `started_at` is moved 31 s into the past (set directly on the test user's own row) succeeds. A test that only toggles an in-process flag would pass on one process and prove nothing; the two-pool case is the point. Cooldown rows use per-test user ids (inserted users are removed by id).
  (c) Route `roadDistancesRoute` (supertest, `setOrsFetchForTests`): another user's scenario is 404; an unknown id is 404; a locked model is 403 (`setLockedModelsForTests`); `delivery-teaching-us` is 422; with every required pair already cached the answer is 200 `{fetched:0, alreadyCached:N, unroutable:0, remaining:0}` WITHOUT a key (RS-4) and without taking the lock; no key with missing pairs is 503 `road_distances_unavailable`; a fetch stores the pairs and answers the four counts; a `null` pair is stored with `miles: null` and counted `unroutable`; pairs covered by a saved non-estimated override are not fetched; a second call by the same user within 30 s is 429 `road_distances_quota` with a `Retry-After` header and the message "wait N seconds"; a concurrent call is 409; more than `ROAD_MAX_PAIRS_PER_FETCH` missing pairs fetches exactly the cap and reports `remaining` (use `p-median-us` with a unique added-entity set, or lower the cap through a parameter on the internal function under test); a deadline mid-way answers 200 with `remaining > 0` and keeps what was stored; ORS failing on the FIRST batch answers the typed error and stores nothing.
  (d) OpenAPI/contract: `RoadFetchResult` validates against the generated Zod schema using a POPULATED response from the real handler (root Gotcha: an empty fixture cannot witness a shape); `supportsRoadDistances` is true on exactly the seven models and absent/false on `delivery-teaching-us`; the closed `RoadDistancesErrorCode` still has exactly the five values; the existing Super endpoint still passes its own tests unchanged.
  (e) Real-Postgres integration `roadDistancesIntegration`: a `p-median-us` scenario of user A and a `max-coverage-us` scenario of user B that share coordinates are served by ONE fetch (the second call reports `alreadyCached` for the shared pairs and fetches only the difference); two users on one model share all rows.
  (f) Non-vacuity: temporarily make `storeRoad` use `ON CONFLICT DO UPDATE` and see (a) fail; make the guard use a module-level flag and see (c0) fail. Revert both.
- [ ] **Step 2 (minimal change):** implement in contract order within the one commit: schema, `roadCache`, `orsClient` (delete `runIfIdle` and its `busy` flag; replace `planBatches`/`fetchRoadPairs`; keep `ROAD_ERROR_STATUS`, `RoadDistancesError`, `orsFetch`, `setOrsFetchForTests`), `roadFetchGuard`, `enumerateRoadPairs` (built on `legsFor`, adding the `super-model` legs per spec §7.1 using the Super status rule), the route, the capability (schema, manifests, OpenAPI), `render.yaml` comment, Orval regen (`pnpm --filter @workspace/api-spec run codegen`). Super's OLD endpoint still imports `fetchRoadPairs`/`planBatches`/`runIfIdle`: keep thin compatibility exports (`planBatches`, `fetchRoadPairs`, `runIfIdle`) marked `// removed in ROAD-3`, or move that handler's three imports to a private copy; the old endpoint's tests must pass unchanged in this commit (consumers before producers: it is removed in ROAD-3).
  `render.yaml` comment to add next to `ORS_API_KEY` (comment only, no new key):
  ```yaml
  # ROAD (R-3) - optional ORS_BASE_URL (default https://api.openrouteservice.org). Not declared:
  # set it in the Dashboard only to point at another ORS-compatible host (https required in production).
  ```
- [ ] **Step 3 (schema on `nos_dev` only):** `DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev" pnpm --filter @workspace/db push`; verify `\d road_distance_cache` and `\d road_fetch_attempt` (types `timestamp with time zone`, FK with `ON DELETE CASCADE`). Production is NOT touched here.
- [ ] **Step 4 (registration walk, `model-integration-precheck.md`):** tick and quote points 1 and 7; confirm 3, 6 and 13 are not touched here; `modelIdSetEquality.test.ts` and `registration.test.ts` stay green.
- [ ] **Step 5:** gate (api-server, pytest, studio, typecheck), `python3 artifacts/api-server/src/solver/tests/e2e_accuracy.py` (99/99, unmodified), `e2e_journey.py <API_BASE_URL> pmedian` and `transport`. Changelog `### ROAD-1` (include "schema push required before deploy", counts, flake sightings). Commit `[ROAD-1] shared road distance cache, DB-backed fetch endpoint and guards (schema change)`.

---

## Task ROAD-2: Road resolution for the six models (overlay, precheck, stamp, distance table)

**Role:** backend-engineer. **Overkill:** no (RS-2). The capability list `distanceMethods` still does NOT advertise `road` in this commit, so the studio cannot offer it; the server accepts `distanceMethod: "road"` input for the six.

**Files:**
- Modify: `services/distanceMethod.ts` (`DistanceMethod` gains `"road"`; `resolveOverlay(modelId, inputs, lookup?)` Road branch; `buildDistanceTable` Road source + `unroutable`), `services/solveInputResolver.ts` (build keys, `lookupRoad`, pass the map; stays the only `resolveOverlay` caller), `solver/pmedian.ts` (`ResolvedOverlay` gains `roadFetchedAt?`, `missing?`, `unroutable?`; `DistanceMethod` import), `solver/jobRunner.ts` (`ResolvedOverlaySchema` method enum and the three optional fields; stamp `roadFetchedAt`), `services/precheck.ts` (Road block in `runNetworkEditsPrecheckForModel`), `routes/scenarios.ts` (distance-table accepts `road`, returns `unroutable`; precheck GET unchanged code path), `routes/watbot.ts` (`summarizeScenario` names "distances: Road"), `validation/inputs/{pMedian,maxCoverage,twoEchelon,jadeInputs,transportLp}.ts` (`distanceMethod` enum gains `"road"`), the six manifests (`inputsSchema.properties.distanceMethod.enum`; NOT `required[]`; NOT `capabilities.distanceMethods` yet), `lib/dataset-schema/src/index.ts` (`distanceMethods` enum gains `road`), `lib/api-spec/openapi.yaml` (distance-table `method` enum + `road`; `DistanceTableRow.source` + `road`, `entered`; `DistanceTable.unroutable`; capabilities `distanceMethods` items enum + `road`) with Orval regen, `docs/CHANGELOG-implementation.md`.
- Test: new `src/__tests__/{roadOverlay,roadPrecheck,roadResolutionIntegration}.test.ts`; extend `distanceMethod.test.ts` (the source-walking guard and identity pin stay).

**Interfaces (Consumes):** `lookupRoad`, `pairKey`, `enumerateRoadPairs` from ROAD-1. **Produces:**
```ts
export type DistanceMethod = "textbook" | "haversine" | "road";
export interface ResolvedOverlay { method: DistanceMethod; pairs: ResolvedPair[]; digest: string;
  roadFetchedAt?: string; missing?: PairRef[]; unroutable?: PairRef[] }
export function resolveOverlay(modelId: string, inputs: object, road?: Map<string, RoadCacheEntry>): ResolvedOverlay;
// DistanceTable: { pairs: DistanceTableRow[]; missing: number; unroutable?: PairRef[] } ; source: "textbook"|"haversine"|"road"|"override"|"entered"|"estimated"
```

- [ ] **Step 1 (failing tests):**
  (a) `roadOverlay`: with a fully cached map for `p-median-brazil` the overlay has every pair, `missing` and `unroutable` empty, and `roadFetchedAt` equals the max `fetchedAt`; an uncached pair is in `missing` and absent from `pairs`; a cached-null pair is in `unroutable`; a saved non-estimated override on a missing or unroutable pair removes it from both lists and wins in `buildPayload` (`withOverlay`); an `estimated: true` row is dropped; `digest` depends only on `pairs` (changing `fetchedAt` or the lists does not change it; changing one distance does).
  (b) **Textbook golden still byte-identical** for the six models (the MUX-9 golden test, unchanged) and Haversine payloads unchanged.
  (c) `roadPrecheck`: for each of the six models, a Road scenario whose base pair is MISSING from the cache is blocked with the "Road distances are missing for N pairs. Fetch road distances first." `completeness` error; a base pair cached as null gives the "No road route exists for N pairs (A to B, ...)" error naming at most five pairs and "and M more"; the same scenario with the textbook matrix still covering the base pair does NOT pass (this is the RS-2 silent-mixed-basis case, asserted explicitly; it must fail on the Textbook-only precheck, proving the new check is what blocks it); a fully cached scenario passes; an override entered for the unroutable pair unblocks it; the precheck GET and `enqueueScenarioSolve` report identical messages.
  (d) `roadResolutionIntegration` (real Postgres, real `solve.py`, `p-median-brazil` 25 x 25, cache rows seeded by `storeRoad` with exact-key cleanup): enqueue stores `resolved` with `method: "road"`, pairs and `roadFetchedAt` in the snapshot and the job hash includes the digest; the result stamp has `details.distanceMethod === "road"` and `details.roadFetchedAt`; a second identical solve is a cache hit with ZERO resolver and ZERO `lookupRoad` calls inside `runJob` (spies) even when cache rows are added underneath; recovery in a fresh module graph builds the identical payload with the cache changed underneath; two Road scenarios of two users with equal inputs share one `result_cache` row; Road vs Haversine on identical inputs hash differently; the Road objective on the seeded numbers equals a solve fed the same numbers through explicit overrides; PATCHing `distanceMethod: "road"` on a solved scenario makes `stale` true, and inserting cache rows afterwards does NOT change `stale`.
  (e) Contract and security: `GET /scenarios/:id/distance-table?method=road` returns `source: "road"` rows, `distance: null` and a `missing` count for uncached pairs, an `unroutable` array for null pairs, `source: "entered"` for an override on an unroutable pair (RS-6) and `"override"` elsewhere; another user's scenario is 404; a model whose `distanceMethods` omits `road` (it still does, in this commit) answers 422 for `?method=road` (the existing `distanceMethodIntegration.test.ts:244` stays green); the response validates against the generated Zod with a populated fixture.
  (f) Data compatibility: a test enumerates every manifest `required[]` and asserts `distanceMethod` is in none; a scenario without the key validates and resolves Textbook. WatBot: `summarizeScenario` adds "distances: Road" only when the method is road and the model offers methods (Super unaffected in this task).
  (g) Identity and guard: `SOLVER_CONTRACT_IDENTITY` and `RECOVERY_CONTRACT_IDENTITY` sha pins unchanged; the source-walking guard that only `solveInputResolver.ts` imports `resolveOverlay` still passes.
  Run (a), (c), (d), (e), (f) and see each fail for its stated reason; (b) and (g) must pass first.
- [ ] **Step 2 (minimal change):** implement in contract order: schemas and manifests, resolver and overlay, precheck block, snapshot schema and stamp, endpoints, OpenAPI, Orval regen. `runNetworkEditsPrecheckForModel` Road block: after the model's own precheck returns, `if (resolved?.method === "road")` push the two `completeness` errors from `resolved.missing`/`resolved.unroutable` (both already net of saved overrides).
- [ ] **Step 3 (registration walk):** quote points 3, 6, 7, 13; confirm 9 (import/export entities unchanged) and 15.
- [ ] **Step 4:** gate including pytest, `e2e_accuracy.py` (unmodified), `e2e_journey.py` `pmedian`, `transport`, `brazil`; measure and record the Road overlay byte size for `p-median-us` (expect about 311 KB like Haversine; above 1 MB STOP and report). Changelog `### ROAD-2`. Commit `[ROAD-2] Road distance method resolved from the shared cache (six models)`.

---

## Task ROAD-3: Super onto the shared cache; remove the Super-only endpoint

**Role:** backend-engineer (cross-layer; edits the studio side). **Overkill:** no (D-16).

**Files:**
- Modify (api-server): `services/solveInputResolver.ts` (Super Road branch + legacy adoption), `services/distanceMethod.ts` (Super legs already enumerated in ROAD-1; add the override subtraction using Super's `distanceOverrides`), `services/superRoad.ts` (`validRoadPairs` kept for adoption and the null-`resolved` fallback; `missingRequiredRoadPairs` removed once unused), `services/precheckSuper.ts` (`precheckSuperInputs(v, resolved)` uses `missing`/`unroutable`), `services/precheck.ts` (`:1585` passes `resolved`), `solver/pmedian.ts` (`:246-247`: `roadPairs` from `resolved.pairs`, fallback `validRoadPairs` when `resolved` is null and the method is road), `solver/jobRunner.ts` (nothing Super-specific beyond the enum), `routes/superNetwork.ts` (DELETE the road handler `:79-`; replace-import passes `roadDistances: "keep"` always, or the option is removed), `services/scenarioInputWrite.ts` (`RoadDistancesWrite` drops `"clear"` and `{ set }` if no caller remains), `lib/api-spec/openapi.yaml` (delete `/scenarios/{scenarioId}/network/road-distances`, `fetchScenarioRoadDistances` and its `200` schema; keep `RoadDistancesError*` schemas) + Orval regen (the generated `fetchScenarioRoadDistances200.ts` disappears).
- Modify (studio): `components/workspace/super/SuperRoadDistancesDialog.tsx` (switch to `useFetchRoadDistances`; keep `describeRoadError` exported unchanged; show `fetched/remaining` counts; the privacy sentence stays and keeps `data-testid="super-road-privacy"` but now says "pairs", see Step 2), `pages/Workspace.tsx` (`onApplied` becomes a refetch of the scenario and precheck, not a scenario replacement), `components/workspace/super/SuperDistancesTab.tsx` (text only if it names the old behaviour).
- Test (api-server): rewrite `superRoadRoute.test.ts` (the old route is gone: assert 404 for the old path), `superRoadContract.test.ts`, `superRoad.test.ts`, `precheckSuper.test.ts`, `orsClient.test.ts` (remove the compatibility exports kept in ROAD-1), new `superRoadSharedCache.test.ts`; (studio) `SuperRoadDistancesDialog.test.tsx`, `Workspace.Super.test.tsx`, `SuperResultTabs.test.tsx`; (e2e) `super-model.spec.ts` case G (`:363-388`) rewritten to the new flow.

**Interfaces (Consumes):** ROAD-1 and ROAD-2. **Produces:** `resolved.method === "road"` for Super; `precheckSuperInputs(v: SuperInputs, resolved?: ResolvedOverlay | null)`.

- [ ] **Step 1 (failing tests):**
  (a) **Adoption (D-16):** a Super scenario with a legacy `roadDistances` blob and `distanceMethod: "road"` and an EMPTY cache resolves with `pairs` equal to the legacy valid pairs, the cache then holds those rows with the legacy `fetchedAt`, the blob in the scenario row is byte-identical afterwards (compare the stored JSON), pairs whose coordinates moved are NOT adopted, and a second resolve inserts nothing (idempotent); adoption writes no `scenarios` row (assert `inputs_updated_at` unchanged).
  (b) **Parity:** `missing` for the same legacy scenario equals the old `missingRequiredRoadPairs` count (record the old function's output in the test as a golden before deleting it); a Super scenario with no blob and an empty cache reports all its required pairs missing; adding a plant adds only the new plant-to-warehouse pairs; a Super `distanceOverrides` entry removes its pair from the requirement; a replace-import no longer clears anything and a moved point simply misses the coordinate-keyed cache.
  (c) **Payload:** `buildPayload` for Super Road sends `roadPairs` equal to the resolved pairs (`miles` field); with `resolved: null` and method road it falls back to `validRoadPairs` (a pre-change snapshot recovered by the new build is byte-identical to the old payload); a real `solve.py` run of a tiny Super network (2 plants, 2 warehouses, 3 customers) uses the road numbers (objective differs from the Haversine run and equals an explicit-override run).
  (d) **Precheck:** missing pairs block with the `completeness` message; an unroutable cached pair blocks with the unroutable message; Super's override on it unblocks (D-18 writes Super's own `distanceOverrides`); the readiness panel text and the solve error agree (same resolver call).
  (e) **Removal:** `POST /api/scenarios/:id/network/road-distances` is 404; a source-walking test fails if any studio file imports `useFetchScenarioRoadDistances` or any api-server file imports `runIfIdle`/`planBatches`/`fetchRoadPairs`; the OpenAPI document has no `fetchScenarioRoadDistances`; `RoadDistancesErrorCode` still lists the five codes.
  (f) **Studio:** the dialog calls `POST /scenarios/{id}/road-distances`, shows the privacy sentence, disables Cancel while pending, shows "Fetched N, M remaining. Fetch again to continue." on a partial and the server `message` on each error (`describeRoadError`), and refetches precheck and the scenario on success; existing `super-road-*` testids are kept.
  (g) **Stored results:** a Super result solved before the change is not stale after the deploy path runs (inputs untouched), and its next identical solve computes a different hash (overlay digest) and recomputes.
  Run and see them fail.
- [ ] **Step 2 (minimal change):** implement consumers first (studio dialog to the generic hook), then the resolver and precheck, then delete the producer (handler, OpenAPI operation, unused imports, `scenarioInputWrite` options) in this same commit; Orval regen. Privacy sentence for both dialogs: "This sends the coordinates of the pairs to OpenRouteService (openrouteservice.org), which returns truck (driving-hgv) road distances. Names and demand are not sent." (the old e2e asserts `Names and demand are not sent`; it is kept).
- [ ] **Step 3 (e2e sweep, in-task):** `rg -n "super-road|super-distance-method|road_distances|roadDistances" artifacts/studio/e2e artifacts/studio/src artifacts/api-server/src` and fix every hit; rewrite `super-model.spec.ts` G for the new flow (no key locally: the dialog shows the 503 sentence "no OpenRouteService key is configured"; the old assertion `serverInputs(page, id).roadDistances` stays null); `quick-fixes.spec.ts:349-359` must stay green.
- [ ] **Step 4:** gate with pytest, `e2e_accuracy.py` (unmodified), `e2e_journey.py` all sections, and the Super e2e specs one at a time. Changelog `### ROAD-3`. Commit `[ROAD-3] Super road distances on the shared cache; remove the Super-only endpoint`.

---

## Task ROAD-4: Road option, panel and unroutable form in the studio; advertise `road`

**Role:** frontend-engineer (the commit also flips six manifests' `capabilities.distanceMethods`, a one-line data change with no OpenAPI edit, so the lead reviews those lines). **Overkill:** no.

**Files:**
- Create: `artifacts/studio/src/components/workspace/tabs/RoadDistancesPanel.tsx`, `artifacts/studio/src/components/workspace/tabs/UnroutablePairsForm.tsx`, tests `src/__tests__/{RoadDistancesPanel,UnroutablePairsForm}.test.tsx`.
- Modify: `src/lib/distanceMethod.ts` (`DistanceMethodKey` gains `road`; label "Road (truck routes)"; `asKey`), `components/workspace/tabs/DistanceMethodToggle.tsx` (`SOURCE_LABELS` gains `road` and `entered`; `useDistanceMethodUi` exposes `unroutable` and `missing` and renders the panel in place of the plain missing note when the method is road), `components/data-table/entityCells.tsx` (`DistanceSource` gains "Entered override"), the four tabs `{Distances,JadeDistances,LegDistances,LaneCosts}Tab.tsx` (mount the panel under the toggle; no new inputs in the grid), `pages/Workspace.tsx` (`distanceMethodProps.onDistanceMethodChange` type; pass `onSaveOverrides`), `components/workspace/tabs/CompareTab.tsx` and `OutputMapTab.tsx` (label only, plus the fetched date in `output-map-distance-method`), the six manifests (`capabilities.distanceMethods: ["textbook","haversine","road"]`), `components/workspace/super/{SuperDistancesTab,SuperReadinessPanel}.tsx` (mount the same `UnroutablePairsForm`, writing Super's `distanceOverrides` rows with `miles`), `docs/CHANGELOG-implementation.md`.
- Test: modify `DistanceMethodToggle.test.tsx`, `Distances*.test.tsx`, `CompareTab.test.tsx`, `OutputMapTab.test.tsx`, `Workspace.test.tsx`; e2e `mux-ux.spec.ts` (one new `test.describe("ROAD")`).

**Interfaces (Consumes):** `useFetchRoadDistances`, `useGetScenarioDistanceTable`, `getGetScenarioDistanceTableQueryKey` (generated); `UnitApi.fromDisplay` from `UnitContext`. **Produces:**
```tsx
export interface RoadDistancesPanelProps {
  scenarioId: number; missing: number; unroutable: ReadonlyArray<{ fromId: string; toId: string; leg?: string }>;
  labelOf: (id: string) => { name: string; id: string };           // city name with the id as the quiet second line
  onFetched: () => void; onSaveOverrides: (rows: { fromId: string; toId: string; value: number; leg?: string }[]) => void; readOnly: boolean;
}
```

- [ ] **Step 1 (failing tests):**
  (a) Toggle: shows exactly `capabilities.distanceMethods` (Textbook, Haversine, Road after the manifest flip); never decided by `modelId`; `delivery-teaching-us` renders no toggle; Road is selectable, writes one ordinary autosave PATCH `{ distanceMethod: "road" }`, and the stale banner follows (existing behaviour).
  (b) Panel states, each rendering its own sentence from `describeRoadError`, never a raw code: idle ("N pairs need road distances." plus **Fetch Road Distances**), confirming (privacy sentence `data-testid="road-privacy"`, **Send and Fetch**, **Cancel** disabled while pending), fetching, partial ("Fetched N, M remaining. Fetch again to continue."), unavailable ("Road distances are not set up on this server yet." with Textbook and Haversine still selectable), quota/busy/failed show the server `message` (including the cooldown wait sentence), complete renders nothing; history view disables the fetch with `READ_ONLY_TITLE`.
  (c) `UnroutablePairsForm` (D-18): lists ONLY the unroutable pairs; one input per pair labelled "Distance from <from> to <to> (<unit>)"; display unit conversion goes through `UnitApi.fromDisplay` (a km display value is saved as canonical miles; assert the saved number); empty, zero, negative and non-numeric values show a message under the field and keep **Save** disabled; Save calls `onSaveOverrides` ONCE with all rows; saved pairs disappear from the form; disabled in history view; the Distances grid has no inputs (`within(grid).queryAllByRole("textbox")` is empty); for transport-coal the saved rows go to `laneCostOverrides` with `cost`, for JADE/gold with `leg`, and for Super (its own tab) to `distanceOverrides` with `miles`.
  (d) Table: under Road a cached pair shows Source "Road"; an override on an unroutable pair shows "Entered override"; an uncached pair is not shown and is counted by the panel; Textbook issues no distance-table request (existing).
  (e) Solver details and Compare: the label reads the result's STAMP, never current inputs (change the inputs after the solve and assert the label stays "Road (truck routes)"); `output-map-distance-method` shows "fetched <date>" from `details.roadFetchedAt`; Compare's "Distance method" row shows both labels and `cost-summary-compare-methods-note` renders when a Road and a Textbook scenario are compared; the CSV/JSON carry the row built from a populated production-builder fixture.
  (f) Guards stay green: `rawErrorMessageSurface`, `mutationErrorSurface`, `themeSurfaceGuard`, `sortableEmptyHeaders`, `tableStandard`, `vocabularyGuard` (Title Case buttons; no "Download"/"Upload"), the 12 px and 24 px density guard; the new panel's controls are at least 24 x 24 px.
  Run and see them fail.
- [ ] **Step 2 (minimal change):** implement the studio pieces, then flip the six manifests' `distanceMethods` (the server already accepts and resolves Road since ROAD-2; the capability is the last producer line). The panel refetches `distance-table` and the precheck on `onFetched` (`getGetScenarioDistanceTableQueryKey(id)` prefix, as MUX-R1 M1 does).
- [ ] **Step 3 (e2e):** in `mux-ux.spec.ts` add: Road appears for `p-median-brazil` and not for `delivery-teaching-us`; with NO key the panel shows the unavailable sentence and Textbook/Haversine still work; with cache rows seeded by an e2e helper `e2e/helpers/roadCache.ts` (direct `pg` inserts with exact-key cleanup) choose Road on `p-median-brazil`, see Source "Road", run (results are seeded; leave CBC timing to pytest), see the stale badge on a previously solved scenario and a differing Compare label; a seeded null pair blocks Run with the unroutable message, the inline form lists only that pair, a zero is refused, a positive value saves it, the solve unblocks, and the table stays read-only. Then the sibling-spec grep: `rg -l "distance-method|supportsReferenceDistances|distance-method-missing-note" artifacts/studio/e2e` (`mux-ux`, `quick-fixes`, `super-model`, `design-upgrade-p2`) and run each green.
- [ ] **Step 4:** gate (studio test, typecheck, typecheck:e2e, the e2e specs above one at a time). Changelog `### ROAD-4`. Commit `[ROAD-4] Road option, fetch panel and unroutable-pairs form; advertise road on six models`.

---

## Task ROAD-5: Real-browser QA and close-out gates

**Role:** qa-sdet (exempt from the simplicity skills), reviewed by a separate `fable` reviewer agent. No product code changes; defects are filed and fixed by the owning engineer in `[ROAD-5b]` commits.

- [ ] **Step 1: Quiet machine and servers.** `uptime`; no leftover servers; vitest count 0 (the gate command above); one local api plus studio with `DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev"` and the dummy PostHog/Sentry values per `artifacts/studio/e2e/CLAUDE.md`; both new tables applied to `nos_dev`. NO real ORS key and NO call to the real service (R-4); the local api runs with `ORS_BASE_URL` pointed at a local stand-in HTTP server (a tiny scripted mock returning matrices, `null` entries and 429/500 on demand) so the real client code path, URL building and error mapping run end to end. Never run two Playwright runs at once.
- [ ] **Step 2: Real-browser walk** on the bundle tip: the six distance models plus `super-model` (and `delivery-teaching-us` to confirm it has no toggle and no panel) at 1440 x 900, 1024 x 768 and 768 x 1024, light and dark. Checks: (1) Road appears in the toggle for the six and in Super's own segments; (2) with the stand-in OFF the panel shows the unavailable or failed sentence and Textbook/Haversine still work; (3) fetch, partial state (stand-in slow or capped), solve, Source "Road", stale badge on a solved scenario, Compare label differs from a Textbook scenario; (4) a second browser session fetching while the first runs gets the busy message; the second click inside 30 s shows the wait sentence; (5) unroutable pair on `p-median-brazil` and on `two-echelon-gold-au` (leg pairs): blocked with the pair listed, the form lists only that pair, entering a positive distance (in km on a km display unit) saves canonical miles and unblocks, zero or negative refused, grid read-only; "Clear Overrides" re-blocks; (6) **Super move:** a Super scenario seeded with a legacy `roadDistances` blob shows road readiness and solves with no new fetch, the blob is unchanged in the row, adding a plant reports only the new pairs missing; (7) Textbook objective still equals the textbook answer on every model (spot-check `p-median-us`); (8) PNG/CSV exports carry the label; (9) text at least 12 px and targets at least 24 px on every new control, focus order and screen-reader names on the panel and form. Screenshots go to the scratchpad, not the repo. File each defect with model, viewport, theme and steps.
- [ ] **Step 3: Sibling e2e sweep (root Gotcha).** `rg` every testid and string the bundle changed (`super-road-`, `super-distance-method`, `distance-method`, `distance-method-missing-note`, `road-privacy`, `output-map-distance-method`, `cost-summary-compare-methods-note`, `Entered override`, `network/road-distances`) across `artifacts/studio/e2e/`; confirm each hit passes, rewrite any that fails.
- [ ] **Step 4: Close-out gates, one at a time:** `pnpm gate` (exit 3 means re-run serially with zero concurrent vitest; exit 1 is real); `E2E_BASE_URL=http://localhost:<studio-port> pnpm e2e:gate` once, alone (record passed/flaky/failed and host load; a first-attempt failure that passes on retry is a flake-registry entry, not a pass); `python3 artifacts/api-server/src/solver/tests/e2e_accuracy.py` (99/99, unmodified) and `e2e_journey.py <API_BASE_URL> <section>` for every section (`auth|dataset|pmedian|transport|delivery|brazil`).
- [ ] **Step 5: Impeccable re-critique** of the Distances tab with Road (one US model, JADE, `p-median-brazil`) and Super's Distances tab, dual-agent per the `impeccable` critique flow. P1 = 0 and P2 = 0, or each remaining finding has an owner waiver recorded in the changelog (finding id, owner's words, date) in a commit on the bundle branch BEFORE the merge. There is no "listed as open" path and the lead must not infer a waiver.
- [ ] **Step 6:** changelog `### ROAD-5` (gate numbers, host load, flake sightings, critique scores; unmeasured values are `unknown`). Commit `[ROAD-5] QA sweep and close-out gates for road distances`.

---

## Process tasks, finish and ship (tracked; each approval is separate; merge approval is not push approval, push approval is not deploy approval)

- [ ] **P2. Finishing.** After ROAD-5 and only if the re-critique shows zero unresolved P1/P2 (or waivers are recorded): invoke `superpowers:finishing-a-development-branch` (a recommendation only), then **STOP and ask the owner for merge-to-local-main approval**.
- [ ] **P3. Merge, whole-branch review.** On approval: (1) `git fetch`; confirm local `main` is not stale (`git merge-base --is-ancestor <deployed-sha> main`; re-read the live service, do not trust a SHA in a doc); run `git checkout main` ALONE and read its output, then merge `road-distances` (never pipe a git command whose exit code gates the next step); (2) whole-branch review on the merged state by a `fable` reviewer agent; if it returns findings, `git switch road-distances` BEFORE fixing (Step 5a: fixes are a new commit and belong on the branch), re-merge, re-review the delta.
- [ ] **P4. PRIV-1 scan and PR.** `git log origin/main..HEAD -p | grep -i -E '<pattern for emails, IPs, resource ids, keys>'` must come back empty BEFORE pushing (make the push conditional on it, do not read the count afterwards). Push the BRANCH (not `main`) and open a PR against `main`; wait for CI (test, e2e, review checks); the range contains code, so it goes by PR (root CLAUDE.md, Branch discipline step 6). A red check is reported, not merged over.
- [ ] **P5. Merge preparation, in this order** (the PR merge deploys both services, so everything touching production happens BEFORE it, each with its own explicit approval; production DB work needs the `render-ops` skill and explicit consent; never `DROP`/`REASSIGN` the role pair):
  1. `pnpm deploy:preflight -- <deployed-sha>..HEAD`. Expected: schema change YES (`road_distance_cache.ts`, `road_fetch_attempt.ts`; two new tables, no existing table touched), migrations NO, new env var NO (`ORS_API_KEY` already declared; `ORS_BASE_URL` is a comment only). Include its checklist, and the undeployed code in `<live-sha>..HEAD`, in the approval request.
  2. **Read-only production checks** (owner or an approved session runs them; the plan does not): the two queries in spec §10 (Super scenarios with road data and stored pairs; the queued/running set).
  3. **Confirm `ORS_API_KEY` is set on `nos-api`** (R-6; the owner confirms, the key value is never read or printed). It takes effect when the deploy restarts the service.
  4. **Schema push** per `docs/ops/schema-push-before-deploy.md`: the additive alternative (dump DDL from a `nos_dev` built by `drizzle-kit push`, strip psql meta-commands and `SET transaction_timeout`, dry-run on a scratch database, apply with `render psql`, compare object/column/index/FK counts) or the allowlisted `drizzle-kit push` with `sslmode=require`; then verify both tables and the FK by `information_schema` queries, never by the push output; remove any allowlist entry added.
  5. **Empty-queue check immediately before the merge:** `SELECT status, count(*) FROM solve_jobs WHERE status IN ('queued','running') GROUP BY status;` returns no rows (the snapshot now holds a method value the old build cannot parse).
  6. Re-fetch `origin/main`, confirm the PR still merges cleanly, then ask for the **PR-merge approval**, saying exactly: a merge deploys both services; the `nos-api` restart resets in-memory state such as WatBot's monthly-cap flag; the PR link and the CI result; the preflight checklist. On approval merge the PR on GitHub with a merge commit (never squash).
- [ ] **P6. Deploy record.** `list_deploys` for both services; verify `/`, `/chapter-3`, `/super-model`, `/api/healthz`, then run ROAD-V step V1. Append `### ROAD deploy record` to the changelog on a docs-only branch (docs-only ranges may be pushed directly, with their own push approval).
- [ ] **ROAD-V. Post-deploy production verification (R-4).** Spec §12 is the procedure; execute V1 to V6 in order. The owner performs V2, V4 and V5 on throwaway scenarios (the agent never logs in to production and never writes to the production database); the agent does V1, V3 and V6 read-only with the owner's consent. Record in the changelog: HTTP outcomes, pair counts, unroutable counts, elapsed seconds, the V3 median ratio, and the measured facts the code marked UNVERIFIED (path, header, 3,500 limit). On success replace the `UNVERIFIED` comment in `orsClient.ts` in a small follow-up commit (own branch, own PR). On any failure follow the spec §12 decision table and rollback path (kill switch first, then scoped cache delete, then a revert PR), each with its own owner approval.
- [ ] **P7. Super data check after deploy (read-only).** Re-run the first §10 query and compare with P5(2); no row of any user is modified by this bundle (adoption writes only cache rows).
- [ ] **P8. Retro and cleanup.** Run `/harness-retro ROAD-1` (a branch is not finished until it has run). Update the backlog stub `docs/superpowers/plans/2026-12-28-phase-later-p3-road.md` (mark road distances done, link this plan; the 11 P3s remain) and append a pointer in the 2026-12-28 MUX plan's deferred note, on a docs branch. Remove task worktrees and `road-N-work` branches only after read-only proof (`git cherry main <branch>`, clean status, exact-path validation, no live agent) and **explicit owner approval**; `git worktree remove <exact-path>`, never `rm -rf`, never `git branch -D` without a second approval.

## Spec coverage (self-review)

| Spec section | Task |
|---|---|
| R-1..R-6 (§2.1) | R-1/R-3/R-4 in ROAD-1 (client, constant, comment) and ROAD-V; R-2 scope; R-5 P0a, P0b, P2-P5 and ROAD-5; R-6 P5(3) |
| §4 RS-1, RS-2, RS-3 | ROAD-2 (c), Global Constraints |
| §4 RS-4, RS-5, RS-7, RS-8 | ROAD-1 (c), (d), schema, capability |
| §4 RS-6, RS-9 | ROAD-2 (e), ROAD-4 (d); RS-9 asserted by the existing 422 test |
| §5 cache, pair_key | ROAD-1 (a), (e) |
| §6 endpoint, guard, cooldown, client | ROAD-1 |
| §7 resolution, precheck, snapshot, stamp, stale, distance table | ROAD-2 |
| §8 studio, panel, form | ROAD-4 |
| §9 per-model surface | ROAD-4 (c) and ROAD-5 Step 2 |
| §10 Super | ROAD-3 |
| §11 deploy prerequisites | P5 |
| §12 verification, rollback | ROAD-V |
| §13 registration points | ROAD-1 Step 4, ROAD-2 Step 3 |
| §14 risks | ROAD-1 (c) (cap), ROAD-5, ROAD-V, P5(5) |

**Placeholder scan:** no TBD. Where a measurement decides a branch (overlay bytes in ROAD-2 Step 4) the threshold and the action on each side are stated.

**Type consistency:** `ResolvedOverlay`, `RoadCacheEntry`, `pairKey`, `lookupRoad`, `storeRoad`, `withRoadFetchLock`, `claimRoadCooldown`, `planMissingBatches`, `fetchRoadMatrix`, `enumerateRoadPairs`, `RoadFetchResult`, `supportsRoadDistances` are defined once (ROAD-1/ROAD-2) and used with the same names in ROAD-3 and ROAD-4.

**Slicing.** ROAD-1 produces (tables, endpoint, capability) with no consumer; ROAD-2 adds Road resolution while the capability list still hides it; ROAD-3 moves Super (consumer first), then deletes the old endpoint in the same commit; ROAD-4 adds the studio and, last, the `distanceMethods` flip that makes Road visible. No commit leaves a visible Road option without its panel, and no commit leaves a consumer of a removed producer.

**Risks.** (1) The three R-4 facts are unverified until ROAD-V; the kill switch and a single batch constant bound the damage. (2) ROAD-1's tests touch the shared `nos_dev` and global advisory-lock space: they use per-run lock keys, exact-key cleanup and per-test users. (3) ROAD-2 and ROAD-3 change the snapshot's method set: the deploy needs an empty queue (P5(5)). (4) ROAD-3 and ROAD-4 each change testids used by e2e specs; the sweeps are in-task. (5) The e2e gate is load-sensitive; ROAD-5 Step 1 is a precondition. (6) Q-1 (spec §15) is answered at P0b; if the owner vetoes RS-1, ROAD-2's requirement set changes from the full matrix to a status-aware subset and its tests (c) are updated before dispatch.
