# Road Route Shapes (RRT) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Execution in this repo** is agent-team dispatch per `AGENTS.md`.
> - **Bundle branch:** `road-routes` (worktree `/Users/shubhamkr/nos-routes`, base `main` at `7556c2a6`). Every task commit lands on it by cherry-pick.
> - **Worktrees:** the lead pre-creates one locked worktree per task from the current bundle tip:
>   ```bash
>   git worktree add --lock /Users/shubhamkr/nos-routes-N -b rrt-N-work <road-routes tip>
>   ```
>   The lead dispatches **without** `isolation` (root Gotcha: `isolation: "worktree"` is racy). The agent's FIRST Bash command is `cd /Users/shubhamkr/nos-routes-N && git rev-parse --abbrev-ref HEAD`, which must print `rrt-N-work`, else STOP. Keep the base guard `git merge-base --is-ancestor <tip> HEAD`. The lead cherry-picks each task commit onto `road-routes` and re-gates.
> - **Roles:** RRT-1 `backend-engineer` (Sonnet; api-server and `lib/db` only, no contract change). RRT-2, RRT-3 and RRT-4 each cross the OpenAPI/Orval boundary and use `backend-engineer`, who may edit the studio side of the same commit (one commit per contract change, root Gotcha); RRT-2's studio half may be handed to `frontend-engineer` (Sonnet) in the same worktree before the single commit. RRT-5 uses `qa-sdet` (Sonnet) for the e2e root cause and `frontend-engineer` only if the cause is a product defect. RRT-6 uses `qa-sdet` (Sonnet) reviewed by a separate `fable` reviewer agent. Every other task is reviewed by the lead on Opus plus `ponytail:ponytail-review`. No task needs `solver-engineer` (`solve.py` is not edited, root rule 6) or `devops-engineer` (the only `render.yaml` change is a comment, owned by RRT-1).
> - **Never delegate to GLM** (root hard rule #10).
> - Tasks run in the listed order; every commit is green on its own.
> - If an agent stalls on the 600 s watchdog, inspect its worktree read-only (`git status --short`, `git log -1`) and resume it with `SendMessage`. Never re-dispatch.

**Goal:** a Road result's lanes are drawn along the real road on the Result Map for all seven models, from shapes fetched once in the background from ORS Directions into a shared immutable cache, with straight lines and a quiet note as the fallback; plus the Directions admin metric and two ROAD roll-ups (Super unroutable list on reload; super-model e2e D and E).

**Architecture:** two new tables (`road_route_cache`, `road_route_pending`) and a nullable `road_fetch_log.kind`; a pure polyline module (simplify and encode); an ORS Directions client sharing the Matrix client's base-URL, key and test seam; an enqueue function called at solve completion and by the new `GET /scenarios/{id}/road-routes`; a single advisory-locked background worker in `nos-api` throttled to about 34 requests/minute; the studio decodes shapes and passes them to `NetworkMap`, which swaps only the polyline `positions`. Spec: `docs/superpowers/specs/2026-12-31-road-routes-design.md` (read it first; IDs T-n, RT-n and section numbers below refer to it).

**Tech stack:** Express + Drizzle (Postgres, `pg` session advisory locks), Orval-generated client and Zod from `lib/api-spec/openapi.yaml`, React 18 + TanStack Query v5 + react-leaflet, vitest + RTL + supertest, Playwright. `solve.py` is not edited.

## Global Constraints

Owner decisions T-1..T-10 (spec §2) and the still-binding ROAD decisions apply to every task. Verbatim rules:

- **T-1/T-2/T-3:** shapes for all seven models when the displayed result is Road; one shared immutable cache keyed by the Matrix `pair_key` including R-14 routing points; lane colours, dashes and fading unchanged (only `positions` changes).
- **T-4:** fallback is a straight line plus the note "Some lanes shown straight: road shapes unavailable"; solves and distances never depend on shapes; no toast for a shape failure.
- **T-5/T-6:** background fetch after a Road solve; DB-persisted pending list; one worker via advisory lock; about 35/minute (`ROUTE_INTERVAL_MS = 1750`) under the verified 40/minute; Directions quota 2,000/day (owner dashboard, verified); NO daily cap; on 429/403 pause and back off.
- **T-7:** Directions requests appear in the admin Road quota tab through a nullable `road_fetch_log.kind`; every existing Matrix number keeps its meaning.
- **T-8:** root cause before any fix; no `test.skip`, no `@flaky` tag, no retry bump.
- **T-9:** server-side Super unroutable list on reload via an optional `PrecheckResult.roadUnroutable`.
- **T-10:** deferred; do NOT touch `SuperRoadDistancesDialog` beyond what T-9 needs.
- **R-13:** a Directions request carries two coordinates and the key, nothing else; no coordinates or key in any log, error message, fixture or test snapshot.
- **Directions contract (spec §5):** `POST <ORS_BASE_URL>/v2/directions/driving-hgv/geojson`, body `{ coordinates: [[lng, lat], [lng, lat]], instructions: false }`. Hosted base, header and quota are verified; the request/response field names are documented, NOT live-verified (first live call is RRT-V step V8). Tests inject `fetch` (`setOrsFetchForTests`); no task calls the real service and none prints the key.
- **Constants (one place each, in `services/roadRouteConfig.ts`):** `ROUTE_INTERVAL_MS = 1750`, `ROUTE_LOCK_KEY = 7_204_002`, `ROUTE_MAX_ATTEMPTS = 5`, `ROUTE_RATE_PAUSE_MS = 60_000`, `ROUTE_QUOTA_PAUSE_MS = 900_000` (cap `3_600_000`), `ROUTE_REQUEST_TIMEOUT_MS = 20_000`, `ROUTE_LEADER_RETRY_MS = 30_000`, `ROUTE_MAX_POINTS = 600`, `ROUTE_TOLERANCE_DEG = 0.002`, `ROUTE_MAX_ENQUEUE = 1500`, `ORS_DIRECTIONS_DAILY_LIMIT = 2000` (admin).
- **Root rule 1:** never hand-edit `lib/api-zod/src/generated/**` or `lib/api-client-react/src/generated/**`; edit `lib/api-spec/openapi.yaml`, run `pnpm --filter @workspace/api-spec run codegen`, commit spec plus regenerated output together.
- **Root rule 2:** `e2e_accuracy.py` runs unmodified (99/99) in RRT-1 and RRT-6.
- **Root rule 5:** the new endpoint filters by the authenticated `user_id`; non-owned scenario or job is 404, never 403.
- **Root rule 6:** `solve.py` untouched; `SOLVER_CONTRACT_IDENTITY` and `RECOVERY_CONTRACT_IDENTITY` unchanged (no edit to `solve.py`, `cbc_termination.py`, `resultEnvelope.ts`, `solverProcessMessage.ts`). The solve-completion hook is added in `jobRunner.ts` only after the stamp and after `markSucceeded`.
- **No ORS call on any solve or request path:** the worker is the only caller of Directions; a queue failure never fails or delays a solve.
- **Closed unions:** no new `RoadDistancesErrorCode`, no new precheck code. A new closed-union value is one task across TS union, OpenAPI enum and regenerated client; STOP and tell the owner first.
- **A change crossing a layer boundary is ONE commit.** Consumers before producers; no commit leaves a consumer of a removed producer.
- **Test hygiene on the shared `nos_dev`:** cache and pending rows are inserted and deleted by EXACT `pair_key` lists the test created (never `LIKE`, never a table-wide delete); the worker lock key is a per-file test key (`setRoadRouteLockKeyForTests`); never run two vitest at once; a `queued` solve row may be claimed by another session's dispatcher, assert "either active status".
- **Write failures** go through `describeWriteError`/`describeRoadError`, never `err.message`. The shape hook never raises a toast.
- **Density floor:** text at least 12 px, controls at least 24 x 24 px. Sentence case for the note; **desktop and tablet only** (1440 and 768-1180 px).
- **Public repo:** no emails, IPs, production resource ids or secrets in any doc, test, fixture or commit message.

**Per-task obligations (every task unless it says otherwise):**
- **Skills:** invoke `andrej-karpathy-skills:karpathy-guidelines` and `ponytail:ponytail` before writing code, and `ponytail:ponytail-review` before committing (root rule #12; qa-sdet exempt). Neither licenses cutting validation, security or accessibility.
- **Overkill check:** each task opens with a one-line check (root rule 11); answers in the table below.
- **Failing first:** every behaviour change starts with a test that is run and seen to FAIL for the stated reason, then the minimal code, then PASS. The report quotes the failing line.
- **Sweep:** `rg` `artifacts/studio/src` and `artifacts/studio/e2e/` for every testid, string and prop the task changes; fix every hit in the same task.
- **Changelog:** append `### RRT-N: ...` to `docs/CHANGELOG-implementation.md` (bottom, most recent last) in the same commit. Measured numbers only; unmeasured is the literal `unknown`. Never write narrative into `CLAUDE.md` (rule #9).
- **Gate (per task), in this order:**
  1. Zero concurrent vitest, without a `&&` chain: `cnt=$(ps aux | grep "[v]itest" | grep -v "zsh -c" | wc -l | tr -d ' '); [ "$cnt" = "0" ] || echo "vitest busy: $cnt"`
  2. `uptime` (load above ~10 measures the machine: wait); stop leftover dev servers you started (never `pkill`).
  3. `pnpm run typecheck`
  4. `pnpm --filter api-server test; echo "exit=$?"` (RRT-1..4), `pnpm --filter studio test; echo "exit=$?"` (all tasks): check the exit code and the `Unhandled Errors` count. `(cd artifacts/api-server/src/solver && python3 -m pytest tests/ -x)` for RRT-1..4.
  5. `pnpm --filter studio run typecheck:e2e`
  6. Affected e2e specs, ONE Playwright run at a time, always `E2E_BASE_URL=http://localhost:<studio-port>` (without it the run tests a remote deployment; recipe in `artifacts/studio/e2e/CLAUDE.md`), `DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev"` inline.
  Check `docs/superpowers/flake-registry.md` before calling a failure a regression; re-run a failing file twice in isolation; record new sightings there.
- **Commit:** (1) `[ "$(git rev-parse --abbrev-ref HEAD)" != "main" ] || { echo "ON MAIN: commit refused"; exit 1; }`; (2) a static path list `P`, `git add -A -- ${=P}` and check `git diff --cached --name-only` equals `P`; (3) `git commit --only ${=P} -m "[RRT-N] ..."` ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. One task = one commit (rule #4).

## Overkill check (root rule #11) and task table

**Is the bundle overkill? No** (spec §3 has the alternatives table). A durable queue and one worker are what T-5 asks for; each simpler variant (browser fetch, in-solve fetch, in-memory queue, full-resolution storage) fails to bridge the gap.

| Task | Overkill? | Simpler alternative and why it does not bridge the gap |
|---|---|---|
| RRT-1 shapes backend (tables, polyline, client, queue, worker, hook) | No | An in-memory queue loses work on every restart and the Render swap, and double-spends with two processes; storing raw geometry would be hundreds of MB. |
| RRT-2 endpoint + studio drawing | No | One optional prop on `NetworkMap` and one hook; polling uses a `known` count so an unchanged map is a tiny response. |
| RRT-3 admin Directions metric | No | T-7: without it the 2,000/day is invisible; it reuses the existing log table and tab. |
| RRT-4 Super unroutable on reload (T-9) | No | One optional field on a response that already resolves Road; no new endpoint. |
| RRT-5 super-model e2e D and E (T-8) | No | Two red specs on `main` hide real regressions. |
| RRT-6 QA | No | Standing QA rule; the stand-in ORS covers Directions. |
| RRT-V post-deploy verification | No | Directions request/response fields are not live-verified until then. |

## File inventory (read on `7556c2a6`; re-run `rg -n` at task time)

| Area | Files |
|---|---|
| DB | `lib/db/src/schema/{road_distance_cache,road_fetch_log,road_fetch_attempt}.ts` (patterns), `lib/db/src/schema/index.ts`; new `road_route_cache.ts`, `road_route_pending.ts` |
| ORS and queue | `artifacts/api-server/src/services/{orsClient,roadCache,roadPairKey,roadFetchGuard,roadFetchLog,roadFetch,distanceMethod,activeNetwork,adminRoadUsage}.ts`; new `roadPolyline.ts`, `roadRouteConfig.ts`, `orsDirections.ts`, `roadRouteQueue.ts`, `roadRouteWorker.ts`; new `scripts/roadRouteKeys.ts` |
| Server wiring | `src/index.ts` (listen, SIGTERM drain at `:73-106`), `solver/jobRunner.ts` (stamp near `details.distanceMethod`, `markSucceeded`, cache-hit branch), `routes/scenarios.ts` (`distance-table`, `road-distances`, `solve-jobs/:jobId`, `precheck`), `routes/admin.ts`, `render.yaml` (comment only) |
| Contract | `lib/api-spec/openapi.yaml` (`RoadDistancesErrorCode`, `PrecheckResult` `:3349`, `AdminRoadUsage`), Orval output |
| Studio | `src/components/NetworkMap.tsx` (`routeEdges`, `Polyline` block, `routePane`), `src/components/workspace/tabs/OutputMapTab.tsx` (distance-method line, `NetworkMap` call near `:599`, `mapCornerSlot`), `src/lib/copyMapToClipboard.ts`, `src/pages/Workspace.tsx` (`OutputMapTab` call `:4374`, `superUnroutable` `:3225`, `usePrecheckScenario` `:1655`), `src/components/workspace/super/{SuperDistancesTab,SuperReadinessPanel,SuperInputMap}.tsx`, admin Road quota tab; new `src/lib/roadPolyline.ts`, `src/hooks/useRoadRoutes.ts` |
| e2e | `artifacts/studio/e2e/super-model.spec.ts` (`:274-335`), `e2e/CLAUDE.md` (two-server recipe) |

---

## Process tasks, start (tracked; seed as `TaskCreate` entries at execution start; not optional)

- [ ] **P0a. Codex adversarial review of the spec and this plan.** Dispatch `codex:codex-rescue` (or `/codex:adversarial-review`) against both docs and the code pointers. Fold every finding into the spec and plan (fold, do not append; zero open alternatives), commit on `road-routes` as `[RRT-PLAN-2] fold Codex review`. Do not start P0b until folded.
- [ ] **P0b. Owner Lavish review** (manual review goes through the `lavish` skill). Render the spec and plan; the owner answers spec §16 (pre-warm, cold-class expectation, storage). Fold annotations and commit. Execution starts only after the owner approves.
- [ ] **P1. Worktrees and ledger.** Lead asserts `git rev-parse --abbrev-ref HEAD` equals `road-routes`, creates `/Users/shubhamkr/nos-routes-N` per task from the current tip, sets the upstream at the first stable checkpoint (`git push -u origin road-routes`), and seeds `TaskCreate` for every task and process step in this plan (untracked steps get skipped).

## Task RRT-1: Shape backend: tables, polyline, Directions client, queue, worker, solve hook (schema change)

**Role:** backend-engineer. **Overkill:** no. **Schema change: two new tables and one nullable column; production schema push (P5) is MANDATORY before the deploy.** Producer only: no new route, no OpenAPI change, no studio change.

**Files:**
- Create: `lib/db/src/schema/road_route_cache.ts`, `lib/db/src/schema/road_route_pending.ts` (spec §6); modify `lib/db/src/schema/road_fetch_log.ts` (`kind`), `lib/db/src/schema/index.ts` (two exports).
- Create: `artifacts/api-server/src/services/{roadRouteConfig,roadPolyline,orsDirections,roadRouteQueue,roadRouteWorker}.ts` and `src/scripts/roadRouteKeys.ts`.
- Modify: `services/roadFetchLog.ts` (optional `kind`, default `matrix`), `src/index.ts` (start/stop worker), `solver/jobRunner.ts` (enqueue hook, both branches), `render.yaml` (comment block for `ROAD_ROUTES_DISABLED`; nothing declared), `docs/CHANGELOG-implementation.md`.
- Test: `src/__tests__/{roadPolyline,orsDirections,roadRouteQueue,roadRouteWorker,roadRouteSolveHook,roadRouteKeys}.test.ts`.

**Interfaces (Produces):**
```ts
// roadPolyline.ts (pure, no DB import)
export type LngLat = [number, number];
export function simplify(points: LngLat[], tolDeg: number, maxPoints: number): LngLat[];   // Douglas-Peucker; keeps endpoints; doubles tolDeg until <= maxPoints
export function encodePolyline(latLng: [number, number][]): string;                          // Google algorithm, precision 5; input is [lat, lng]
// orsDirections.ts
export function orsDirectionsUrl(): string;                                                  // base logic of orsMatrixUrl + "/v2/directions/driving-hgv/geojson"
export type RouteOutcome =
  | { kind: "shape"; polyline: string }
  | { kind: "no_route" }                                                                      // permanent: 404, or 400 with ORS code 2009/2010/2004
  | { kind: "rate_limited"; retryAfterSec?: number }                                          // 429
  | { kind: "quota" }                                                                         // 403
  | { kind: "failed" };                                                                       // timeout, 5xx, other 4xx, malformed body
export async function fetchRoute(o: { apiKey: string; from: Coord; to: Coord; fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<RouteOutcome>;   // never throws, never echoes the key
// roadRouteQueue.ts
export interface LaneEdge { fromId: string; toId: string; leg?: PairLeg }
export function roadRoutesEnabled(): boolean;                                                // false when ROAD_ROUTES_DISABLED=1 or no ORS_API_KEY
export async function enqueueRoadRoutes(o: { modelId: string; inputs: object; edges: LaneEdge[] }, ex?: Executor): Promise<{ queued: number; cached: number; skipped: number }>;
export function laneKeys(modelId: string, inputs: object, edges: LaneEdge[]): { edge: LaneEdge; key: string; from: Coord; to: Coord }[];   // pure; the one edge-to-key mapper (endpoint reuses it)
// roadRouteWorker.ts
export function startRoadRouteWorker(): void;  export function stopRoadRouteWorker(): Promise<void>;
export function runRoadRouteTick(deps: { now(): number; sleep(ms: number): Promise<void>; fetchImpl?: typeof fetch }): Promise<"worked" | "idle" | "paused">;   // one lane; the loop calls it under the lock
export const setRoadRouteLockKeyForTests: (k: number | null) => void;
```

- [ ] **Step 1: Failing pure tests first.** `roadPolyline.test.ts`: the golden vector and the endpoint/cap properties.
  ```ts
  import { describe, it, expect } from "vitest";
  import { encodePolyline, simplify } from "../services/roadPolyline.js";
  describe("encodePolyline", () => {
    it("matches the Google reference vector", () =>
      expect(encodePolyline([[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]])).toBe("_p~iF~ps|U_ulLnnqC_mqNvxq`@"));
  });
  describe("simplify", () => {
    const line = Array.from({ length: 5000 }, (_, i) => [i / 100, Math.sin(i / 50) * 0.01] as [number, number]);
    it("keeps both endpoints and honours the cap", () => {
      const s = simplify(line, 0.002, 600);
      expect(s[0]).toEqual(line[0]); expect(s.at(-1)).toEqual(line.at(-1)); expect(s.length).toBeLessThanOrEqual(600);
    });
    it("a straight line collapses to its endpoints", () => expect(simplify([[0, 0], [1, 1], [2, 2]], 0.002, 600)).toEqual([[0, 0], [2, 2]]));
  });
  ```
  Run: `pnpm --filter api-server exec vitest run src/__tests__/roadPolyline.test.ts` Expected: FAIL (module not found). Then implement `roadPolyline.ts` (iterative Douglas-Peucker with a stack to avoid recursion limits on 50k-point input; `encodePolyline` rounds `Math.round(x * 1e5)`, delta-encodes, zig-zag, 5-bit chunks `+63`). PASS.
- [ ] **Step 2: Schema and `kind`.** Create the two tables exactly as spec §6 (`text`, `doublePrecision`, `timestamptz`, the `enqueued_at` index); add `kind: varchar("kind").$type<"matrix" | "directions">()` to `road_fetch_log`. Apply to `nos_dev` with `DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev" pnpm --filter @workspace/db push` (local only). `logRoadFetch` gains `kind?: "matrix" | "directions"` passed through (default undefined = NULL = matrix, so every existing call is unchanged).
- [ ] **Step 3: Failing Directions-client tests (`orsDirections.test.ts`), injected fetch only.** Cases: URL from `ORS_BASE_URL` (trailing slash stripped; http refused in production) ends `/v2/directions/driving-hgv/geojson`; request body is exactly `{ coordinates: [[lng, lat], [lng, lat]], instructions: false }` with the key in `Authorization` and nowhere else; a 200 FeatureCollection with a 4-point LineString gives `{ kind: "shape", polyline }` equal to `encodePolyline` of the simplified `[lat, lng]` list; 404 gives `no_route`; 400 with body `{ error: { code: 2009 } }`, `2010` and `2004` give `no_route`; 400 with another code gives `failed`; 429 with `Retry-After: 90` gives `rate_limited` with `retryAfterSec: 90`; 403 gives `quota`; 500, a thrown fetch (timeout), a body that is not a FeatureCollection, and a LineString with fewer than 2 points give `failed`; no thrown value or return value contains the key string (assert on `JSON.stringify`). Run: FAIL. Implement with a small Zod schema for `features[0].geometry.coordinates` (`z.array(z.tuple([z.number().finite(), z.number().finite()]).rest(z.number()))` so an elevation third value is tolerated), `AbortSignal.timeout`, no catch-binding. PASS.
- [ ] **Step 4: Failing queue tests (`roadRouteQueue.test.ts`, real Postgres).** (a) For each of the seven models build a small real scenario input and a result edge list (use the production solve output for `p-median-brazil` and `two-echelon-gold-au` through the existing test helpers, and a hand-built edge list for the others plus ONE test per model class that goes through the production writer: a real `runJob` or `markSucceeded` path in Step 7); assert `laneKeys` equals the independently computed `pairKey(routingPt(from), routingPt(to))` set from `enumerateRoadPairs`; (b) routing points: an edge to C37 (p-median-us) and from the WY mine (transport-coal) yields the REMAPPED key and the pending row stores the remapped coordinates; (c) a lane whose Matrix cache row has `miles NULL` is skipped; a lane with a shape in `road_route_cache` is skipped; a lane with no Matrix row is queued; (d) idempotent: a second call queues 0; (e) JADE per-product duplicate edges give one key; (f) the 1,500 cap; (g) `roadRoutesEnabled()` false (kill switch env, no key) makes `enqueueRoadRoutes` a no-op returning zeros; (h) Super: plants to warehouses and warehouses to customers lanes of a seeded Super input. All fixture rows are created and deleted by exact `pair_key` list. Run: FAIL. Implement `laneKeys` (build the `"<leg ?? ''>|from|to"` index once from `enumerateRoadPairs(modelId, inputs)`), then `enqueueRoadRoutes` (two `inArray` reads through the `Executor`, one `insert ... onConflictDoNothing`). PASS.
- [ ] **Step 5: Failing worker tests (`roadRouteWorker.test.ts`, real Postgres, fake clock and sleep, injected fetch).** (a) one tick processes the oldest row, stores the polyline, deletes the pending row, writes one `road_fetch_log` row with `kind = 'directions'`, `requests 1`, `pairs 1`; (b) `no_route` stores `polyline NULL` and logs `unroutable 1`; (c) 429 returns `paused`, leaves the row untouched, and the next tick before the pause elapses (fake clock) is `paused` without calling fetch, after it resumes; (d) 403 pauses 15 min then 30 min then caps at 60 min; (e) five `failed` outcomes park a row (`attempts = 5`) and a sixth tick skips it; (f) a pending row whose cache row already exists is deleted with NO fetch; (g) serial order by `enqueued_at`; (h) throttle: `sleep` is called with at least `ROUTE_INTERVAL_MS` between two requests; (i) restart: a second worker object over the same table continues; (j) two pools contend for the lock key and exactly one runs; (k) with the new tables absent (rename in a scratch schema or point the executor at a failing stub) the tick returns `idle` and does not throw. Run: FAIL. Implement `runRoadRouteTick` plus the leader loop (`pg_try_advisory_lock` on a dedicated pooled client, released in `finally`/on stop; `ROUTE_LEADER_RETRY_MS` retry). PASS.
- [ ] **Step 6: Wire start/stop.** In `src/index.ts` start the worker after the server is listening and call `stopRoadRouteWorker()` in the SIGTERM drain next to `stopDispatcherScheduler` (read `index.ts:73-106` and `jobRunner.ts:739-883` first and mirror their ordering). Test: a unit test that start is a no-op when `roadRoutesEnabled()` is false.
- [ ] **Step 7: Failing solve-hook tests (`roadRouteSolveHook.test.ts`, real Postgres).** Using the real `enqueueSolveJob` and `runJob` path with the stubbed solver process used by the existing jobRunner tests: (a) a Road solve that publishes leaves pending rows for its edges' lanes; (b) a Textbook solve leaves none; (c) a cache-hit republish of a Road result still enqueues; (d) a superseded or not-owned publish enqueues nothing; (e) `enqueueRoadRoutes` rejecting (mock) does NOT fail the job: the job is `succeeded` and the result is published. Run: FAIL. Implement the hook in `jobRunner.ts`: after `publishOutcome.kind === "published"`, and only when `envelope.details.distanceMethod === "road"`, `await enqueueRoadRoutes({ modelId: input.modelId, inputs: input.inputs, edges: legacy.edges }).catch(() => logger.error("road route enqueue failed"))` (no error binding). PASS. Confirm the MUX-9 pin test (contract identities) is still green.
- [ ] **Step 8: `roadRouteKeys.ts` script and test.** `pnpm --filter api-server exec tsx ./src/scripts/roadRouteKeys.ts <modelId> --result <result.json> [--scenario-inputs inputs.json]` prints `{ model, count, keys }` using `laneKeys`; offline, no DB, no key. Test: the printed set equals the Step 4 expected set for one fixture.
- [ ] **Step 9: `render.yaml` comment and changelog.** Comment documents `ROAD_ROUTES_DISABLED` (not declared; `deploy:preflight` must report no new env var). Changelog `### RRT-1`.
- [ ] **Step 10: Gate** (per-task list, plus `python3 artifacts/api-server/src/solver/tests/e2e_accuracy.py` unmodified 99/99) **and commit** `[RRT-1] road route shapes backend: cache, queue, worker, Directions client`.

## Task RRT-2: `GET /scenarios/{id}/road-routes` and the studio drawing (T-1..T-4)

**Role:** backend-engineer (api half) then frontend-engineer (studio half), one commit. **Overkill:** no.

**Files:**
- Modify: `lib/api-spec/openapi.yaml` (`RoadRoutes`, `RoadRouteShape`, the path with `jobId` and `known` queries; regenerate Orval), `artifacts/api-server/src/routes/scenarios.ts` (handler), `artifacts/studio/src/components/NetworkMap.tsx` (prop `roadShapes`, `positions`), `artifacts/studio/src/components/workspace/tabs/OutputMapTab.tsx` (hook, prop pass-through, note, `resultJobId`), `artifacts/studio/src/pages/Workspace.tsx` (pass the displayed entry's job id), `docs/CHANGELOG-implementation.md`.
- Create: `artifacts/studio/src/lib/roadPolyline.ts`, `artifacts/studio/src/hooks/useRoadRoutes.ts`.
- Test: `artifacts/api-server/src/__tests__/roadRoutesRoute.test.ts`; `artifacts/studio/src/__tests__/{roadPolyline,useRoadRoutes,NetworkMapRoadShapes,OutputMapRoadNote}.test.tsx`.

**Interfaces:**
- Consumes (RRT-1): `laneKeys`, `enqueueRoadRoutes`, `roadRoutesEnabled`, `roadRouteCacheTable`, `roadRoutePendingTable`.
- Produces: `GET /scenarios/{scenarioId}/road-routes?jobId=&known=` returning `RoadRoutes` (spec §9); `decodePolyline(s: string): [number, number][]` (`[lat, lng]`); `useRoadRoutes(scenarioId: number | undefined, jobId: number | undefined, enabled: boolean): { shapes: ReadonlyMap<string, [number, number][]>; pending: number; straight: number; applicable: boolean; polling: boolean; failed: boolean }`; `NetworkMap` prop `roadShapes?: ReadonlyMap<string, [number, number][]>` keyed `"<leg ?? ''>|<fromId>|<toId>"`.

- [ ] **Step 1: Failing route tests (`roadRoutesRoute.test.ts`, supertest, real Postgres).** 404 for another user's scenario; 404 for a `jobId` that belongs to another scenario or user; 404 never 403; locked model answers as the other scenario routes; `applicable: false` and no enqueue for a Textbook result; a Road result with 3 lanes of which 1 cached, 1 matrix-unroutable and 1 uncached gives `cached 1`, `straight 1`, `pending 1` and the uncached lane is now in `road_route_pending` (the heal); `known === cached` returns `routes: null`; `routes` carry `fromId`, `toId`, `leg`, `polyline`; the `jobId` variant reads that job's stored result; a parked row (`attempts = 5`) counts as `straight`; the handler makes no ORS call (injected fetch throws if called); `enabled` false under the kill switch and no enqueue. Run: FAIL (404 route missing).
- [ ] **Step 2: OpenAPI and Orval.** Add the schemas and the operation `getRoadRoutes` (tag `scenarios`); run `pnpm --filter @workspace/api-spec run codegen`; commit regenerated output with the spec.
- [ ] **Step 3: Handler.** Validate `scenarioId`, `jobId`, `known` as non-negative integers (non-integer id is 404, as `road-distances`), load the owned scenario, pick the displayed result (`scenario.result`, or `solve_jobs.result` where `id = jobId AND scenario_id = id AND user_id`), `applicable` only when `details.distanceMethod === "road"` and `edges.length > 0`, `laneKeys` with the CURRENT inputs (RT-6), read cache and pending, call `enqueueRoadRoutes` for lanes neither cached nor pending nor matrix-unroutable, answer. PASS Step 1 tests.
- [ ] **Step 4: Failing studio tests.** `roadPolyline.test.ts`: `decodePolyline` of the Google reference string (the one in Step 1 of RRT-1, which contains one backtick) equals the three golden points within 1e-5. `NetworkMapRoadShapes.test.tsx` (mirror the existing `NetworkMap.test.tsx` harness): with `roadShapes` containing `"|W1|C1"` the rendered `Polyline` `positions` are `[from, ...shape, to]`; without it they are the existing two points; `pathOptions` (colour, weight, opacity, `dashArray`) are identical with and without shapes for a banded lane, a leg-coloured lane and a dimmed lane (T-3); a shape for one lane does not affect another. `useRoadRoutes.test.tsx`: disabled when not Road (no request); polls while `pending > 0` and stops when it reaches 0; sends `known`; keeps the previous `routes` when the response has `routes: null`; stops after the 20-minute unchanged window (fake timers); an HTTP error (including 404) yields `failed: true`, empty shapes and NO toast. `OutputMapRoadNote.test.tsx`: while pending the transient text carries `data-export-exclude`; with `straight > 0` and polling over the caption "Some lanes shown straight: road shapes unavailable" shows and is NOT export-excluded; nothing shows for Textbook, for `applicable: false`, or when all lanes have shapes; font size at least 12 px (class check). Run: FAIL.
- [ ] **Step 5: Implement the studio.** `lib/roadPolyline.ts` (standard 5-bit decoder, precision 5); `useRoadRoutes` over the generated `useGetRoadRoutes` with `refetchInterval` per spec §10 and a ref holding the last full `routes`; `NetworkMap` prop and the single `positions` change inside the existing `routeEdges.map`; `OutputMapTab` calls the hook with `enabled = distanceMethodOf(null, result.details) === "road"`, passes `roadShapes`, renders the caption (`data-testid="road-shapes-note"`) under the distance-method line; `Workspace.tsx` passes `resultJobId` for the history stepper's displayed entry (read the stepper code first; when the displayed entry is the current result pass `undefined`). No other `NetworkMap` behaviour changes. PASS.
- [ ] **Step 6: Sweep and gate.** `rg` `OutputMapTab`, `NetworkMap`, `road-shapes-note`, `output-map-distance-method` in `artifacts/studio/src` and `e2e/`; run `artifacts/studio/e2e/{output-map,mux-ux,quick-fixes}` style specs that touch the map (list them by `rg -l "output-map\|NetworkMap" artifacts/studio/e2e`). Per-task gate.
- [ ] **Step 7: Changelog `### RRT-2`; commit** `[RRT-2] road route shapes on the Result Map: endpoint and drawing`.

## Task RRT-3: Admin Directions metric (T-7)

**Role:** backend-engineer, one commit across api, OpenAPI and the studio panel. **Overkill:** no.

**Files:** modify `artifacts/api-server/src/services/adminRoadUsage.ts` (Matrix queries gain `AND l.kind IS DISTINCT FROM 'directions'`; new Directions aggregation; constant `ORS_DIRECTIONS_DAILY_LIMIT = 2000` beside `ORS_DAILY_REQUEST_LIMIT`), `lib/api-spec/openapi.yaml` (`AdminRoadUsage`: `directionsDailyLimit`, per-day `directionsRequests` and `directionsQuota`, totals `directionsRequests` and `peakDayDirectionsRequests`; all required in the response, tolerated absent by the studio), Orval, the admin "Road quota" tab component under `artifacts/studio/src/components/admin/` (find with `rg -l "Road quota"`), `docs/CHANGELOG-implementation.md`. Test: `adminRoadUsage` api tests and the tab's RTL test.

- [ ] **Step 1: Failing tests.** Seed `road_fetch_log` with Matrix rows (`kind` NULL) and Directions rows (`kind = 'directions'`, `user_id` NULL) across Chicago days; assert every existing Matrix total, the 500 line, `topStudents` and `fetches` are UNCHANGED by the presence of Directions rows (this is the regression the filter prevents), and that the new fields count only Directions rows (a `quota` outcome counted, `peakDayDirectionsRequests` correct, zero-filled days). Studio: the tab renders the Directions tiles ("Directions today of 2,000", "Directions peak day"), a second series, and an `AttentionStrip` entry at 1,000 requests in a day or any Directions `quota` outcome; an old API response without the new fields renders zeros, not NaN.
- [ ] **Step 2: Implement** (spec §11), regenerate Orval, **Step 3: gate and commit** `[RRT-3] admin road quota shows Directions requests`. Changelog `### RRT-3`.

## Task RRT-4: Super's unroutable list survives a reload (T-9)

**Role:** backend-engineer, one commit across api, OpenAPI and studio. **Overkill:** no (spec §12).

**Files:** modify `lib/api-spec/openapi.yaml` (`PrecheckResult.roadUnroutable`, optional array of `RoadPairRef`), Orval, `artifacts/api-server/src/services/precheck.ts` or the Super branch that builds `PrecheckResult` (find with `rg -n "runNetworkEditsPrecheck" artifacts/api-server/src`) and the type, `artifacts/studio/src/pages/Workspace.tsx` (seed `superUnroutable` from `usePrecheckScenario`), `artifacts/studio/src/components/workspace/super/{SuperDistancesTab,SuperReadinessPanel}.tsx` only if the prop wiring needs it, `docs/CHANGELOG-implementation.md`. Test: api precheck route test, `Workspace.Super.test.tsx`.

- [ ] **Step 1: Failing tests.** API: a Super scenario with `distanceMethod: "road"` and one pair cached as `miles NULL` and not overridden: `GET /scenarios/:id/precheck` returns `roadUnroutable` containing exactly that pair; with a saved override on the pair it returns `[]`; a Textbook Super omits the field; the six models omit it. Studio: render Super Workspace with a precheck response carrying `roadUnroutable`, no fetch performed: the D-18 `UnroutablePairsForm` is visible on load (no Run press); after a fresh fetch result with a different list the fetch result shows (fresher), after reload the precheck list shows; saving an override clears the list on the next precheck. Run: FAIL.
- [ ] **Step 2: Implement** (copy `resolved.unroutable` into the response only when the resolution is Road), regenerate Orval, studio seeding. **Step 3: gate and commit** `[RRT-4] Super unroutable pairs survive a reload`. Changelog `### RRT-4`.

## Task RRT-5: super-model e2e D and E (T-8)

**Role:** qa-sdet to find the root cause (frontend-engineer only if it is a product defect). **Overkill:** no. No contract change; one commit.

- [ ] **Step 1: Reproduce.** On a quiet machine (gate step 1 and 2) with one local api plus studio on a private scratch DB per `artifacts/studio/e2e/CLAUDE.md`: `E2E_BASE_URL=http://localhost:<studio-port> pnpm --filter studio exec playwright test e2e/super-model.spec.ts -g "D: CSV set|E: XLSX" --retries=0 --trace on`. Record the failing step, the error, and whether it fails on `main` (`7556c2a6`) in a throwaway worktree too (it did on `18054c07`).
- [ ] **Step 2: Root cause with `superpowers:systematic-debugging`** before any edit: open the trace; inspect the DOM at the failing action (`map-action-edit` for D, the `.cs-marker` right-click for E): is the context menu absent, is the pin selector matching nothing (marker class renamed, cluster grouping, a hidden layer), is the click intercepted by an overlay, or is it a timing race with import and autosave? Write the cause in two sentences in the task report with the trace evidence. If the cause is a product regression larger than this task, STOP and report to the lead.
- [ ] **Step 3: Failing test first.** If the cause is product: a vitest/RTL test on the component that reproduces it (red), then the fix (green). If the cause is the spec's selector or timing: the existing spec is the failing test; fix the selector or add a deterministic wait on the condition (never a fixed sleep), keeping the assertions identical in strength.
- [ ] **Step 4: Verify.** The two tests pass 3 times in a row with `--retries=0`, then the whole `super-model.spec.ts` once; update the flake registry (remove or amend the ROAD-6 entry that lists D and E as failing, citing the fix) and the changelog `### RRT-5` with the cause. **Commit** `[RRT-5] fix super-model e2e D and E (<cause in five words>)`.

## Task RRT-6: Real-browser QA and close-out gates

**Role:** qa-sdet (Sonnet), reviewed by a separate `fable` reviewer agent. **Overkill:** no (standing QA rule). **Files:** `artifacts/studio/e2e/road-routes.spec.ts` (new), a small stand-in ORS test server under `artifacts/studio/e2e/support/` if none exists for Matrix (reuse the ROAD-6 one and add the Directions route), sibling-spec rewrites if any, `docs/CHANGELOG-implementation.md`.

- [ ] **Step 1: Quiet machine and servers.** `uptime`; no leftover servers; vitest count 0; one local api plus studio on a private scratch DB; both new tables applied. NO real ORS key and NO call to the real service: the api runs with `ORS_BASE_URL` pointed at the stand-in HTTP server, which serves Matrix (existing) and `POST /v2/directions/driving-hgv/geojson` returning a scripted multi-point LineString (a bent line between the two points), plus on demand 404 with code 2009, 429, 403 and 500, and an artificial delay per request. Set the worker interval low through a test-only env or the constant's test seam so a run is seconds, not minutes (never in production code paths).
- [ ] **Step 2: Real-browser walk** at 1440 x 900, 1024 x 768 and 768 x 1024, light and dark, on the six distance models plus Super: (1) a Textbook result: straight lanes, no note, no `road-routes` request; (2) a Road result: lanes start straight, "Loading road shapes… N left" shows, lanes redraw along the bent shapes as they arrive, the note disappears when done, band colours/dashes/dimming identical to Textbook (screenshot compare of `pathOptions`-driven styles); (3) stand-in returns 429 then recovers: shapes appear later, no error toast; (4) stand-in 403: lanes stay straight, after polling ends "Some lanes shown straight: road shapes unavailable" shows, solve and distances unaffected; (5) one lane answered 2009: that lane stays straight, the rest draw, final note shows; (6) reload mid-fetch: pending resumes and finishes (restart the api mid-run once: the worker resumes from the table); (7) history stepper: an older Road run draws shapes, a Textbook entry draws straight; (8) PNG export and copy with shapes drawn and with the note shown (inspect the PNG); (9) a second student solving the same Road network sees shapes instantly with no new Directions requests (count them at the stand-in); (10) WY mine and Columbia lanes: the stub from the marker to the routing point is drawn; (11) Super: plant to warehouse and warehouse to customer lanes draw shapes at its caps (500 customers) and the map stays interactive: record first paint and a 5 s pan on the largest case against the budget in spec §15 item 2; (12) admin Road quota tab shows the Directions tiles and series next to Matrix and Matrix numbers are unchanged; (13) Super unroutable pair: reload shows the D-18 form without pressing Run; (14) Compare is unaffected; (15) a new API against the old Studio and the new Studio against an API without the route (stub 404) both draw straight with no toast.
- [ ] **Step 3: Sibling e2e sweep (root Gotcha).** `rg` every testid and string the bundle changed (`road-shapes-note`, `output-map-distance-method`, `output-map`, admin Road quota strings) across `artifacts/studio/e2e/`; confirm each hit passes; rewrite any that fail.
- [ ] **Step 4: Close-out gates, one at a time:** `pnpm gate` (exit 3 means re-run serially with zero concurrent vitest; exit 1 is real); `E2E_BASE_URL=http://localhost:<studio-port> pnpm e2e:gate` once, alone (record passed/flaky/failed and host load; a first-attempt failure that passes on retry is a flake-registry entry); `python3 artifacts/api-server/src/solver/tests/e2e_accuracy.py` (99/99, unmodified) and `e2e_journey.py <API_BASE_URL> <section>` for `auth|dataset|pmedian|transport|delivery|brazil`.
- [ ] **Step 5: Impeccable critique** of the Result Map with shapes (one US model, JADE, Super): P1 = 0 and P2 = 0, or each remaining finding has an owner waiver recorded in the changelog (finding id, owner's words, date) in a commit on the bundle branch BEFORE the merge; the lead must not infer a waiver.
- [ ] **Step 6:** changelog `### RRT-6` (gate numbers, host load, flake sightings, critique scores, first-paint numbers; unmeasured values are `unknown`). Commit `[RRT-6] QA sweep and close-out gates for road route shapes`.

---

## Process tasks, finish and ship (tracked; each approval is separate; merge approval is not push approval, push approval is not deploy approval)

- [ ] **P2. Finishing.** After RRT-6 and only if the critique shows zero unresolved P1/P2 (or waivers are recorded): invoke `superpowers:finishing-a-development-branch` (a recommendation only), then **STOP and ask the owner for merge-to-local-main approval**.
- [ ] **P3. Merge, whole-branch review.** On approval: (1) `git fetch`; confirm local `main` is not stale (`git merge-base --is-ancestor <deployed-sha> main`; re-read the live service, do not trust a SHA in a doc); run `git checkout main` ALONE and read its output, then merge `road-routes` (never pipe a git command whose exit code gates the next step); (2) whole-branch review on the merged state by a `fable` reviewer agent; on findings `git switch road-routes` BEFORE fixing (Step 5a), re-merge, re-review the delta.
- [ ] **P4. PRIV-1 scan and PR.** `git log origin/main..HEAD -p | grep -i -E '<pattern for emails, IPs, resource ids, keys>'` must come back empty BEFORE pushing (make the push conditional on it). Push the BRANCH (not `main`) and open a PR against `main`; wait for CI; the range contains code, so it goes by PR. A red check is reported, not merged over.
- [ ] **P5. Merge preparation, in this order** (the PR merge deploys both services, so everything touching production happens BEFORE it, each with its own explicit approval; production DB work needs the `render-ops` skill and explicit consent; never `DROP`/`REASSIGN` the role pair):
  1. `pnpm deploy:preflight -- <deployed-sha>..HEAD`. Expected: schema change YES (`road_route_cache.ts`, `road_route_pending.ts` new; `road_fetch_log.ts` gains a nullable `kind`), migrations NO, new env var NO (`ROAD_ROUTES_DISABLED` is a comment only). Include its checklist and any undeployed code in `<live-sha>..HEAD` in the approval request.
  2. **Schema push** per `docs/ops/schema-push-before-deploy.md` (the additive alternative: dump DDL from a push-built local DB, strip psql meta-commands and `SET transaction_timeout`, dry-run on a scratch DB, apply with `render psql`, then verify by `information_schema`: 2 new tables with 5 and 6 columns, the new `road_fetch_log.kind` column nullable, the new index). A missed push would make every `road_fetch_log` insert fail (the quota metric goes blind) and the worker log an error per tick; solves stay healthy, but do not rely on that.
  3. **Drain/queue check** immediately before the merge: `SELECT status, count(*) FROM solve_jobs WHERE status IN ('queued','running') GROUP BY status;` returns no rows (no snapshot change here, so this is hygiene, not the ROAD drain protocol), and `SELECT count(*) FROM road_route_pending;` is 0 (the table exists after step 2) so the first run starts clean.
  4. Re-fetch `origin/main`, confirm the PR still merges cleanly, then ask for the **PR-merge approval**, saying exactly: a merge deploys both services; the `nos-api` restart resets in-memory state such as WatBot's monthly-cap flag and the worker's pause state; the PR link and the CI result; the preflight checklist. On approval merge the PR on GitHub with a merge commit (never squash).
- [ ] **P6. Post-deploy checks, then the pre-warm decision.** `list_deploys` for both services, note which went live first (skew-safe, spec §13); verify `/`, `/chapter-3`, `/super-model`, `/api/healthz`; the previous nos-api deploy is deactivated. Then **ROAD-V for shapes (RRT-V)** below. Pre-warm (spec §16 Q1): only with the owner's go.
- [ ] **RRT-V. Post-deploy verification of Directions (by exact pair keys, as ROAD-V).** The agent never logs in to production and never writes to the production database; the owner performs UI steps on a throwaway account (the existing owner-approved throwaway), the agent does read-only checks with the owner's consent (`render-ops`).
  - **V0** deploys live, previous nos-api deactivated. **V1** `/api/healthz` 200; Render logs show the worker started or lost the lock cleanly; no key in any log line.
  - **V2** (before any Road solve) the owner opens the smallest network: a default `two-echelon-gold-au` Road scenario, solves. The agent runs `roadRouteKeys.ts two-echelon-gold-au --result <result.json>` (offline; the owner exports the result JSON or the agent builds the lane set from the model's default optimum) to get the exact key set, runs BEFORE `SELECT count(*) FROM road_route_cache WHERE pair_key = ANY($1)` and `... FROM road_route_pending WHERE pair_key = ANY($1)`, waits for the worker (about 1.75 s per lane), then AFTER on the same set: every key is cached with a polyline or a recorded `NULL`.
  - **V8 (the first live Directions call; spec §5):** record whether the request body and response shape worked as documented (shape count, null count, any `failed` rows in `road_fetch_log` with `kind = 'directions'` and their HTTP status in Render logs), and **replace the "NOT live-verified" text in spec §5 and the `orsDirections.ts` comment with the verification date in a small follow-up commit (own branch, own PR)**. A 404/401/403 or a malformed-response pattern means STOP: owner sets `ROAD_ROUTES_DISABLED=1`, fix on a new branch.
  - **V3** measure `SELECT avg(length(polyline)), max(length(polyline)), count(*) FILTER (WHERE polyline IS NULL) FROM road_route_cache WHERE pair_key = ANY($1)` on that set; report against the 6 KB budget (spec §13) and any `NULL` lane (a 2004 hosted-distance limit shows here).
  - **V4** open the map as the owner: lanes follow roads, colours match Textbook's, the note clears, a PNG export carries the shapes. **V5** admin Road quota tab shows the day's Directions requests next to Matrix; record the number next to the SQL count of `road_fetch_log` rows with `kind = 'directions'` for the same window.
  - **V6** only with the owner's go (spec §16 Q1): pre-warm the default Road solve of each other model one at a time, each with its exact key set, BEFORE/AFTER, and the day's Directions total against 2,000.
  - **Rollback path:** (1) kill switch `ROAD_ROUTES_DISABLED=1` on `nos-api` (owner action; cached shapes still draw); (2) bad shapes: owner-approved `DELETE FROM road_route_cache WHERE pair_key = ANY($1)` with `$1` = (verification keys) MINUS (keys present BEFORE), printed for approval, never a window or table-wide delete; (3) revert PR after the queue check; the tables and column stay.
- [ ] **P7. Deploy record.** Append `### RRT deploy record` to the changelog on a docs-only branch (docs-only ranges may be pushed directly, with their own push approval): PR and merge SHA, deploy order, schema push counts, V-step results with measured numbers, the day's Directions and Matrix totals, storage figures, pre-warm decision.
- [ ] **P8. Retro and cleanup.** Run `/harness-retro RRT-1` (a branch is not finished until it has run). Remove task worktrees and `rrt-N-work` branches only after read-only proof (`git cherry main <branch>`, clean status, exact-path validation, no live agent) and **explicit owner approval**; `git worktree remove <exact-path>`, never `rm -rf`, never `git branch -D` without a second approval citing the proof.

## Spec coverage (self-review)

| Spec item | Task |
|---|---|
| T-1, T-2, RT-1, RT-2 (all models, shared cache, key = Matrix `pair_key`, lanes = edges) | RRT-1 (`laneKeys`, queue tests per model incl. Super and routing points), RRT-2 |
| T-3, RT-5, §10 (styles unchanged, stubs) | RRT-2 Step 4-5 (`pathOptions` identity test), RRT-6 (10) |
| T-4 note, §10 | RRT-2 Step 4-5, RRT-6 (3)-(5), (15) |
| T-5 background, persisted, one worker, throttle (§7, §8) | RRT-1 Steps 4-7 |
| T-6 pause/back off, RT-8 failure ladder | RRT-1 Step 5 (c)-(e) |
| T-7 admin Directions, §11 | RRT-3 |
| T-8 e2e D and E, §12 | RRT-5 |
| T-9 Super reload, §12 | RRT-4 |
| T-10 deferred | Global Constraints (not touched) |
| RT-3 skip matrix-unroutable and cached lanes | RRT-1 Step 4 (c) |
| RT-4 polyline simplify/encode | RRT-1 Step 1 |
| RT-6 current inputs, RT-7 kill switch | RRT-2 Step 1/3, RRT-1 Step 4 (g) |
| §5 Directions contract and verification status | Global Constraints, RRT-1 Step 3, RRT-V V8 |
| §9 endpoint, ownership 404, `known`, heal | RRT-2 |
| §13 rolling deploy, schema push, quota, storage, privacy, rollback | P5, RRT-V, RRT-1 Step 5 (k) |
| §14 test strategy | RRT-1..RRT-6 steps |
| §16 owner questions | P0b, RRT-V V6 |

**Placeholder scan:** no TBD. Where a lookup is needed (admin tab file, history stepper job id, precheck builder) the step gives the exact `rg` command that finds it.

**Type consistency:** `laneKeys`, `enqueueRoadRoutes`, `roadRoutesEnabled`, `runRoadRouteTick`, `fetchRoute`/`RouteOutcome`, `encodePolyline`, `simplify`, `decodePolyline`, `useRoadRoutes`, `roadShapes` prop key format `"<leg ?? ''>|<fromId>|<toId>"` are defined once in RRT-1/RRT-2 and used with the same names afterwards. The golden polyline vector is the Google reference string, identical in the api test and the studio test.

**Slicing.** RRT-1 produces (tables, queue, worker, hook) with no consumer and no contract change; RRT-2 adds the endpoint together with its only consumer, the studio; RRT-3 and RRT-4 each change one response contract together with its consumer; RRT-5 and RRT-6 change no contract. No commit leaves a consumer of a removed producer, and no commit shows a user-visible control without its backend.

**Risks.** (1) The Directions request/response field names are documented but not live-verified (V8; defensive schema; kill switch). (2) The worker runs in the API process: a slow DB or a crash loop is bounded by catching every tick error and sleeping; solves never wait on it. (3) A skipped schema push degrades only the quota log and the worker, never solves; P5 still makes the push mandatory. (4) Map performance with hundreds of long polylines (RRT-6 (11) measures; the response is the tolerance constant). (5) Directions quota (2,000/day) can be exhausted by a cold class day; lanes stay straight and the admin tab shows it. (6) Heal-on-GET writes queue rows from a read (idempotent, cache-only data). (7) e2e coupling: the output-map specs and the distance-method line are shared with ROAD; RRT-6 Step 3 sweeps them. (8) RRT-5's root cause is unknown until measured; if it is a product defect larger than one task it stops and goes to the owner.
