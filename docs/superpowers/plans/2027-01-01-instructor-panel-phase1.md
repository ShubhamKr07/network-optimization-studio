# Instructor Panel, Phase 1 (IPD1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Execution in this repo** is agent-team dispatch per `AGENTS.md`.
> - **Branch:** `ipd-phase1`, created from `main` **after** the docs branch `ipd-prd-v2` (PRD v2 + design spec + this plan) has merged to `main`. Do not start on `ipd-prd-v2`. Every task commit lands on `ipd-phase1` (by cherry-pick from per-task worktrees).
> - **Worktrees:** the lead pre-creates one locked worktree per task from the current bundle tip: `git worktree add --lock /Users/shubhamkr/nos-ipd-N -b ipd1-N-work <ipd-phase1 tip>`. Dispatch WITHOUT `isolation: "worktree"` (root Gotcha: racy). The agent's FIRST Bash command is `cd /Users/shubhamkr/nos-ipd-N && git rev-parse --abbrev-ref HEAD`, which must print `ipd1-N-work`, else STOP. Keep the base guard `git merge-base --is-ancestor <tip> HEAD`. The lead cherry-picks each task commit onto `ipd-phase1` and re-gates.
> - **Roles** (AGENTS.md): each task names its owner. Engineering roles execute on Sonnet and are reviewed by the lead on Opus plus `ponytail:ponytail-review`; qa-sdet executes on Sonnet and is reviewed by a separate `fable`-model reviewer agent (qa-sdet is exempt from karpathy and ponytail). A task that crosses the OpenAPI/Orval boundary is one commit even when two roles touch it: the backend-engineer owns it and the frontend-engineer edits the studio half in the same worktree before the single commit.
> - **Never delegate to GLM** (root hard rule #10).
> - Tasks run in the listed order; every commit is green on its own gate.
> - If an agent stalls on the 600 s watchdog, inspect its worktree read-only (`git status --short`, `git log -1`) and resume it with `SendMessage`. Never re-dispatch.

**Goal:** Instructors can sign up behind an emailed code, be approved by an admin, create a cohort, share a class link or send invites, turn labs off for the class, see 7-day activity, and keep or lose the cohort under a 90-day expiry; admins can edit the WatBot cap, the student daily limit and the email-check lists in a Settings tab.

**Architecture:** Five new tables (`email_codes`, `app_settings`, `instructor_requests`, `cohorts`, `cohort_members`) plus a `solve_jobs` FK/column change; one new gated route family (`routes/instructor.ts`, `requireInstructor`, `loadOwnedCohort`); public/auth routes for codes, join and invites; a typed settings registry read by `watbot/limits.ts`; `lockedFor(req, modelId)` replacing every `isModelLocked` call site; an advisory-locked nightly job (housekeeping and cohort expiry only in Phase 1). Studio gets `/instructor`, `/join/:code`, `/invite`, a code step in sign-up and two admin tabs. The solver is untouched.

**Tech Stack:** Express 5 + Drizzle (Postgres, `pg` session advisory locks), Orval-generated client and Zod from `lib/api-spec/openapi.yaml`, argon2, Resend over `fetch`, React 18 + TanStack Query v5 + wouter + shadcn primitives, vitest + supertest + RTL, Playwright. Spec: `docs/superpowers/specs/2027-01-01-instructor-panel-design.md` (normative; section numbers below refer to it). PRD: `docs/superpowers/specs/2027-01-01-instructor-panel-prd-v2.md`.

## Global Constraints

Verbatim from the spec and the repo; every task's requirements include this section.

- **Phase 1 scope only** (spec §2.1, §3, §4 incl. §4.6, §5, §8, §9 Phase-1 tabs, §10 Phase-1 keys, §11, §12 Phase-1 tests, §13 Phase 1). Nothing from §2.2, §2.3, §6.1 to §6.6 (except the scheduler lock, tick, housekeeping and expiry of §6.3), §7 ships. No `concept`, no `cohort_labels`, no styles, no files, no `nos_try`, no `testingCohort`.
- **`users` is unchanged** (spec §14.1). The account row is created only after the code is confirmed. Login is unchanged (E1).
- **Codes:** 6 digits, valid 10 minutes, 5 tries, 3 sends an hour; stored as HMAC-SHA256(`SESSION_SECRET`, `${id}:${code}`) hex; `browser_hash` = SHA-256 of the 32-byte nonce in the signed cookie `nos_code` (httpOnly, signed, 30 minutes, with **exactly the session cookie's attributes**: `sameSite: none` + `secure` in production, `lax` + not secure otherwise, the same values `setSessionCookie` uses in `routes/auth.ts`; a plain `lax` cookie is not sent cross-site, so confirm would fail on the `onrender.com` URLs); compared with `timingSafeEqual`; a wrong guess increments `tries` through `UPDATE ... RETURNING`; the code appears in the email body only, never the subject; subject is exactly `Your Network Design Labs code`. Per-IP limiter 10 a minute on register and confirm (`makeRateLimiter`, IPv6 keyed by /64 via the existing `clientKey`). These numbers are fixed in code, not settings (spec §10).
- **Email delivery is part of the contract (spec §3.1):** if `sendEmail` throws (including when `RESEND_API_KEY` is unset), `POST /auth/register` and `POST /instructor-requests/start` answer `503 { error: "email_unavailable" }`, set no cookie, and delete the pending row they just wrote (so the failed attempt costs no send and the user can retry). They never answer `202` unless a send succeeded. The API is deliberately NOT made unhealthy at boot over a missing key (`warnOnMissingEmailConfig` stays a log line); the IPD1.16 checklist is what proves the key is set.
- **Invite tokens:** SHA-256 hex of 32 random bytes, the `resetTokens.ts` scheme; links use the URL fragment (`${APP_BASE_URL}/invite#token=<token>`), never a query string; 14-day life; 500 invite emails per instructor per day.
- **Ownership (hard rule 5, security-critical):** every `/instructor/cohorts/:id/**` handler loads the cohort through `loadOwnedCohort` (`WHERE id = $1 AND instructor_id = req.userId`); a miss is 404, never 403. Members are reached only through that row. No endpoint takes a student id; every instructor response is a count or the roster (email, derived status, dates).
- **Gate:** `requireInstructor` answers 404 on EVERY failure (signed out, student, admin, stale terms, deleted account, failed lookup) and checks `role === 'instructor'` exactly. Admins do not get the panel. `instructorRouter` sits right after `adminRouter`, before any router that mounts `requireAuth` path-lessly.
- **Instructor role invariant:** cohort creation locks the caller's `users` row `FOR SHARE` and requires `role = 'instructor'` (404 otherwise); undoing an approval locks that user row `FOR UPDATE` before checking for cohorts and demoting (spec §3.3). A student can never own a cohort.
- **Locks:** `lockedFor(req, modelId)` is `isModelLocked(modelId)` OR `modelId` in `cohorts.models_off` of the caller's open cohort; answer stays 403 `This chapter is locked.`; the check goes AFTER the ownership 404 and BEFORE any write (`lockedModelGuards.test.ts` enforces order). `PATCH .../models` validates every id against the loaded manifests, 422 on an unknown id. New models are absent from `models_off`, so they start on.
- **Expiry (§4.6):** a cohort with no activity for 90 days is deleted; warning at 83 days; `expiry_warned_at` is set only after `sendEmail` succeeds; deletion needs activity at least 90 days old AND `expiry_warned_at` newer than that activity AND at least 7 days old; any instructor write under `/instructor/cohorts/:id/**` sets `touched_at = now()` in the same transaction; reads never do; Keep sets `touched_at = now()` and `expiry_warned_at = NULL`; log `cohort_expired` with the cohort id only. The delete transaction locks the cohort row and its member rows `FOR UPDATE` and recomputes activity on its own connection; a student message or solve committed in the same instant as the delete is NOT guaranteed to save a cohort that already had 90 idle days and a delivered warning (documented ceiling, spec §4.6).
- **Settings (§10, Phase-1 keys only):** `watbot.monthlyCapUsd` (default env `WATBOT_MONTHLY_USD`, else 10; bounds 0 to 500), `watbot.studentDailyLimit` (50; 1 to 500), `emailCheck.universityDomains`, `emailCheck.personalDomains`, `emailCheck.studentHosts` (each at most 5,000 entries, each a valid domain). Resolution: database row, then env var, then default; cached 30 seconds in process; a write invalidates the cache; a write to `watbot.monthlyCapUsd` clears `projectCapFlagged`.
- **Scheduler (§6.3, Phase 1 slice):** lock key `7_204_003` (road keys are 7_204_001 and 7_204_002; the test-only road lock is 7204099); every 15 minutes check America/Chicago local time is 02:00 or later; one pool client holds `pg_try_advisory_lock` for the whole tick and unlocks and releases in `finally`; started from `index.ts` outside tests; housekeeping deletes `email_codes` rows older than 24 hours and runs expiry.
- **Scenario delete (§4.5):** one transaction: delete this scenario's `queued` and `running` jobs; null `input_snapshot`, `result`, `result_summary` on the rest; delete the scenario (the FK then sets `scenario_id` NULL). `changed_inputs` = top-level input keys whose value differs from the model's default scenario inputs at enqueue time; NULL on older rows and for a model with no server-side defaults.
- **Test-user rule:** the public repo carries only `example.edu`/`example.test` style addresses; no real emails, IPs, resource ids or secrets in any doc, test, fixture or commit message.
- **Root rule 1:** never hand-edit `lib/api-zod/src/generated/**` or `lib/api-client-react/src/generated/**`; edit `lib/api-spec/openapi.yaml`, run `pnpm --filter @workspace/api-spec run codegen`, commit spec plus regenerated output together.
- **Root rule 3:** all schema changes here are new tables or nullable/defaulted columns; no two-step NOT NULL protocol is needed. The `solve_jobs` change drops NOT NULL and re-adds an FK (metadata-only).
- **Root rule 5/6:** `solve.py` is not edited; `e2e_accuracy.py` runs unmodified (99/99) at close-out.
- **api-server/CLAUDE.md:** any drizzle call carrying user-authored text or a secret is wrapped in `try { } catch { }` WITH NO error binding (drizzle errors leak params into Sentry/PostHog/logs); never `raw sql\`... OR ...\`` inside `and(...)` (`rawSqlOrGuard.test.ts`); a validation error's text is produced once, by the server, never `ZodError.message`.
- **Studio CLAUDE.md:** write failures go through `describeWriteError`; never render `err.message`; `rawErrorMessageSurface.test.ts` walks `src/`. Desktop and tablet only (1440 and 768 to 1180 px, no phone target); text at least 12 px, controls at least 24 x 24 px.
- **Timestamps:** every new timestamp column is `timestamptz` (`{ withTimezone: true }`); `lib/db/CLAUDE.md`.
- **One task = one commit** (rule #4), message `[IPD1.n] <imperative summary>` ending with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never commit on `main`.

**Per-task obligations (every task unless it says otherwise):**
- **Skills:** invoke `andrej-karpathy-skills:karpathy-guidelines` and `ponytail:ponytail` before writing code and `ponytail:ponytail-review` before committing (root rule #12; qa-sdet exempt). Neither licenses cutting validation, error handling, security or accessibility, and neither overrides a hard rule.
- **Overkill check (root rule #11):** answered in the table below and restated in one line at the top of each task.
- **Failing first:** every behaviour change starts with a test that is run and seen to FAIL for the stated reason, then the minimal code, then PASS. The task report quotes the failing line.
- **Sweep:** `rg` `artifacts/studio/src` and `artifacts/studio/e2e/` for every testid, string and prop the task changes; fix every hit in the same task.
- **Changelog:** append `### IPD1.N: ...` to the bottom of `docs/CHANGELOG-implementation.md` (most recent last) in the same commit. Measured numbers only; unmeasured is the literal `unknown`. Never write narrative into `CLAUDE.md` (rule #9).
- **Gate (per task), in this order:**
  1. Zero concurrent vitest, without a `&&` chain: `cnt=$(ps aux | grep "[v]itest" | grep -v "zsh -c" | wc -l | tr -d ' '); [ "$cnt" = "0" ] || echo "vitest busy: $cnt"`
  2. `uptime` (load above about 10 measures the machine: wait); stop leftover dev servers you started (never `pkill`).
  3. `DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev" pnpm gate` (`scripts/harness/gate.sh`: typecheck, api-server tests, studio tests, solver pytest; exit 3 means a test/hook timeout measured load, so re-run serially with zero concurrent vitest; exit 1 is a real failure). Equivalent four-step form: `pnpm run typecheck && pnpm --filter api-server test && pnpm --filter studio test && (cd artifacts/api-server/src/solver && python3 -m pytest tests/ -x)`.
  4. `pnpm --filter studio run typecheck:e2e` for any task that edits `artifacts/studio/e2e/**`.
  5. Affected Playwright specs, ONE run at a time, always `E2E_BASE_URL=http://localhost:<studio-port>` (without it the run tests a remote deployment; recipe in `artifacts/studio/e2e/CLAUDE.md`), `DATABASE_URL` inline.
  Check `docs/superpowers/flake-registry.md` before calling a failure a regression; re-run a failing file twice in isolation; record new sightings there.
- **Commit:** (1) `[ "$(git rev-parse --abbrev-ref HEAD)" != "main" ] || { echo "ON MAIN: commit refused"; exit 1; }`; (2) stage a static path list `P` with `git add -A -- ${=P}` and check `git diff --cached --name-only` equals `P`; (3) `git commit --only ${=P} -m "[IPD1.N] ..."` ending with the Co-Authored-By line.

**Local database for every task:** `DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev"` inline per command (it does not persist between tool calls). **Production is NEVER touched by a task.** The production schema push happens once, manually, before the deploy, per `docs/ops/schema-push-before-deploy.md` (close-out task IPD1.16).

## Overkill check (root rule #11) and task table

**Is the bundle overkill? No.** Each part answers a stated requirement in PRD v2 or an owner decision (2027-01-01): a code step with no unconfirmed accounts (E1) needs a table, a hash and a cookie; the instructor gate needs a role gate plus ownership; the expiry needs a scheduler. The simpler variants all fail to bridge the gap:

| Task | Overkill? | Simpler alternative and why it does not bridge the gap |
|---|---|---|
| IPD1.1 register-call centralisation | No | Leaving 90 call sites hand-rolled means the register flip edits all of them in one commit; one helper per language makes the flip a one-file change. |
| IPD1.2 schema (5 tables) | No | Putting pending sign-ups in `users` (PRD's original four columns) leaves unconfirmed accounts holding addresses; the owner chose `email_codes`. |
| IPD1.3 solve_jobs activity trail | No | Deleting solve rows with the scenario removes the only record Activity can count; a separate `studio_activity` table duplicates `solve_jobs`. |
| IPD1.4 settings + admin Settings tab | No | Constants in code cannot be changed without a deploy; the owner asked for editable caps and lists. |
| IPD1.5 email check | No | One server implementation (the page never ships a copy of the rules) so the check cannot drift. |
| IPD1.6 smoke on a provisioned account | No | The production smoke registers a throwaway account for its session cookie; after the code flip it cannot, so it must log in instead. |
| IPD1.7 sign-up through a code | No | A client-side code check or an emailed link would not give E1 or the per-IP/per-address limits. |
| IPD1.8 instructor requests + approvals | No | Auto-approving on the email check cannot catch a student ID; PRD requires a human decision. |
| IPD1.9 cohorts, gate, panel shell | No | Cohort CRUD, the gate and the panel route share one contract (`/instructor/cohorts`), so they ship together. |
| IPD1.10 class link, join, invites, roster | No | A link alone cannot add a named student; invites alone cannot serve a 200-student lecture. |
| IPD1.11 labs on or off | No | The existing manifest lock is global; a per-class lock must be per user at the one server check. |
| IPD1.12 activity view | No | One SQL query over existing tables; no new table. |
| IPD1.13 nightly job: expiry | No | A cron outside the app adds an infra dependency; the repo already runs advisory-locked in-process workers. |
| IPD1.14 QA | No | Standing QA rule. |

## Task index (execution order)

| Task | Title | Owner role | One line |
|---|---|---|---|
| P0 to P2 | Process start | lead | Merge precondition, Codex review, Lavish review, branch, worktrees, ledger, local DB baseline. |
| IPD1.1 | Register callers behind one helper per language | qa-sdet | About 90 call sites move to `registerAccount` helpers while register still answers 201. |
| IPD1.2 | Instructor schema | backend-engineer | Five new tables; real-Postgres constraint tests. |
| IPD1.3 | Activity trail on `solve_jobs` | backend-engineer | Nullable `scenario_id` (SET NULL), `changed_inputs`, delete keeps summaries, claim guard. |
| IPD1.4 | Admin settings | backend-engineer + frontend-engineer | Typed registry, admin API, WatBot limits read it, Settings tab. |
| IPD1.5 | Instructor email check | backend-engineer | Prototype rules ported verbatim (every email-check case in the prototype's self-test: 38), one server endpoint. |
| IPD1.6 | Smoke logs in | devops-engineer | The deploy smoke uses a provisioned account instead of registering. |
| IPD1.7 | Sign-up behind an emailed code | backend-engineer + frontend-engineer + qa-sdet | Register 202 (503 `email_unavailable` when the send fails), confirm, keyed hash, limits, code step, guarded e2e DB helper, helper bodies, sibling UI specs. |
| IPD1.8 | Instructor requests and approvals | backend-engineer + frontend-engineer | Existing-account request with a code, admin Approve, Decline, Undo (user-row lock), tab, dialog. |
| IPD1.9 | Gate, cohorts, panel shell | backend-engineer + frontend-engineer | `requireInstructor`, `loadOwnedCohort`, CRUD, X1 account-deletion guard, purge script, `/instructor`. |
| IPD1.10 | Link, join, invites, roster, privacy notice | backend-engineer + frontend-engineer | One join transaction, invite tokens, 500 a day cap, Students tab, join and invite pages. |
| IPD1.11 | Labs on or off per class | backend-engineer + frontend-engineer | `lockedFor` at every call site, auth payload `labsOff`, Models tab, Locked rendering. |
| IPD1.12 | Activity view | backend-engineer + frontend-engineer | One SQL query, membership-window attribution, counts only. |
| IPD1.13 | Nightly job and cohort expiry | backend-engineer + frontend-engineer | Advisory-locked tick, 83-day warning, 90-day deletion, banner, Keep. |
| IPD1.14 | Real-browser QA and sibling sweep | qa-sdet | Six-test Playwright spec, full `e2e:gate`, sibling-spec grep. |
| IPD1.15 | Whole-branch review | lead (Opus) + fable for qa-sdet's diff | Runs on the MERGED state, close-out step 6. |
| IPD1.16 | Close-out | lead, owner approvals | Merge, review, PR and CI, preflight (incl. `RESEND_API_KEY` by name), privacy copy and terms decision, production schema push, separate deploy approval, retro. Three explicit STOPs; the privacy copy blocks the merge. |

## File structure (read on `ipd-prd-v2` at `0b2bece2`; re-run `rg -n` at task time)

| Area | Create | Modify |
|---|---|---|
| DB | `lib/db/src/schema/instructor.ts` | `lib/db/src/schema/{index,solve_jobs}.ts` |
| api-server services | `services/{emailCodes,emailCheck,settings,cohorts,cohortJoin,cohortActivity,cohortExpiry,changedInputs,authUser,instructorRequests}.ts`, `jobs/nightly.ts`, `lib/{cohortEmail,codeEmail}.ts` | `services/deleteAccount.ts`, `watbot/limits.ts`, `services/adminMetrics.ts` |
| api-server routes | `routes/{instructor,emailCodes,cohortJoin}.ts` | `routes/{auth,admin,index,scenarios,watbot,superNetwork,distanceBands}.ts`, `middlewares/{auth,lockedModel}.ts`, `solver/jobRunner.ts`, `index.ts` |
| Contract | none | `lib/api-spec/openapi.yaml`, Orval output |
| Studio | `pages/auth/{JoinPage,InvitePage}.tsx`, `components/auth/CodeStep.tsx`, `components/{InstructorAccessDialog,PrivacyNoticeNote}.tsx`, `pages/instructor/*.tsx`, `pages/admin/{InstructorRequestsTab,SettingsTab}.tsx`, `lib/chapterLock.ts` | `App.tsx`, `pages/auth/SignIn.tsx`, `pages/admin/AdminDashboard.tsx`, `pages/Landing.tsx`, `components/{AppShell,AccountLinks,DeleteAccountDialog}.tsx`, `components/workspace/watbot/WatBotPanel.tsx` |
| Tests | per task | `__tests__/lockedModelGuards.test.ts`, `__tests__/adminRouteGuards.test.ts` (unchanged invariant), studio `SignIn.test.tsx`, `App.test.tsx`, `AppShell.test.tsx`, `DeleteAccountDialog.test.tsx`, `Landing.test.tsx` |
| e2e and ops | `e2e/helpers/registerAccount.ts`, `e2e/instructor-panel.spec.ts` | `e2e/*.spec.ts` (register call sites), `e2e/CLAUDE.md`, `scripts/src/deploy/checks/{cookieAttributes,fetchCredentials,pythonSolverPresent}.ts`, `scripts/measurement/*.mjs`, `solver/tests/e2e_journey.py` |

## Deviations from the spec found in the real code (hard rule #8; each is repeated in the task that applies it)

1. **`solve_jobs` has six CHECK constraints, not five** (`CK_solve_jobs_failure_reason`, `_failure_stage`, `_error_code`, `_error_detail_bytes`, `_requested_gap_source`, `_requested_time_limit_source`). None reads `scenario_id`, `input_snapshot`, `result` or `result_summary`, so none needs relaxing (IPD1.3 proves it with a test).
2. **The server has no per-model default scenario inputs.** Defaults live in the studio (`defaultInputsForModel`, `Workspace.tsx`). The only server copy is `watbot/eval/defaultInputs.json`, parity-tested against the studio, with one documented deviation (`p-median-brazil.singleSource` is `false` there, `true` in the studio). IPD1.3 builds `changed_inputs` from that file plus the inverse of the deviation; `super-model` has no server defaults, so its rows get NULL.
3. **`lockedFor` signature is `lockedFor(req, modelId)`**, not `(userId, modelId)`: the spec asks for memoisation on `req`, which needs the request.
4. **`POST /auth/register` with `inviteToken` becomes `POST /auth/register/invite`.** One operation, one success status (register is always `202`, the invite sign-up is `201` with a session); a polymorphic `201 | 202` operation generates an ambiguous client type.
5. **`emailCheck.personalDomains` seeds only the literal personal domains** (`me.com`, `mac.com`, `proton.me`, `mail.com`). The prototype's `PERSONAL` regex also matches `<provider>.<any tld>` (for example `gmail.co.uk`); a finite list cannot reproduce that, so the provider-name pattern stays in code ("pattern rules stay in code", spec §3.2) and the setting extends it with literal domains. See Owner decision 3.
6. **The prototype's self-test has 38 email-check assertions, not the 90 an earlier draft of the spec said** (counted from the LIVE prototype, `/Users/shubhamkr/.claude/jobs/eb2f4c5b/tmp/live/proto-live.html`: 26 `checkEmail` results, 1 rule assertion, 11 `linkEmail` cases; its other `console.assert` lines test file limits, group sizes, understanding and settings validation, which belong to other tasks). All 38 are ported verbatim, and spec §3.2 and §12 now say "every email-check case in the prototype's self-test (38 cases)".
7. **No "account page" exists in the studio.** "Ask for instructor access" lives in the home footer `AccountLinks` (where Delete my account lives) as a dialog.
8. **Names are collected only for instructor sign-up** (first and last name), because `GET /join/:code/info` needs an `instructorName`; student sign-up is unchanged. An existing account that becomes an instructor with no name shows as "Your instructor".
9. **`GET /auth/user` and the login/confirm responses also carry `cohort: { id, name } | null`** next to `labsOff` (spec §4.4 names only `labsOff`); the WatBot first-open privacy notice (§5) needs to know the cohort.
10. **The production smoke cannot register an account any more** (`scripts/src/deploy/checks/cookieAttributes.ts` registers and captures the session). IPD1.6 switches it to a provisioned smoke account (Owner decision 1).
11. **About 90 call sites post to `/auth/register` expecting `201` and a session cookie** (35 api-server test files, about 55 Playwright specs, `e2e_journey.py`, measurement scripts, the WatBot test set). The spec does not mention this; IPD1.1 and IPD1.7 handle it.
12. **The NULL-scenario claim guard uses `failure_stage = 'dispatch'`, not the spec's original `'claim'`** (a new stage value changes `RECOVERY_CONTRACT_IDENTITY` and would fail in-flight jobs across the deploy). Spec §4.5 is amended to say `'dispatch'` (IPD1.3).
13. **A local-only `EMAIL_DRY_RUN=1` switch is added to `sendEmail`** (IPD1.7). Because register now answers 503 when the mailer throws, every local run that registers accounts without a Resend key (the api-server fixtures, the e2e gate, the standalone scripts) needs a way to make the mailer succeed without sending. The switch is ignored when `NODE_ENV === "production"`, so it can never silence production mail.
14. **Playwright DB helpers are guarded** by the existing purge guard (`assertPurgeableDatabase`, moved to a shared module, IPD1.14), and the purge script learns the `ipd-` prefix on `example.edu` (IPD1.9).

## Owner decisions (2027-01-01, Lavish plan review; these replace the earlier open questions)

1. **Smoke account (IPD1.16).** Claude creates the production smoke student account itself, immediately BEFORE the deploy, using the CURRENT register endpoint (no mailbox needed while it is still live), and only after the owner approves that specific production write at the deploy stop. Credentials go to the operator's shell as `SMOKE_EMAIL` / `SMOKE_PASSWORD`, never to the repo, a log or a commit.
2. **Privacy Notice copy and Terms version (hard STOP at IPD1.16 Step 10).** The owner supplies the final cohort privacy-notice copy at the merge stop; it replaces `COHORT_PRIVACY_NOTICE` (marked `// PLACEHOLDER-COPY`) on the branch. **`CURRENT_TERMS_VERSION` is NOT bumped**: only the public Privacy Notice page is updated, nobody is logged out, and the re-login smoke step is dropped.
3. **Personal-mail matching (Deviation 5).** Keep the provider-name-times-any-ending pattern in code, AND keep `emailCheck.personalDomains` as an admin-editable list of EXTRA personal domains, checked in addition to the pattern. Nothing the prototype stops may pass.
4. **Email delivery.** Keep the 503 `email_unavailable` behaviour and the IPD1.16 checklist line confirming `RESEND_API_KEY` is set on `nos-api` by name. The owner states the key is set (password reset uses it today). No boot-time alert.
5. **Code-cookie cross-origin check.** Keep the parity unit test only; no two-origin Playwright test. Add a post-deploy check to IPD1.16's smoke: after the deploy, with the same deploy approval, Claude completes ONE real sign-up through an emailed code on production (studio origin to API origin), using a Mailosaur test inbox address (never a personal address), then deletes that account with the existing delete-account flow. A failure blocks closing the deploy as verified and is reported, not retried silently.

---

## Process tasks, start (tracked; seed as `TaskCreate` entries at execution start; not optional)

- [ ] **P0a. Merge precondition.** Confirm `ipd-prd-v2` has merged to `main` (`git merge-base --is-ancestor ipd-prd-v2 main`); `git fetch` and confirm local `main` is not stale vs `origin/main`.
- [x] **P0b. Codex adversarial review of this plan** (done 2027-01-01, 11 findings folded, commit `c6bcb4f6`) (`codex:codex-rescue` or `/codex:adversarial-review`) against the spec and the code pointers; fold every finding into this plan (fold, do not append) and commit on the docs branch as `[IPD1-PLAN] fold Codex review`.
- [x] **P0c. Owner Lavish review** of the plan (done 2027-01-01): decisions recorded above; owner approved the plan and the docs-branch merge.
- [ ] **P1. Branch, worktrees and ledger.** From `main`: `git switch -c ipd-phase1` (assert `git rev-parse --abbrev-ref HEAD` prints `ipd-phase1`), set the upstream at the first stable checkpoint (`git push -u origin ipd-phase1`), create `/Users/shubhamkr/nos-ipd-N` per task as above, and seed `TaskCreate` for every task and process step in this plan.
- [ ] **P2. Local database baseline.** `DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev" pnpm --filter @workspace/db push` reports "No changes detected" on a clean `main` checkout, so a later diff is yours. Record `uptime` and the vitest-process count.

## Task IPD1.1: Centralise every `/auth/register` caller behind one helper per language (behaviour-preserving)

**Role:** qa-sdet (test and script code only; no production code changes). **Overkill check:** no, and it is the cheapest way to make IPD1.7's register flip a one-file edit per language instead of a 90-site edit inside the largest commit of the bundle. **Producer/consumer order:** consumers first; `routes/auth.ts` is untouched here.

**Why this task exists (found in the code, not in the spec):** `POST /auth/register` currently answers `201` with a session cookie, and about 90 call sites rely on that: 35 api-server test files (`rg -l '"/api/auth/register"' artifacts/api-server/src`), about 55 Playwright specs, `e2e/support/road-qa-lib.mjs`, `e2e/scripts/capture-solved-results.ts`, `scripts/measurement/{seed-cohort,prepare-cache,solve-burst}.mjs`, `migrations/watbotTestSet.ts`, `solver/tests/e2e_journey.py`. After IPD1.7 `register` answers `202 { pending: true }` and no session, so every one of them must go through a helper that finishes the code step. This task moves them to named helpers while `register` still answers `201`; IPD1.7 then changes the helper bodies only.

**Files:**
- Create: `artifacts/api-server/src/__tests__/fixtures/registerAccount.ts`
- Create: `artifacts/studio/e2e/helpers/registerAccount.ts`
- Create: `artifacts/api-server/src/__tests__/registerCallSites.test.ts`
- Modify (mechanical, see steps): every file listed by `rg -l 'auth/register'` under `artifacts/api-server/src/__tests__`, `artifacts/api-server/src/solver/__tests__`, `artifacts/api-server/src/migrations/watbotTestSet.ts`, `artifacts/studio/e2e`, `scripts/measurement`, `artifacts/api-server/src/solver/tests/e2e_journey.py`, except the allow-list below.
- Do NOT modify: `artifacts/api-server/src/routes/auth.ts`, `scripts/src/deploy/**` (IPD1.6 owns the smoke).

**Interfaces:**
- Produces (api-server vitest): `registerAccount(body: RegisterBody): Promise<import("supertest").Response>` in `fixtures/registerAccount.ts`; the returned response has the same shape as today's `201` register response (`status`, `body.user.id`, `headers["set-cookie"]`).
- Produces (Playwright): `registerAccount(request: APIRequestContext, opts: { data: Record<string, unknown> }): Promise<APIResponse>` in `e2e/helpers/registerAccount.ts`; same drop-in shape as `page.request.post("/api/auth/register", opts)`.
- Produces (standalone scripts): a local `registerAccount` function in each file (see step 6).

**Allow-list (the register contract itself is the subject; these keep raw calls and are rewritten by IPD1.7):** `__tests__/auth.test.ts`, `__tests__/authLookupLeak.test.ts`, `__tests__/termsConsentIntegration.test.ts`, `e2e/terms-consent.spec.ts` (drives the sign-up UI), and the two helper files.

- [ ] **Step 1: Take the baseline count**

Run:
```bash
cd /Users/shubhamkr/network-optimization-studio
rg -c 'auth/register' artifacts scripts --glob '!**/node_modules/**' --glob '!**/generated/**' --glob '!**/dist/**' | sort > /tmp/ipd1-register-before.txt
wc -l /tmp/ipd1-register-before.txt; awk -F: '{s+=$2} END {print s " call lines"}' /tmp/ipd1-register-before.txt
```
Expected: roughly 70 files and a call-line total in the high 100s (the exact numbers are the baseline you record in the changelog entry; do not guess them).

- [ ] **Step 2: Write the failing guard test**

Create `artifacts/api-server/src/__tests__/registerCallSites.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// IPD1.1 -- after IPD1.7 `POST /auth/register` answers 202 and no session. Every caller that only needs an
// ACCOUNT goes through a registerAccount helper so a contract change is a one-file edit. This guard walks the tree
// (not a named file list) and names its exceptions in an asserted allow-list, each with a reason.
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const ROOTS = ["artifacts/api-server/src", "artifacts/studio/e2e", "scripts/measurement"];
const SKIP = new Set(["node_modules", "dist", "generated", "report", ".auth", "routes"]);
const EXT = /\.(ts|mjs|py)$/;

const ALLOWED: Record<string, string> = {
  "artifacts/api-server/src/__tests__/fixtures/registerAccount.ts": "the vitest helper itself",
  "artifacts/studio/e2e/helpers/registerAccount.ts": "the Playwright helper itself",
  "artifacts/api-server/src/__tests__/auth.test.ts": "the register contract is the subject",
  "artifacts/api-server/src/__tests__/authLookupLeak.test.ts": "register 500 paths are the subject",
  "artifacts/api-server/src/__tests__/termsConsentIntegration.test.ts": "terms consent at register is the subject",
  "artifacts/api-server/src/__tests__/registerCallSites.test.ts": "this guard names the literal",
  "artifacts/studio/e2e/terms-consent.spec.ts": "drives the sign-up UI",
};
// Standalone scripts keep their own `registerAccount` function (they cannot import a test fixture): the literal may
// appear in them ONLY inside a function with that name.
const LOCAL_HELPER = new Set([
  "artifacts/api-server/src/migrations/watbotTestSet.ts",
  "artifacts/api-server/src/solver/tests/e2e_journey.py",
  "artifacts/studio/e2e/scripts/capture-solved-results.ts",
  "artifacts/studio/e2e/support/road-qa-lib.mjs",
  "scripts/measurement/seed-cohort.mjs",
  "scripts/measurement/prepare-cache.mjs",
  "scripts/measurement/solve-burst.mjs",
]);

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return SKIP.has(e.name) ? [] : walk(join(dir, e.name));
    return EXT.test(e.name) ? [join(dir, e.name)] : [];
  });
}
const files = ROOTS.flatMap((r) => walk(join(REPO, r))).map((f) => relative(REPO, f));
const LITERAL = /auth\/register/;

describe("every register caller goes through a registerAccount helper", () => {
  it("walks a non-vacuous tree", () => {
    expect(files.length).toBeGreaterThan(150);
    expect(files.some((f) => f.endsWith("fixtures/registerAccount.ts"))).toBe(true);
  });

  it("no file outside the allow-list names the register path", () => {
    const offenders = files.filter((f) => !(f in ALLOWED) && !LOCAL_HELPER.has(f) && LITERAL.test(readFileSync(join(REPO, f), "utf8")));
    expect(offenders).toEqual([]);
  });

  it("a standalone script names the path only inside a function called registerAccount", () => {
    const bad = [...LOCAL_HELPER].filter((f) => {
      const src = readFileSync(join(REPO, f), "utf8");
      const lines = src.split("\n");
      const hits = lines.map((l, i) => (LITERAL.test(l) ? i : -1)).filter((i) => i >= 0);
      return hits.some((i) => !lines.slice(Math.max(0, i - 12), i + 1).some((l) => /registerAccount|register_account/.test(l)));
    });
    expect(bad).toEqual([]);
  });

  it("every allow-list entry still exists (a deleted file must leave the list)", () => {
    for (const f of [...Object.keys(ALLOWED), ...LOCAL_HELPER]) expect(files).toContain(f);
  });
});
```

- [ ] **Step 3: Run it and see it FAIL for the right reason**

Run: `cd /Users/shubhamkr/network-optimization-studio && pnpm --filter api-server exec vitest run src/__tests__/registerCallSites.test.ts`
Expected: FAIL at "no file outside the allow-list names the register path" with a long offender list (about 85 files), and FAIL at "walks a non-vacuous tree" only if the helper does not exist yet (it does not): `expect(files.some(... registerAccount.ts)).toBe(true)` fails. Quote both lines in the report.

- [ ] **Step 4: Create the two helpers**

`artifacts/api-server/src/__tests__/fixtures/registerAccount.ts`:
```ts
import request from "supertest";
import app from "../../app.js";

export interface RegisterBody {
  email: string;
  password: string;
  acceptTerms?: boolean;
  [extra: string]: unknown;
}

/**
 * Creates an account the way a student does and returns the supertest Response of the call that created it
 * (status 201, `body.user`, session cookie in `set-cookie`). Today that is one POST. IPD1.7 changes the body of this
 * function (register, then confirm with the emailed code); callers do not change.
 */
export async function registerAccount(body: RegisterBody) {
  return request(app).post("/api/auth/register").send(body);
}
```
`artifacts/studio/e2e/helpers/registerAccount.ts`:
```ts
import type { APIRequestContext, APIResponse } from "@playwright/test";

/**
 * Drop-in for `page.request.post("/api/auth/register", { data })`: creates an account and returns the response of the
 * call that created it (status 201, session cookie stored on `request`). IPD1.7 changes this body only.
 */
export async function registerAccount(request: APIRequestContext, opts: { data: Record<string, unknown> }): Promise<APIResponse> {
  return request.post("/api/auth/register", opts);
}
```

- [ ] **Step 5: Mechanical codemod for the api-server tests**

Run (one shell, repo root). The perl pattern covers both the single-line and the two-line `.post(...)\n.send(` shapes; the import path is computed per directory:
```bash
cd /Users/shubhamkr/network-optimization-studio
ALLOW='__tests__/auth.test.ts|__tests__/authLookupLeak.test.ts|__tests__/termsConsentIntegration.test.ts|__tests__/registerCallSites.test.ts|fixtures/registerAccount.ts'
for f in $(rg -l 'request\(app\)\s*\.post\("/api/auth/register"\)' artifacts/api-server/src --glob '*.test.ts' --glob 'fixtures/*.ts' | grep -Ev "$ALLOW"); do
  perl -0pi -e 's/request\(app\)\s*\.post\("\/api\/auth\/register"\)\s*\.send\(/registerAccount(/g' "$f"
  case "$f" in
    artifacts/api-server/src/__tests__/fixtures/*) imp='./registerAccount.js' ;;
    artifacts/api-server/src/__tests__/*) imp='./fixtures/registerAccount.js' ;;
    artifacts/api-server/src/solver/__tests__/*) imp='../../__tests__/fixtures/registerAccount.js' ;;
    *) echo "UNHANDLED PATH $f"; continue ;;
  esac
  # insert the import after the last top-level import line
  perl -0pi -e 'my $i = q{import { registerAccount } from "'"$imp"'";}; s/((?:^import [^\n]*\n(?:\s+[^\n]*\n)*?)*^import [^\n]*from "[^"]+";\n)(?!import)/$1$i\n/m' "$f"
done
rg -n 'auth/register' artifacts/api-server/src --glob '*.test.ts' --glob 'fixtures/*.ts' | rg -v 'auth.test.ts|authLookupLeak|termsConsentIntegration|registerCallSites|fixtures/registerAccount'
```
Expected: the final `rg` prints nothing. If a file prints (an unusual shape such as `.post(` on a variable), edit it by hand to call `registerAccount({...})`; keep the argument object unchanged. If `registerAccount` is imported twice or the import landed inside a multi-line import, fix by hand: `pnpm --filter api-server run typecheck` names every such file.

- [ ] **Step 6: Standalone scripts get a local `registerAccount` function (named exactly that, so the guard accepts them)**

Edit each file so its register call sits inside a function `registerAccount` (Python: `register_account`); behaviour stays identical. Exact shapes:
- `artifacts/api-server/src/migrations/watbotTestSet.ts` line 39: replace the inline `await fetch(`${baseUrl}/api/auth/register`, ...)` by `const reg = await registerAccount(baseUrl, email, randomUUID());` and add above the enclosing function:
```ts
async function registerAccount(baseUrl: string, email: string, password: string): Promise<Response> {
  return fetch(`${baseUrl}/api/auth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, acceptTerms: true }) });
}
```
- `artifacts/studio/e2e/scripts/capture-solved-results.ts` line 46 (`const reg = await api("POST", "/auth/register", {...})`): wrap as `async function registerAccount(email: string) { return api("POST", "/auth/register", { email, password: "correcthorse1", acceptTerms: true }); }` and call `registerAccount(email)`.
- `artifacts/studio/e2e/support/road-qa-lib.mjs` lines 67 and 155: both `await api.post("/api/auth/register", { data: {...} })` become `await registerAccount(api, email)` with one definition in the same file: `async function registerAccount(api, email) { return api.post("/api/auth/register", { data: { email, password: "correcthorse1", acceptTerms: true } }); }`.
- `scripts/measurement/seed-cohort.mjs` line 99, `prepare-cache.mjs` line 60, `solve-burst.mjs` line 33: each `await post("/api/auth/register", {...})` becomes `await registerAccount(post, email, pw)` with `async function registerAccount(post, email, pw) { return post("/api/auth/register", { email, password: pw, acceptTerms: true }); }` defined in the same file (use the file's own variable names for email and password).
- `artifacts/api-server/src/solver/tests/e2e_journey.py` lines 202, 217, 221, 780: define `def register_account(email, password): return POST("/auth/register", {"email": email, "password": password, "acceptTerms": True})` near the other helpers (after `POST` is defined) and call it at the four sites (the short-password site at 217 keeps its invalid password argument). The status assertions stay as they are.

- [ ] **Step 7: Mechanical codemod for the Playwright specs**

```bash
cd /Users/shubhamkr/network-optimization-studio/artifacts/studio
for f in $(rg -l 'page\.request\.post\("/api/auth/register"' e2e --glob '*.spec.ts' | grep -v 'terms-consent.spec.ts'); do
  perl -0pi -e 's/page\.request\.post\("\/api\/auth\/register",\s*/registerAccount(page.request, /g' "$f"
  perl -0pi -e 's/^(import [^\n]*from "\.\/fixtures";\n)/$1import { registerAccount } from ".\/helpers\/registerAccount";\n/m' "$f"
done
rg -n 'auth/register' e2e | rg -v 'terms-consent.spec|helpers/registerAccount|scripts/capture|support/road-qa'
rg -L 'helpers/registerAccount' $(rg -l 'registerAccount\(' e2e --glob '*.spec.ts')
```
Expected: the first `rg` prints nothing; the last prints nothing (every file that calls `registerAccount(` imports it). A spec that imports `test` from `@playwright/test` instead of `./fixtures` has no import line yet: add `import { registerAccount } from "./helpers/registerAccount";` by hand.

- [ ] **Step 8: Run the guard, then the type checks**

Run:
```bash
cd /Users/shubhamkr/network-optimization-studio
pnpm --filter api-server exec vitest run src/__tests__/registerCallSites.test.ts
pnpm run typecheck && pnpm --filter studio run typecheck:e2e
python3 -m py_compile artifacts/api-server/src/solver/tests/e2e_journey.py && echo py-ok
node --check artifacts/studio/e2e/support/road-qa-lib.mjs && node --check scripts/measurement/seed-cohort.mjs && node --check scripts/measurement/prepare-cache.mjs && node --check scripts/measurement/solve-burst.mjs && echo mjs-ok
```
Expected: guard PASS (4 tests); typecheck clean; `py-ok`; `mjs-ok`.

- [ ] **Step 9: Run the affected suites unchanged-green**

Run (zero concurrent vitest first): `DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev" pnpm --filter api-server test; echo "exit=$?"` then the Python journey against a local api-server: start it (`DATABASE_URL=... PORT=3001 pnpm --filter api-server run dev` in another shell), run `python3 artifacts/api-server/src/solver/tests/e2e_journey.py http://localhost:3001 auth`, expect the auth section to pass, stop the server. Run two Playwright specs end to end as a smoke of the codemod: `E2E_BASE_URL=http://localhost:<studio-port> DATABASE_URL=... pnpm --filter studio exec playwright test e2e/feedback.spec.ts e2e/watbot.spec.ts` (recipe in `artifacts/studio/e2e/CLAUDE.md`).
Expected: api-server tests exit 0 with the same pass count as before the task (record it); the journey auth section passes; both specs pass.

- [ ] **Step 10: Changelog and commit**

Append `### IPD1.1: register callers behind one helper per language` to `docs/CHANGELOG-implementation.md` with the Step 1 baseline numbers and the post-task numbers (`rg -c` again), the allow-list, and the rule: "IPD1.7 changes the helper bodies only". Commit on `ipd-phase1`:
```bash
cd /Users/shubhamkr/network-optimization-studio
[ "$(git rev-parse --abbrev-ref HEAD)" != "main" ] || { echo "ON MAIN: commit refused"; exit 1; }
git add -A -- artifacts scripts docs/CHANGELOG-implementation.md
git diff --cached --name-only   # must list only test/script/e2e files, the two helpers, the guard and the changelog
git commit -m "[IPD1.1] route every /auth/register caller through a registerAccount helper

Behaviour-preserving: register still answers 201. IPD1.7 changes the helper bodies only.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

**Definition of Done:** guard test green and non-vacuous; `rg 'auth/register'` over the three roots returns only the allow-list and the seven standalone helpers; gate green (`pnpm gate`, 0 concurrent vitest); two Playwright specs and the journey auth section green; changelog appended in the same commit.

## Task IPD1.2: Schema for the instructor panel (five new tables)

**Role:** backend-engineer. **Overkill check:** no; additive tables only, no consumer yet, so nothing can break. **Schema change: five new tables; the production push is MANDATORY before the deploy (IPD1.16), never part of this task.**

**Files:**
- Create: `lib/db/src/schema/instructor.ts`
- Modify: `lib/db/src/schema/index.ts` (one export line)
- Test: `artifacts/api-server/src/__tests__/instructorSchema.test.ts` (real Postgres)

**Interfaces:**
- Produces (exported from `@workspace/db`): `emailCodesTable`, `appSettingsTable`, `instructorRequestsTable`, `cohortsTable`, `cohortMembersTable`; types `EmailCode`, `InstructorRequest`, `Cohort`, `CohortMember`; `type EmailCodePayload`.
- Consumes: `usersTable` from `./auth.js`.

- [ ] **Step 1: Write the failing test**

Create `artifacts/api-server/src/__tests__/instructorSchema.test.ts`:
```ts
// IPD1.2 -- real Postgres. Requires DATABASE_URL (local nos_dev). Every row this file inserts is deleted by exact id.
import { describe, it, expect, afterAll } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import { randomUUID } from "node:crypto";
import { pool, usersTable, db, emailCodesTable, appSettingsTable, instructorRequestsTable, cohortsTable, cohortMembersTable } from "@workspace/db";
import { inArray } from "drizzle-orm";

const userIds: string[] = [];
async function user(tag: string): Promise<string> {
  const [u] = await db.insert(usersTable).values({ email: `ipd12-${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test` }).returning();
  userIds.push(u!.id);
  return u!.id;
}
afterAll(async () => {
  // cohorts first: instructor_id is ON DELETE RESTRICT; members cascade from cohorts
  if (userIds.length) await pool.query("delete from cohorts where instructor_id = any($1)", [userIds]);
  if (userIds.length) await db.delete(usersTable).where(inArray(usersTable.id, userIds));
  await pool.query("delete from email_codes where email like 'ipd12-%'");
  await pool.query("delete from app_settings where key like 'ipd12.%'");
});

const TABLES = [emailCodesTable, appSettingsTable, instructorRequestsTable, cohortsTable, cohortMembersTable];

describe("declared schema", () => {
  it("every timestamp column is timestamptz (lib/db/CLAUDE.md)", () => {
    let seen = 0;
    for (const t of TABLES) {
      for (const c of getTableConfig(t).columns.filter((c) => c.columnType === "PgTimestamp")) {
        seen++;
        expect(c.getSQLType(), `${getTableConfig(t).name}.${c.name}`).toBe("timestamp with time zone");
      }
    }
    expect(seen).toBe(14); // non-vacuity: 3 + 1 + 2 + 3 + 5 timestamptz columns
  });
});

describe("live catalog and constraints (the pushed database, not the declaration)", () => {
  it("the five tables exist with the expected key columns", async () => {
    const { rows } = await pool.query(
      "select table_name, column_name, data_type from information_schema.columns where table_name = any($1) and column_name in ('code_hash','link_code','invite_token_hash','faculty_url','touched_at','expiry_warned_at')",
      [["email_codes", "cohorts", "cohort_members", "instructor_requests"]],
    );
    const have = rows.map((r: { table_name: string; column_name: string }) => `${r.table_name}.${r.column_name}`).sort();
    expect(have).toEqual(["cohort_members.invite_token_hash", "cohorts.expiry_warned_at", "cohorts.link_code", "cohorts.touched_at", "email_codes.code_hash", "instructor_requests.faculty_url"]);
  });

  it("email_codes: purpose CHECK, one pending row per (purpose, email), user_id cascades", async () => {
    const u = await user("ec");
    const base = { payload: {}, code_hash: "x", browser_hash: "y" };
    const ins = (purpose: string, email: string, uid: string | null) =>
      pool.query("insert into email_codes (id, purpose, email, user_id, payload, code_hash, browser_hash, code_ends_at) values ($1,$2,$3,$4,$5,$6,$7, now() + interval '10 minutes')",
        [randomUUID(), purpose, email, uid, base.payload, base.code_hash, base.browser_hash]);
    await expect(ins("bogus", "ipd12-a@example.test", null)).rejects.toMatchObject({ code: "23514" });
    await ins("signup", "ipd12-a@example.test", null);
    await expect(ins("signup", "ipd12-a@example.test", null)).rejects.toMatchObject({ code: "23505" });
    await ins("instructor_request", "ipd12-a@example.test", u); // same address, other purpose: allowed
    await pool.query("delete from users where id = $1", [u]);
    const { rows } = await pool.query("select count(*)::int c from email_codes where email = 'ipd12-a@example.test' and purpose = 'instructor_request'");
    expect(rows[0].c).toBe(0); // user_id ON DELETE CASCADE
    userIds.splice(userIds.indexOf(u), 1);
  });

  it("instructor_requests: URL CHECK, status CHECK, at most one WAITING row per user", async () => {
    const u = await user("ir");
    const ins = (url: string, status = "waiting") =>
      pool.query("insert into instructor_requests (user_id, faculty_url, check_result, status) values ($1,$2,'pass',$3)", [u, url, status]);
    await expect(ins("ftp://x.example.edu/p")).rejects.toMatchObject({ code: "23514" });
    await expect(ins("https://x.example.edu/p", "maybe")).rejects.toMatchObject({ code: "23514" });
    await ins("https://x.example.edu/p");
    await expect(ins("https://x.example.edu/q")).rejects.toMatchObject({ code: "23505" });
    await ins("https://x.example.edu/q", "declined"); // a decided row does not count against the partial index
  });

  it("cohorts: name and threshold CHECKs, RESTRICT on the instructor, members cascade", async () => {
    const u = await user("co");
    const ins = (name: string, cols: Record<string, number> = {}) => {
      const names = ["instructor_id", "name", "link_code", ...Object.keys(cols)];
      const vals = [u, name, randomUUID(), ...Object.values(cols)];
      return pool.query(`insert into cohorts (${names.join(",")}) values (${vals.map((_, i) => "$" + (i + 1)).join(",")}) returning id`, vals);
    };
    await expect(ins("   ")).rejects.toMatchObject({ code: "23514" });
    await expect(ins("ok", { mistake_min_students: 1 })).rejects.toMatchObject({ code: "23514" });
    await expect(ins("ok", { topic_min_share: 0 })).rejects.toMatchObject({ code: "23514" });
    const { rows } = await ins("Class A");
    const cohortId = rows[0].id as number;
    await expect(pool.query("delete from users where id = $1", [u])).rejects.toMatchObject({ code: "23503" }); // RESTRICT
    await pool.query("insert into cohort_members (cohort_id, user_id, email, joined_at) values ($1, $2, 'ipd12-m@example.test', now())", [cohortId, u]);
    await pool.query("delete from cohorts where id = $1", [cohortId]);
    const left = await pool.query("select count(*)::int c from cohort_members where cohort_id = $1", [cohortId]);
    expect(left.rows[0].c).toBe(0);
  });

  it("cohorts defaults: link on, no labs off, thresholds 25 and 2, touched_at now, not yet warned", async () => {
    const u = await user("cd");
    const [c] = await db.insert(cohortsTable).values({ instructorId: u, name: "Defaults", linkCode: randomUUID() }).returning();
    expect(c).toMatchObject({ linkOn: true, modelsOff: [], mistakeMinShare: 25, mistakeMinStudents: 2, topicMinShare: 25, topicMinStudents: 2, expiryWarnedAt: null });
    expect(Math.abs(c!.touchedAt.getTime() - Date.now())).toBeLessThan(60_000);
  });

  it("cohort_members: one OPEN class per student, one open row per address per class", async () => {
    const u = await user("cm");
    const s = await user("cms");
    const mk = async (name: string) => (await db.insert(cohortsTable).values({ instructorId: u, name, linkCode: randomUUID() }).returning())[0]!.id;
    const a = await mk("A"), b = await mk("B");
    const join = (cohort: number, email: string, joined: boolean, left = false) =>
      pool.query("insert into cohort_members (cohort_id, user_id, email, joined_at, left_at) values ($1, $2, $3, $4, $5)",
        [cohort, joined ? s : null, email, joined ? new Date() : null, left ? new Date() : null]);
    await join(a, "ipd12-s@example.test", true);
    await expect(join(b, "ipd12-s2@example.test", true)).rejects.toMatchObject({ code: "23505" }); // second open class
    await join(b, "ipd12-s@example.test", true, true); // a closed row is fine
    await join(a, "ipd12-x@example.test", false);
    await expect(join(a, "ipd12-x@example.test", false)).rejects.toMatchObject({ code: "23505" }); // same address open twice
  });

  it("app_settings: key primary key, updated_by set null when the user is deleted", async () => {
    const u = await user("as");
    await db.insert(appSettingsTable).values({ key: "ipd12.k", value: 5, updatedBy: u });
    await expect(pool.query("insert into app_settings (key, value) values ('ipd12.k', '6')")).rejects.toMatchObject({ code: "23505" });
    await pool.query("delete from users where id = $1", [u]);
    const { rows } = await pool.query("select updated_by from app_settings where key = 'ipd12.k'");
    expect(rows[0].updated_by).toBeNull();
    userIds.splice(userIds.indexOf(u), 1);
  });
});
```

- [ ] **Step 2: Run it to see it FAIL**

Run: `cd /Users/shubhamkr/network-optimization-studio && DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev" pnpm --filter api-server exec vitest run src/__tests__/instructorSchema.test.ts`
Expected: FAIL at import: `emailCodesTable` (and the other four) are not exported from `@workspace/db`, so every test fails with `undefined`/a TypeError.

- [ ] **Step 3: Write the schema**

Create `lib/db/src/schema/instructor.ts`:
```ts
import { sql } from "drizzle-orm";
import {
  boolean, check, index, integer, jsonb, pgTable, serial, smallint, text, timestamp, uniqueIndex, uuid, varchar,
} from "drizzle-orm/pg-core";
import { usersTable } from "./auth.js";

// IPD1 -- Instructor Panel Phase 1 (spec 2027-01-01-instructor-panel-design.md §2.1). All timestamps are timestamptz
// (lib/db/CLAUDE.md). Every FK names its ON DELETE behaviour. Additive only: no existing table changes here.

/** What a pending email code carries until it is confirmed (spec §2.1). */
export type EmailCodePayload =
  | { firstName?: string; lastName?: string; passwordHash: string; wantsInstructor: boolean; facultyUrl?: string; joinLinkCode?: string }
  | { facultyUrl: string };

// A pending sign-up or instructor request, until its 6-digit code is confirmed. The account row does not exist yet
// for 'signup', so an unconfirmed sign-up never holds an address in `users`.
export const emailCodesTable = pgTable("email_codes", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  purpose: varchar("purpose").notNull(), // 'signup' | 'instructor_request'
  email: varchar("email").notNull(),     // lower-cased and trimmed by the writer
  userId: varchar("user_id").references(() => usersTable.id, { onDelete: "cascade" }), // instructor_request only
  payload: jsonb("payload").$type<EmailCodePayload>().notNull(),
  // HMAC-SHA256(SESSION_SECRET, `${id}:${code}`) hex. Keyed because six digits are only 10^6 values.
  codeHash: varchar("code_hash").notNull(),
  browserHash: varchar("browser_hash").notNull(), // SHA-256 of the nonce in the signed cookie nos_code
  codeEndsAt: timestamp("code_ends_at", { withTimezone: true }).notNull(),
  tries: smallint("tries").notNull().default(0),
  sends: smallint("sends").notNull().default(1),
  windowStartedAt: timestamp("window_started_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("CK_email_codes_purpose", sql`${t.purpose} IN ('signup', 'instructor_request')`),
  uniqueIndex("UQ_email_codes_purpose_email").on(t.purpose, t.email),
]);

// Admin-editable configuration (spec §10).
export const appSettingsTable = pgTable("app_settings", {
  key: varchar("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedBy: varchar("updated_by").references(() => usersTable.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const instructorRequestsTable = pgTable("instructor_requests", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  facultyUrl: varchar("faculty_url", { length: 2048 }).notNull(),
  checkResult: varchar("check_result").notNull(), // 'pass' | 'flag'
  flagReason: varchar("flag_reason"),             // admin-only; never serialised to the requester
  status: varchar("status").notNull().default("waiting"), // 'waiting' | 'approved' | 'declined'
  decidedBy: varchar("decided_by").references(() => usersTable.id, { onDelete: "set null" }),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("CK_instructor_requests_url", sql`${t.facultyUrl} ~ '^https?://'`),
  check("CK_instructor_requests_check_result", sql`${t.checkResult} IN ('pass', 'flag')`),
  check("CK_instructor_requests_status", sql`${t.status} IN ('waiting', 'approved', 'declined')`),
  uniqueIndex("UQ_instructor_requests_waiting").on(t.userId).where(sql`${t.status} = 'waiting'`),
]);

export const cohortsTable = pgTable("cohorts", {
  id: serial("id").primaryKey(),
  // RESTRICT backs X1 in the database, not only in the route: an instructor with a cohort cannot be deleted.
  instructorId: varchar("instructor_id").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  name: varchar("name", { length: 120 }).notNull(),
  term: varchar("term", { length: 60 }),
  studentDomain: varchar("student_domain", { length: 253 }), // lower-cased by the writer
  linkCode: varchar("link_code").notNull().unique(),         // 16 random bytes, base64url; plain because the instructor copies it
  linkOn: boolean("link_on").notNull().default(true),
  modelsOff: text("models_off").array().notNull().default(sql`'{}'::text[]`),
  mistakeMinShare: smallint("mistake_min_share").notNull().default(25),
  mistakeMinStudents: smallint("mistake_min_students").notNull().default(2),
  topicMinShare: smallint("topic_min_share").notNull().default(25),
  topicMinStudents: smallint("topic_min_students").notNull().default(2),
  touchedAt: timestamp("touched_at", { withTimezone: true }).notNull().defaultNow(), // last instructor change or Keep (spec §4.6)
  expiryWarnedAt: timestamp("expiry_warned_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("CK_cohorts_name", sql`length(btrim(${t.name})) > 0`),
  check("CK_cohorts_mistake_share", sql`${t.mistakeMinShare} BETWEEN 1 AND 100`),
  check("CK_cohorts_mistake_students", sql`${t.mistakeMinStudents} >= 2`),
  check("CK_cohorts_topic_share", sql`${t.topicMinShare} BETWEEN 1 AND 100`),
  check("CK_cohorts_topic_students", sql`${t.topicMinStudents} >= 2`),
  index("IDX_cohorts_instructor").on(t.instructorId),
]);

export const cohortMembersTable = pgTable("cohort_members", {
  id: serial("id").primaryKey(),
  cohortId: integer("cohort_id").notNull().references(() => cohortsTable.id, { onDelete: "cascade" }),
  userId: varchar("user_id").references(() => usersTable.id, { onDelete: "cascade" }),
  email: varchar("email").notNull(), // lower-cased
  inviteTokenHash: varchar("invite_token_hash"), // SHA-256 hex of 32 random bytes (resetTokens.ts scheme)
  inviteSentAt: timestamp("invite_sent_at", { withTimezone: true }),
  inviteEndsAt: timestamp("invite_ends_at", { withTimezone: true }),
  joinedAt: timestamp("joined_at", { withTimezone: true }),
  leftAt: timestamp("left_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  // One open class per student; one open row per address in a class. The status is derived, never stored (spec §2.1).
  uniqueIndex("UQ_cohort_members_open_class").on(t.userId).where(sql`${t.joinedAt} IS NOT NULL AND ${t.leftAt} IS NULL`),
  uniqueIndex("UQ_cohort_members_open_email").on(t.cohortId, t.email).where(sql`${t.leftAt} IS NULL`),
  index("IDX_cohort_members_cohort").on(t.cohortId),
]);

export type EmailCode = typeof emailCodesTable.$inferSelect;
export type InstructorRequest = typeof instructorRequestsTable.$inferSelect;
export type Cohort = typeof cohortsTable.$inferSelect;
export type CohortMember = typeof cohortMembersTable.$inferSelect;
```
In `lib/db/src/schema/index.ts` add after the last export: `export * from "./instructor.js";`

- [ ] **Step 4: Push the schema to the LOCAL database and prove it**

Run:
```bash
cd /Users/shubhamkr/network-optimization-studio
DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev" pnpm --filter @workspace/db push
DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev" pnpm --filter @workspace/db push   # second run
```
Expected: the first run applies five `CREATE TABLE`s and their indexes (no destructive prompt, because nothing is dropped); the second prints `No changes detected`. If drizzle-kit asks to confirm a data-loss statement, STOP: that means the diff touches an existing table and the task is wrong.

- [ ] **Step 5: Run the test to see it PASS, then the lib typecheck**

Run: `DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev" pnpm --filter api-server exec vitest run src/__tests__/instructorSchema.test.ts && pnpm run typecheck:libs`
Expected: 8 tests PASS; typecheck clean. Falsify one assertion before trusting it: temporarily change `"restrict"` to `"cascade"` in the schema, re-run the RESTRICT test (it must fail), revert.

- [ ] **Step 6: Gate, changelog, commit**

Run `DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev" pnpm gate`. Append `### IPD1.2: instructor schema (five tables)` to `docs/CHANGELOG-implementation.md` including the line "production push pending: IPD1.16". Commit with the static path list `P = lib/db/src/schema/instructor.ts lib/db/src/schema/index.ts artifacts/api-server/src/__tests__/instructorSchema.test.ts docs/CHANGELOG-implementation.md` and message `[IPD1.2] add the instructor-panel tables`.

**Definition of Done:** `push` twice (applies, then "No changes detected"); live-catalog test green and falsified once; `pnpm gate` green with 0 concurrent vitest; changelog appended; no production command run.

## Task IPD1.3: Activity trail on `solve_jobs` (nullable scenario FK, `changed_inputs`, delete keeps summaries)

**Role:** backend-engineer. **Overkill check:** no; this is the one contract that lets Activity (IPD1.12) count a deleted scenario's solves, so schema, writer, the claim guard, the delete route and the three readers ship together (root Gotcha: a change crossing a layer boundary is one commit). **Schema change: `solve_jobs.scenario_id` becomes nullable with `ON DELETE SET NULL`; new nullable `changed_inputs text[]`. The production push is MANDATORY before the deploy (IPD1.16).**

**Files:**
- Modify: `lib/db/src/schema/solve_jobs.ts` (the `scenarioId` column; one new column)
- Create: `artifacts/api-server/src/services/changedInputs.ts`
- Modify: `artifacts/api-server/src/solver/jobRunner.ts` (`BuildSolveJobValuesParams`/`buildSolveJobValues` `:322-348`, `enqueueScenarioSolve` `:417-492`, `claimAndRun` `:1641-1665`, one test-only export)
- Modify: `artifacts/api-server/src/routes/scenarios.ts` (`router.delete("/scenarios/:scenarioId"` `:393-435`)
- Modify: `artifacts/api-server/src/routes/solveHistory.ts` (`:43-66`), no change needed in `landingSummary.ts` (INNER JOIN already drops orphans) but a test pins it
- Test: `artifacts/api-server/src/__tests__/changedInputs.test.ts`, `artifacts/api-server/src/__tests__/scenarioDeleteKeepsSolves.test.ts` (real Postgres)

**Interfaces:**
- Produces: `MODEL_DEFAULT_INPUTS: Record<string, Record<string, unknown>>`; `computeChangedInputs(modelId: string, inputs: Record<string, unknown>): string[] | null` (`null` when the model has no server-side defaults); `BuildSolveJobValuesParams.changedInputs?: string[] | null`; `export const claimAndRunForTests = claimAndRun` in `jobRunner.ts`; `solveJobsTable.changedInputs`; `SolveJob.scenarioId: number | null`.
- Consumes: `watbot/eval/defaultInputs.json` (read by the parity test only; the service carries a TS constant because `import.meta.url`-relative reads and JSON imports are fragile under the esbuild bundle, `api-server/CLAUDE.md`).

**Findings that change the spec's instructions (hard rule 8):**
1. `solve_jobs` has **six** CHECKs, and none reads `scenario_id`, `input_snapshot`, `result` or `result_summary`; nothing to relax. The test below proves it by performing the NULLing.
2. The spec says a claimed job with a NULL scenario is marked failed with `failure_stage = 'claim'`. `'claim'` is not in `CK_solve_jobs_failure_stage`, and adding it means editing `solverProcessMessage.ts`, which is hashed into `RECOVERY_CONTRACT_IDENTITY` (`recoveryContractIdentity.ts:170`): every job queued across the deploy would then fail with a version mismatch. The guard uses the existing stage `'dispatch'` (reason `internal_error`, code `SOLVE_FAILED`); spec §4.5 has been amended to say `'dispatch'` and why, so the plan and the normative text now agree (the alternative, a new `'claim'` stage with a versioned recovery identity and a compatibility plan, was rejected).
3. The server has no per-model default inputs (defaults live in the studio). `MODEL_DEFAULT_INPUTS` mirrors `watbot/eval/defaultInputs.json`, which `studio/src/__tests__/watbotEvalDefaults.test.ts` already proves equals `defaultInputsForModel`, except Brazil's documented `singleSource: false` deviation, which is reversed here. `super-model` has no server defaults, so its jobs get `changed_inputs = NULL`.

- [ ] **Step 1: Write the failing unit test**

Create `artifacts/api-server/src/__tests__/changedInputs.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { MODEL_DEFAULT_INPUTS, computeChangedInputs } from "../services/changedInputs.js";

describe("MODEL_DEFAULT_INPUTS parity", () => {
  // Chain of custody: studio defaultInputsForModel == defaultInputs.json (+ Brazil deviation, studio test) == this constant.
  const file = JSON.parse(readFileSync(new URL("../watbot/eval/defaultInputs.json", import.meta.url), "utf8")) as Record<string, Record<string, unknown>>;
  it("equals the WatBot eval defaults with the Brazil deviation reversed", () => {
    expect(MODEL_DEFAULT_INPUTS).toEqual({ ...file, "p-median-brazil": { ...file["p-median-brazil"], singleSource: true } });
  });
  it("covers the seven dataset models and not super-model", () => {
    expect(Object.keys(MODEL_DEFAULT_INPUTS).sort()).toEqual(
      ["delivery-teaching-us", "max-coverage-us", "p-median-brazil", "p-median-us", "transport-coal", "two-echelon-gold-au", "two-echelon-jade-us"]);
  });
});

describe("computeChangedInputs", () => {
  const d = MODEL_DEFAULT_INPUTS["p-median-us"]!;
  it("an untouched scenario has no changed inputs", () => {
    expect(computeChangedInputs("p-median-us", { ...d })).toEqual([]);
  });
  it("lists the top-level keys whose value differs, sorted", () => {
    expect(computeChangedInputs("p-median-us", { ...d, p: 5, capacityMode: "uniform", uniformCapacity: 9 })).toEqual(["capacityMode", "p", "uniformCapacity"]);
  });
  it("compares arrays by value, not identity", () => {
    expect(computeChangedInputs("p-median-us", { ...d, distanceBands: [200, 400, 800, 1600] })).toEqual([]);
    expect(computeChangedInputs("p-median-us", { ...d, distanceBands: [200, 400, 800, 1700] })).toEqual(["distanceBands"]);
  });
  it("keys the defaults file does not carry count only when they hold a non-empty list (added entities)", () => {
    expect(computeChangedInputs("p-median-us", { ...d, addedWarehouses: [], distanceOverrides: [], distanceMethod: "textbook" })).toEqual([]);
    expect(computeChangedInputs("p-median-us", { ...d, addedWarehouses: [{ id: "W9" }] })).toEqual(["addedWarehouses"]);
  });
  it("a key missing from the inputs is not a change", () => {
    const { p: _p, ...rest } = d;
    expect(computeChangedInputs("p-median-us", rest)).toEqual([]);
  });
  it("Brazil's real default (single source on) reads as unchanged", () => {
    expect(computeChangedInputs("p-median-brazil", { ...MODEL_DEFAULT_INPUTS["p-median-brazil"] })).toEqual([]);
    expect(computeChangedInputs("p-median-brazil", { ...MODEL_DEFAULT_INPUTS["p-median-brazil"], singleSource: false })).toEqual(["singleSource"]);
  });
  it("a model with no server-side defaults answers null, never a guess", () => {
    expect(computeChangedInputs("super-model", { anything: 1 })).toBeNull();
    expect(computeChangedInputs("no-such-model", {})).toBeNull();
  });
});
```
Run: `pnpm --filter api-server exec vitest run src/__tests__/changedInputs.test.ts`. Expected: FAIL, cannot resolve `../services/changedInputs.js`.

- [ ] **Step 2: Write `services/changedInputs.ts`**

```ts
import { isDeepStrictEqual } from "node:util";

// IPD1.3 -- the model's default scenario inputs, as a new scenario gets them (spec §2.1 `changed_inputs`).
// A TS constant, not a JSON import: see api-server/CLAUDE.md on bundled paths. changedInputs.test.ts proves this equals
// watbot/eval/defaultInputs.json (with Brazil's documented singleSource deviation reversed), which the studio's
// watbotEvalDefaults.test.ts proves equals defaultInputsForModel. super-model is absent on purpose: no server defaults.
export const MODEL_DEFAULT_INPUTS: Record<string, Record<string, unknown>> = {
  "p-median-us": { p: 3, distanceBands: [200, 400, 800, 1600], capacityMode: "none", uniformCapacity: null, warehouseOverrides: [], customerOverrides: [], gap: 0, timeLimitSec: 120 },
  "max-coverage-us": {
    p: 3, highServiceDistMi: 450, maxDistMi: 3400, avgServiceDistCapMi: 650, coverageFloorDemand: 0, gap: 0, timeLimitSec: 120, capacityMode: "none",
    distanceBands: [450, 900, 1800, 3400], warehouseOverrides: [], customerOverrides: [], addedWarehouses: [], addedCustomers: [], distanceOverrides: [],
  },
  "p-median-brazil": {
    p: 7, distanceBands: [500, 1000, 2000, 4000], capacityMode: "uniform", uniformCapacity: 20000000, warehouseOverrides: [], customerOverrides: [],
    gap: 0, timeLimitSec: 120, singleSource: true,
  },
  "delivery-teaching-us": {
    p: 3, distanceBands: [400, 800, 1200, 1600], gap: 0, timeLimitSec: 120, costAdjustEnabled: false, distanceThreshold: 800, costPerMile: 1,
    costPerMileOver: 10, laneCostOverrides: [], warehouseOverrides: [], customerOverrides: [],
  },
  "transport-coal": { distanceBands: [500, 1000, 1500, 2000], gap: 0, timeLimitSec: 120, capacityFactor: 1.0, singleSource: false, capacityInactive: false },
  "two-echelon-jade-us": {
    p: 3, distanceBands: [200, 400, 800, 1600], gap: 0, timeLimitSec: 120, warehouseOverrides: [], customerOverrides: [], plantProductCapability: [],
    addedPlants: [], addedWarehouses: [], addedCustomers: [], distanceOverrides: [],
  },
  "two-echelon-gold-au": { bomRatio: 1.1, refineryOverrides: [], customerOverrides: [], distanceBands: [500, 1000, 1500, 2000, 2600], gap: 0, timeLimitSec: 120 },
};

/**
 * The top-level input keys whose value differs from the model's default, sorted. Rules (the exact reading of spec §2.1):
 * a key the defaults carry is changed when its value is not deep-equal to the default (a key missing from the inputs is
 * not a change); a key the defaults do NOT carry counts only when it holds a non-empty list, because those are added
 * entities, while Zod-filled scalars (for example `distanceMethod`) must never read as edits. `null` = no defaults known.
 */
export function computeChangedInputs(modelId: string, inputs: Record<string, unknown>): string[] | null {
  const defaults = MODEL_DEFAULT_INPUTS[modelId];
  if (!defaults) return null;
  const changed: string[] = [];
  for (const [key, value] of Object.entries(inputs)) {
    if (key in defaults) {
      if (!isDeepStrictEqual(value, defaults[key])) changed.push(key);
    } else if (Array.isArray(value) && value.length > 0) {
      changed.push(key);
    }
  }
  return changed.sort();
}
```
Run the unit test: expect 9 PASS.

- [ ] **Step 3: Write the failing real-Postgres test (delete keeps solves, claim guard, readers)**

Create `artifacts/api-server/src/__tests__/scenarioDeleteKeepsSolves.test.ts`:
```ts
// IPD1.3 -- real Postgres, real writers (enqueueScenarioSolve, the DELETE route, claimAndRun). Requires DATABASE_URL.
import { describe, it, expect, afterAll, beforeEach, afterEach } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, usersTable, scenariosTable, solveJobsTable } from "@workspace/db";
import app from "../app.js";
import { registerAccount } from "./fixtures/registerAccount.js";
import { enqueueScenarioSolve, setDraining, claimAndRunForTests } from "../solver/jobRunner.js";
import { MODEL_DEFAULT_INPUTS } from "../services/changedInputs.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { setLockedModelsForTests } from "../middlewares/lockedModel.js";

const userIds: string[] = [];
const scenarioIds: number[] = [];
const PM = { ...MODEL_DEFAULT_INPUTS["p-median-us"]!, addedWarehouses: [], addedCustomers: [], distanceOverrides: [] };

async function newUser(tag: string) {
  const res = await registerAccount({ email: `ipd13-${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`, password: "correct horse battery", acceptTerms: true });
  expect(res.status).toBe(201);
  userIds.push(res.body.user.id);
  return { id: res.body.user.id as string, cookie: (res.headers["set-cookie"] as unknown as string[])[0]!.split(";")[0]! };
}
async function newScenario(userId: string, inputs: Record<string, unknown> = PM) {
  const [row] = await db.insert(scenariosTable).values({ name: "ipd13", userId, modelId: "p-median-us", inputs }).returning();
  scenarioIds.push(row!.id);
  return row!;
}
beforeEach(() => { resetLoginRateLimiterForTests(); setLockedModelsForTests([]); setDraining(true); });
afterEach(() => { setLockedModelsForTests(null); setDraining(false); });
afterAll(async () => {
  if (userIds.length) {
    await db.delete(solveJobsTable).where(inArray(solveJobsTable.userId, userIds));
    await db.delete(scenariosTable).where(inArray(scenariosTable.userId, userIds));
    await db.delete(usersTable).where(inArray(usersTable.id, userIds));
  }
});

describe("the writer records which inputs the student changed", () => {
  it("enqueueScenarioSolve stores changed_inputs against the model defaults", async () => {
    const u = await newUser("w");
    const s = await newScenario(u.id, { ...PM, p: 5, capacityMode: "uniform", uniformCapacity: 100 });
    const out = await enqueueScenarioSolve(s.id, u.id);
    expect(out.kind).toBe("queued");
    const [job] = await db.select().from(solveJobsTable).where(eq(solveJobsTable.scenarioId, s.id));
    expect(job!.changedInputs).toEqual(["capacityMode", "p", "uniformCapacity"]);
  });
  it("a row written without changed_inputs (every row from before this change) reads NULL", async () => {
    const u = await newUser("n");
    const s = await newScenario(u.id);
    const [job] = await db.insert(solveJobsTable).values({ userId: u.id, scenarioId: s.id, modelId: "p-median-us", inputsHash: "h", status: "failed" }).returning();
    expect(job!.changedInputs).toBeNull();
  });
});

describe("deleting a scenario keeps its solves' metadata only", () => {
  it("nulls snapshot, result and summary, keeps the rest, deletes queued and running jobs, sets scenario_id NULL", async () => {
    const u = await newUser("d");
    const s = await newScenario(u.id);
    const base = { userId: u.id, modelId: "p-median-us", inputsHash: "h", changedInputs: ["p"] };
    const [done] = await db.insert(solveJobsTable).values({ ...base, scenarioId: s.id, status: "succeeded", inputSnapshot: { x: 1 }, result: { r: 1 }, resultSummary: { objective: 1 }, finishedAt: new Date() }).returning();
    const [queued] = await db.insert(solveJobsTable).values({ ...base, scenarioId: s.id, status: "queued", inputSnapshot: { x: 1 } }).returning();
    const [running] = await db.insert(solveJobsTable).values({ ...base, scenarioId: s.id, status: "running", inputSnapshot: { x: 1 } }).returning();

    const res = await request(app).delete(`/api/scenarios/${s.id}`).set("Cookie", u.cookie);
    expect(res.status).toBe(204);

    const after = await db.select().from(solveJobsTable).where(inArray(solveJobsTable.id, [done!.id, queued!.id, running!.id]));
    expect(after.map((r) => r.id)).toEqual([done!.id]); // active jobs are gone
    expect(after[0]).toMatchObject({
      scenarioId: null, status: "succeeded", userId: u.id, modelId: "p-median-us", changedInputs: ["p"],
      inputSnapshot: null, result: null, resultSummary: null,
    });
    expect(after[0]!.queuedAt).toBeInstanceOf(Date);
    expect(after[0]!.finishedAt).toBeInstanceOf(Date);
    expect((await db.select().from(scenariosTable).where(eq(scenariosTable.id, s.id))).length).toBe(0);
  });

  it("another user's delete is a 404 and changes nothing", async () => {
    const owner = await newUser("o");
    const other = await newUser("x");
    const s = await newScenario(owner.id);
    const [job] = await db.insert(solveJobsTable).values({ userId: owner.id, scenarioId: s.id, modelId: "p-median-us", inputsHash: "h", status: "succeeded", inputSnapshot: { x: 1 }, result: { r: 1 }, resultSummary: { o: 1 } }).returning();
    const res = await request(app).delete(`/api/scenarios/${s.id}`).set("Cookie", other.cookie);
    expect(res.status).toBe(404);
    const [kept] = await db.select().from(solveJobsTable).where(eq(solveJobsTable.id, job!.id));
    expect(kept).toMatchObject({ scenarioId: s.id, inputSnapshot: { x: 1 }, result: { r: 1 } });
  });

  it("orphaned solves drop out of the student's own solve history and landing summary", async () => {
    const u = await newUser("h");
    const s = await newScenario(u.id);
    await db.insert(solveJobsTable).values({ userId: u.id, scenarioId: s.id, modelId: "p-median-us", inputsHash: "h", status: "succeeded", finishedAt: new Date() });
    const before = await request(app).get("/api/solve-history").set("Cookie", u.cookie);
    expect(before.body.length).toBe(1); // non-vacuity: the row is visible while the scenario exists
    await request(app).delete(`/api/scenarios/${s.id}`).set("Cookie", u.cookie).expect(204);
    expect((await request(app).get("/api/solve-history").set("Cookie", u.cookie)).body).toEqual([]);
    const landing = await request(app).get("/api/landing-summary").set("Cookie", u.cookie);
    expect(landing.body.totals).toEqual({ scenarios: 0, solvedScenarios: 0 });
  });
});

describe("a claimed job with no scenario fails closed", () => {
  it("is marked failed (stage dispatch), never run", async () => {
    const u = await newUser("c");
    const [job] = await db.insert(solveJobsTable).values({
      userId: u.id, scenarioId: null, modelId: "p-median-us", inputsHash: "h", status: "queued",
      inputSnapshot: { modelId: "p-median-us", inputs: PM }, recoveryContractIdentity: null,
    }).returning();
    setDraining(false);
    await claimAndRunForTests(job!.id, null);
    const [row] = await db.select().from(solveJobsTable).where(eq(solveJobsTable.id, job!.id));
    expect(row).toMatchObject({ status: "failed", failureReason: "internal_error", failureStage: "dispatch", errorCode: "SOLVE_FAILED", result: null });
  });
});

describe("the schema allows what the delete does (no CHECK reads the nulled columns)", () => {
  it("scenario_id is nullable and the FK is ON DELETE SET NULL in the live catalog", async () => {
    const { rows } = await pool.query(
      `select c.is_nullable, (select confdeltype from pg_constraint where conrelid = 'solve_jobs'::regclass and contype = 'f' and conkey = array[(select attnum from pg_attribute where attrelid = 'solve_jobs'::regclass and attname = 'scenario_id')]) as del
         from information_schema.columns c where c.table_name = 'solve_jobs' and c.column_name = 'scenario_id'`);
    expect(rows[0]).toEqual({ is_nullable: "YES", del: "n" }); // 'n' = SET NULL
  });
});
```
Run: `DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev" pnpm --filter api-server exec vitest run src/__tests__/scenarioDeleteKeepsSolves.test.ts`. Expected: FAIL (`changedInputs`/`claimAndRunForTests` not exported; `solve_jobs.scenario_id` NOT NULL rejects the NULL insert).

- [ ] **Step 4: Schema change and local push**

In `lib/db/src/schema/solve_jobs.ts` replace the `scenarioId` line:
```ts
  // IPD1.3 -- nullable, ON DELETE SET NULL: a deleted scenario's solves keep their metadata (student, lab, status,
  // times, changed input names) so Instructor Activity still counts them. Readers that need a scenario INNER JOIN it.
  scenarioId: integer("scenario_id").references(() => scenariosTable.id, { onDelete: "set null" }),
```
and add after `recoveryContractIdentity`:
```ts
  // IPD1.3 -- top-level input keys that differ from the model's default scenario inputs at enqueue (spec §2.1). NULL on
  // rows from before this change, and for a model with no server-side defaults (super-model).
  changedInputs: text("changed_inputs").array(),
```
Update the file header comment's Class 1 list to name `changed_inputs`. Run:
```bash
DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev" pnpm --filter @workspace/db push
DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev" pnpm --filter @workspace/db push
```
Expected: the first run drops and re-adds the FK, drops NOT NULL and adds the column (no data-loss prompt; if drizzle-kit prompts about data loss, STOP); the second prints `No changes detected`.

- [ ] **Step 5: `jobRunner.ts` changes**

(a) `BuildSolveJobValuesParams` gains `changedInputs?: string[] | null;` and `buildSolveJobValues` returns `changedInputs: params.changedInputs ?? null,` next to `recoveryContractIdentity`.
(b) In `enqueueScenarioSolve`, import `computeChangedInputs` from `../services/changedInputs.js` and pass `changedInputs: computeChangedInputs(scenario.modelId, scenario.inputs as Record<string, unknown>)` in the `buildSolveJobValues({...})` call (raw saved inputs, not the Zod-filled `validation.data`, so filled defaults never read as edits).
(c) In `claimAndRun`, replace the `else` branch's first line `scenarioId = claimedRow.scenarioId;` with:
```ts
    if (claimedRow.scenarioId == null) {
      // IPD1.3 -- cannot happen in practice (active jobs are deleted with their scenario), but the type is nullable now.
      // 'dispatch' is an existing failure stage: adding one would edit solverProcessMessage.ts, which is hashed into
      // RECOVERY_CONTRACT_IDENTITY and would fail every job queued across the deploy.
      await markFailed(jobId, generation, "Scenario no longer exists", {
        failureReason: "internal_error",
        failureStage: "dispatch",
        errorCode: "SOLVE_FAILED",
      });
      return;
    }
    scenarioId = claimedRow.scenarioId;
```
(d) After `claimAndRun`'s definition add: `/** TEST-ONLY seam, like setAfterScenarioLockForTests. */ export const claimAndRunForTests = claimAndRun;`

- [ ] **Step 6: The delete route**

In `routes/scenarios.ts` replace the transaction at `:416-422` (and its comment block above, which now lies) with:
```ts
  // IPD1.3 -- a deleted scenario's solves keep their metadata only (spec §4.5): this user's queued and running jobs are
  // deleted (nothing may execute for a scenario that no longer exists), every other job loses its input snapshot,
  // result and summary, and the scenario delete then sets scenario_id NULL through the FK. One transaction; every
  // statement is scoped by userId, so another user's row is never touched and a non-owner still gets the 404 below.
  const [row] = await db.transaction(async (tx) => {
    const mine = and(eq(solveJobsTable.scenarioId, id), eq(solveJobsTable.userId, req.userId!));
    await tx.delete(solveJobsTable).where(and(mine, inArray(solveJobsTable.status, ["queued", "running"])));
    await tx.update(solveJobsTable).set({ inputSnapshot: null, result: null, resultSummary: null }).where(mine);
    return tx.delete(scenariosTable)
      .where(and(eq(scenariosTable.id, id), eq(scenariosTable.userId, req.userId!)))
      .returning();
  });
```
Add `inArray` to the file's drizzle import if it is not there.

- [ ] **Step 7: The readers**

`routes/solveHistory.ts` inner select: replace `scenarioId: solveJobsTable.scenarioId,` with `scenarioId: scenariosTable.id,` (the INNER JOIN guarantees it is non-null, and the select type now says so); keep `selectDistinctOn([solveJobsTable.scenarioId], ...)`. `landingSummary.ts` needs no edit: its INNER JOIN drops orphans, and the test above pins that. Run `pnpm run typecheck`: every remaining `number | null` complaint is a reader of `solve_jobs.scenario_id`; fix each with an explicit null guard, never a non-null assertion (expected hits: none beyond the two above; if `scripts/` or `migrations/ch4ToMiles.ts` complain, `inArray(solveJobsTable.scenarioId, ids)` is unaffected).

- [ ] **Step 8: Run the tests to see them PASS, then the neighbours**

Run:
```bash
DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev" pnpm --filter api-server exec vitest run src/__tests__/changedInputs.test.ts src/__tests__/scenarioDeleteKeepsSolves.test.ts src/solver/__tests__/scenarioSolveAtomicity.test.ts src/__tests__/jobRunner.test.ts src/__tests__/jobRunnerDispatcher.test.ts src/__tests__/chensDeletion.test.ts
```
Expected: all PASS (9 + 7 + the existing ones). If the claim-guard test finds the row still `running`, `markFailed` matched nothing because `bootClaimGeneration` was never primed in this worker: prime it the way `jobRunnerDispatcher.test.ts` does (read its `beforeAll`) rather than loosening the assertion. If a pre-existing delete test asserted that a succeeded job row disappears with its scenario, update that assertion to the new contract (the row remains with `scenario_id` NULL) and say so in the commit body.

- [ ] **Step 9: Gate, changelog, commit**

`DATABASE_URL=... pnpm gate`. Append `### IPD1.3: solve_jobs keeps activity after a scenario delete` to the changelog (the three findings above, the six-CHECK count, "production push pending: IPD1.16"). Commit message `[IPD1.3] keep solve metadata when a scenario is deleted`, body noting the `'dispatch'` stage deviation.

**Definition of Done:** unit and real-Postgres tests green; the live catalog test proves `YES` and `SET NULL`; the delete test proves nulls, kept metadata, deleted active jobs and the non-owner 404; `pnpm gate` green with 0 concurrent vitest; changelog appended; no production command run.

## Task IPD1.4: Admin settings (registry, API, WatBot limits read from it, admin Settings tab)

**Role:** backend-engineer (registry, routes, `limits.ts`, OpenAPI); frontend-engineer edits the admin tab in the same worktree; ONE commit. **Overkill check:** no; the owner asked for an editable cap, daily limit and email-check lists, and a constant cannot be edited without a deploy. The registry is a plain typed table, not a framework.

**Files:**
- Create: `artifacts/api-server/src/services/settings.ts`
- Modify: `artifacts/api-server/src/routes/admin.ts` (add three handlers on `admin`, never on `router`)
- Modify: `artifacts/api-server/src/watbot/limits.ts` (`STUDENT_DAILY_LIMIT` `:7`, `studentUsage` `:14-29`, `monthlyCapUsd` `:40-43`, `admitSpend` `:77-82`, new `clearProjectCapFlag`)
- Modify: `artifacts/api-server/src/routes/watbot.ts` (`:53` and `:293`), `artifacts/api-server/src/services/adminMetrics.ts` (`:175`)
- Modify: `lib/api-spec/openapi.yaml` (three operations, three schemas) and regenerate Orval
- Create: `artifacts/studio/src/pages/admin/SettingsTab.tsx`
- Modify: `artifacts/studio/src/pages/admin/AdminDashboard.tsx` (`Tab` type `:22`, `TABS` `:23`, the `tab === "road"` branches `:93-96`, `:111`)
- Test: `artifacts/api-server/src/__tests__/settings.test.ts` (real Postgres, restores what it writes), `artifacts/api-server/src/__tests__/adminSettingsRoute.test.ts`, `artifacts/studio/src/__tests__/SettingsTab.test.tsx`; update `watbotLimits.test.ts`, `watbotRoutes.test.ts` only if the compiler demands it

**Interfaces:**
- Produces: `getSetting<K extends SettingKey>(key: K): Promise<SettingValue<K>>`; `listSettings(): Promise<AdminSettingEntry[]>`; `putSetting(key: SettingKey, value: unknown, userId: string): Promise<{ ok: true; entry: AdminSettingEntry } | { ok: false; error: string }>`; `resetSetting(key: SettingKey): Promise<AdminSettingEntry>`; `isSettingKey(raw: string): raw is SettingKey`; `invalidateSettingsCache(): void`; `resolveSetting(def, dbValue, envRaw)` (pure); the lists `UNIVERSITY_DOMAINS`, `PERSONAL_DOMAINS`, `STUDENT_HOST_DOMAINS`; in `limits.ts`: `monthlyCapUsd(): Promise<number>`, `studentDailyLimit(): Promise<number>`, `clearProjectCapFlag(): void`, and `admitSpend(storedUsd, reservationUsd, cap: number)` (cap now required).
- Consumes: `appSettingsTable`, `usersTable` from `@workspace/db` (IPD1.2).

- [ ] **Step 1: Write the failing unit tests for resolution and validation**

Create `artifacts/api-server/src/__tests__/settings.test.ts`:
```ts
import { describe, it, expect, afterAll, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { db, appSettingsTable } from "@workspace/db";
import {
  SETTING_DEFS, resolveSetting, getSetting, putSetting, resetSetting, listSettings, invalidateSettingsCache, isSettingKey,
  UNIVERSITY_DOMAINS, PERSONAL_DOMAINS, STUDENT_HOST_DOMAINS,
} from "../services/settings.js";

describe("resolveSetting: database row, then env var, then default", () => {
  const cap = SETTING_DEFS["watbot.monthlyCapUsd"];
  it("a valid database value wins over env and default", () => {
    expect(resolveSetting(cap, 25, "40")).toEqual({ value: 25, source: "db" });
  });
  it("an invalid database value is ignored, not trusted", () => {
    expect(resolveSetting(cap, 9999, "40")).toEqual({ value: 40, source: "env" });
    expect(resolveSetting(cap, "ten", undefined)).toEqual({ value: 10, source: "default" });
  });
  it("env applies when there is no row, and only when it keeps the old WATBOT_MONTHLY_USD meaning (> 0)", () => {
    expect(resolveSetting(cap, undefined, "40")).toEqual({ value: 40, source: "env" });
    expect(resolveSetting(cap, undefined, "0")).toEqual({ value: 10, source: "default" });
    expect(resolveSetting(cap, undefined, "abc")).toEqual({ value: 10, source: "default" });
  });
  it("a setting with no env var ignores the environment", () => {
    expect(resolveSetting(SETTING_DEFS["watbot.studentDailyLimit"], undefined, "7")).toEqual({ value: 50, source: "default" });
  });
});

describe("bounds (spec §10)", () => {
  it("cap is 0 to 500, daily limit 1 to 500 and an integer", () => {
    const cap = SETTING_DEFS["watbot.monthlyCapUsd"].schema;
    expect([cap.safeParse(0).success, cap.safeParse(500).success, cap.safeParse(500.01).success, cap.safeParse(-1).success]).toEqual([true, true, false, false]);
    const lim = SETTING_DEFS["watbot.studentDailyLimit"].schema;
    expect([lim.safeParse(1).success, lim.safeParse(500).success, lim.safeParse(0).success, lim.safeParse(2.5).success]).toEqual([true, true, false, false]);
  });
  it("domain lists accept valid lower-case domains, reject junk, and cap at 5,000 entries", () => {
    const s = SETTING_DEFS["emailCheck.universityDomains"].schema;
    expect(s.safeParse(["example.edu", "ucl.ac.uk"]).success).toBe(true);
    for (const bad of [["Example.edu"], ["no_underscore.edu"], ["nodot"], ["a b.edu"], ["http://x.edu"], [""], [1]]) expect(s.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    expect(s.safeParse(Array.from({ length: 5000 }, (_, i) => `d${i}.edu`)).success).toBe(true);
    expect(s.safeParse(Array.from({ length: 5001 }, (_, i) => `d${i}.edu`)).success).toBe(false);
  });
  it("the seeded lists are themselves valid and non-empty (so the check never starts blind)", () => {
    for (const [key, list] of [["emailCheck.universityDomains", UNIVERSITY_DOMAINS], ["emailCheck.personalDomains", PERSONAL_DOMAINS], ["emailCheck.studentHosts", STUDENT_HOST_DOMAINS]] as const) {
      expect(list.length, key).toBeGreaterThan(3);
      expect(SETTING_DEFS[key].schema.safeParse(list).success, key).toBe(true);
    }
    expect(UNIVERSITY_DOMAINS).toContain("example.edu");
  });
  it("isSettingKey only admits registered keys (no Phase 2 or 3 keys yet)", () => {
    expect(isSettingKey("watbot.monthlyCapUsd")).toBe(true);
    expect(isSettingKey("nightly.monthlyCapUsd")).toBe(false);
    expect(isSettingKey("__proto__")).toBe(false);
  });
});

// Real database. The key is global on the shared nos_dev, so each test restores whatever row existed.
describe("the store: write, cache invalidation, reset", () => {
  const KEY = "watbot.studentDailyLimit" as const;
  let previous: { value: unknown } | undefined;
  beforeEach(async () => {
    [previous] = await db.select({ value: appSettingsTable.value }).from(appSettingsTable).where(eq(appSettingsTable.key, KEY));
    invalidateSettingsCache();
  });
  afterAll(async () => {
    await db.delete(appSettingsTable).where(eq(appSettingsTable.key, KEY));
    if (previous) await db.insert(appSettingsTable).values({ key: KEY, value: previous.value });
    invalidateSettingsCache();
  });

  it("put writes the row, answers the new entry with its source, and the next read sees it at once", async () => {
    const before = await getSetting(KEY); // primes the 30 s cache
    const out = await putSetting(KEY, 33, "ipd14-user-does-not-need-to-exist");
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.entry).toMatchObject({ key: KEY, value: 33, source: "db" });
    expect(await getSetting(KEY)).toBe(33);
    expect(before).not.toBe(33);
    await resetSetting(KEY);
    expect(await getSetting(KEY)).toBe(50);
    expect((await listSettings()).find((e) => e.key === KEY)).toMatchObject({ source: "default", value: 50, default: 50 });
  });

  it("an out-of-bounds put is refused with a plain sentence and writes nothing", async () => {
    await resetSetting(KEY);
    const out = await putSetting(KEY, 501, "ipd14-user");
    expect(out).toEqual({ ok: false, error: "Student daily limit must be a whole number from 1 to 500." });
    expect(await getSetting(KEY)).toBe(50);
  });
});
```
Run: `DATABASE_URL=... pnpm --filter api-server exec vitest run src/__tests__/settings.test.ts`. Expected: FAIL, cannot resolve `../services/settings.js`.

Note on `updated_by`: `app_settings.updated_by` is an FK to `users`; `putSetting` stores the id only when a users row exists with that id (the route always passes a real admin id; the test passes a made-up one, so the writer must tolerate it). The implementation below does this with a single `INSERT ... SELECT` guard, not a pre-read.

- [ ] **Step 2: Write `services/settings.ts`**

```ts
import { z } from "zod";
import { eq, sql } from "drizzle-orm";
import { db, appSettingsTable, usersTable } from "@workspace/db";
import { logger } from "../lib/logger.js";

// IPD1.4 -- the typed settings registry (spec §10). Phase 1 keys only; Phase 2 and 3 add theirs with their phases.
// Resolution order: database row, then env var, then default. Cached 30 s in process; a write invalidates.

const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
const domainList = z.array(z.string().max(253).regex(DOMAIN)).max(5000);

// The prototype's lists, verbatim (artifacts/.../proto.html UNIS, STUDENT_HOSTS) plus the personal-mail literals of its PERSONAL regex.
export const UNIVERSITY_DOMAINS = (
  "northwestern.edu dartmouth.edu psu.edu cornell.edu columbia.edu nyu.edu illinois.edu umich.edu uw.edu osu.edu maricopa.edu ccac.edu utoronto.ca mcgill.ca ubc.ca uwaterloo.ca " +
  "manchester.ac.uk imperial.ac.uk ucl.ac.uk ed.ac.uk cam.ac.uk tudelft.nl tum.de lmu.de kth.se aalto.fi ku.dk iitm.ac.in iitb.ac.in nitt.edu bits-pilani.ac.in anu.edu.au sydney.edu.au " +
  "unimelb.edu.au unsw.edu.au nus.edu.sg nus.edu hku.hk cuhk.edu.hk ntu.edu.tw usp.br unicamp.br uc.cl uchile.cl unam.mx example.edu"
).split(" ");
// Literal personal domains. The provider-name x any-TLD pattern (gmail.com, gmail.co.uk, ...) stays in code (emailCheck.ts).
export const PERSONAL_DOMAINS = ["me.com", "mac.com", "proton.me", "mail.com"];
export const STUDENT_HOST_DOMAINS = (
  "u.nus.edu u.northwestern.edu mail.utoronto.ca mail.mcgill.ca uni.sydney.edu.au connect.hku.hk link.cuhk.edu.hk campus.lmu.de ug.uchile.cl dac.unicamp.br m.unicamp.br buckeyemail.osu.edu"
).split(" ");

interface BaseDef { label: string; description: string; sentence: string }
interface NumberDef extends BaseDef {
  kind: "number"; schema: z.ZodNumber; default: number; min: number; max: number; env?: string; envOk?: (n: number) => boolean;
}
interface DomainsDef extends BaseDef { kind: "domains"; schema: z.ZodArray<z.ZodString>; default: string[]; min: 0; max: 5000 }
export type SettingDef = NumberDef | DomainsDef;

export const SETTING_DEFS = {
  "watbot.monthlyCapUsd": {
    kind: "number", label: "WatBot monthly cap (USD)", description: "Tutor answers stop for everyone when the month's WatBot spend reaches this. 0 turns WatBot off.",
    sentence: "WatBot monthly cap must be a number from 0 to 500.",
    schema: z.number().min(0).max(500), default: 10, min: 0, max: 500, env: "WATBOT_MONTHLY_USD", envOk: (n) => n > 0,
  },
  "watbot.studentDailyLimit": {
    kind: "number", label: "Student daily limit", description: "Questions one student can ask WatBot in a rolling 24 hours.",
    sentence: "Student daily limit must be a whole number from 1 to 500.",
    schema: z.number().int().min(1).max(500), default: 50, min: 1, max: 500,
  },
  "emailCheck.universityDomains": {
    kind: "domains", label: "University domains", description: "Domains the instructor email check recognises as a university (a subdomain counts). Any .edu or .ac.xx address also passes.",
    sentence: "University domains must be a list of at most 5,000 domains, each like example.edu.",
    schema: domainList, default: UNIVERSITY_DOMAINS, min: 0, max: 5000,
  },
  "emailCheck.personalDomains": {
    kind: "domains", label: "Personal-mail domains", description: "Extra exact domains refused as personal addresses. The big providers (Gmail, Outlook, Yahoo and so on, under any ending) are built in.",
    sentence: "Personal-mail domains must be a list of at most 5,000 domains, each like example.com.",
    schema: domainList, default: PERSONAL_DOMAINS, min: 0, max: 5000,
  },
  "emailCheck.studentHosts": {
    kind: "domains", label: "Student and alumni hosts", description: "Exact domains refused because they are student or alumni mail.",
    sentence: "Student and alumni hosts must be a list of at most 5,000 domains, each like mail.example.edu.",
    schema: domainList, default: STUDENT_HOST_DOMAINS, min: 0, max: 5000,
  },
} as const satisfies Record<string, SettingDef>;

export type SettingKey = keyof typeof SETTING_DEFS;
export type SettingValue<K extends SettingKey> = (typeof SETTING_DEFS)[K] extends { kind: "number" } ? number : string[];
export type SettingSource = "db" | "env" | "default";
export interface AdminSettingEntry {
  key: SettingKey; label: string; description: string; kind: "number" | "domains";
  value: number | string[]; source: SettingSource; default: number | string[];
  bounds: { min: number; max: number }; updatedBy: string | null; updatedAt: string | null;
}

export const isSettingKey = (raw: string): raw is SettingKey => Object.prototype.hasOwnProperty.call(SETTING_DEFS, raw);

/** Pure. A stored value that no longer validates is ignored (never trusted), then env, then the default. */
export function resolveSetting(def: SettingDef, dbValue: unknown, envRaw: string | undefined): { value: number | string[]; source: SettingSource } {
  if (dbValue !== undefined) {
    const parsed = def.schema.safeParse(dbValue);
    if (parsed.success) return { value: parsed.data, source: "db" };
    logger.warn({ kind: def.kind }, "a stored setting failed validation and was ignored");
  }
  if (def.kind === "number" && envRaw !== undefined) {
    const n = Number(envRaw);
    if (envRaw.trim() !== "" && Number.isFinite(n) && def.schema.safeParse(n).success && (def.envOk?.(n) ?? true)) return { value: n, source: "env" };
  }
  return { value: def.default, source: "default" };
}

const TTL_MS = 30_000;
const cache = new Map<SettingKey, { at: number; value: number | string[] }>();
export function invalidateSettingsCache(): void { cache.clear(); }

async function readRow(key: SettingKey): Promise<unknown> {
  // No error binding: a failed drizzle query's message carries its params. See api-server/CLAUDE.md.
  try {
    const [row] = await db.select({ value: appSettingsTable.value }).from(appSettingsTable).where(eq(appSettingsTable.key, key));
    return row?.value;
  } catch {
    logger.error({ step: "settings-read" }, "settings read failed; using env/default");
    return undefined;
  }
}

export async function getSetting<K extends SettingKey>(key: K): Promise<SettingValue<K>> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as SettingValue<K>;
  const def = SETTING_DEFS[key] as SettingDef;
  const { value } = resolveSetting(def, await readRow(key), "env" in def && def.env ? process.env[def.env] : undefined);
  cache.set(key, { at: Date.now(), value });
  return value as SettingValue<K>;
}

async function entryFor(key: SettingKey): Promise<AdminSettingEntry> {
  const def = SETTING_DEFS[key] as SettingDef;
  const [row] = await db
    .select({ value: appSettingsTable.value, updatedAt: appSettingsTable.updatedAt, updatedBy: usersTable.email })
    .from(appSettingsTable).leftJoin(usersTable, eq(usersTable.id, appSettingsTable.updatedBy)).where(eq(appSettingsTable.key, key));
  const { value, source } = resolveSetting(def, row?.value, "env" in def && def.env ? process.env[def.env] : undefined);
  return {
    key, label: def.label, description: def.description, kind: def.kind, value, source, default: def.default,
    bounds: { min: def.min, max: def.max },
    updatedBy: source === "db" ? row?.updatedBy ?? null : null, updatedAt: source === "db" && row ? row.updatedAt.toISOString() : null,
  };
}

export async function listSettings(): Promise<AdminSettingEntry[]> {
  return Promise.all((Object.keys(SETTING_DEFS) as SettingKey[]).map(entryFor));
}

export async function putSetting(key: SettingKey, value: unknown, userId: string): Promise<{ ok: true; entry: AdminSettingEntry } | { ok: false; error: string }> {
  const def = SETTING_DEFS[key] as SettingDef;
  const parsed = def.schema.safeParse(value);
  if (!parsed.success) return { ok: false, error: def.sentence };
  // updated_by is stamped only when the id is a real users row (one statement, no pre-read).
  await db.execute(sql`
    INSERT INTO app_settings (key, value, updated_by, updated_at)
    VALUES (${key}, ${JSON.stringify(parsed.data)}::jsonb, (SELECT id FROM users WHERE id = ${userId}), now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`);
  invalidateSettingsCache();
  return { ok: true, entry: await entryFor(key) };
}

export async function resetSetting(key: SettingKey): Promise<AdminSettingEntry> {
  await db.delete(appSettingsTable).where(eq(appSettingsTable.key, key));
  invalidateSettingsCache();
  return entryFor(key);
}
```
Run the test again. Expected: 12 PASS. (A failed `putSetting` insert carries `value` in its drizzle error; it is not user prose, so no wrapper is needed, but the route that calls it must still `catch {}` with no binding.)

- [ ] **Step 3: Limits read the settings (failing test first)**

Append to `artifacts/api-server/src/__tests__/watbotLimits.test.ts` a describe block (it already has `userWithMessages` and `resetWatBotLimitsForTests`):
```ts
import { putSetting, resetSetting, getSetting } from "../services/settings.js";
import { monthlyCapUsd, studentDailyLimit, clearProjectCapFlag } from "../watbot/limits.js";

describe("IPD1.4 -- limits come from settings", () => {
  afterEach(async () => { await resetSetting("watbot.studentDailyLimit"); await resetSetting("watbot.monthlyCapUsd"); });

  it("studentUsage.remaining follows watbot.studentDailyLimit", async () => {
    const id = await userWithMessages([new Date(), new Date()]);
    expect(await studentDailyLimit()).toBe(50);
    await putSetting("watbot.studentDailyLimit", 3, id);
    expect((await studentUsage(id)).remaining).toBe(1);
  });

  it("monthlyCapUsd reads the setting, and a cap write clears the in-process cap-reached flag", async () => {
    markProjectCapReached();
    expect(projectCapFlagged()).toBe(true);
    // the ADMIN ROUTE clears the flag after a cap write; the service layer only resolves the value
    await putSetting("watbot.monthlyCapUsd", 25, "x");
    expect(await monthlyCapUsd()).toBe(25);
    clearProjectCapFlag();
    expect(projectCapFlagged()).toBe(false);
  });

  it("admitSpend takes the cap explicitly", () => {
    expect(admitSpend(9.5, 0.4, 10)).not.toBeNull();
    expect(admitSpend(9.5, 0.6, 10)).toBeNull();
  });
});
```
Run it: FAIL (`studentDailyLimit`/`clearProjectCapFlag` not exported). Then edit `limits.ts`:
- Remove `const STUDENT_DAILY_LIMIT = 50` literal; replace with `import { getSetting, SETTING_DEFS } from "../services/settings.js";` and `export const STUDENT_DAILY_LIMIT = SETTING_DEFS["watbot.studentDailyLimit"].default;` (tests keep importing the name; it is the default, not the live value).
- Add `export const studentDailyLimit = () => getSetting("watbot.studentDailyLimit");`
- In `studentUsage` compute `const limit = await studentDailyLimit();` and use `Math.max(0, limit - used)`.
- Replace `monthlyCapUsd` with `export const monthlyCapUsd = () => getSetting("watbot.monthlyCapUsd");`
- `admitSpend(storedUsd: number, reservationUsd: number, cap: number)` (no default).
- Add `export function clearProjectCapFlag() { capMonth = null; }`
Then fix the three call sites the compiler reports: `routes/watbot.ts:53` `... >= (await monthlyCapUsd())` (inside the async `projectCapReached`), `:293` `admitSpend(storedUsd, reservationUsd(...), await monthlyCapUsd())`, and `services/adminMetrics.ts:175` `capUsd: await monthlyCapUsd()`. Run `pnpm run typecheck` until clean, then re-run `watbotLimits.test.ts` and `watbotRoutes.test.ts`. Expected: PASS (the existing tests call `admitSpend` with an explicit cap already).

- [ ] **Step 4: OpenAPI contract, then regenerate**

In `lib/api-spec/openapi.yaml`, after `/admin/road/usage` add:
```yaml
  /admin/settings:
    get:
      tags: [Admin]
      operationId: getAdminSettings
      summary: Every admin-editable setting with its value, source and bounds
      description: Admin only. Every non-admin caller, signed out or not, gets 404.
      responses:
        '200':
          description: OK
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/AdminSettingsList'
        '404':
          description: Not found (also returned to every non-admin caller).
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorEnvelope'
  /admin/settings/{key}:
    put:
      tags: [Admin]
      operationId: putAdminSetting
      summary: Set one setting (validated against its bounds)
      parameters:
        - name: key
          in: path
          required: true
          schema: { type: string, maxLength: 80 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/AdminSettingWrite'
      responses:
        '200':
          description: The new entry.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/AdminSetting'
        '404':
          description: Unknown key, or not an admin.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorEnvelope'
        '422':
          description: The value is outside the setting's bounds. The body is one plain sentence.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorEnvelope'
    delete:
      tags: [Admin]
      operationId: resetAdminSetting
      summary: Reset one setting (delete its database row; the value falls back to env or the default)
      parameters:
        - name: key
          in: path
          required: true
          schema: { type: string, maxLength: 80 }
      responses:
        '200':
          description: The entry after the reset.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/AdminSetting'
        '404':
          description: Unknown key, or not an admin.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorEnvelope'
```
and under `components.schemas` (next to `AdminRoadUsage`):
```yaml
    AdminSettingValue:
      oneOf:
        - { type: number }
        - { type: array, items: { type: string } }
    AdminSettingWrite:
      type: object
      required: [value]
      properties:
        value:
          $ref: '#/components/schemas/AdminSettingValue'
    AdminSetting:
      type: object
      required: [key, label, description, kind, value, source, default, bounds, updatedBy, updatedAt]
      properties:
        key: { type: string }
        label: { type: string }
        description: { type: string }
        kind: { type: string, enum: [number, domains] }
        value: { $ref: '#/components/schemas/AdminSettingValue' }
        source: { type: string, enum: [db, env, default] }
        default: { $ref: '#/components/schemas/AdminSettingValue' }
        bounds:
          type: object
          required: [min, max]
          properties:
            min: { type: number }
            max: { type: number, description: For a domain list this is the maximum number of entries. }
        updatedBy: { type: string, nullable: true, description: The admin's email, only while the value comes from the database. }
        updatedAt: { type: string, format: date-time, nullable: true }
    AdminSettingsList:
      type: object
      required: [items]
      properties:
        items:
          type: array
          items: { $ref: '#/components/schemas/AdminSetting' }
```
Run `pnpm --filter @workspace/api-spec run codegen`. Then confirm the generated names the rest of this task uses: `rg -n "export const (GetAdminSettingsResponse|PutAdminSettingBody|PutAdminSettingResponse|ResetAdminSettingResponse)\b" lib/api-zod/src/generated/api.ts` and `rg -n "export const (useGetAdminSettings|usePutAdminSetting|useResetAdminSetting|getGetAdminSettingsQueryKey)\b" lib/api-client-react/src/generated/api.ts`. If Orval names a symbol differently, use the generated name consistently in Steps 5 and 7.

- [ ] **Step 5: The admin routes (failing test first)**

Create `artifacts/api-server/src/__tests__/adminSettingsRoute.test.ts`:
```ts
import { describe, it, expect, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, usersTable, appSettingsTable } from "@workspace/db";
import app from "../app.js";
import { registerAccount } from "./fixtures/registerAccount.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { invalidateSettingsCache, resetSetting } from "../services/settings.js";
import { markProjectCapReached, projectCapFlagged, resetWatBotLimitsForTests } from "../watbot/limits.js";

const ids: string[] = [];
async function as(role: "student" | "instructor" | "admin") {
  const res = await registerAccount({ email: `ipd14-${role}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`, password: "correct horse battery", acceptTerms: true });
  ids.push(res.body.user.id);
  if (role !== "student") await db.update(usersTable).set({ role }).where(eq(usersTable.id, res.body.user.id));
  return (res.headers["set-cookie"] as unknown as string[])[0]!.split(";")[0]!;
}
beforeEach(() => { resetLoginRateLimiterForTests(); resetWatBotLimitsForTests(); invalidateSettingsCache(); });
afterAll(async () => {
  await resetSetting("watbot.studentDailyLimit"); await resetSetting("watbot.monthlyCapUsd");
  await db.delete(appSettingsTable).where(inArray(appSettingsTable.key, ["watbot.studentDailyLimit", "watbot.monthlyCapUsd"]));
  for (const id of ids) await db.delete(usersTable).where(eq(usersTable.id, id));
});

describe("/api/admin/settings", () => {
  it("signed out, student and instructor all get the admin 404", async () => {
    for (const cookie of [null, await as("student"), await as("instructor")]) {
      for (const [m, p] of [["get", "/api/admin/settings"], ["put", "/api/admin/settings/watbot.monthlyCapUsd"], ["delete", "/api/admin/settings/watbot.monthlyCapUsd"]] as const) {
        const r = (request(app) as unknown as Record<string, (u: string) => request.Test>)[m]!(p);
        const res = await (cookie ? r.set("Cookie", cookie).send({ value: 1 }) : r.send({ value: 1 }));
        expect(res.status, `${m} ${p}`).toBe(404);
        expect(res.body).toEqual({ error: "Not found" });
      }
    }
  });

  it("an admin lists all five keys, edits one, sees the source and editor, and resets it", async () => {
    const cookie = await as("admin");
    const list = await request(app).get("/api/admin/settings").set("Cookie", cookie);
    expect(list.status).toBe(200);
    expect(list.body.items.map((i: { key: string }) => i.key)).toEqual(["watbot.monthlyCapUsd", "watbot.studentDailyLimit", "emailCheck.universityDomains", "emailCheck.personalDomains", "emailCheck.studentHosts"]);
    const put = await request(app).put("/api/admin/settings/watbot.studentDailyLimit").set("Cookie", cookie).send({ value: 12 });
    expect(put.status).toBe(200);
    expect(put.body).toMatchObject({ key: "watbot.studentDailyLimit", value: 12, source: "db", default: 50 });
    expect(put.body.updatedBy).toMatch(/^ipd14-admin-.*@example\.test$/);
    const reset = await request(app).delete("/api/admin/settings/watbot.studentDailyLimit").set("Cookie", cookie);
    expect(reset.body).toMatchObject({ value: 50, source: "default", updatedBy: null });
  });

  it("422 with one plain sentence for out-of-bounds, 404 for an unknown key, and nothing is written", async () => {
    const cookie = await as("admin");
    const bad = await request(app).put("/api/admin/settings/watbot.studentDailyLimit").set("Cookie", cookie).send({ value: 0 });
    expect(bad.status).toBe(422);
    expect(bad.body).toEqual({ error: "Student daily limit must be a whole number from 1 to 500." });
    const unknown = await request(app).put("/api/admin/settings/nightly.monthlyCapUsd").set("Cookie", cookie).send({ value: 5 });
    expect(unknown.status).toBe(404);
    const after = await request(app).get("/api/admin/settings").set("Cookie", cookie);
    expect(after.body.items.find((i: { key: string }) => i.key === "watbot.studentDailyLimit").source).toBe("default");
  });

  it("writing the cap clears the WatBot cap-reached flag; writing another key does not", async () => {
    const cookie = await as("admin");
    markProjectCapReached();
    await request(app).put("/api/admin/settings/watbot.studentDailyLimit").set("Cookie", cookie).send({ value: 20 }).expect(200);
    expect(projectCapFlagged()).toBe(true);
    await request(app).put("/api/admin/settings/watbot.monthlyCapUsd").set("Cookie", cookie).send({ value: 30 }).expect(200);
    expect(projectCapFlagged()).toBe(false);
  });
});
```
Run: expect FAIL (404 on every admin settings route even for the admin, because they are not registered). Then in `routes/admin.ts` add the imports (`GetAdminSettingsResponse, PutAdminSettingBody, PutAdminSettingResponse, ResetAdminSettingResponse` from `@workspace/api-zod`; `isSettingKey, listSettings, putSetting, resetSetting` from `../services/settings.js`; `clearProjectCapFlag` from `../watbot/limits.js`) and, before `export default router;`:
```ts
admin.get("/settings", async (_req, res) => {
  try { res.json(GetAdminSettingsResponse.parse({ items: await listSettings() })); }
  catch {
    logger.error({ step: "admin-settings-list" }, "admin settings list failed");
    res.status(500).json({ error: "Could not load settings." }); }
});

admin.put("/settings/:key", async (req, res) => {
  const key = req.params.key;
  if (!isSettingKey(key)) { res.status(404).json({ error: "Not found" }); return; }
  const body = PutAdminSettingBody.safeParse(req.body);
  if (!body.success) { res.status(422).json({ error: "Send the new value." }); return; }
  try {
    const out = await putSetting(key, body.data.value, req.userId!);
    if (!out.ok) { res.status(422).json({ error: out.error }); return; }
    if (key === "watbot.monthlyCapUsd") clearProjectCapFlag(); // raising the cap re-opens WatBot at once (spec §8)
    res.json(PutAdminSettingResponse.parse(out.entry));
  } catch {
    logger.error({ step: "admin-settings-put" }, "admin settings write failed");
    res.status(500).json({ error: "Could not save the setting." }); }
});

admin.delete("/settings/:key", async (req, res) => {
  const key = req.params.key;
  if (!isSettingKey(key)) { res.status(404).json({ error: "Not found" }); return; }
  try {
    const entry = await resetSetting(key);
    if (key === "watbot.monthlyCapUsd") clearProjectCapFlag();
    res.json(ResetAdminSettingResponse.parse(entry));
  } catch {
    logger.error({ step: "admin-settings-reset" }, "admin settings reset failed");
    res.status(500).json({ error: "Could not reset the setting." }); }
});
```
Run `adminSettingsRoute.test.ts`, `adminGate.test.ts`, `adminRouteGuards.test.ts`: all PASS (the guard test's "every route 404s a student" now also exercises the three new routes).

- [ ] **Step 6: Studio: write the failing component test**

Create `artifacts/studio/src/__tests__/SettingsTab.test.tsx`:
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mockPut = vi.fn();
const mockReset = vi.fn();
let listState: { data?: { items: unknown[] }; isError?: boolean; isLoading?: boolean } = {};
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock("@workspace/api-client-react", () => ({
  useGetAdminSettings: () => ({ refetch: vi.fn(), ...listState }),
  usePutAdminSetting: () => ({ mutate: mockPut, isPending: false }),
  useResetAdminSetting: () => ({ mutate: mockReset, isPending: false }),
  getGetAdminSettingsQueryKey: () => ["adminSettings"],
}));

import { SettingsTab } from "@/pages/admin/SettingsTab";

const items = [
  { key: "watbot.monthlyCapUsd", label: "WatBot monthly cap (USD)", description: "d", kind: "number", value: 10, source: "default", default: 10, bounds: { min: 0, max: 500 }, updatedBy: null, updatedAt: null },
  { key: "watbot.studentDailyLimit", label: "Student daily limit", description: "d", kind: "number", value: 20, source: "db", default: 50, bounds: { min: 1, max: 500 }, updatedBy: "admin@example.edu", updatedAt: "2027-01-01T12:00:00.000Z" },
  { key: "emailCheck.universityDomains", label: "University domains", description: "d", kind: "domains", value: ["example.edu", "ucl.ac.uk"], source: "default", default: ["example.edu"], bounds: { min: 0, max: 5000 }, updatedBy: null, updatedAt: null },
];
beforeEach(() => { vi.clearAllMocks(); listState = { data: { items } }; });

describe("SettingsTab", () => {
  it("shows every row with its source, and the last change for a database value", () => {
    render(<SettingsTab />);
    expect(screen.getByTestId("setting-row-watbot.monthlyCapUsd")).toHaveTextContent("Default");
    const db = screen.getByTestId("setting-row-watbot.studentDailyLimit");
    expect(db).toHaveTextContent("Set here");
    expect(db).toHaveTextContent("admin@example.edu");
  });
  it("Reset appears only for a database value and calls the reset mutation", async () => {
    render(<SettingsTab />);
    expect(within(screen.getByTestId("setting-row-watbot.monthlyCapUsd")).queryByRole("button", { name: /reset/i })).toBeNull();
    await userEvent.click(within(screen.getByTestId("setting-row-watbot.studentDailyLimit")).getByRole("button", { name: /reset/i }));
    expect(mockReset).toHaveBeenCalledWith({ key: "watbot.studentDailyLimit" }, expect.anything());
  });
  it("Save sends the number, and a domain list as one domain per line", async () => {
    render(<SettingsTab />);
    const num = within(screen.getByTestId("setting-row-watbot.monthlyCapUsd")).getByRole("spinbutton");
    await userEvent.clear(num); await userEvent.type(num, "25");
    await userEvent.click(within(screen.getByTestId("setting-row-watbot.monthlyCapUsd")).getByRole("button", { name: /save/i }));
    expect(mockPut).toHaveBeenCalledWith({ key: "watbot.monthlyCapUsd", data: { value: 25 } }, expect.anything());
    const box = within(screen.getByTestId("setting-row-emailCheck.universityDomains")).getByRole("textbox");
    expect(box).toHaveValue("example.edu\nucl.ac.uk");
    await userEvent.clear(box); await userEvent.type(box, "a.edu{enter}b.edu");
    await userEvent.click(within(screen.getByTestId("setting-row-emailCheck.universityDomains")).getByRole("button", { name: /save/i }));
    expect(mockPut).toHaveBeenLastCalledWith({ key: "emailCheck.universityDomains", data: { value: ["a.edu", "b.edu"] } }, expect.anything());
  });
  it("shows a retry when the list fails to load", () => {
    listState = { isError: true };
    render(<SettingsTab />);
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
  });
});
```
Run: `pnpm --filter studio exec vitest run src/__tests__/SettingsTab.test.tsx` Expected: FAIL, cannot resolve `@/pages/admin/SettingsTab`.

- [ ] **Step 7: Write the tab and wire it**

Create `artifacts/studio/src/pages/admin/SettingsTab.tsx`:
```tsx
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  type AdminSetting, getGetAdminSettingsQueryKey, useGetAdminSettings, usePutAdminSetting, useResetAdminSetting,
} from "@workspace/api-client-react";
import { describeWriteError } from "@/lib/describeWriteError";

const SOURCE_LABEL = { db: "Set here", env: "From the environment", default: "Default" } as const;
const field = "rounded-md border border-input bg-card px-2 py-1 text-sm";
const btn = "rounded-md border border-input px-3 py-1 text-[13px] hover:bg-secondary disabled:opacity-50";

function Row({ s }: { s: AdminSetting }) {
  const queryClient = useQueryClient();
  const put = usePutAdminSetting();
  const reset = useResetAdminSetting();
  const initial = Array.isArray(s.value) ? s.value.join("\n") : String(s.value);
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const busy = put.isPending || reset.isPending;
  const refresh = () => void queryClient.invalidateQueries({ queryKey: getGetAdminSettingsQueryKey() });
  const done = { onSuccess: () => { setError(null); refresh(); }, onError: (e: unknown) => setError(describeWriteError(e, "Could not save the setting.")) };

  function save() {
    const value = s.kind === "number" ? Number(text) : text.split("\n").map((l) => l.trim().toLowerCase()).filter(Boolean);
    put.mutate({ key: s.key, data: { value } }, done);
  }
  return (
    <li data-testid={`setting-row-${s.key}`} className="rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="text-sm font-semibold">{s.label}</h3>
        <span className="text-xs text-muted-foreground">{SOURCE_LABEL[s.source]}</span>
        {s.source === "db" && s.updatedBy && <span className="text-xs text-muted-foreground">last changed by {s.updatedBy}{s.updatedAt ? ` on ${s.updatedAt.slice(0, 10)}` : ""}</span>}
      </div>
      <p className="mt-1 text-[13px] text-muted-foreground">{s.description}</p>
      <div className="mt-2 flex flex-wrap items-start gap-2">
        {s.kind === "number"
          ? <input type="number" aria-label={s.label} className={`${field} w-32`} value={text} min={s.bounds.min} max={s.bounds.max} step="any" onChange={(e) => setText(e.target.value)} />
          : <textarea aria-label={s.label} className={`${field} h-40 w-full max-w-md font-mono`} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />}
        <button type="button" className={btn} disabled={busy || text === initial} onClick={save}>Save</button>
        {s.source === "db" && <button type="button" className={btn} disabled={busy} onClick={() => reset.mutate({ key: s.key }, done)}>Reset</button>}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {s.kind === "number" ? `Allowed ${s.bounds.min} to ${s.bounds.max}. Default ${String(s.default)}.` : `One domain per line, at most ${s.bounds.max}.`}
      </p>
      {error && <p role="alert" className="mt-1 text-[13px] text-destructive">{error}</p>}
    </li>
  );
}

export function SettingsTab() {
  const q = useGetAdminSettings();
  if (q.isError) return <div className="py-10 text-center text-sm">Couldn't load the settings. <button type="button" className="underline" onClick={() => void q.refetch()}>Retry</button></div>;
  if (!q.data) return <div className="py-10 text-center text-sm text-muted-foreground">Loading…</div>;
  return (
    <section aria-label="Settings" className="col-span-full">
      <p className="mb-3 text-[13px] text-muted-foreground">The email-code rules (10 minutes, 5 tries, 3 sends an hour) and the 2-student threshold floor are fixed in code.</p>
      <ul className="grid gap-3">{q.data.items.map((s) => <Row key={s.key} s={s} />)}</ul>
    </section>
  );
}
```
In `AdminDashboard.tsx`: import `SettingsTab`; change `type Tab = "usage" | "quality" | "cost" | "reliability" | "road" | "settings";`; `TABS` gains `["settings", "Settings"]`; add `const wide = tab === "road" || tab === "settings";` and replace the two `tab === "road"` / `tab !== "road"` conditions with `wide` / `!wide`; in the first branch render `tab === "road" ? <RoadQuotaTab .../> : <SettingsTab />` (Settings does not depend on the date range, so render it even when `!valid`: restructure as `wide ? (tab === "settings" ? <>{tabBar}<div role="tabpanel" className="grid gap-3"><SettingsTab /></div></> : valid ? <>...road...</> : null) : ...`). Run the component test: 4 PASS; then `AdminDashboard.test.tsx` and fix its `@workspace/api-client-react` mock only if it now fails for a missing export (add `useGetAdminSettings: () => ({ data: undefined })`).

- [ ] **Step 8: Sweep, gate, changelog, commit**

Sweep: `rg -n "STUDENT_DAILY_LIMIT|monthlyCapUsd|admitSpend\(" artifacts` and confirm every non-test call site is the new shape; `rg -n 'tab === "road"|tab !== "road"' artifacts/studio` returns nothing. `DATABASE_URL=... pnpm gate`. Append `### IPD1.4: admin settings` to the changelog (five keys, the env-fallback rule, that the production `app_settings` table must exist before deploy: IPD1.16). Commit `[IPD1.4] add admin settings and read the WatBot limits from them`.

**Definition of Done:** resolution order proven in a pure test and the store test (restoring what it wrote); route gate proven for signed-out, student and instructor; cap write clears the flag; Orval regenerated and committed with the spec; studio tab test green; `pnpm gate` green; changelog appended.

## Task IPD1.5: The instructor email check (one server implementation)

**Role:** backend-engineer. **Overkill check:** no; spec §3.2 requires one implementation the page calls and never copies, with the prototype's rules ported verbatim. No consumer yet (IPD1.7 and IPD1.8 call it), so nothing can break.

**Files:**
- Create: `artifacts/api-server/src/services/emailCheck.ts`
- Create: `artifacts/api-server/src/routes/emailCodes.ts` (starts here with `POST /auth/email-check`; IPD1.7 and IPD1.8 add their routes to it)
- Modify: `artifacts/api-server/src/routes/index.ts` (mount, see Step 6), `artifacts/api-server/src/lib/rateLimit.ts` (move `clientKey` here), `artifacts/api-server/src/routes/auth.ts` (import it; delete the local copy at `:346-356`)
- Modify: `lib/api-spec/openapi.yaml` + Orval regen
- Test: `artifacts/api-server/src/__tests__/emailCheck.test.ts`, `artifacts/api-server/src/__tests__/emailCheckRoute.test.ts`

**Interfaces:**
- Produces: `type EmailCheckLists`, `DEFAULT_EMAIL_CHECK_LISTS`, `type EmailCheckResult = { result: "pass" | "flag" | "stop" | "invalid"; rule: string; reason: string }`, `checkEmail(raw: string, lists: EmailCheckLists): EmailCheckResult`, `runEmailCheck(raw: string): Promise<EmailCheckResult>` (lists from settings), `domainAllowed(email: string, studentDomain: string): "ok" | "outside" | "invalid"` (the prototype's `linkEmail`, used by the join rule in IPD1.10), `clientKey(ip: string): string` in `lib/rateLimit.ts`, `emailCheckRouter` (default export of `routes/emailCodes.ts`), `resetEmailCheckLimiterForTests()`.
- Consumes: `getSetting`, `UNIVERSITY_DOMAINS`, `PERSONAL_DOMAINS`, `STUDENT_HOST_DOMAINS` (IPD1.4).

**Source of truth for the rules:** the LIVE prototype, `/Users/shubhamkr/.claude/jobs/eb2f4c5b/tmp/live/proto-live.html` (`checkEmail` and `linkEmail` at lines 569 to 614, the `#selftest` table at lines 1661 to 1666); the trimmed `proto.html` carries the same table. Port verbatim; do not "improve" a rule. Counted from the live source, the prototype's self-test has **38 email-check assertions** (26 `checkEmail` results: 11 stop + 8 flag + 7 pass; 1 rule assertion for `notgmail.com`; 11 `linkEmail` cases: 3 ok + 3 outside + 5 invalid). Spec §3.2 and §12 are amended to "every email-check case in the prototype's self-test (38 cases)"; all 38 are ported, and two count-pinning tests below fail if one is dropped. The prototype's `checkDomains` assertions validate the admin Settings list editor, not the email check; they belong to IPD1.4.

- [ ] **Step 1: Write the failing table test (the prototype's cases, verbatim)**

Create `artifacts/api-server/src/__tests__/emailCheck.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { checkEmail, domainAllowed, DEFAULT_EMAIL_CHECK_LISTS as L } from "../services/emailCheck.js";

// Ported verbatim from the trimmed prototype's #selftest (proto.html lines 1097-1105). SAMPLES.slice(0, 5) are the first five samples.
const SAMPLE_STOPS = ["sample.person@gmail.com", "sample.person@example.com", "sample.student@u.northwestern.edu", "samplename2029@example.edu", "u1234567@anu.edu.au"];
const EXPECT = {
  stop: [...SAMPLE_STOPS, "jane.doe.2027@dartmouth.edu", "jane.lee2027@example.edu", "smithj2029@example.edu", "name@student.ubc.ca", "name@alumni.example.edu", "a.b@notgmail.com"],
  flag: ["sample.name.27@example.edu", "xyz123@example.edu", "ab2027@example.edu", "flast01@ccac.edu", "smith.25@osu.edu", "smith.2027@osu.edu", "abcd12@mail.ubc.ca", "ab1234@columbia.edu"],
  pass: ["sample.person@example.edu", "jsmith2@example.edu", "first.last@ubc.ca", "name@stu.edu", "sample.person+x@example.edu", "SAMPLE.PERSON@EXAMPLE.EDU", "x@gmail.com.example.edu"],
} as const;

describe("checkEmail: the prototype's 26 cases", () => {
  for (const [want, list] of Object.entries(EXPECT)) {
    it.each(list)(`${want}: %s`, (email) => {
      expect(checkEmail(email, L).result).toBe(want);
    });
  }
  it("ports every checkEmail case in the prototype's self-test (11 stop + 8 flag + 7 pass = 26)", () => {
    expect([EXPECT.stop.length, EXPECT.flag.length, EXPECT.pass.length]).toEqual([11, 8, 7]);
  });
  it("the three classes are all exercised (non-vacuity)", () => {
    const seen = new Set(Object.values(EXPECT).flat().map((e) => checkEmail(e, L).result));
    expect([...seen].sort()).toEqual(["flag", "pass", "stop"]);
  });
  it("a.b@notgmail.com stops for the right reason: not a university, not a personal address", () => {
    expect(checkEmail("a.b@notgmail.com", L).rule).toBe("not a university");
  });
});

describe("checkEmail: shape of the answer", () => {
  it("invalid input is `invalid`", () => {
    for (const bad of ["", "a.b", "a@@example.edu", "a b@example.edu", "<i>@example.edu"]) expect(checkEmail(bad, L).result).toBe("invalid");
  });
  it("every stop and flag carries a reason sentence; pass carries none", () => {
    expect(checkEmail("sample.person@gmail.com", L)).toMatchObject({ result: "stop", rule: "personal address", reason: "This is a personal address. Use the one your university gave you." });
    expect(checkEmail("smith.2027@osu.edu", L)).toMatchObject({ result: "flag", rule: "name plus a year-like number" });
    expect(checkEmail("sample.person@example.edu", L)).toMatchObject({ result: "pass", reason: "" });
  });
  it("the lists are inputs: a domain added to the university list passes, one removed stops", () => {
    expect(checkEmail("a.b@newschool.test", L).result).toBe("stop");
    expect(checkEmail("a.b@newschool.test", { ...L, universityDomains: [...L.universityDomains, "newschool.test"] }).result).toBe("pass");
    expect(checkEmail("a.b@ucl.ac.uk", { ...L, universityDomains: [] }).result).toBe("pass"); // .ac.uk still passes the ending rule
    expect(checkEmail("a.b@example.edu", { ...L, studentHosts: [...L.studentHosts, "example.edu"] }).result).toBe("stop");
    expect(checkEmail("a.b@fastmail.example", { ...L, personalDomains: [...L.personalDomains, "fastmail.example"] }).rule).toBe("personal address");
  });
});

describe("domainAllowed (the prototype's linkEmail, for the class-link domain rule)", () => {
  const D = "example.edu";
  const OK = ["a.b@example.edu", "ab2027@student.example.edu", "  A.B@EXAMPLE.EDU  "];
  const OUTSIDE = ["a@notexample.edu", "a@example.edu.evil.com", "a@example.com"];
  const INVALID = ["", "a.b", "a@@example.edu", "a b@example.edu", "<i>@example.edu"];
  it("ports every linkEmail case in the prototype's self-test (3 ok + 3 outside + 5 invalid = 11)", () => {
    expect([OK.length, OUTSIDE.length, INVALID.length]).toEqual([3, 3, 5]);
  });
  it.each(OK)("ok: %s", (e) => expect(domainAllowed(e, D)).toBe("ok"));
  it.each(OUTSIDE)("outside: %s", (e) => expect(domainAllowed(e, D)).toBe("outside"));
  it.each(INVALID)("invalid: %j", (e) => expect(domainAllowed(e, D)).toBe("invalid"));
});
```
Run: `pnpm --filter api-server exec vitest run src/__tests__/emailCheck.test.ts`. Expected: FAIL, cannot resolve `../services/emailCheck.js`.

- [ ] **Step 2: Write `services/emailCheck.ts`**

```ts
import { getSetting, UNIVERSITY_DOMAINS, PERSONAL_DOMAINS, STUDENT_HOST_DOMAINS } from "./settings.js";

// IPD1.5 -- spec §3.2. Ported verbatim from the trimmed prototype's checkEmail (proto.html 89-141). The domain lists come
// from admin settings; the PATTERN rules stay in code: the personal-provider names x any ending, the student-host regex,
// the ID shapes and the year-like-number rule. The page calls POST /auth/email-check and never ships a copy of these.

export interface EmailCheckLists {
  universityDomains: readonly string[];
  personalDomains: readonly string[];
  studentHosts: readonly string[];
}
export const DEFAULT_EMAIL_CHECK_LISTS: EmailCheckLists = {
  universityDomains: UNIVERSITY_DOMAINS, personalDomains: PERSONAL_DOMAINS, studentHosts: STUDENT_HOST_DOMAINS,
};
export interface EmailCheckResult { result: "pass" | "flag" | "stop" | "invalid"; rule: string; reason: string }

// The prototype's PERSONAL regex minus its four literal domains (me.com, mac.com, proton.me, mail.com), which are the
// seed of the `emailCheck.personalDomains` setting.
const PERSONAL_PROVIDERS = /^(?:gmail|googlemail|outlook|hotmail|live|msn|yahoo|icloud|aol|protonmail|gmx|zoho|yandex|qq|163|126|rediffmail)\.(?:com|net|com?\.[a-z]{2}|[a-z]{2})$/;
const STUDENT_HOST = /@(?!stu\.(?:edu|ac)(?:\.[a-z]{2})?$)(?:[a-z0-9-]+\.)*(?:students?|stu|estudiantes?|alumnos|alumni|alum|postgrad|smail)(?:\.[a-z0-9-]+){2,}$/;
// Student ID shapes, and the schools known to give each one to students.
const ID_SHAPES: Array<[RegExp, string[]]> = [
  [/^\d{5,}$/, ["nitt.edu"]],
  [/^[a-z]\d{6,9}$/, ["anu.edu.au", "ntu.edu.tw"]],
  [/^[a-z]{2}\d{2}[a-z]\d{3}$/, []],
  [/^\d{2}[a-z]\d{4}$/, ["iitb.ac.in"]],
  [/^f20\d{2}\d{3,4}$/, ["bits-pilani.ac.in"]],
];
const under = (domain: string, u: string) => domain === u || domain.endsWith("." + u);

export function checkEmail(raw: string, lists: EmailCheckLists): EmailCheckResult {
  const out = (result: EmailCheckResult["result"], rule: string, reason: string): EmailCheckResult => ({ result, rule, reason });
  const m = String(raw).trim().toLowerCase().match(/^([^\s@<>"']+)@((?:[a-z0-9-]+\.)+[a-z]{2,})$/);
  const local = m && m[1]!.split("+")[0];
  if (!m || !local) return out("invalid", "not an address", "Enter a full email address.");
  const domain = m[2]!;
  const teach = " If you teach, use your staff address.";
  if (PERSONAL_PROVIDERS.test(domain) || lists.personalDomains.includes(domain)) return out("stop", "personal address", "This is a personal address. Use the one your university gave you.");
  if (!lists.universityDomains.some((u) => under(domain, u)) && !/\.(?:edu|(?:edu|ac)\.[a-z]{2})$/.test(domain)) return out("stop", "not a university", "We don't recognize this as a university address.");
  if (lists.studentHosts.includes(domain) || STUDENT_HOST.test("@" + domain)) return out("stop", "student or alumni domain", "This is a student or alumni address." + teach);
  if (/^(?![a-z]{1,4}\d)[a-z][a-z'._-]*20(1[89]|2\d|3[0-5])$/.test(local)) {
    return under(domain, "osu.edu")
      ? out("flag", "name plus a year-like number", "Number after the name looks like a year. Ohio State also gives staff name.number addresses.")
      : out("stop", "name plus class year", "The year after your name looks like a class year." + teach);
  }
  const ids = ID_SHAPES.filter(([re]) => re.test(local));
  if (ids.length) {
    return ids.some(([, schools]) => schools.some((u) => under(domain, u)))
      ? out("stop", "student ID number", "This looks like a student ID number." + teach)
      : out("flag", "student ID number", "Looks like a student ID number. The format this school uses is not confirmed.");
  }
  if (/^[a-z]{2,4}\d{1,6}$/.test(local)) return out("flag", "short letters plus digits", "Short letters plus digits. Some schools give this to everyone, students included.");
  if (/\d{2,}$/.test(local)) return out("flag", "number after the name", "Number after the name. It can be a class year, or a number given to staff.");
  return out("pass", "none", "");
}

/** The check against the live (admin-editable) lists. */
export async function runEmailCheck(raw: string): Promise<EmailCheckResult> {
  const [universityDomains, personalDomains, studentHosts] = await Promise.all([
    getSetting("emailCheck.universityDomains"), getSetting("emailCheck.personalDomains"), getSetting("emailCheck.studentHosts"),
  ]);
  return checkEmail(raw, { universityDomains, personalDomains, studentHosts });
}

/** The prototype's linkEmail: is this address inside the class's student domain (the domain itself or a subdomain)? */
export function domainAllowed(raw: string, studentDomain: string): "ok" | "outside" | "invalid" {
  const m = /^[^\s@<>"']+@((?:[a-z0-9-]+\.)+[a-z]{2,})$/.exec(String(raw).trim().toLowerCase());
  if (!m) return "invalid";
  return m[1] === studentDomain || m[1]!.endsWith("." + studentDomain) ? "ok" : "outside";
}
```
Run the table test: expected 26 + 1 + 3 + 3 + 3 + 5 + 4 = all PASS (`it.each` cases count individually).
Falsify before trusting: change `PERSONAL_PROVIDERS` to drop `gmail`, re-run (the first stop case must fail), revert.

- [ ] **Step 3: Move `clientKey` to `lib/rateLimit.ts`**

Cut the `clientKey` function (comment and body, `routes/auth.ts:346-356`) and paste it into `lib/rateLimit.ts` as `export function clientKey(ip: string): string { ... }`; in `routes/auth.ts` add `clientKey` to the existing `import { makeRateLimiter } from "../lib/rateLimit.js";`. Run `pnpm --filter api-server exec vitest run src/__tests__/passwordReset.test.ts src/__tests__/loginRateLimitProxy.test.ts`: expected PASS (behaviour unchanged).

- [ ] **Step 4: OpenAPI, regenerate**

After `/auth/reset-password` in `openapi.yaml` add:
```yaml
  /auth/email-check:
    post:
      tags: [Auth]
      operationId: checkInstructorEmail
      summary: Check whether an address looks like a university staff address
      description: >-
        Used by the instructor sign-up form and the account page. A student sign-up never calls it. The rules live on
        the server only. `message` is set only when the result is `stop`; for `flag` the reason is kept for the admin
        and never sent back. Limited to 30 a minute per client.
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/EmailCheckRequest'
      responses:
        '200':
          description: The verdict.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/EmailCheckResponse'
        '400':
          description: No email in the body.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorEnvelope'
        '429':
          description: Too many checks from this client.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorEnvelope'
```
and schemas:
```yaml
    EmailCheckRequest:
      type: object
      required: [email]
      properties:
        email: { type: string, maxLength: 320 }
    EmailCheckResponse:
      type: object
      required: [result]
      properties:
        result: { type: string, enum: [pass, flag, stop, invalid] }
        message: { type: string, description: Set only for `stop`. }
```
Run `pnpm --filter @workspace/api-spec run codegen`, then `rg -n "export const (CheckInstructorEmailBody|CheckInstructorEmailResponse)\b" lib/api-zod/src/generated/api.ts` and `rg -n "export const useCheckInstructorEmail\b" lib/api-client-react/src/generated/api.ts` (use the generated names if they differ).

- [ ] **Step 5: Failing route test, then the route**

Create `artifacts/api-server/src/__tests__/emailCheckRoute.test.ts`:
```ts
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import request from "supertest";
import app from "../app.js";
import { resetEmailCheckLimiterForTests } from "../routes/emailCodes.js";
import { putSetting, resetSetting, UNIVERSITY_DOMAINS } from "../services/settings.js";

beforeEach(() => resetEmailCheckLimiterForTests());
afterAll(() => resetSetting("emailCheck.universityDomains"));
const check = (email: unknown) => request(app).post("/api/auth/email-check").send({ email });

describe("POST /api/auth/email-check", () => {
  it("needs no session, answers pass with no message", async () => {
    const res = await check("sample.person@example.edu");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ result: "pass" });
  });
  it("stop carries the user-facing message; flag carries NOTHING about why", async () => {
    expect((await check("sample.person@gmail.com")).body).toEqual({ result: "stop", message: "This is a personal address. Use the one your university gave you." });
    const flag = await check("xyz123@example.edu");
    expect(flag.body).toEqual({ result: "flag" });
    expect(JSON.stringify(flag.body)).not.toMatch(/letters|digits|reason|rule/i);
  });
  it("invalid is `invalid` with no message; a missing email is a 400", async () => {
    expect((await check("not an address")).body).toEqual({ result: "invalid" });
    expect((await request(app).post("/api/auth/email-check").send({})).status).toBe(400);
  });
  it("normalises case and whitespace like every other email entry point", async () => {
    expect((await check("  SAMPLE.PERSON@EXAMPLE.EDU ")).body).toEqual({ result: "pass" });
  });
  it("reads the admin-editable lists (cache invalidated by the write)", async () => {
    expect((await check("a.b@newschool.test")).body.result).toBe("stop");
    await putSetting("emailCheck.universityDomains", [...UNIVERSITY_DOMAINS, "newschool.test"], "x");
    expect((await check("a.b@newschool.test")).body).toEqual({ result: "pass" });
    await resetSetting("emailCheck.universityDomains");
    expect((await check("a.b@newschool.test")).body.result).toBe("stop");
  });
  it("is limited to 30 a minute per client", async () => {
    for (let i = 0; i < 30; i++) expect((await check("sample.person@example.edu")).status).toBe(200);
    expect((await check("sample.person@example.edu")).status).toBe(429);
  });
});
```
Run: expect FAIL (404: no route). Create `routes/emailCodes.ts`:
```ts
import { Router, type IRouter, type Request, type Response } from "express";
import { CheckInstructorEmailBody, CheckInstructorEmailResponse } from "@workspace/api-zod";
import { clientKey, makeRateLimiter } from "../lib/rateLimit.js";
import { withNormalizedEmail } from "../lib/normalizeEmail.js";
import { runEmailCheck } from "../services/emailCheck.js";
import { logger } from "../lib/logger.js";

// IPD1.5 -- public (no session) routes of the email-code flow. IPD1.7 adds confirm; IPD1.8 adds the instructor-request routes.
const router: IRouter = Router();

const emailCheckLimiter = makeRateLimiter(30, 60 * 1000);
export function resetEmailCheckLimiterForTests(): void { emailCheckLimiter.reset(); }

router.post("/auth/email-check", async (req: Request, res: Response) => {
  if (emailCheckLimiter.check(clientKey(req.ip ?? "unknown"))) { res.status(429).json({ error: "Too many checks, try again shortly" }); return; }
  const parsed = CheckInstructorEmailBody.safeParse(withNormalizedEmail(req.body));
  if (!parsed.success) { res.status(400).json({ error: "Enter an email address." }); return; }
  try {
    const r = await runEmailCheck(parsed.data.email);
    res.json(CheckInstructorEmailResponse.parse(r.result === "stop" ? { result: "stop", message: r.reason } : { result: r.result }));
  } catch {
    logger.error({ step: "email-check" }, "email check failed");
    res.status(500).json({ error: "Could not check that address." });
  }
});

export default router;
```

- [ ] **Step 6: Mount it, run, gate, commit**

In `routes/index.ts` add `import emailCodesRouter from "./emailCodes.js";` and, directly after `router.use(adminRouter);`, `router.use(emailCodesRouter);` (it must precede every router that mounts `requireAuth` path-lessly; `adminRouteGuards.test.ts`'s "right after authRouter" invariant concerns `adminRouter`, which is untouched). Run `emailCheckRoute.test.ts` (6 PASS) and `adminRouteGuards.test.ts`. `DATABASE_URL=... pnpm gate`. Changelog `### IPD1.5: instructor email check` (38 ported cases counted from the live prototype, spec §3.2/§12 amended from 90, the PERSONAL deviation). Commit `[IPD1.5] add the instructor email check`.

**Definition of Done:** all 38 prototype assertions green and falsified once; route test green; Orval regenerated in the same commit; `clientKey` moved without behaviour change; `pnpm gate` green; changelog appended.

## Task IPD1.6: The deploy smoke logs in with a provisioned account instead of registering one

**Role:** devops-engineer. **Overkill check:** no; after IPD1.7 no script can create an account without a mailbox, and `cookie_attributes` (`scripts/src/deploy/checks/cookieAttributes.ts`) registers a throwaway account to capture the session cookie that `fetch_credentials` and `python_solver_present` then reuse. Without this task the first post-deploy smoke fails, and the harness records a failed deploy. **Consumer before producer:** login works against the current production API and the new one, so this commit is safe to land first.

**Files:**
- Modify: `scripts/src/deploy/checks/cookieAttributes.ts`
- Modify: `scripts/src/deploy/smoke.ts` (comment at `:138-142` only; the `createdAccounts` plumbing stays, it simply stays empty)
- Modify: `scripts/src/deploy/__tests__/checks.test.ts` (the `cookieAttributes` describe at `:82-103`)
- Modify: `docs/ops/smoke.md` (`:29` and `:40`)
- No production code, no schema, no OpenAPI.

**Interfaces:**
- Consumes: env vars `SMOKE_EMAIL` and `SMOKE_PASSWORD` (operator's shell; never committed, never printed).
- Produces: `cookieAttributes` unchanged in signature; it now POSTs `/api/auth/login` and asserts the attributes on that session cookie; `ctx.cookieJar.value` is set exactly as before, so `fetchCredentials` and `pythonSolverPresent` need no change.

**Deploy-time dependency (Owner decision 1):** one student account must exist in production for this to pass. Claude creates it at IPD1.16 Step 10, just before the deploy and only after the owner approves that production write. This task does not create it and never touches production.

- [ ] **Step 1: Rewrite the failing test**

Replace the `cookieAttributes check with injected fetch` describe in `scripts/src/deploy/__tests__/checks.test.ts` with:
```ts
describe("cookieAttributes check with injected fetch", () => {
  const ctx = (impl: typeof fetch): SmokeCtx => ({ fetch: impl, cookieJar: { value: null }, createdAccounts: [] });
  const loginWith = (setCookie: string, status = 200) =>
    (async () => new Response("{}", { status, headers: { "set-cookie": setCookie } })) as unknown as typeof fetch;
  const withCreds = async (fn: () => Promise<void>) => {
    const prev = [process.env.SMOKE_EMAIL, process.env.SMOKE_PASSWORD];
    process.env.SMOKE_EMAIL = "smoke@example.test"; process.env.SMOKE_PASSWORD = "smoke-password-123";
    try { await fn(); } finally {
      if (prev[0] === undefined) delete process.env.SMOKE_EMAIL; else process.env.SMOKE_EMAIL = prev[0];
      if (prev[1] === undefined) delete process.env.SMOKE_PASSWORD; else process.env.SMOKE_PASSWORD = prev[1];
    }
  };

  // Production is identified by https, not by an onrender.com host: the API moved to a custom domain
  // (api.networkdesignbook.com) and a host-name test silently dropped the Secure/SameSite=None assertion.
  it("requires Secure + SameSite=None on an https custom-domain API", () => withCreds(async () => {
    const env = { apiBase: "https://api.networkdesignbook.com", studioBase: "https://app.networkdesignbook.com" };
    const bare = await cookieAttributes(env, ctx(loginWith("sid=abc; Path=/; HttpOnly")));
    expect(bare.pass).toBe(false);
    const full = await cookieAttributes(env, ctx(loginWith("sid=abc; Path=/; HttpOnly; Secure; SameSite=None")));
    expect(full.pass).toBe(true);
  }));

  it("does not require Secure on local http", () => withCreds(async () => {
    const env = { apiBase: "http://localhost:3001", studioBase: "http://localhost:5174" };
    const r = await cookieAttributes(env, ctx(loginWith("sid=abc; Path=/; HttpOnly")));
    expect(r.pass).toBe(true);
  }));

  it("captures the session cookie for the credentialed checks and records no account", () => withCreds(async () => {
    const c = ctx(loginWith("sid=abc; Path=/; HttpOnly"));
    await cookieAttributes({ apiBase: "http://localhost:3001", studioBase: "http://localhost:5174" }, c);
    expect(c.cookieJar.value).toBe("sid=abc");
    expect(c.createdAccounts).toEqual([]);
  }));

  it("logs in; it never registers", () => withCreds(async () => {
    const urls: string[] = [];
    const spy = (async (u: string | URL | Request) => { urls.push(String(u)); return new Response("{}", { status: 200, headers: { "set-cookie": "sid=abc" } }); }) as unknown as typeof fetch;
    await cookieAttributes({ apiBase: "http://localhost:3001", studioBase: "http://localhost:5174" }, ctx(spy));
    expect(urls).toEqual(["http://localhost:3001/api/auth/login"]);
  }));

  it("fails loudly, naming the missing variables, when the smoke account is not configured", async () => {
    const prev = [process.env.SMOKE_EMAIL, process.env.SMOKE_PASSWORD];
    delete process.env.SMOKE_EMAIL; delete process.env.SMOKE_PASSWORD;
    try {
      let called = false;
      const spy = (async () => { called = true; return new Response("{}"); }) as unknown as typeof fetch;
      const r = await cookieAttributes({ apiBase: "http://localhost:3001", studioBase: "http://localhost:5174" }, ctx(spy));
      expect(r.pass).toBe(false);
      expect(r.detail).toContain("SMOKE_EMAIL");
      expect(r.detail).toContain("SMOKE_PASSWORD");
      expect(called).toBe(false);
    } finally {
      if (prev[0] !== undefined) process.env.SMOKE_EMAIL = prev[0];
      if (prev[1] !== undefined) process.env.SMOKE_PASSWORD = prev[1];
    }
  });

  it("a wrong password is a failure with the status, and the password is never in the detail", () => withCreds(async () => {
    const r = await cookieAttributes({ apiBase: "http://localhost:3001", studioBase: "http://localhost:5174" }, ctx(loginWith("sid=abc", 401)));
    expect(r.pass).toBe(false);
    expect(r.detail).toContain("401");
    expect(r.detail).not.toContain("smoke-password-123");
  }));
});
```
Run: `pnpm --filter @workspace/scripts test` (or `pnpm --filter @workspace/scripts exec vitest run src/deploy/__tests__/checks.test.ts`). Expected: FAIL (the current check registers and ignores `SMOKE_*`, so "logs in; it never registers" and "fails loudly" fail).

- [ ] **Step 2: Rewrite the check**

Replace the body of `scripts/src/deploy/checks/cookieAttributes.ts` after the `disposableEmail` export (keep `disposableEmail`: other code may import it; `rg -n disposableEmail scripts` before deleting anything) with:
```ts
/**
 * The session cookie must carry `Secure` + `SameSite=None` in production (R0.3), the exact attributes required for the
 * cookie to be sent on a cross-site fetch from nos-studio. IPD1: an account can no longer be created without a mailbox
 * (sign-up needs an emailed code), so the smoke LOGS IN with a provisioned student account (SMOKE_EMAIL and
 * SMOKE_PASSWORD from the operator's shell; never in the repo) instead of registering a throwaway one. The login
 * response sets the same cookie with the same attributes as register did. Captures the cookie into ctx for the
 * credentialed checks that follow. Guards the "logout/login silently fails cross-site" class.
 */
export const cookieAttributes: Check = async (env, ctx) => {
  const name = "cookie_attributes";
  const email = process.env.SMOKE_EMAIL;
  const password = process.env.SMOKE_PASSWORD;
  if (!email || !password) {
    return { name, pass: false, ms: 0, detail: "SMOKE_EMAIL and SMOKE_PASSWORD are not set: the smoke logs in with a provisioned account (docs/ops/smoke.md)" };
  }
  const { value: res, ms } = await timed(() =>
    ctx.fetch(`${env.apiBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: env.studioBase },
      body: JSON.stringify({ email, password, acceptTerms: true }),
    }),
  );
  const setCookie = firstSetCookie(res.headers);
  if (setCookie) ctx.cookieJar.value = setCookie.split(";")[0];
  const isProd = /^https:\/\//i.test(env.apiBase);
  const hasSecure = !!setCookie && /;\s*Secure/i.test(setCookie);
  const hasSameSiteNone = !!setCookie && /;\s*SameSite=None/i.test(setCookie);
  // In production both are required; locally (http) Secure+None are correctly absent, so only
  // require that a cookie was set at all.
  const pass = res.ok && !!setCookie && (isProd ? hasSecure && hasSameSiteNone : true);
  return {
    name,
    pass,
    ms,
    detail: pass
      ? isProd
        ? "login set cookie with Secure + SameSite=None"
        : "login set a session cookie (local http: Secure/None not expected)"
      : `login status=${res.status}, cookie=${setCookie ? "present" : "absent"}, Secure=${hasSecure}, SameSite=None=${hasSameSiteNone}`,
  };
};
```
Update the comment in `smoke.ts:138-142` to say the run no longer creates an account (the block stays so a future check that does is still reported), update `docs/ops/smoke.md:29` to "login sets a cookie with `Secure; SameSite=None` in production" and `:40` to "The run logs in with the provisioned smoke account (`SMOKE_EMAIL`, `SMOKE_PASSWORD`; see below) and deletes the scenario it creates" plus a short "Provisioning the smoke account" paragraph: one student account created through the real sign-up with a mailbox the owner controls; its password is kept outside the repo; the smoke never prints it.

- [ ] **Step 3: Run, then a local end-to-end smoke**

Run the checks test: expected 6 PASS in that describe. Then against a local API: start `DATABASE_URL=... PORT=3001 pnpm --filter api-server run dev` (another shell), create the local smoke account once through the current register (`curl -s -X POST localhost:3001/api/auth/register -H 'content-type: application/json' -d '{"email":"smoke@example.test","password":"smoke-password-123","acceptTerms":true}'`), then `SMOKE_EMAIL=smoke@example.test SMOKE_PASSWORD=smoke-password-123 pnpm smoke --env local` (use the flags `scripts/src/deploy/smoke.ts` documents; `parseSmokeArgs` is at its top). Expected: `cookie_attributes`, `fetch_credentials` and `python_solver_present` PASS. Stop the server.

- [ ] **Step 4: Gate, changelog, commit**

`DATABASE_URL=... pnpm gate`; `pnpm --filter @workspace/scripts run typecheck`. Changelog `### IPD1.6: smoke logs in with a provisioned account`. Commit `[IPD1.6] make the deploy smoke log in instead of registering`.

**Definition of Done:** the six tests above pass; local smoke passes the three credentialed checks; `rg -n "auth/register" scripts/src` returns nothing; docs updated; `pnpm gate` green; changelog appended. The provisioning of the production smoke account is recorded as an open owner action in the changelog entry.

## Task IPD1.7: Sign-up behind an emailed code (register 202, confirm, code step in the sign-up form)

**Role:** backend-engineer owns the task (routes, service, OpenAPI, the helper bodies); frontend-engineer edits the sign-up form in the same worktree; qa-sdet rewrites the sibling e2e specs that drive the sign-up UI. ONE commit. **Overkill check:** no; E1 ("no unconfirmed accounts") forces the pending row, the keyed hash, the browser binding and the limits; the spec lists every one of them. **Consumers first:** IPD1.1 already moved ~90 callers behind helpers and IPD1.6 moved the smoke, so this commit changes helper bodies, not call sites.

**Files:**
- Create: `artifacts/api-server/src/services/emailCodes.ts`, `artifacts/api-server/src/services/authUser.ts`, `artifacts/api-server/src/lib/codeEmail.ts`
- Modify: `artifacts/api-server/src/lib/email.ts` (the local-only `EMAIL_DRY_RUN` switch, Step 3b)
- Modify: `artifacts/api-server/src/routes/auth.ts` (`register` `:119-177`; `setSessionCookie` `:103-113` and `toAuthUser` `:115-117` move to `services/authUser.ts`), `artifacts/api-server/src/routes/emailCodes.ts` (add confirm)
- Modify: `lib/api-spec/openapi.yaml` (`/auth/register` `:984-1015`; new `/auth/register/confirm`; schemas `RegisterRequest` `:1938`, `RegisterPending`, `RateLimitedEnvelope`, `RegistrationCodeError`) + Orval regen
- Create (the destructive-helper guard, Step 6b): `scripts/src/lib/assertLocalDatabase.ts` (the purge guard, moved), `artifacts/studio/e2e/helpers/psqlLocal.ts`; Modify `scripts/src/purge-test-users.ts` (re-export), `artifacts/studio/e2e/helpers/{adminDb,termsDb}.ts` (use `psqlLocal`); Test `scripts/src/__tests__/e2eDbGuard.test.ts`
- Modify (helper bodies): `artifacts/api-server/src/__tests__/fixtures/registerAccount.ts`, `artifacts/studio/e2e/helpers/registerAccount.ts`, new `artifacts/studio/e2e/helpers/emailCodeDb.ts`; the local `registerAccount`/`register_account` functions in the seven standalone scripts listed in IPD1.1
- Modify (studio): `artifacts/studio/src/pages/auth/SignIn.tsx`; create `artifacts/studio/src/components/auth/CodeStep.tsx`
- Rewrite (the register contract is their subject): `__tests__/auth.test.ts` register block, `__tests__/authLookupLeak.test.ts` register block, `__tests__/termsConsentIntegration.test.ts` helper
- Modify (sibling e2e that drive the sign-up UI): `artifacts/studio/e2e/terms-consent.spec.ts`, `bundle4-auth-landing.spec.ts`, `cover-sign-in.spec.ts`, `home-cover.spec.ts`, `sentry-capture.spec.ts`, `posthog-analytics.spec.ts` (grep step below decides the exact list)
- Modify: `artifacts/studio/e2e/CLAUDE.md` (recipe: `CODE_IP_LIMIT_PER_MIN`, `DATABASE_URL`, `SESSION_SECRET`)
- Test: `artifacts/api-server/src/__tests__/emailCodes.test.ts` (real Postgres), `artifacts/api-server/src/__tests__/emailDryRun.test.ts`, `artifacts/studio/src/__tests__/SignIn.test.tsx`, `artifacts/studio/src/__tests__/CodeStep.test.tsx`

**Interfaces:**
- Produces (`services/emailCodes.ts`): `CODE_TTL_MS = 600_000`, `MAX_TRIES = 5`, `MAX_SENDS = 3`, `SEND_WINDOW_MS = 3_600_000`, `NOS_CODE_COOKIE = "nos_code"`, `codeCookieOptions()`, `generateCode(): string`, `hashCode(id: string, code: string): string`, `hashNonce(nonce: string): string`, `issueCode(input, cookieNonce, now?) => Promise<{kind:"issued"; id; code; nonce} | {kind:"limited"; retryAfterSec}>`, `checkCode(purpose, email, code, cookieNonce, now?) => Promise<{kind:"ok"; row: EmailCode} | {kind:"invalid"}>`, `completeSignup(row) => Promise<{kind:"created"; user: User} | {kind:"taken"}>` (IPD1.10 adds `| {kind:"join_unavailable"}`), `discardCode(id: string): Promise<void>` (removes a row whose code could not be delivered), `registerIpLimiter`, `confirmIpLimiter`, `resetCodeLimitersForTests()`.
- Produces (`services/authUser.ts`): `setSessionCookie(res, user)`, `toAuthUser(user)` (moved, unchanged).
- Produces (`lib/codeEmail.ts`): `codeEmailSubject = "Your Network Design Labs code"`, `codeEmailHtml(code: string, purpose: "signup" | "instructor_request"): string`.
- Produces (vitest helper): `registerAccount(body)` still returns the 201 response of the call that created the account (now the confirm response).
- Contract: `POST /auth/register` answers `202 { pending: true }` or, when the code email could not be sent, `503 { error: "email_unavailable" }` (no cookie, no pending row kept); `POST /auth/register/confirm { email, code }` answers `201 { user }`.

**Findings (hard rule 8):** (1) the `nos_code` cookie uses EXACTLY the session cookie's attributes (`sameSite` none and `secure` in production, lax otherwise), not plain lax: the `onrender.com` URLs are still enabled and cross-site to the API, where a lax cookie is not sent. Spec §3.1 and §7.2 now say the same, and a parity test below compares the two option sets key for key so they cannot drift. (2) The 10 a minute per-IP limit on register and confirm would throttle every local e2e run (hundreds of accounts from one IP), so the limit reads `CODE_IP_LIMIT_PER_MIN` (default 10) and is clamped to at most 10 when `NODE_ENV === "production"`: it can only be loosened on a dev machine. (3) The pending sign-up never carries `joinLinkCode` yet; IPD1.10 adds it with the join service. (4) A failed or impossible send (the mailer throws, including when `RESEND_API_KEY` is unset) answers `503 email_unavailable` and removes the pending row; it is never a `202`. The earlier plan swallowed the failure and answered 202, which would have left every new sign-up silently dead if the key were ever missing. (5) Because of (4), every local run that registers accounts without a Resend key needs `EMAIL_DRY_RUN=1` (Step 3b; ignored in production).

- [ ] **Step 1: Write the failing real-Postgres test for the whole flow**

Create `artifacts/api-server/src/__tests__/emailCodes.test.ts`:
```ts
// IPD1.7 -- the sign-up code flow against real Postgres. The ONLY mock is the mailer (a real Resend call is unacceptable);
// codes are read from the email the route actually sent, so the writer, the hash and the cookie are all real.
import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { createHash, createHmac } from "node:crypto";
import { eq, inArray, like } from "drizzle-orm";
import { db, usersTable, emailCodesTable, instructorRequestsTable } from "@workspace/db";

const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("../lib/email.js", () => ({ sendEmail }));

import app from "../app.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { resetCodeLimitersForTests, hashCode, hashNonce, codeCookieOptions, MAX_TRIES } from "../services/emailCodes.js";
import { setSessionCookie } from "../services/authUser.js";
import { SESSION_SECRET } from "../middlewares/auth.js";
import { codeEmailSubject } from "../lib/codeEmail.js";
import { resetEmailCheckLimiterForTests } from "../routes/emailCodes.js";

const PW = "correct horse battery";
const created: string[] = [];
const emails: string[] = [];
const fresh = (tag = "s") => { const e = `ipd17-${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.edu`; emails.push(e); return e; };
beforeEach(() => { sendEmail.mockReset(); sendEmail.mockResolvedValue(undefined); resetCodeLimitersForTests(); resetLoginRateLimiterForTests(); resetEmailCheckLimiterForTests(); });
afterAll(async () => {
  if (emails.length) {
    await db.delete(emailCodesTable).where(inArray(emailCodesTable.email, emails));
    await db.delete(usersTable).where(inArray(usersTable.email, emails)); // instructor_requests cascade
  }
  if (created.length) await db.delete(usersTable).where(inArray(usersTable.id, created));
});

const register = (body: Record<string, unknown>, cookie?: string) => {
  const r = request(app).post("/api/auth/register");
  return (cookie ? r.set("Cookie", cookie) : r).send({ password: PW, acceptTerms: true, ...body });
};
const confirm = (body: Record<string, unknown>, cookie?: string) => {
  const r = request(app).post("/api/auth/register/confirm");
  return (cookie ? r.set("Cookie", cookie) : r).send(body);
};
const codeCookie = (res: request.Response) => ((res.headers["set-cookie"] as unknown as string[] | undefined) ?? []).find((c) => c.startsWith("nos_code="))?.split(";")[0];
const lastCode = () => {
  const [, subject, html] = sendEmail.mock.calls.at(-1)!;
  expect(subject).toBe(codeEmailSubject);
  return { subject: subject as string, html: html as string, code: /\b(\d{6})\b/.exec(html as string)![1]! };
};
const row = async (email: string) => (await db.select().from(emailCodesTable).where(eq(emailCodesTable.email, email)))[0];

describe("register: a pending row, a code by email, no account", () => {
  it("answers 202, stores a keyed hash bound to the browser cookie, emails the code in the BODY only, creates no user", async () => {
    const email = fresh();
    const res = await register({ email });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ pending: true });
    expect(res.headers["set-cookie"]).toBeDefined();
    const cookie = codeCookie(res)!;
    expect(cookie).toBeTruthy();
    expect(res.headers["set-cookie"].join(";")).toMatch(/HttpOnly/i);
    expect((await db.select().from(usersTable).where(eq(usersTable.email, email))).length).toBe(0); // E1: no unconfirmed account
    const { subject, html, code } = lastCode();
    expect(subject).not.toContain(code);
    expect(code).toMatch(/^\d{6}$/);
    const r = (await row(email))!;
    expect(r.purpose).toBe("signup");
    expect(r.codeHash).toBe(createHmac("sha256", SESSION_SECRET).update(`${r.id}:${code}`).digest("hex"));
    expect(r.codeHash).not.toContain(code);
    expect(r.codeHash).toBe(hashCode(r.id, code));
    expect(Math.abs(r.codeEndsAt.getTime() - (Date.now() + 600_000))).toBeLessThan(15_000);
    expect(JSON.stringify(r.payload)).not.toContain(PW);
    expect((r.payload as { passwordHash: string }).passwordHash).toMatch(/^\$argon2/);
    const nonce = decodeURIComponent(cookie.split("=")[1]!).replace(/^s:/, "").split(".")[0]!;
    expect(r.browserHash).toBe(createHash("sha256").update(nonce).digest("hex"));
    expect(hashNonce(nonce)).toBe(r.browserHash);
  });

  it("an address that already has an account answers 409 as it always did, and sends nothing", async () => {
    const email = fresh();
    const c = await register({ email }); const { code } = lastCode();
    const ok = await confirm({ email, code }, codeCookie(c));
    created.push(ok.body.user.id);
    sendEmail.mockClear();
    const again = await register({ email });
    expect(again.status).toBe(409);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("stores the address trimmed and lower-cased", async () => {
    const email = fresh("case");
    const res = await register({ email: `  ${email.toUpperCase()}  ` });
    expect(res.status).toBe(202);
    expect(await row(email)).toBeDefined();
  });

  it("a failed send (mailer throws, e.g. RESEND_API_KEY unset) answers 503 email_unavailable: no cookie, no pending row, no user", async () => {
    sendEmail.mockRejectedValue(new Error("RESEND_API_KEY is not set"));
    const email = fresh("mailfail");
    const res = await register({ email });
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "email_unavailable" });
    expect(codeCookie(res)).toBeUndefined();
    expect(await row(email)).toBeUndefined();
    expect((await db.select().from(usersTable).where(eq(usersTable.email, email))).length).toBe(0);
  });

  it("the failed attempt is not charged as a send: the retry answers 202 and the row shows sends = 1", async () => {
    const email = fresh("retry");
    sendEmail.mockRejectedValueOnce(new Error("Resend 500"));
    expect((await register({ email })).status).toBe(503);
    const ok = await register({ email });
    expect(ok.status).toBe(202);
    expect((await row(email))!.sends).toBe(1);
    expect(codeCookie(ok)).toBeTruthy();
  });

  it("a failed RESEND from the same browser also answers 503 and removes the row, so no half-valid older code is left behind", async () => {
    const email = fresh("resendfail");
    const first = await register({ email });
    expect(first.status).toBe(202);
    sendEmail.mockRejectedValueOnce(new Error("Resend 500"));
    const again = await register({ email }, codeCookie(first));
    expect(again.status).toBe(503);
    expect(await row(email)).toBeUndefined();
    const { code } = lastCode(); // the code from the FIRST send
    expect((await confirm({ email, code }, codeCookie(first))).status).toBe(400);
  });

  it("the nos_code cookie carries exactly the session cookie's attributes (parity, production and development)", () => {
    for (const [env, sameSite, secure] of [["production", "none", true], ["development", "lax", false]] as const) {
      vi.stubEnv("NODE_ENV", env);
      try {
        const seen: Record<string, unknown>[] = [];
        const res = { cookie: (_n: string, _v: string, o: Record<string, unknown>) => { seen.push(o); } } as unknown as import("express").Response;
        setSessionCookie(res, { id: "u1", passwordHash: null });
        const { maxAge: _s, ...session } = seen[0]!;
        const { maxAge: _c, ...code } = codeCookieOptions() as Record<string, unknown>;
        expect(code).toEqual(session);                       // key for key: httpOnly, signed, sameSite, secure, path
        expect(code).toMatchObject({ httpOnly: true, signed: true, sameSite, secure });
        expect((codeCookieOptions() as { maxAge: number }).maxAge).toBe(30 * 60 * 1000);
      } finally { vi.unstubAllEnvs(); }
    }
  });

  it("validates exactly as before: terms, password length, email", async () => {
    expect((await register({ email: fresh(), acceptTerms: false })).status).toBe(400);
    expect((await register({ email: fresh(), password: "short" })).status).toBe(400);
    expect((await register({ email: "not-an-email" })).status).toBe(400);
  });
});

describe("confirm", () => {
  it("creates the student, signs them in, deletes the pending row, records the terms version", async () => {
    const email = fresh();
    const c = await register({ email }); const { code } = lastCode();
    const res = await confirm({ email, code }, codeCookie(c));
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email, role: "student" });
    created.push(res.body.user.id);
    expect(await row(email)).toBeUndefined();
    const session = (res.headers["set-cookie"] as unknown as string[]).find((s) => s.startsWith("nos_session="))!.split(";")[0]!;
    expect((await request(app).get("/api/auth/user").set("Cookie", session)).body.user.email).toBe(email);
    expect((await request(app).get("/api/scenarios").set("Cookie", session)).status).toBe(200);
  });

  it("wrong browser, no cookie, unknown address and a wrong code all answer the SAME 400 code_invalid", async () => {
    const email = fresh();
    const c = await register({ email }); const { code } = lastCode();
    const other = await register({ email: fresh("other") });
    const bodies = [
      await confirm({ email, code }),                                  // right code, no cookie
      await confirm({ email, code }, codeCookie(other)),               // right code, someone else's cookie
      await confirm({ email: fresh("none"), code: "123456" }, codeCookie(c)), // no such row
      await confirm({ email, code: code === "000000" ? "000001" : "000000" }, codeCookie(c)), // wrong code
    ];
    for (const b of bodies) { expect(b.status).toBe(400); expect(b.body).toEqual({ error: "code_invalid" }); }
  });

  it("an expired code is refused even when right", async () => {
    const email = fresh();
    const c = await register({ email }); const { code } = lastCode();
    await db.update(emailCodesTable).set({ codeEndsAt: new Date(Date.now() - 1000) }).where(eq(emailCodesTable.email, email));
    expect((await confirm({ email, code }, codeCookie(c))).status).toBe(400);
  });

  it("the fifth wrong try locks the row: even the right code then answers 400", async () => {
    const email = fresh();
    const c = await register({ email }); const { code } = lastCode();
    const wrong = code === "000000" ? "000001" : "000000";
    for (let i = 0; i < MAX_TRIES; i++) expect((await confirm({ email, code: wrong }, codeCookie(c))).status).toBe(400);
    expect((await row(email))!.tries).toBe(MAX_TRIES);
    expect((await confirm({ email, code }, codeCookie(c))).status).toBe(400);
    expect((await db.select().from(usersTable).where(eq(usersTable.email, email))).length).toBe(0);
  });

  it("concurrent wrong guesses consume one try EACH (no two requests share a try)", async () => {
    const email = fresh();
    const c = await register({ email }); const { code } = lastCode();
    const wrong = code === "000000" ? "000001" : "000000";
    resetCodeLimitersForTests();
    await Promise.all(Array.from({ length: 5 }, () => confirm({ email, code: wrong }, codeCookie(c))));
    expect((await row(email))!.tries).toBe(5);
  });

  it("an address registered between register and confirm answers as a taken address and deletes the pending row", async () => {
    const email = fresh();
    const c = await register({ email }); const { code } = lastCode();
    const [u] = await db.insert(usersTable).values({ email, role: "student" }).returning();
    created.push(u!.id);
    const res = await confirm({ email, code }, codeCookie(c));
    expect(res.status).toBe(409);
    expect(await row(email)).toBeUndefined();
  });

  it("an existing account logs in with no code at all (E1)", async () => {
    const email = fresh();
    const c = await register({ email }); const { code } = lastCode();
    created.push((await confirm({ email, code }, codeCookie(c))).body.user.id);
    const login = await request(app).post("/api/auth/login").send({ email, password: PW });
    expect(login.status).toBe(200);
  });
});

describe("resend and limits", () => {
  it("a resend from the same browser reuses the row with a new code and resets tries; the old code stops working", async () => {
    const email = fresh();
    const c = await register({ email }); const first = lastCode().code;
    await confirm({ email, code: first === "000000" ? "000001" : "000000" }, codeCookie(c)); // spend a try
    const again = await register({ email }, codeCookie(c));
    expect(again.status).toBe(202);
    const r = (await row(email))!;
    expect(r.tries).toBe(0); expect(r.sends).toBe(2);
    const second = lastCode().code;
    const newCookie = codeCookie(again)!;
    if (second !== first) expect((await confirm({ email, code: first }, newCookie)).status).toBe(400);
    expect((await confirm({ email, code: second }, newCookie)).status).toBe(201);
    created.push((await db.select().from(usersTable).where(eq(usersTable.email, email)))[0]!.id);
  });

  it("the fourth send inside an hour answers 429 with retryAfterSec; the window resets after the hour", async () => {
    const email = fresh();
    let cookie = codeCookie(await register({ email }))!;
    for (let i = 0; i < 2; i++) cookie = codeCookie(await register({ email }, cookie))!;
    expect((await row(email))!.sends).toBe(3);
    const fourth = await register({ email }, cookie);
    expect(fourth.status).toBe(429);
    expect(fourth.body.retryAfterSec).toBeGreaterThan(0);
    expect(fourth.body.retryAfterSec).toBeLessThanOrEqual(3600);
    await db.update(emailCodesTable).set({ windowStartedAt: new Date(Date.now() - 3_700_000) }).where(eq(emailCodesTable.email, email));
    expect((await register({ email }, cookie)).status).toBe(202);
  });

  it("a register from a SECOND browser while the code is live is refused and leaves the first browser's code working; after expiry it takes over", async () => {
    const email = fresh();
    const a = await register({ email }); const codeA = lastCode().code;
    const b = await register({ email }); // no cookie: a different browser
    expect(b.status).toBe(429);
    expect(b.body.retryAfterSec).toBeGreaterThan(0);
    expect((await row(email))!.sends).toBe(1);
    await db.update(emailCodesTable).set({ codeEndsAt: new Date(Date.now() - 1000) }).where(eq(emailCodesTable.email, email));
    const taken = await register({ email });
    expect(taken.status).toBe(202);
    expect((await confirm({ email, code: codeA }, codeCookie(a))).status).toBe(400); // A's browser hash was replaced
    const codeB = lastCode().code;
    expect((await confirm({ email, code: codeB }, codeCookie(taken))).status).toBe(201);
    created.push((await db.select().from(usersTable).where(eq(usersTable.email, email)))[0]!.id);
  });

  it("the per-IP limiter answers 429 on the 11th register in a minute and on the 11th confirm", async () => {
    for (let i = 0; i < 10; i++) expect((await register({ email: fresh("ip") })).status).toBe(202);
    expect((await register({ email: fresh("ip") })).status).toBe(429);
    for (let i = 0; i < 10; i++) expect((await confirm({ email: fresh("ipc"), code: "123456" })).status).toBe(400);
    expect((await confirm({ email: fresh("ipc"), code: "123456" })).status).toBe(429);
  });

  it("rows older than 24 hours are removed lazily on the next write", async () => {
    const old = fresh("old");
    await register({ email: old });
    await db.update(emailCodesTable).set({ createdAt: new Date(Date.now() - 25 * 3_600_000) }).where(eq(emailCodesTable.email, old));
    await register({ email: fresh("trigger") });
    expect(await row(old)).toBeUndefined();
  });
});

describe("instructor sign-up (server repeats the page's email check)", () => {
  const instr = { wantsInstructor: true, firstName: "Ada", lastName: "Example", facultyUrl: "https://faculty.example.edu/ada" };
  it("a stop address is refused at register with the user-facing message and stores nothing", async () => {
    const email = `ipd17-stop-${Date.now()}@gmail.com`; emails.push(email);
    const res = await register({ email, ...instr });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: "This is a personal address. Use the one your university gave you." });
    expect(await row(email)).toBeUndefined();
  });
  it("needs the faculty page URL (http or https) and a name", async () => {
    expect((await register({ email: fresh("i1"), ...instr, facultyUrl: undefined })).status).toBe(400);
    expect((await register({ email: fresh("i2"), ...instr, facultyUrl: "ftp://x.example.edu" })).status).toBe(400);
    expect((await register({ email: fresh("i3"), ...instr, firstName: "" })).status).toBe(400);
  });
  it("a pass address creates the account as a STUDENT plus a waiting request with check_result pass, atomically", async () => {
    const email = fresh("pass");
    const c = await register({ email, ...instr }); const { code } = lastCode();
    const res = await confirm({ email, code }, codeCookie(c));
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe("student");
    created.push(res.body.user.id);
    const [req] = await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.userId, res.body.user.id));
    expect(req).toMatchObject({ status: "waiting", checkResult: "pass", flagReason: null, facultyUrl: instr.facultyUrl });
    const [u] = await db.select().from(usersTable).where(eq(usersTable.id, res.body.user.id));
    expect(u).toMatchObject({ firstName: "Ada", lastName: "Example" });
  });
  it("a flag address records check_result flag with the reason (admin-only)", async () => {
    const email = `xyz123-${Date.now()}@example.edu`; emails.push(email);
    const c = await register({ email, ...instr }); const { code } = lastCode();
    const res = await confirm({ email, code }, codeCookie(c));
    created.push(res.body.user.id);
    const [req] = await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.userId, res.body.user.id));
    expect(req).toMatchObject({ checkResult: "flag" });
    expect(req!.flagReason).toBeTruthy();
    expect(JSON.stringify(res.body)).not.toContain(req!.flagReason!);
  });
  it("a student sign-up never runs the check and creates no request", async () => {
    const email = `ipd17-gm-${Date.now()}@gmail.com`; emails.push(email);
    const c = await register({ email }); const { code } = lastCode();
    const res = await confirm({ email, code }, codeCookie(c));
    expect(res.status).toBe(201);
    created.push(res.body.user.id);
    expect((await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.userId, res.body.user.id))).length).toBe(0);
  });
});
```
Run: `DATABASE_URL=... pnpm --filter api-server exec vitest run src/__tests__/emailCodes.test.ts`. Expected: FAIL: `register` answers 201 not 202, and `../services/emailCodes.js`/`../lib/codeEmail.js` do not exist (import error). Quote it.

- [ ] **Step 2: `lib/codeEmail.ts` and `services/authUser.ts`**

```ts
// lib/codeEmail.ts
export const codeEmailSubject = "Your Network Design Labs code";

/** The code is in the BODY only, never the subject (spec §3.1 item 5). Digits only: nothing to escape. */
export function codeEmailHtml(code: string, purpose: "signup" | "instructor_request"): string {
  const why = purpose === "signup" ? "to finish creating your Network Design Labs account" : "to confirm your request for instructor access";
  return [
    `<p>Use this code ${why}:</p>`,
    `<p style="font-size:24px;letter-spacing:4px"><strong>${code}</strong></p>`,
    "<p>The code works for 10 minutes. If you asked for a new one, only the newest works.</p>",
    "<p>If this wasn't you, ignore this email: nothing has been created.</p>",
  ].join("\n");
}
```
`services/authUser.ts`: move `setSessionCookie` and `toAuthUser` out of `routes/auth.ts` verbatim (add `export`, imports: `Response` from express, `SESSION_COOKIE, SESSION_TTL_MS, sessionCookieValue` from `../middlewares/auth.js`, `parseRole` from `../lib/roles.js`). In `routes/auth.ts` delete both and `import { setSessionCookie, toAuthUser } from "../services/authUser.js";`.

- [ ] **Step 3: `services/emailCodes.ts`**

```ts
import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { db, emailCodesTable, usersTable, instructorRequestsTable, type EmailCode, type User } from "@workspace/db";
import type { CookieOptions } from "express";
import { SESSION_SECRET } from "../middlewares/auth.js";
import { makeRateLimiter } from "../lib/rateLimit.js";
import { logger } from "../lib/logger.js";
import { CURRENT_TERMS_VERSION } from "../lib/terms.js";
import { runEmailCheck } from "./emailCheck.js";

// IPD1.7 -- spec §3.1. These numbers are fixed in code, not settings (spec §10).
export const CODE_TTL_MS = 10 * 60 * 1000;
export const MAX_TRIES = 5;
export const MAX_SENDS = 3;
export const SEND_WINDOW_MS = 60 * 60 * 1000;
const PENDING_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const NOS_CODE_COOKIE = "nos_code";

type Purpose = "signup" | "instructor_request";
export type SignupPayload = { firstName?: string; lastName?: string; passwordHash: string; wantsInstructor: boolean; facultyUrl?: string };

/** Same attributes as the session cookie (the onrender.com URLs are cross-site to the API), 30 minutes. */
export function codeCookieOptions(): CookieOptions {
  const crossOrigin = process.env.NODE_ENV === "production";
  return { httpOnly: true, signed: true, sameSite: crossOrigin ? "none" : "lax", secure: crossOrigin, path: "/", maxAge: 30 * 60 * 1000 };
}

export const generateCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");
export const newNonce = () => randomBytes(32).toString("base64url");
export const hashNonce = (nonce: string) => createHash("sha256").update(nonce).digest("hex");
/** HMAC, not a plain hash: six digits are only 10^6 values, so a plain SHA-256 of one could be reversed from a database copy in seconds. */
export const hashCode = (id: string, code: string) => createHmac("sha256", SESSION_SECRET).update(`${id}:${code}`).digest("hex");
function codeMatches(storedHex: string, id: string, code: string): boolean {
  const a = Buffer.from(storedHex, "hex");
  const b = Buffer.from(hashCode(id, code), "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

// Per-IP limits on register and confirm. Tries and sends live in the database, so a restart does not reset those.
// CODE_IP_LIMIT_PER_MIN exists so a local e2e run (hundreds of accounts from one IP) is not throttled; production is clamped to 10.
const perMin = (() => {
  const n = Number(process.env.CODE_IP_LIMIT_PER_MIN);
  const v = Number.isInteger(n) && n > 0 ? n : 10;
  return process.env.NODE_ENV === "production" ? Math.min(10, v) : v;
})();
export const registerIpLimiter = makeRateLimiter(perMin, 60_000);
export const confirmIpLimiter = makeRateLimiter(perMin, 60_000);
export function resetCodeLimitersForTests(): void { registerIpLimiter.reset(); confirmIpLimiter.reset(); }

export type IssueResult = { kind: "issued"; id: string; code: string; nonce: string } | { kind: "limited"; retryAfterSec: number };

const isUnique = (e: unknown) => {
  const x = e as { code?: string; cause?: { code?: string } } | null;
  return x?.code === "23505" || x?.cause?.code === "23505";
};

/**
 * Creates or refreshes the one pending row for (purpose, email) (spec §3.1 items 1 and 3). A resend from the SAME browser
 * reuses the row; a DIFFERENT browser is refused while the code is live (so one browser cannot cancel another's code) and
 * takes the row over after expiry; the fourth send inside an hour is refused. A concurrent first insert is retried once.
 */
export async function issueCode(
  input: { purpose: Purpose; email: string; userId?: string | null; payload: EmailCode["payload"] },
  cookieNonce: string | undefined,
  now: Date = new Date(),
): Promise<IssueResult> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await db.transaction(async (tx) => {
        await tx.delete(emailCodesTable).where(lt(emailCodesTable.createdAt, new Date(now.getTime() - PENDING_MAX_AGE_MS)));
        const [row] = await tx.select().from(emailCodesTable)
          .where(and(eq(emailCodesTable.purpose, input.purpose), eq(emailCodesTable.email, input.email))).for("update");
        const code = generateCode();
        const nonce = newNonce();
        const codeEndsAt = new Date(now.getTime() + CODE_TTL_MS);
        if (!row) {
          const id = randomUUID();
          await tx.insert(emailCodesTable).values({
            id, purpose: input.purpose, email: input.email, userId: input.userId ?? null, payload: input.payload,
            codeHash: hashCode(id, code), browserHash: hashNonce(nonce), codeEndsAt,
          });
          return { kind: "issued", id, code, nonce } as const;
        }
        const sameBrowser = !!cookieNonce && hashNonce(cookieNonce) === row.browserHash;
        if (!sameBrowser && row.codeEndsAt > now) {
          return { kind: "limited", retryAfterSec: Math.max(1, Math.ceil((row.codeEndsAt.getTime() - now.getTime()) / 1000)) } as const;
        }
        const windowOpen = now.getTime() - row.windowStartedAt.getTime() < SEND_WINDOW_MS;
        const sends = windowOpen ? row.sends : 0;
        if (sends >= MAX_SENDS) {
          return { kind: "limited", retryAfterSec: Math.max(1, Math.ceil((row.windowStartedAt.getTime() + SEND_WINDOW_MS - now.getTime()) / 1000)) } as const;
        }
        await tx.update(emailCodesTable).set({
          codeHash: hashCode(row.id, code), browserHash: hashNonce(nonce), codeEndsAt, tries: 0, sends: sends + 1,
          windowStartedAt: windowOpen ? row.windowStartedAt : now, payload: input.payload, userId: input.userId ?? null,
        }).where(eq(emailCodesTable.id, row.id));
        return { kind: "issued", id: row.id, code, nonce } as const;
      });
    } catch (e) {
      // The original error is never logged or rethrown: a drizzle error's message carries the params (the email, the password hash).
      if (isUnique(e) && attempt === 0) continue;
      logger.error({ step: "email-code-issue" }, "email code could not be stored");
      throw new Error("email code could not be stored");
    }
  }
  throw new Error("email code could not be stored");
}

/**
 * Removes the pending row a failed send just wrote or refreshed (spec §3.1): the attempt is not charged against the
 * 3-sends-an-hour limit, no older code is left half-valid, and the user can simply try again. Never throws: a failed
 * cleanup is logged (no values) and the row ages out of the 24-hour housekeeping.
 */
export async function discardCode(id: string): Promise<void> {
  try { await db.delete(emailCodesTable).where(eq(emailCodesTable.id, id)); }
  catch { logger.error({ step: "email-code-discard" }, "undelivered code could not be removed"); }
}

export type CheckResult = { kind: "ok"; row: EmailCode } | { kind: "invalid" };

/**
 * Spec §3.1 item 2. EVERY failure is the same `invalid` (missing row, wrong browser, expired, out of tries, wrong code), so
 * the response reveals nothing. A try is spent atomically BEFORE the comparison, so concurrent guesses cannot share one.
 */
export async function checkCode(purpose: Purpose, email: string, code: string, cookieNonce: string | undefined, now: Date = new Date()): Promise<CheckResult> {
  const [row] = await db.select().from(emailCodesTable).where(and(eq(emailCodesTable.purpose, purpose), eq(emailCodesTable.email, email)));
  if (!row || !cookieNonce || hashNonce(cookieNonce) !== row.browserHash || row.codeEndsAt <= now || row.tries >= MAX_TRIES) return { kind: "invalid" };
  const [spent] = await db.update(emailCodesTable).set({ tries: sql`${emailCodesTable.tries} + 1` })
    .where(and(eq(emailCodesTable.id, row.id), lt(emailCodesTable.tries, MAX_TRIES), gt(emailCodesTable.codeEndsAt, now)))
    .returning({ id: emailCodesTable.id });
  if (!spent) return { kind: "invalid" };
  return codeMatches(row.codeHash, row.id, code) ? { kind: "ok", row } : { kind: "invalid" };
}

/** One transaction (spec §3.1 item 2): the user, the instructor request if asked for, and the pending row's deletion. */
export async function completeSignup(row: EmailCode): Promise<{ kind: "created"; user: User } | { kind: "taken" }> {
  const p = row.payload as SignupPayload;
  const check = p.wantsInstructor ? await runEmailCheck(row.email) : null;
  return db.transaction(async (tx) => {
    const [dup] = await tx.select({ id: usersTable.id }).from(usersTable).where(sql`lower(${usersTable.email}) = ${row.email}`);
    const [user] = dup ? [] : await tx.insert(usersTable).values({
      email: row.email, passwordHash: p.passwordHash, firstName: p.firstName ?? null, lastName: p.lastName ?? null, role: "student",
      termsVersion: CURRENT_TERMS_VERSION, termsAcceptedAt: sql`now()`,
    }).onConflictDoNothing({ target: usersTable.email }).returning();
    if (!user) {
      await tx.delete(emailCodesTable).where(eq(emailCodesTable.id, row.id));
      return { kind: "taken" } as const;
    }
    if (p.wantsInstructor && p.facultyUrl) {
      // pass stays pass; anything else (flag, or a list that changed to stop meanwhile) is a flag for a human to read.
      await tx.insert(instructorRequestsTable).values({
        userId: user.id, facultyUrl: p.facultyUrl, checkResult: check?.result === "pass" ? "pass" : "flag",
        flagReason: check?.result === "pass" ? null : check?.reason || "check result changed before confirmation",
      });
    }
    await tx.delete(emailCodesTable).where(eq(emailCodesTable.id, row.id));
    return { kind: "created", user } as const;
  });
}
```
(`runEmailCheck` runs before the transaction so settings reads never hold a connection while the transaction does.)

- [ ] **Step 3b: The local-only mailer switch (failing test first, then code)**

Create `artifacts/api-server/src/__tests__/emailDryRun.test.ts`:
```ts
import { describe, it, expect, afterEach, vi } from "vitest";
import { sendEmail } from "../lib/email.js";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("sendEmail: EMAIL_DRY_RUN is a local-only switch", () => {
  it("with EMAIL_DRY_RUN=1 outside production it succeeds without a key and without calling Resend", async () => {
    const fetchSpy = vi.fn(); vi.stubGlobal("fetch", fetchSpy);
    vi.stubEnv("RESEND_API_KEY", ""); vi.stubEnv("EMAIL_DRY_RUN", "1"); vi.stubEnv("NODE_ENV", "development");
    await expect(sendEmail("a@example.edu", "s", "<p>x</p>")).resolves.toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("IN PRODUCTION the switch is ignored: no key still throws (it can never silence real mail)", async () => {
    vi.stubEnv("RESEND_API_KEY", ""); vi.stubEnv("EMAIL_DRY_RUN", "1"); vi.stubEnv("NODE_ENV", "production");
    await expect(sendEmail("a@example.edu", "s", "<p>x</p>")).rejects.toThrow("RESEND_API_KEY is not set");
  });
  it("without the switch and without a key it throws, as before", async () => {
    vi.stubEnv("RESEND_API_KEY", ""); vi.stubEnv("EMAIL_DRY_RUN", ""); vi.stubEnv("NODE_ENV", "development");
    await expect(sendEmail("a@example.edu", "s", "<p>x</p>")).rejects.toThrow("RESEND_API_KEY is not set");
  });
});
```
Run: FAIL (the first case throws `RESEND_API_KEY is not set`). Then in `lib/email.ts`, as the first lines of `sendEmail`:
```ts
  // Local-only (dev machines, the e2e gate): lets sign-up run without a Resend key. Ignored in production, so it can
  // never silence real mail. Logs no recipient.
  if (process.env.EMAIL_DRY_RUN === "1" && process.env.NODE_ENV !== "production") {
    logger.info({ dryRun: true }, "email not sent (EMAIL_DRY_RUN)");
    return;
  }
```
Run: 3 PASS. (`emailTransport.test.ts` is unaffected: it does not set the switch.)

- [ ] **Step 4: OpenAPI, then regenerate**

Replace the `/auth/register` responses block (`'201'` goes; `'202'` arrives) and add the confirm operation:
```yaml
  /auth/register:
    post:
      tags: [Auth]
      operationId: registerUser
      summary: Start creating an account; a 6-digit code is emailed
      description: >-
        No account exists until the code is confirmed (POST /auth/register/confirm). Sets the signed cookie `nos_code`
        that binds the code to this browser. A resend from the same browser reuses the pending row; a different
        browser is refused with 429 while the code is live. Instructor sign-up (`wantsInstructor`) repeats the server's
        email check and needs `facultyUrl`, `firstName` and `lastName`.
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/RegisterRequest'
      responses:
        '202':
          description: A code was emailed (or an earlier one is still live for this browser).
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/RegisterPending'
        '400':
          description: Email, password, terms box or instructor fields invalid.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorEnvelope'
        '409':
          description: An account with this email already exists.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorEnvelope'
        '422':
          description: Instructor sign-up with an address the email check refuses; the body is the user-facing sentence.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorEnvelope'
        '429':
          description: Too many requests from this client, too many sends for this address, or another browser holds a live code.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/RateLimitedEnvelope'
        '503':
          description: The code email could not be sent (the mailer failed or is not configured). No cookie is set and no pending row is kept; the same request can be retried.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/EmailUnavailableError'
  /auth/register/confirm:
    post:
      tags: [Auth]
      operationId: confirmRegistration
      summary: Confirm the emailed code, create the account and sign in
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/ConfirmRegistrationRequest'
      responses:
        '201':
          description: Account created; caller is logged in.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/AuthUserEnvelope'
        '400':
          description: The code is not valid. One answer for every reason (wrong code, expired, wrong browser, no pending sign-up).
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/RegistrationCodeError'
        '409':
          description: The address was registered while the code was pending; the pending row is deleted.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorEnvelope'
        '429':
          description: Too many attempts from this client.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/RateLimitedEnvelope'
```
Schemas: extend `RegisterRequest.properties` with
```yaml
        firstName: { type: string, maxLength: 80 }
        lastName: { type: string, maxLength: 80 }
        wantsInstructor: { type: boolean }
        facultyUrl: { type: string, maxLength: 2048, description: 'Required with wantsInstructor; must start with http:// or https://.' }
```
and add
```yaml
    RegisterPending:
      type: object
      required: [pending]
      properties:
        pending: { type: boolean, enum: [true] }
    ConfirmRegistrationRequest:
      type: object
      required: [email, code]
      properties:
        email: { type: string, format: email }
        code: { type: string, pattern: '^\d{6}$' }
    RegistrationCodeError:
      type: object
      required: [error]
      properties:
        error: { type: string, enum: [code_invalid] }
    EmailUnavailableError:
      type: object
      required: [error]
      properties:
        error: { type: string, enum: [email_unavailable] }
    RateLimitedEnvelope:
      type: object
      required: [error]
      properties:
        error: { type: string }
        retryAfterSec: { type: integer, minimum: 1 }
```
Run `pnpm --filter @workspace/api-spec run codegen`; confirm names with `rg -n "export const (RegisterUserBody|ConfirmRegistrationBody|ConfirmRegistrationResponse)\b" lib/api-zod/src/generated/api.ts` and `rg -n "export const (useRegisterUser|useConfirmRegistration)\b" lib/api-client-react/src/generated/api.ts`.

- [ ] **Step 5: The routes**

In `routes/auth.ts` replace the `register` handler (`:119-177`) with:
```ts
router.post("/auth/register", async (req: Request, res: Response) => {
  if (registerIpLimiter.check(clientKey(req.ip ?? "unknown"))) {
    res.status(429).json({ error: "Too many sign-up attempts, try again shortly", retryAfterSec: 60 });
    return;
  }
  const parsed = RegisterUserBody.safeParse(withNormalizedEmail(req.body));
  if (!parsed.success) {
    res.status(400).json({ error: `email and password (${registerUserBodyPasswordMin}-${registerUserBodyPasswordMax} chars) are required` });
    return;
  }
  const { email, password, wantsInstructor, facultyUrl } = parsed.data;
  // WQF-B3 -- the box is the consent; no tick, no account. Checked before any lookup so a refused request costs nothing.
  if (parsed.data.acceptTerms !== true) {
    res.status(400).json({ error: "Accept the Terms of Service and the Privacy Notice to create an account." });
    return;
  }

  let existing: Awaited<ReturnType<typeof findUserByEmail>>;
  try { existing = await findUserByEmail(email); } catch { res.status(500).json({ error: "Could not create your account." }); return; }
  if (existing) { res.status(409).json({ error: "An account with this email already exists" }); return; }

  const firstName = parsed.data.firstName?.trim() ?? "";
  const lastName = parsed.data.lastName?.trim() ?? "";
  if (wantsInstructor) {
    // Spec §11: every check the page makes is repeated here.
    if (!facultyUrl || !/^https?:\/\//i.test(facultyUrl)) { res.status(400).json({ error: "Enter the web address of your faculty page, starting with http:// or https://." }); return; }
    if (!firstName || !lastName) { res.status(400).json({ error: "Enter your first and last name." }); return; }
    try {
      const check = await runEmailCheck(email);
      if (check.result === "stop") { res.status(422).json({ error: check.reason }); return; }
    } catch { res.status(500).json({ error: "Could not create your account." }); return; }
  }

  // No error binding anywhere below: a failed drizzle statement's message carries the email and the argon2 hash.
  let issued: Awaited<ReturnType<typeof issueCode>>;
  try {
    const passwordHash = await argon2.hash(password);
    issued = await issueCode(
      { purpose: "signup", email, payload: { passwordHash, wantsInstructor: wantsInstructor === true, ...(firstName && { firstName }), ...(lastName && { lastName }), ...(wantsInstructor && facultyUrl && { facultyUrl }) } },
      req.signedCookies?.[NOS_CODE_COOKIE] as string | undefined,
    );
  } catch {
    logger.error({ step: "register-code-issue" }, "sign-up code could not be stored");
    res.status(500).json({ error: "Could not create your account." });
    return;
  }
  if (issued.kind === "limited") {
    res.status(429).json({ error: "A code was already sent. Check your email, or try again shortly.", retryAfterSec: issued.retryAfterSec });
    return;
  }
  // Spec §3.1: NEVER answer 202 unless a send succeeded. A throwing mailer (including RESEND_API_KEY unset) removes the row this
  // attempt wrote (so it is not charged as a send and no older code stays half-valid), sets no cookie, and tells the client to retry.
  try { await sendEmail(email, codeEmailSubject, codeEmailHtml(issued.code, "signup")); }
  catch (err) {
    logger.error({ err }, "sign-up code email failed"); Sentry.captureException(err);
    await discardCode(issued.id);
    res.status(503).json({ error: "email_unavailable" });
    return;
  }
  res.cookie(NOS_CODE_COOKIE, issued.nonce, codeCookieOptions());
  res.status(202).json(RegisterUserResponse.parse({ pending: true }));
});
```
(`RegisterUserResponse` is the generated 202 schema; add the imports `clientKey`, `runEmailCheck`, `issueCode`, `discardCode`, `registerIpLimiter`, `NOS_CODE_COOKIE`, `codeCookieOptions`, `codeEmailHtml`, `codeEmailSubject`; drop the now-unused `CURRENT_TERMS_VERSION` import only if the compiler says so, it is still used by login.) In `routes/emailCodes.ts` add before `export default`:
```ts
router.post("/auth/register/confirm", async (req: Request, res: Response) => {
  if (confirmIpLimiter.check(clientKey(req.ip ?? "unknown"))) { res.status(429).json({ error: "Too many attempts, try again shortly", retryAfterSec: 60 }); return; }
  const parsed = ConfirmRegistrationBody.safeParse(withNormalizedEmail(req.body));
  if (!parsed.success) { res.status(400).json({ error: "code_invalid" }); return; } // malformed reads the same as wrong
  const { email, code } = parsed.data;
  try {
    const checked = await checkCode("signup", email, code, req.signedCookies?.[NOS_CODE_COOKIE] as string | undefined);
    if (checked.kind === "invalid") { res.status(400).json({ error: "code_invalid" }); return; }
    const out = await completeSignup(checked.row);
    res.clearCookie(NOS_CODE_COOKIE, { path: "/" });
    if (out.kind === "taken") { res.status(409).json({ error: "An account with this email already exists" }); return; }
    setSessionCookie(res, out.user);
    posthog?.capture({ distinctId: out.user.id, event: "user registered", properties: { role: out.user.role, $set: { email: out.user.email, role: out.user.role } } });
    res.status(201).json(ConfirmRegistrationResponse.parse({ user: toAuthUser(out.user) }));
  } catch {
    logger.error({ step: "register-confirm" }, "sign-up confirmation failed");
    res.status(500).json({ error: "Could not create your account." });
  }
});
```
with the matching imports (`ConfirmRegistrationBody`, `ConfirmRegistrationResponse`, `checkCode`, `completeSignup`, `confirmIpLimiter`, `NOS_CODE_COOKIE`, `setSessionCookie`, `toAuthUser`, `posthog`, `type Request, Response` already there). Run `emailCodes.test.ts`: expect all PASS (about 30 tests). Falsify three before trusting: remove the `await discardCode(issued.id)` line (the 503 case's `row` assertion and the retry case's `sends = 1` assertion must fail), and change `lt(...tries, MAX_TRIES)` to `lt(..., MAX_TRIES + 5)` (the fifth-try test must fail), and drop the `hashNonce(cookieNonce) !== row.browserHash` clause (the wrong-browser test must fail); revert both.

- [ ] **Step 6: Make the helpers finish the flow (consumers need no edit)**

`artifacts/api-server/src/__tests__/fixtures/registerAccount.ts`:
```ts
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, emailCodesTable } from "@workspace/db";
import app from "../../app.js";
import { hashCode, resetCodeLimitersForTests } from "../../services/emailCodes.js";

export interface RegisterBody { email: string; password: string; acceptTerms?: boolean; [extra: string]: unknown }
const KNOWN_CODE = "123456";
// Register answers 503 when the mailer throws (spec §3.1), and these suites have no Resend key. The switch is local-only
// (ignored in production) and a suite that mocks `../lib/email.js` is unaffected; a suite that asserts on the mailer sets its own mock.
process.env.EMAIL_DRY_RUN ??= "1";

/**
 * Creates an account the way a student does: register (202), then confirm with the code. The code is planted by the
 * helper (the row's own id is hashed with a known code), so a test never depends on email delivery. Returns the
 * CONFIRM response (201, `body.user`, session cookie), the same shape the old single POST returned. A body that makes
 * register itself fail (400, 409, ...) returns that response unchanged so contract tests can still assert on it.
 */
export async function registerAccount(body: RegisterBody) {
  resetCodeLimitersForTests(); // the per-IP limit is a property of the route, not of every fixture that needs an account
  const reg = await request(app).post("/api/auth/register").send(body);
  if (reg.status !== 202) return reg;
  const email = String(body.email).trim().toLowerCase();
  const [row] = await db.select({ id: emailCodesTable.id }).from(emailCodesTable).where(eq(emailCodesTable.email, email));
  await db.update(emailCodesTable).set({ codeHash: hashCode(row!.id, KNOWN_CODE) }).where(eq(emailCodesTable.id, row!.id));
  const cookie = ((reg.headers["set-cookie"] as unknown as string[]) ?? []).find((c) => c.startsWith("nos_code="))!.split(";")[0]!;
  return request(app).post("/api/auth/register/confirm").set("Cookie", cookie).send({ email, code: KNOWN_CODE });
}
```
`artifacts/studio/e2e/helpers/emailCodeDb.ts` (psql, same pattern as `termsDb.ts`; the studio package gains no DB driver):
```ts
import { createHmac } from "node:crypto";
import { psqlLocal as psql } from "./psqlLocal";

/**
 * Local e2e gate only (DATABASE_URL required, localhost only: see psqlLocal.ts): plants a KNOWN code on the pending sign-up row
 * so a spec never reads a mailbox. The hash is computed exactly like the server (HMAC-SHA256 of `${id}:${code}` with
 * SESSION_SECRET; the local dev default is the repo's published one).
 */
export const KNOWN_CODE = "123456";
export function plantCode(email: string, purpose: "signup" | "instructor_request" = "signup", code = KNOWN_CODE): void {
  const id = psql("SELECT id FROM email_codes WHERE email = :'email' AND purpose = :'purpose';\n", { email, purpose });
  if (!id) throw new Error(`no pending ${purpose} row for ${email}`);
  const hash = createHmac("sha256", process.env.SESSION_SECRET || "arcadia-dev-secret").update(`${id}:${code}`).digest("hex");
  psql("UPDATE email_codes SET code_hash = :'hash' WHERE id = :'id' RETURNING id;\n", { hash, id });
}
```
`artifacts/studio/e2e/helpers/registerAccount.ts`:
```ts
import type { APIRequestContext, APIResponse } from "@playwright/test";
import { KNOWN_CODE, plantCode } from "./emailCodeDb";

/** Drop-in for the old single register POST: register (202), plant a known code, confirm. Returns the CONFIRM response (201, session cookie on `request`). */
export async function registerAccount(request: APIRequestContext, opts: { data: Record<string, unknown> }): Promise<APIResponse> {
  const reg = await request.post("/api/auth/register", opts);
  if (reg.status() !== 202) return reg;
  const email = String(opts.data.email).trim().toLowerCase();
  plantCode(email);
  return request.post("/api/auth/register/confirm", { data: { email, code: KNOWN_CODE } }); // the nos_code cookie rides in the request context's jar
}
```
For the seven standalone scripts: each file's local `registerAccount` keeps its signature and gains the same two moves (POST register; if 202, plant the code with `psql`, POST confirm with the cookie from the register response, return the confirm response). The node-side plant is the 12-line `plantCode` above (copy it into each `.mjs`/`.ts` script; they cannot import a test helper); Python's `register_account` does the same with `hmac`, `hashlib` and `subprocess.run(["psql", url, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", ...], input=sql, text=True)`. These scripts now need `DATABASE_URL` and run against a local database only, like the e2e helpers (each script's plant function opens with the same host check: parse `DATABASE_URL`, and exit with a clear message unless the hostname is `localhost`, `127.0.0.1` or `::1`), and the API they target must run with `EMAIL_DRY_RUN=1` (no Resend key locally, and register answers 503 when the send fails); say both in each script's header comment.

- [ ] **Step 6b: Every Playwright database helper goes through ONE guarded `psqlLocal` (failing test first)**

The helpers plant codes and tokens, age cohorts, change roles and delete settings through `psql` against whatever `DATABASE_URL` holds; pointed at production that is a write path. The repo already has the answer: `assertPurgeableDatabase` in `scripts/src/purge-test-users.ts` (host allowlist `localhost`, `127.0.0.1`, `::1`; the per-invocation opt-in `PURGE_ALLOW_HOST=<host>` names a disposable CI database). Reuse it, do not re-derive it. Create `scripts/src/__tests__/e2eDbGuard.test.ts`:
```ts
import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { psqlLocal } from "../../../artifacts/studio/e2e/helpers/psqlLocal";

const HELPERS = new URL("../../../artifacts/studio/e2e/helpers/", import.meta.url);
afterEach(() => vi.unstubAllEnvs());

describe("the Playwright psql helper refuses a non-local database before it starts any process", () => {
  it.each([
    "postgresql://u:p@dpg-abc123-a.oregon-postgres.render.com/db",
    "postgresql://u:p@db.example.test:5432/nos",
    "postgresql://u:p@10.0.0.5:5432/nos",
  ])("throws for %s", (url) => {
    vi.stubEnv("DATABASE_URL", url); vi.stubEnv("PURGE_ALLOW_HOST", "");
    expect(() => psqlLocal("select 1;\n", {})).toThrow(/Refusing to purge: database host/);
  });
  it("an unset DATABASE_URL is the clear prerequisite error", () => {
    vi.stubEnv("DATABASE_URL", "");
    expect(() => psqlLocal("select 1;\n", {})).toThrow(/DATABASE_URL is required/);
  });
  it("PURGE_ALLOW_HOST opts ONE named throwaway host in: the guard passes (psql then fails to connect, which is not the guard)", () => {
    vi.stubEnv("DATABASE_URL", "postgresql://u:p@ci-db.example.test:5432/nos"); vi.stubEnv("PURGE_ALLOW_HOST", "ci-db.example.test");
    let message = "";
    try { psqlLocal("select 1;\n", {}); } catch (e) { message = e instanceof Error ? e.message : String(e); }
    expect(message).not.toMatch(/Refusing to purge/);
  });
});

describe("no e2e helper can bypass the guard", () => {
  const files = readdirSync(HELPERS).filter((f) => f.endsWith(".ts"));
  it("only psqlLocal.ts spawns psql; every other helper that touches the database imports it", () => {
    const users = files.filter((f) => /\bpsql(Local)?\b/.test(readFileSync(new URL(f, HELPERS), "utf8")) && f !== "psqlLocal.ts");
    expect(users.length, "non-vacuous: the scan found the helpers that use it").toBeGreaterThanOrEqual(3);   // adminDb, termsDb, emailCodeDb (IPD1.14 adds instructorDb: raise to 4)
    for (const f of users) {
      const src = readFileSync(new URL(f, HELPERS), "utf8");
      expect(src, f).toMatch(/from "\.\/psqlLocal"/);
      expect(src, f).not.toMatch(/execFileSync\(\s*"psql"/);
    }
    expect(readFileSync(new URL("psqlLocal.ts", HELPERS), "utf8")).toMatch(/assertPurgeableDatabase\([^)]*\)[\s\S]*execFileSync/);   // the guard runs BEFORE the spawn
  });
});
```
Run: FAIL (`psqlLocal` does not exist). Then: (1) create `scripts/src/lib/assertLocalDatabase.ts` containing `ALLOWED_HOSTS` and `assertPurgeableDatabase` moved VERBATIM from `purge-test-users.ts:75-97` together with the explanatory comment above them (no imports), and in `purge-test-users.ts` replace the two definitions with `import { ALLOWED_HOSTS, assertPurgeableDatabase } from "./lib/assertLocalDatabase.js"; export { ALLOWED_HOSTS, assertPurgeableDatabase };` so `purgeTestUsers.test.ts` and the CLI are unchanged; (2) create `artifacts/studio/e2e/helpers/psqlLocal.ts`:
```ts
import { execFileSync } from "node:child_process";
// The SAME guard the unattended purge uses (localhost only unless PURGE_ALLOW_HOST names a throwaway host for this invocation).
// The relative path crosses a package boundary on purpose: one guard, one definition. Verify `pnpm --filter studio run typecheck:e2e` accepts it.
import { assertPurgeableDatabase } from "../../../../scripts/src/lib/assertLocalDatabase";

/** Every value is bound by psql itself (`:'name'` on stdin). Local e2e gate only. */
export function psqlLocal(sql: string, vars: Record<string, string>): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required (local e2e gate only)");
  assertPurgeableDatabase(url);   // throws BEFORE a psql process exists
  const args = [url, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"];
  for (const [k, v] of Object.entries(vars)) args.push("-v", `${k}=${v}`);
  return execFileSync("psql", args, { input: sql, encoding: "utf8", timeout: 15_000 }).trim().split("\n")[0] ?? "";
}
```
(3) in `adminDb.ts` and `termsDb.ts` delete the local `psql` function and its `execFileSync` import and add `import { psqlLocal as psql } from "./psqlLocal";` (no other line changes). Run `pnpm --filter @workspace/scripts test` (the new file and `purgeTestUsers.test.ts` PASS) and `pnpm --filter studio run typecheck:e2e`. Falsify once: delete the `assertPurgeableDatabase(url)` line; the three throwing cases must fail; revert. Add `PURGE_ALLOW_HOST` to `artifacts/studio/e2e/CLAUDE.md`'s recipe in one sentence (disposable CI databases only, per invocation, never exported in a shell profile).

- [ ] **Step 7: Rewrite the three mocked/real-DB test files whose subject is register**

- `__tests__/auth.test.ts`: delete the `describe("POST /api/auth/register"` block (`:58-189`) and the two register cases in `WQF-B3` (`:391-410`); their properties are re-proved against the real database in `emailCodes.test.ts` (400 validation, 409 duplicate incl. case, trim/lower-case, terms refusal before any lookup, terms version recorded at confirm). The two `session cookie flags by environment` cases use register to read the session cookie: switch them to log in with the same mocked `select` row the login tests use (`:251-275`) and keep the attribute assertions unchanged.
- `__tests__/authLookupLeak.test.ts`: the register-existence case (`:124`) is unchanged (register still looks the address up first). Rewrite `:98`: add `transaction: vi.fn()` to `mockDb`; make `mockDb.transaction` reject with `new Error('Failed query: insert into "email_codes" (...)\nparams: victim@example.com,<hash>,...')`; keep the existence-check mock returning no account; assert 500, body `{ error: "Could not create your account." }`, `logSpy` called with `({ step: "register-code-issue" }, "sign-up code could not be stored")`, and that neither `victim@example.com` nor `argon2id` appears in the sinks. Also add `emailCodesTable: {}`, `instructorRequestsTable: {}` to the `@workspace/db` mock factory.
- `__tests__/termsConsentIntegration.test.ts`: its `registerFreshUser` already goes through `registerAccount` (IPD1.1 allow-list kept the raw call only because the test is about terms): switch the helper call to `registerAccount(...)` from the fixture; the assertions (version recorded, DB-side time) are unchanged and now witness the confirm writer.

- [ ] **Step 8: Studio, failing tests first**

Create `artifacts/studio/src/__tests__/CodeStep.test.tsx`:
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CodeStep } from "@/components/auth/CodeStep";

const onConfirm = vi.fn(); const onResend = vi.fn();
beforeEach(() => vi.clearAllMocks());
const base = { email: "student@example.edu", onConfirm, onResend, confirming: false, resending: false, error: null as string | null, retryAfterSec: null as number | null };

describe("CodeStep", () => {
  it("says where the code went and takes six digits only", async () => {
    render(<CodeStep {...base} />);
    expect(screen.getByTestId("code-step")).toHaveTextContent("student@example.edu");
    const input = screen.getByTestId("input-code");
    await userEvent.type(input, "12ab34567");
    expect(input).toHaveValue("123456");
    expect(input).toHaveAttribute("inputmode", "numeric");
    expect(input).toHaveAttribute("autocomplete", "one-time-code");
  });
  it("Confirm is disabled until six digits, then sends them", async () => {
    render(<CodeStep {...base} />);
    expect(screen.getByTestId("button-confirm-code")).toBeDisabled();
    await userEvent.type(screen.getByTestId("input-code"), "123456");
    await userEvent.click(screen.getByTestId("button-confirm-code"));
    expect(onConfirm).toHaveBeenCalledWith("123456");
  });
  it("shows the error sentence in an alert, and a resend control that names the wait when limited", async () => {
    render(<CodeStep {...base} error="That code is not right, or it has expired." retryAfterSec={90} />);
    expect(screen.getByRole("alert")).toHaveTextContent("That code is not right, or it has expired.");
    expect(screen.getByTestId("button-resend-code")).toBeDisabled();
    expect(screen.getByTestId("text-resend-wait")).toHaveTextContent("2 minutes");
  });
  it("Send a new code calls onResend", async () => {
    render(<CodeStep {...base} />);
    await userEvent.click(screen.getByTestId("button-resend-code"));
    expect(onResend).toHaveBeenCalled();
  });
});
```
Create `artifacts/studio/src/components/auth/CodeStep.tsx`:
```tsx
import { useState } from "react";

interface Props {
  email: string; onConfirm: (code: string) => void; onResend: () => void;
  confirming: boolean; resending: boolean; error: string | null; retryAfterSec: number | null;
}

const waitText = (sec: number) => (sec < 90 ? `${sec} seconds` : `${Math.ceil(sec / 60)} minutes`);

/** The second step of sign-up: six digits from the email. The class names are the cover form's (`cover.css`). */
export function CodeStep({ email, onConfirm, onResend, confirming, resending, error, retryAfterSec }: Props) {
  const [code, setCode] = useState("");
  return (
    <form data-testid="code-step" onSubmit={(e) => { e.preventDefault(); if (code.length === 6) onConfirm(code); }}>
      <p className="note" role="status">We emailed a 6-digit code to <strong>{email}</strong>. It works for 10 minutes.</p>
      {error && <p className="note error" role="alert" data-testid="alert-code-error">{error}</p>}
      <div>
        <label htmlFor="signup-code">Code</label>
        <input id="signup-code" data-testid="input-code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6}
          value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
      </div>
      <button type="submit" className="go" data-testid="button-confirm-code" disabled={code.length !== 6 || confirming}>
        {confirming ? "Checking…" : "Confirm and create account"}
      </button>
      <p className="hint">
        <button type="button" data-testid="button-resend-code" disabled={resending || retryAfterSec !== null} onClick={onResend}>Send a new code</button>
        {retryAfterSec !== null && <span data-testid="text-resend-wait"> You can ask again in {waitText(retryAfterSec)}.</span>}
      </p>
    </form>
  );
}
```
Update `SignIn.test.tsx`: (a) the mock gains `useConfirmRegistration: () => ({ mutate: mockConfirmMutate, reset: vi.fn(), isPending: false, isError: false })` and `useCheckInstructorEmail: () => ({ mutate: mockCheckMutate, reset: vi.fn(), isPending: false, isError: false })`; (b) REPLACE the register case "writes the auth-user cache synchronously and navigates home on success" (`:219-229`) with:
```tsx
  it("after register answers pending it shows the code step, and confirming writes the auth-user cache and goes home", async () => {
    mockRegisterMutate.mockImplementation((_b, { onSuccess }) => onSuccess({ pending: true }));
    const authEnvelope = { user: { id: "u1", email: "student@example.com", role: "student" } };
    mockConfirmMutate.mockImplementation((_b, { onSuccess }) => onSuccess(authEnvelope));
    render(<SignIn initialMode="register" />);
    await userEvent.type(screen.getByTestId("input-email"), "student@example.com");
    await userEvent.type(screen.getByTestId("input-password"), "correcthorse");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-register"));
    expect(screen.getByTestId("code-step")).toBeInTheDocument();
    expect(mockSetQueryData).not.toHaveBeenCalled(); // no session until the code is confirmed
    await userEvent.type(screen.getByTestId("input-code"), "123456");
    await userEvent.click(screen.getByTestId("button-confirm-code"));
    expect(mockConfirmMutate).toHaveBeenCalledWith({ data: { email: "student@example.com", code: "123456" } }, expect.anything());
    expect(mockSetQueryData).toHaveBeenCalledWith(["getCurrentAuthUser"], authEnvelope);
    expect(mockNavigate).toHaveBeenCalledWith("/", { replace: true });
  });

  it("a 503 email_unavailable from register stays on the form and shows a retry sentence, never a code step or a raw message", async () => {
    registerState = { isPending: false, isError: true, error: Object.assign(new Error("HTTP 503 Service Unavailable"), { status: 503, data: { error: "email_unavailable" } }) };
    render(<SignIn initialMode="register" />);
    expect(screen.queryByTestId("code-step")).toBeNull();
    const alert = screen.getByTestId("alert-register-error");
    expect(alert).toHaveTextContent("We could not send the code email right now. Please try again in a few minutes.");
    expect(alert.textContent).not.toMatch(/HTTP|503/);
  });

  it("choosing Instructor shows the name and faculty-page fields, runs the server check on the email, and blocks a stop with the server's sentence and a way back", async () => {
    mockCheckMutate.mockImplementation((_b, { onSuccess }) => onSuccess({ result: "stop", message: "This is a personal address. Use the one your university gave you." }));
    render(<SignIn initialMode="register" />);
    await userEvent.click(screen.getByTestId("signup-role-instructor"));
    await userEvent.type(screen.getByTestId("input-email"), "sample.person@gmail.com");
    await userEvent.tab();
    expect(mockCheckMutate).toHaveBeenCalledWith({ data: { email: "sample.person@gmail.com" } }, expect.anything());
    expect(screen.getByTestId("alert-email-stop")).toHaveTextContent("This is a personal address. Use the one your university gave you.");
    expect(screen.getByTestId("button-register")).toBeDisabled();
    await userEvent.click(screen.getByTestId("button-continue-as-student"));
    expect(screen.queryByTestId("input-faculty-url")).toBeNull();
    expect(screen.getByTestId("signup-role-student")).toBeChecked();
  });

  it("an instructor sign-up sends wantsInstructor, names and the faculty URL", async () => {
    mockCheckMutate.mockImplementation((_b, { onSuccess }) => onSuccess({ result: "pass" }));
    render(<SignIn initialMode="register" />);
    await userEvent.click(screen.getByTestId("signup-role-instructor"));
    await userEvent.type(screen.getByTestId("input-first-name"), "Ada");
    await userEvent.type(screen.getByTestId("input-last-name"), "Example");
    await userEvent.type(screen.getByTestId("input-email"), "ada@example.edu");
    await userEvent.tab();
    await userEvent.type(screen.getByTestId("input-faculty-url"), "https://faculty.example.edu/ada");
    await userEvent.type(screen.getByTestId("input-password"), "correcthorse");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-register"));
    expect(mockRegisterMutate).toHaveBeenCalledWith(
      { data: { email: "ada@example.edu", password: "correcthorse", acceptTerms: true, wantsInstructor: true, firstName: "Ada", lastName: "Example", facultyUrl: "https://faculty.example.edu/ada" } },
      expect.anything());
  });
```
The existing "submits email, password and acceptTerms: true" student case is unchanged and keeps passing. Run them: FAIL (`CodeStep` missing, `signup-role-*` testids missing).

- [ ] **Step 9: Edit `SignIn.tsx`**

Add imports (`useConfirmRegistration`, `useCheckInstructorEmail` from `@workspace/api-client-react`; `CodeStep`) and state (`step: "form" | "code"`, `role`, `firstName`, `lastName`, `facultyUrl`, `verdict: {result, message?} | null`, `retryAfterSec`). Replace the register `mutation.mutate(...)` branch in `handleSubmit` so the student body stays `{ email, password, acceptTerms: true }` and the instructor body adds `wantsInstructor: true, firstName, lastName, facultyUrl`; `onSuccess: () => { setStep("code"); setRetryAfterSec(null); }`. Add:
```tsx
  const confirm = useConfirmRegistration();
  const emailCheck = useCheckInstructorEmail();
  const instructor = create && role === "instructor";
  const blockedByCheck = instructor && verdict?.result === "stop";
  function runCheck() {
    if (!instructor || !email) return;
    emailCheck.mutate({ data: { email } }, { onSuccess: (v) => setVerdict(v) });
  }
  const retryFrom = (err: unknown) => (err as { data?: { retryAfterSec?: number } } | null)?.data?.retryAfterSec ?? null;
  const confirmError = confirm.isError
    ? (confirm.error as { data?: { error?: string } } | null)?.data?.error === "code_invalid"
      ? "That code is not right, or it has expired. Check the email, or ask for a new code."
      : describeWriteError(confirm.error, "Could not confirm the code. Please try again.")
    : null;
```
Render: when `step === "code"` return `<CoverShell><CodeStep email={email} confirming={confirm.isPending} resending={registerUser.isPending} error={confirmError} retryAfterSec={retryAfterSec} onConfirm={(code) => confirm.mutate({ data: { email, code } }, { onSuccess: (data) => { queryClient.setQueryData(getGetCurrentAuthUserQueryKey(), data); navigate("/", { replace: true }); } })} onResend={() => registerUser.mutate({ data: buildRegisterBody() }, { onSuccess: () => setRetryAfterSec(null), onError: (e) => setRetryAfterSec(retryFrom(e)) })} /></CoverShell>`. In the form add (only when `create`): a role `radiogroup` (`data-testid="signup-role-student"` and `"signup-role-instructor"`, `type="radio"`, default student), and when `instructor` the three inputs `input-first-name`, `input-last-name`, `input-faculty-url` (type `url`), the email `onBlur={runCheck}`, and a stop panel:
```tsx
{blockedByCheck && (
  <p className="note error" role="alert" data-testid="alert-email-stop">
    {verdict?.message}{" "}
    <button type="button" data-testid="button-continue-as-student" onClick={() => { setRole("student"); setVerdict(null); }}>Continue as a student</button>
  </p>
)}
```
The submit button is also disabled when `blockedByCheck` or (instructor and any of first name, last name, faculty URL is empty). `buildRegisterBody()` returns the student or instructor body above. The derived `errorMessage` maps a register error whose `data.error === "email_unavailable"` to "We could not send the code email right now. Please try again in a few minutes." in the existing `alert-register-error` (the check goes before the `describeWriteError` call, which would otherwise print the machine code), and every other failure keeps going through `describeWriteError`. Keep every existing testid and the hint text untouched. Run `SignIn.test.tsx` and `CodeStep.test.tsx`: all PASS; run `App.test.tsx` (unchanged).

- [ ] **Step 10: Sibling e2e specs that drive the sign-up UI (qa-sdet)**

Run the sweep: `rg -n "button-register|mode-register|alert-register-error|/register" artifacts/studio/e2e --glob '*.spec.ts'`. Every spec that fills the sign-up form and expects to land signed in (expected hits: `terms-consent.spec.ts`, `bundle4-auth-landing.spec.ts`, `cover-sign-in.spec.ts`, `home-cover.spec.ts`, `sentry-capture.spec.ts`, `posthog-analytics.spec.ts`) must now: fill the form, click `button-register`, `await expect(page.getByTestId("code-step")).toBeVisible()`, call `plantCode(email)` from `./helpers/emailCodeDb`, type `KNOWN_CODE` into `input-code`, click `button-confirm-code`, and then proceed. Specs that only assert the form's static content are unchanged. Update `artifacts/studio/e2e/CLAUDE.md`'s two-server recipe: add `SESSION_SECRET` unset (the helper uses the repo default) or set identically on both sides, `CODE_IP_LIMIT_PER_MIN=1000` and `EMAIL_DRY_RUN=1` on the api-server command (register answers 503 when the send fails, and a local run has no Resend key), and `DATABASE_URL` on the Playwright command; one sentence on why each.

- [ ] **Step 11: Run everything, gate, changelog, commit**

Run: `DATABASE_URL=... pnpm --filter api-server test; echo "exit=$?"` (the `registerCallSites` guard still passes: the helper files and allow-list are the only holders of the literal), `pnpm --filter studio test`, `pnpm run typecheck && pnpm --filter studio run typecheck:e2e`, then with local servers up (`CODE_IP_LIMIT_PER_MIN=1000 EMAIL_DRY_RUN=1` on the API): `E2E_BASE_URL=http://localhost:<studio-port> DATABASE_URL=... pnpm --filter studio exec playwright test e2e/terms-consent.spec.ts e2e/bundle4-auth-landing.spec.ts e2e/feedback.spec.ts e2e/watbot.spec.ts` and `python3 artifacts/api-server/src/solver/tests/e2e_journey.py http://localhost:3001 auth`. Then `pnpm gate`. Changelog `### IPD1.7: sign-up behind an emailed code` (the three findings, test counts, "production: `email_codes` must exist before deploy (IPD1.16)"). Commit `[IPD1.7] require an emailed code to create an account`.

**Definition of Done:** the real-Postgres suite (about 30 cases, including the 503 path, the cookie parity test and the dry-run switch) green and falsified three times; register answers 202 and creates no `users` row; every one of the ~90 callers still passes through its helper (guard green); sign-up UI test and the four e2e specs green; Orval regenerated with the spec; `pnpm gate` green; changelog appended.

## Task IPD1.8: Instructor requests and admin approvals

**Role:** backend-engineer (service, routes, OpenAPI); frontend-engineer edits the dialog and the admin tab in the same worktree; ONE commit. **Overkill check:** no; PRD IP-1.3 and spec §3.3 require a human decision plus an undo, and the request needs the same code confirmation as sign-up (E3). **Consumers first:** nothing consumes `role = 'instructor'` yet except the gate in IPD1.9, so approving here changes no behaviour until then.

**Files:**
- Create: `artifacts/api-server/src/services/instructorRequests.ts`
- Modify: `artifacts/api-server/src/routes/emailCodes.ts` (two routes), `artifacts/api-server/src/routes/admin.ts` (two handlers on `admin`)
- Modify: `lib/api-spec/openapi.yaml` + Orval regen
- Create: `artifacts/studio/src/components/InstructorAccessDialog.tsx`, `artifacts/studio/src/pages/admin/InstructorRequestsTab.tsx`
- Modify: `artifacts/studio/src/components/AccountLinks.tsx`, `artifacts/studio/src/components/AppShell.tsx` (one prop, passed through), `artifacts/studio/src/App.tsx` (pass the prop), `artifacts/studio/src/pages/admin/AdminDashboard.tsx` (tab `requests`)
- Test: `artifacts/api-server/src/__tests__/instructorRequests.test.ts` (real Postgres), `artifacts/studio/src/__tests__/InstructorAccessDialog.test.tsx`, `artifacts/studio/src/__tests__/InstructorRequestsTab.test.tsx`; update `AppShell.test.tsx` and `AccountLinks` usage if the compiler asks

**Interfaces:**
- Produces: `startInstructorRequest(user, facultyUrl, cookieNonce)`, `confirmInstructorRequest(user, code, cookieNonce)`, `listAdminRequests(): Promise<{ waiting; approved; declined }>`, `decideRequest(id, decision, adminId): Promise<{ ok: true } | { ok: false; status: 404 | 409; error: string }>`; routes `POST /instructor-requests/start`, `POST /instructor-requests/confirm`, `GET /admin/instructor-requests`, `POST /admin/instructor-requests/:id/decision`; hooks `useStartInstructorRequest`, `useConfirmInstructorRequest`, `useGetAdminInstructorRequests`, `useDecideInstructorRequest`.
- Consumes: `issueCode`, `checkCode`, `codeCookieOptions`, `NOS_CODE_COOKIE`, `registerIpLimiter` (IPD1.7), `runEmailCheck` (IPD1.5), `instructorRequestsTable`, `cohortsTable` (IPD1.2).

- [ ] **Step 1: Failing real-Postgres test**

Create `artifacts/api-server/src/__tests__/instructorRequests.test.ts`:
```ts
import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool, usersTable, emailCodesTable, instructorRequestsTable } from "@workspace/db";

const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("../lib/email.js", () => ({ sendEmail }));

import app from "../app.js";
import { registerAccount } from "./fixtures/registerAccount.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { resetCodeLimitersForTests } from "../services/emailCodes.js";
import { resetEmailCheckLimiterForTests } from "../routes/emailCodes.js";

const ids: string[] = [];
type Acct = { id: string; email: string; cookie: string };
async function acct(role: "student" | "instructor" | "admin" = "student", domain = "example.edu", local = "ada"): Promise<Acct> {
  const email = `${local}-${Date.now()}-${Math.random().toString(36).slice(2)}@${domain}`;
  const res = await registerAccount({ email, password: "correct horse battery", acceptTerms: true });
  expect(res.status).toBe(201);
  ids.push(res.body.user.id);
  if (role !== "student") await db.update(usersTable).set({ role }).where(eq(usersTable.id, res.body.user.id));
  return { id: res.body.user.id, email, cookie: (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("nos_session="))!.split(";")[0]! };
}
beforeEach(() => { sendEmail.mockReset(); sendEmail.mockResolvedValue(undefined); resetCodeLimitersForTests(); resetLoginRateLimiterForTests(); resetEmailCheckLimiterForTests(); });
afterAll(async () => {
  if (ids.length) {
    await pool.query("delete from cohorts where instructor_id = any($1)", [ids]);
    await db.delete(emailCodesTable).where(inArray(emailCodesTable.userId, ids));
    await db.delete(usersTable).where(inArray(usersTable.id, ids));
  }
});

const URL1 = "https://faculty.example.edu/ada";
const codeCookie = (res: request.Response) => ((res.headers["set-cookie"] as unknown as string[]) ?? []).find((c) => c.startsWith("nos_code="))?.split(";")[0];
const lastCode = () => /\b(\d{6})\b/.exec(sendEmail.mock.calls.at(-1)![2] as string)![1]!;
async function startAndConfirm(a: Acct, url = URL1) {
  const s = await request(app).post("/api/instructor-requests/start").set("Cookie", a.cookie).send({ facultyUrl: url });
  expect(s.status).toBe(202);
  return request(app).post("/api/instructor-requests/confirm").set("Cookie", `${a.cookie}; ${codeCookie(s)}`).send({ code: lastCode() });
}

describe("an existing student asks for instructor access (E3)", () => {
  it("start runs the check on the ACCOUNT's own email and mails the code there; confirm inserts a waiting request", async () => {
    const a = await acct();
    const done = await startAndConfirm(a);
    expect(done.status).toBe(201);
    expect(done.body).toEqual({ status: "waiting" });
    expect(sendEmail.mock.calls.at(-1)![0]).toBe(a.email);
    const [r] = await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.userId, a.id));
    expect(r).toMatchObject({ status: "waiting", checkResult: "pass", facultyUrl: URL1, flagReason: null });
    expect((await db.select().from(emailCodesTable).where(eq(emailCodesTable.userId, a.id))).length).toBe(0);
  });

  it("a failed send answers 503 email_unavailable: no cookie, no pending row, and the retry works (never a 202 without a send)", async () => {
    const a = await acct();
    sendEmail.mockRejectedValueOnce(new Error("RESEND_API_KEY is not set"));
    const res = await request(app).post("/api/instructor-requests/start").set("Cookie", a.cookie).send({ facultyUrl: URL1 });
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "email_unavailable" });
    expect(codeCookie(res)).toBeUndefined();
    expect((await db.select().from(emailCodesTable).where(eq(emailCodesTable.userId, a.id))).length).toBe(0);
    const retry = await request(app).post("/api/instructor-requests/start").set("Cookie", a.cookie).send({ facultyUrl: URL1 });
    expect(retry.status).toBe(202);
    expect((await db.select().from(emailCodesTable).where(eq(emailCodesTable.userId, a.id)))[0]!.sends).toBe(1);
  });

  it("a stop address answers 422 with the message and sends no code", async () => {
    const a = await acct("student", "gmail.com", "ipd18stop");
    const res = await request(app).post("/api/instructor-requests/start").set("Cookie", a.cookie).send({ facultyUrl: URL1 });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: "This is a personal address. Use the one your university gave you." });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("a flag address is accepted for review, the reason never reaches the requester", async () => {
    const a = await acct("student", "example.edu", "xyz123");
    const done = await startAndConfirm(a);
    expect(done.status).toBe(201);
    const [r] = await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.userId, a.id));
    expect(r!.checkResult).toBe("flag");
    expect(r!.flagReason).toBeTruthy();
    expect(JSON.stringify(done.body)).not.toContain(r!.flagReason!);
  });

  it("needs a session, an http(s) URL, and a student account", async () => {
    expect((await request(app).post("/api/instructor-requests/start").send({ facultyUrl: URL1 })).status).toBe(401);
    const a = await acct();
    expect((await request(app).post("/api/instructor-requests/start").set("Cookie", a.cookie).send({ facultyUrl: "ftp://x.example.edu" })).status).toBe(400);
    const instr = await acct("instructor");
    const res = await request(app).post("/api/instructor-requests/start").set("Cookie", instr.cookie).send({ facultyUrl: URL1 });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already/i);
  });

  it("a second request while one is waiting answers 409", async () => {
    const a = await acct();
    await startAndConfirm(a);
    const again = await request(app).post("/api/instructor-requests/start").set("Cookie", a.cookie).send({ facultyUrl: URL1 });
    expect(again.status).toBe(409);
  });

  it("confirm refuses a wrong code, the wrong browser and another account's code with the same 400", async () => {
    const a = await acct(); const b = await acct();
    const s = await request(app).post("/api/instructor-requests/start").set("Cookie", a.cookie).send({ facultyUrl: URL1 });
    const code = lastCode();
    const wrong = code === "000000" ? "000001" : "000000";
    for (const [cookie, c] of [[`${a.cookie}; ${codeCookie(s)}`, wrong], [a.cookie, code], [`${b.cookie}; ${codeCookie(s)}`, code]] as const) {
      const res = await request(app).post("/api/instructor-requests/confirm").set("Cookie", cookie).send({ code: c });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: "code_invalid" });
    }
    expect((await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.userId, a.id))).length).toBe(0);
  });
});

describe("the admin decides (spec §3.3)", () => {
  async function waitingRequest() {
    const a = await acct();
    await startAndConfirm(a);
    const admin = await acct("admin");
    const [r] = await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.userId, a.id));
    return { a, admin, id: r!.id };
  }
  const decide = (admin: Acct, id: number, decision: string) => request(app).post(`/api/admin/instructor-requests/${id}/decision`).set("Cookie", admin.cookie).send({ decision });
  const role = async (id: string) => (await db.select({ r: usersTable.role }).from(usersTable).where(eq(usersTable.id, id)))[0]!.r;

  it("the list has three groups; a waiting row shows the check result and the flag reason to the admin", async () => {
    const { admin, id } = await waitingRequest();
    const res = await request(app).get("/api/admin/instructor-requests").set("Cookie", admin.cookie);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(["approved", "declined", "waiting"]);
    expect(res.body.waiting.find((r: { id: number }) => r.id === id)).toMatchObject({ checkResult: "pass", facultyUrl: URL1, status: "waiting" });
  });

  it("approve makes the requester an instructor; undo returns them to student and the request to waiting", async () => {
    const { a, admin, id } = await waitingRequest();
    expect((await decide(admin, id, "approve")).status).toBe(200);
    expect(await role(a.id)).toBe("instructor");
    const [r] = await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.id, id));
    expect(r).toMatchObject({ status: "approved", decidedBy: admin.id });
    expect(r!.decidedAt).toBeInstanceOf(Date);
    expect((await decide(admin, id, "undo")).status).toBe(200);
    expect(await role(a.id)).toBe("student");
    expect((await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.id, id)))[0]).toMatchObject({ status: "waiting", decidedBy: null, decidedAt: null });
  });

  it("undoing an approval is refused 409 has_cohorts while the instructor owns a cohort, and nothing changes", async () => {
    const { a, admin, id } = await waitingRequest();
    await decide(admin, id, "approve");
    await pool.query("insert into cohorts (instructor_id, name, link_code) values ($1, 'Keep me', $2)", [a.id, `lc-${Date.now()}-${Math.random()}`]);
    const res = await decide(admin, id, "undo");
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "has_cohorts" });
    expect(await role(a.id)).toBe("instructor");
    expect((await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.id, id)))[0]!.status).toBe("approved");
  });

  it("undo and a cohort being created serialise on the user row (two real connections): undo WAITS for the creator, then sees the cohort and refuses", async () => {
    const { a, admin, id } = await waitingRequest();
    await decide(admin, id, "approve");
    const creator = await pool.connect();      // a cohort creator mid-flight: it has read the role FOR SHARE and not yet inserted
    try {
      await creator.query("BEGIN");
      await creator.query("SELECT role FROM users WHERE id = $1 FOR SHARE", [a.id]);
      let settled = false;
      const undo = decide(admin, id, "undo").then((r) => { settled = true; return r; });
      await new Promise((r) => setTimeout(r, 500));
      expect(settled, "undo must block on the user row, not race past the creator").toBe(false);
      await creator.query("INSERT INTO cohorts (instructor_id, name, link_code) VALUES ($1, 'Race', $2)", [a.id, `ipd18-race-${Date.now()}-${Math.random()}`]);
      await creator.query("COMMIT");
      const res = await undo;
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: "has_cohorts" });
    } finally {
      await creator.query("ROLLBACK").catch(() => undefined);
      creator.release();
    }
    expect(await role(a.id)).toBe("instructor");   // never a student who owns a cohort
    expect((await pool.query("select count(*)::int as n from cohorts where instructor_id = $1", [a.id])).rows[0].n).toBe(1);
  });

  it("approve never demotes an admin, and decline then undo returns a request to waiting", async () => {
    const { a, admin, id } = await waitingRequest();
    await db.update(usersTable).set({ role: "admin" }).where(eq(usersTable.id, a.id));
    await decide(admin, id, "approve");
    expect(await role(a.id)).toBe("admin");
    await decide(admin, id, "undo");
    expect(await role(a.id)).toBe("admin");
    expect((await decide(admin, id, "decline")).status).toBe(200);
    expect((await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.id, id)))[0]!.status).toBe("declined");
    expect((await decide(admin, id, "undo")).status).toBe(200);
    expect((await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.id, id)))[0]!.status).toBe("waiting");
  });

  it("deciding a decided request, or an unknown id, or a bad decision is refused", async () => {
    const { admin, id } = await waitingRequest();
    await decide(admin, id, "decline");
    expect((await decide(admin, id, "approve")).status).toBe(409);
    expect((await decide(admin, 2_000_000_000, "approve")).status).toBe(404);
    expect((await decide(admin, id, "maybe")).status).toBe(422);
  });

  it("no email is sent on a decision", async () => {
    const { admin, id } = await waitingRequest();
    sendEmail.mockClear();
    await decide(admin, id, "approve");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("students and instructors get the admin 404 on both routes", async () => {
    const s = await acct(); const i = await acct("instructor");
    for (const who of [s, i]) {
      expect((await request(app).get("/api/admin/instructor-requests").set("Cookie", who.cookie)).status).toBe(404);
      expect((await request(app).post("/api/admin/instructor-requests/1/decision").set("Cookie", who.cookie).send({ decision: "approve" })).status).toBe(404);
    }
  });
});
```
Run: expect FAIL (404s: routes missing).

- [ ] **Step 2: OpenAPI + regen**

Add to `openapi.yaml` (tags `Auth` and `Admin`):
```yaml
  /instructor-requests/start:
    post:
      tags: [Auth]
      operationId: startInstructorRequest
      summary: Ask for instructor access from an existing student account; a 6-digit code is emailed to the account address
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: '#/components/schemas/StartInstructorRequestBody' }
      responses:
        '202': { description: A code was emailed., content: { application/json: { schema: { $ref: '#/components/schemas/RegisterPending' } } } }
        '400': { description: Bad web address., content: { application/json: { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
        '401': { description: Not authenticated. }
        '409': { description: A request is already waiting, or the account already has instructor access., content: { application/json: { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
        '422': { description: The email check refuses the account address; the body is the user-facing sentence., content: { application/json: { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
        '429': { description: Too many requests or sends., content: { application/json: { schema: { $ref: '#/components/schemas/RateLimitedEnvelope' } } } }
  /instructor-requests/confirm:
    post:
      tags: [Auth]
      operationId: confirmInstructorRequest
      summary: Confirm the emailed code and file the request
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: '#/components/schemas/ConfirmInstructorRequestBody' }
      responses:
        '201': { description: The request is waiting for an admin., content: { application/json: { schema: { $ref: '#/components/schemas/InstructorRequestFiled' } } } }
        '400': { description: The code is not valid (one answer for every reason)., content: { application/json: { schema: { $ref: '#/components/schemas/RegistrationCodeError' } } } }
        '401': { description: Not authenticated. }
        '409': { description: A request is already waiting., content: { application/json: { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
        '429': { description: Too many attempts., content: { application/json: { schema: { $ref: '#/components/schemas/RateLimitedEnvelope' } } } }
  /admin/instructor-requests:
    get:
      tags: [Admin]
      operationId: getAdminInstructorRequests
      summary: Instructor requests in three groups (waiting, approved, declined)
      description: Admin only. Every non-admin caller, signed out or not, gets 404. The flag reason is shown here and nowhere else.
      responses:
        '200': { description: OK, content: { application/json: { schema: { $ref: '#/components/schemas/AdminInstructorRequests' } } } }
        '404': { description: Not found., content: { application/json: { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
  /admin/instructor-requests/{id}/decision:
    post:
      tags: [Admin]
      operationId: decideInstructorRequest
      summary: Approve, decline or undo a request
      description: >-
        approve sets the requester's role to instructor only when it is student (an admin is never demoted). undo of an
        approval returns the role to student and the request to waiting, and is refused 409 has_cohorts while the
        instructor owns a cohort. undo of a decline returns the request to waiting. No email is sent.
      parameters:
        - { name: id, in: path, required: true, schema: { type: integer, minimum: 1, maximum: 2147483647 } }
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: '#/components/schemas/DecideInstructorRequestBody' }
      responses:
        '200': { description: Decided., content: { application/json: { schema: { $ref: '#/components/schemas/AdminInstructorRequest' } } } }
        '404': { description: Not found (also for every non-admin caller)., content: { application/json: { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
        '409': { description: Already decided, another request is waiting, or has_cohorts., content: { application/json: { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
        '422': { description: Unknown decision., content: { application/json: { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
```
Schemas:
```yaml
    StartInstructorRequestBody:
      type: object
      required: [facultyUrl]
      properties:
        facultyUrl: { type: string, maxLength: 2048, description: Must start with http:// or https:// }
    ConfirmInstructorRequestBody:
      type: object
      required: [code]
      properties:
        code: { type: string, pattern: '^\d{6}$' }
    InstructorRequestFiled:
      type: object
      required: [status]
      properties:
        status: { type: string, enum: [waiting] }
    DecideInstructorRequestBody:
      type: object
      required: [decision]
      properties:
        decision: { type: string, enum: [approve, decline, undo] }
    AdminInstructorRequest:
      type: object
      required: [id, email, firstName, lastName, facultyUrl, checkResult, flagReason, status, decidedBy, decidedAt, createdAt]
      properties:
        id: { type: integer }
        email: { type: string }
        firstName: { type: string, nullable: true }
        lastName: { type: string, nullable: true }
        facultyUrl: { type: string }
        checkResult: { type: string, enum: [pass, flag] }
        flagReason: { type: string, nullable: true }
        status: { type: string, enum: [waiting, approved, declined] }
        decidedBy: { type: string, nullable: true, description: The deciding admin's email. }
        decidedAt: { type: string, format: date-time, nullable: true }
        createdAt: { type: string, format: date-time }
    AdminInstructorRequests:
      type: object
      required: [waiting, approved, declined]
      properties:
        waiting: { type: array, items: { $ref: '#/components/schemas/AdminInstructorRequest' } }
        approved: { type: array, items: { $ref: '#/components/schemas/AdminInstructorRequest' } }
        declined: { type: array, items: { $ref: '#/components/schemas/AdminInstructorRequest' } }
```
Run `pnpm --filter @workspace/api-spec run codegen`; confirm names with `rg` as in earlier tasks (`StartInstructorRequestBody`, `ConfirmInstructorRequestBody`, `DecideInstructorRequestBody`, `GetAdminInstructorRequestsResponse`, `DecideInstructorRequestResponse`; hooks `useStartInstructorRequest`, `useConfirmInstructorRequest`, `useGetAdminInstructorRequests`, `useDecideInstructorRequest`).

- [ ] **Step 3: The service**

Create `artifacts/api-server/src/services/instructorRequests.ts`:
```ts
import { and, desc, eq, sql } from "drizzle-orm";
import { db, usersTable, instructorRequestsTable, cohortsTable, emailCodesTable, type User } from "@workspace/db";
import { issueCode, checkCode } from "./emailCodes.js";
import { runEmailCheck } from "./emailCheck.js";

// IPD1.8 -- spec §3.3.
export const FACULTY_URL = /^https?:\/\//i;

export type StartOutcome =
  | { kind: "issued"; id: string; code: string; nonce: string } | { kind: "limited"; retryAfterSec: number }
  | { kind: "stop"; message: string } | { kind: "waiting" } | { kind: "not_student" };

export async function startInstructorRequest(user: User, facultyUrl: string, cookieNonce: string | undefined): Promise<StartOutcome> {
  if (user.role !== "student") return { kind: "not_student" };
  const [waiting] = await db.select({ id: instructorRequestsTable.id }).from(instructorRequestsTable)
    .where(and(eq(instructorRequestsTable.userId, user.id), eq(instructorRequestsTable.status, "waiting")));
  if (waiting) return { kind: "waiting" };
  const email = (user.email ?? "").toLowerCase();
  const check = await runEmailCheck(email);
  if (check.result === "stop") return { kind: "stop", message: check.reason };
  const out = await issueCode({ purpose: "instructor_request", email, userId: user.id, payload: { facultyUrl } }, cookieNonce);
  return out.kind === "limited" ? out : { kind: "issued", id: out.id, code: out.code, nonce: out.nonce };
}

export type ConfirmOutcome = { kind: "filed" } | { kind: "invalid" } | { kind: "waiting" };

export async function confirmInstructorRequest(user: User, code: string, cookieNonce: string | undefined): Promise<ConfirmOutcome> {
  const email = (user.email ?? "").toLowerCase();
  const checked = await checkCode("instructor_request", email, code, cookieNonce);
  if (checked.kind === "invalid" || checked.row.userId !== user.id) return { kind: "invalid" };
  const check = await runEmailCheck(email);
  const { facultyUrl } = checked.row.payload as { facultyUrl: string };
  try {
    await db.transaction(async (tx) => {
      await tx.insert(instructorRequestsTable).values({
        userId: user.id, facultyUrl, checkResult: check.result === "pass" ? "pass" : "flag",
        flagReason: check.result === "pass" ? null : check.reason || "check result changed before confirmation",
      });
      await tx.delete(emailCodesTable).where(eq(emailCodesTable.id, checked.row.id));
    });
  } catch (e) {
    if ((e as { code?: string; cause?: { code?: string } })?.code === "23505" || (e as { cause?: { code?: string } })?.cause?.code === "23505") return { kind: "waiting" };
    throw new Error("instructor request could not be stored"); // never rethrow the drizzle error: it carries params
  }
  return { kind: "filed" };
}

type Row = typeof instructorRequestsTable.$inferSelect;
const asAdminRow = (r: Row, email: string, firstName: string | null, lastName: string | null, decidedBy: string | null) => ({
  id: r.id, email, firstName, lastName, facultyUrl: r.facultyUrl, checkResult: r.checkResult as "pass" | "flag", flagReason: r.flagReason,
  status: r.status as "waiting" | "approved" | "declined", decidedBy, decidedAt: r.decidedAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString(),
});

export async function listAdminRequests() {
  const rows = await db.execute(sql`
    SELECT r.*, u.email AS u_email, u.first_name AS u_first, u.last_name AS u_last, d.email AS d_email
    FROM instructor_requests r JOIN users u ON u.id = r.user_id LEFT JOIN users d ON d.id = r.decided_by
    ORDER BY (r.check_result = 'flag') DESC, r.created_at DESC`);
  const groups = { waiting: [] as ReturnType<typeof asAdminRow>[], approved: [] as ReturnType<typeof asAdminRow>[], declined: [] as ReturnType<typeof asAdminRow>[] };
  for (const x of rows.rows as Array<Record<string, unknown>>) {
    const r = { id: x.id, facultyUrl: x.faculty_url, checkResult: x.check_result, flagReason: x.flag_reason, status: x.status, decidedAt: x.decided_at ? new Date(x.decided_at as string) : null, createdAt: new Date(x.created_at as string) } as unknown as Row;
    groups[r.status as keyof typeof groups].push(asAdminRow(r, x.u_email as string, (x.u_first as string) ?? null, (x.u_last as string) ?? null, (x.d_email as string) ?? null));
  }
  return groups;
}

export type DecideOutcome = { ok: true; row: ReturnType<typeof asAdminRow> } | { ok: false; status: 404 | 409; error: string };

export async function decideRequest(id: number, decision: "approve" | "decline" | "undo", adminId: string): Promise<DecideOutcome> {
  return db.transaction(async (tx) => {
    const [r] = await tx.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.id, id)).for("update");
    if (!r) return { ok: false, status: 404, error: "Not found" } as const;
    if (decision === "undo") {
      if (r.status === "waiting") return { ok: false, status: 409, error: "That request is already waiting." } as const;
      // Checked BEFORE any write: a failed statement aborts a Postgres transaction, so a unique-violation cannot be caught and continued.
      const [other] = await tx.select({ id: instructorRequestsTable.id }).from(instructorRequestsTable)
        .where(and(eq(instructorRequestsTable.userId, r.userId), eq(instructorRequestsTable.status, "waiting")));
      if (other) return { ok: false, status: 409, error: "Another request from this person is already waiting." } as const;
      if (r.status === "approved") {
        // Spec §3.3: lock the user row BEFORE looking for cohorts. Cohort creation does `SELECT role ... FOR SHARE` on the same row
        // (IPD1.9), so the two serialise: either the cohort committed first (seen below: has_cohorts) or this commits first (creation
        // then reads 'student' and answers 404). Lock order everywhere: request row, then user row.
        await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, r.userId)).for("update");
        const [owns] = await tx.select({ id: cohortsTable.id }).from(cohortsTable).where(eq(cohortsTable.instructorId, r.userId)).limit(1);
        if (owns) return { ok: false, status: 409, error: "has_cohorts" } as const;
        await tx.update(usersTable).set({ role: "student" }).where(and(eq(usersTable.id, r.userId), eq(usersTable.role, "instructor")));
      }
      await tx.update(instructorRequestsTable).set({ status: "waiting", decidedBy: null, decidedAt: null }).where(eq(instructorRequestsTable.id, id));
    } else {
      if (r.status !== "waiting") return { ok: false, status: 409, error: "That request has already been decided." } as const;
      if (decision === "approve") await tx.update(usersTable).set({ role: "instructor" }).where(and(eq(usersTable.id, r.userId), eq(usersTable.role, "student")));
      await tx.update(instructorRequestsTable).set({ status: decision === "approve" ? "approved" : "declined", decidedBy: adminId, decidedAt: sql`now()` }).where(eq(instructorRequestsTable.id, id));
    }
    const out = await tx.execute(sql`
      SELECT r.*, u.email AS u_email, u.first_name AS u_first, u.last_name AS u_last, d.email AS d_email
      FROM instructor_requests r JOIN users u ON u.id = r.user_id LEFT JOIN users d ON d.id = r.decided_by WHERE r.id = ${id}`);
    const x = out.rows[0] as Record<string, unknown>;
    const row = { id: x.id, facultyUrl: x.faculty_url, checkResult: x.check_result, flagReason: x.flag_reason, status: x.status, decidedAt: x.decided_at ? new Date(x.decided_at as string) : null, createdAt: new Date(x.created_at as string) } as unknown as Row;
    return { ok: true, row: asAdminRow(row, x.u_email as string, (x.u_first as string) ?? null, (x.u_last as string) ?? null, (x.d_email as string) ?? null) } as const;
  });
}
```
The undo path checks for another waiting request first (a failed statement would abort the transaction), and the pending-code delete is typed. Add one test case to the admin block: file a second waiting request after a decline, then expect `409` on undo with `"Another request from this person is already waiting."`.

- [ ] **Step 4: Routes**

In `routes/emailCodes.ts` add (each with `requireAuth` inline, because this router also hosts public routes):
```ts
router.post("/instructor-requests/start", requireAuth, async (req: Request, res: Response) => {
  if (registerIpLimiter.check(clientKey(req.ip ?? "unknown"))) { res.status(429).json({ error: "Too many requests, try again shortly", retryAfterSec: 60 }); return; }
  const body = StartInstructorRequestBody.safeParse(req.body);
  if (!body.success || !FACULTY_URL.test(body.data.facultyUrl)) { res.status(400).json({ error: "Enter the web address of your faculty page, starting with http:// or https://." }); return; }
  try {
    const user = await findUserById(req.userId!);
    if (!user) { res.status(401).json({ error: "Not authenticated" }); return; }
    const out = await startInstructorRequest(user, body.data.facultyUrl, req.signedCookies?.[NOS_CODE_COOKIE] as string | undefined);
    if (out.kind === "not_student") { res.status(409).json({ error: "Your account already has instructor access." }); return; }
    if (out.kind === "waiting") { res.status(409).json({ error: "Your request is waiting for approval." }); return; }
    if (out.kind === "stop") { res.status(422).json({ error: out.message }); return; }
    if (out.kind === "limited") { res.status(429).json({ error: "A code was already sent. Check your email, or try again shortly.", retryAfterSec: out.retryAfterSec }); return; }
    // Spec §3.1/§3.3: never 202 without a send. A throwing mailer removes the row this attempt wrote and asks the client to retry.
    try { await sendEmail(user.email!, codeEmailSubject, codeEmailHtml(out.code, "instructor_request")); }
    catch (err) {
      logger.error({ err }, "instructor request code email failed"); Sentry.captureException(err);
      await discardCode(out.id);
      res.status(503).json({ error: "email_unavailable" });
      return;
    }
    res.cookie(NOS_CODE_COOKIE, out.nonce, codeCookieOptions());
    res.status(202).json({ pending: true });
  } catch {
    logger.error({ step: "instructor-request-start" }, "instructor request start failed");
    res.status(500).json({ error: "Could not start your request." });
  }
});

router.post("/instructor-requests/confirm", requireAuth, async (req: Request, res: Response) => {
  if (confirmIpLimiter.check(clientKey(req.ip ?? "unknown"))) { res.status(429).json({ error: "Too many attempts, try again shortly", retryAfterSec: 60 }); return; }
  const body = ConfirmInstructorRequestBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: "code_invalid" }); return; }
  try {
    const user = await findUserById(req.userId!);
    if (!user) { res.status(401).json({ error: "Not authenticated" }); return; }
    const out = await confirmInstructorRequest(user, body.data.code, req.signedCookies?.[NOS_CODE_COOKIE] as string | undefined);
    if (out.kind === "invalid") { res.status(400).json({ error: "code_invalid" }); return; }
    if (out.kind === "waiting") { res.status(409).json({ error: "Your request is waiting for approval." }); return; }
    res.clearCookie(NOS_CODE_COOKIE, { path: "/" });
    res.status(201).json({ status: "waiting" });
  } catch {
    logger.error({ step: "instructor-request-confirm" }, "instructor request confirm failed");
    res.status(500).json({ error: "Could not file your request." });
  }
});
```
(imports: `requireAuth` from `../middlewares/auth.js`, `findUserById`, `sendEmail`, `Sentry`, `discardCode` from `../services/emailCodes.js`, the generated bodies and the service functions. OpenAPI: `startInstructorRequest` gains a `'503'` response with the `EmailUnavailableError` schema added in IPD1.7.) In `routes/admin.ts`:
```ts
admin.get("/instructor-requests", async (_req, res) => {
  try { res.json(GetAdminInstructorRequestsResponse.parse(await listAdminRequests())); }
  catch { logger.error({ step: "admin-instructor-requests" }, "admin instructor requests failed"); res.status(500).json({ error: "Could not load the requests." }); }
});
admin.post("/instructor-requests/:id/decision", async (req, res) => {
  const id = Number(req.params.id);
  const body = DecideInstructorRequestBody.safeParse(req.body);
  if (!body.success) { res.status(422).json({ error: "Choose approve, decline or undo." }); return; }
  if (!Number.isInteger(id) || id < 1 || id > 2147483647) { res.status(404).json({ error: "Not found" }); return; }
  try {
    const out = await decideRequest(id, body.data.decision, req.userId!);
    if (!out.ok) { res.status(out.status).json({ error: out.error }); return; }
    res.json(DecideInstructorRequestResponse.parse(out.row));
  } catch { logger.error({ step: "admin-instructor-decision" }, "instructor decision failed"); res.status(500).json({ error: "Could not save the decision." }); }
});
```
Run `instructorRequests.test.ts` plus `adminRouteGuards.test.ts` and `adminGate.test.ts`: all PASS. Falsify two: remove the `eq(usersTable.role, "student")` clause on approve (the "never demotes an admin" case, which is really a promotion of an admin to instructor, must fail); remove the `.for("update")` user-row lock in the undo branch (the two-connection race case must fail on `settled`); revert both.

- [ ] **Step 5: Studio: failing tests**

`InstructorAccessDialog.test.tsx`:
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const startMutate = vi.fn(); const confirmMutate = vi.fn();
vi.mock("@workspace/api-client-react", () => ({
  useStartInstructorRequest: () => ({ mutate: startMutate, isPending: false, reset: vi.fn() }),
  useConfirmInstructorRequest: () => ({ mutate: confirmMutate, isPending: false, reset: vi.fn() }),
}));
import { InstructorAccessDialog } from "@/components/InstructorAccessDialog";
beforeEach(() => vi.clearAllMocks());

describe("InstructorAccessDialog", () => {
  it("step 1 asks for the faculty page and starts the request", async () => {
    startMutate.mockImplementation((_b, { onSuccess }) => onSuccess({ pending: true }));
    render(<InstructorAccessDialog open onOpenChange={() => {}} email="ada@example.edu" />);
    expect(screen.getByTestId("button-send-request-code")).toBeDisabled();
    await userEvent.type(screen.getByTestId("input-request-faculty-url"), "https://faculty.example.edu/ada");
    await userEvent.click(screen.getByTestId("button-send-request-code"));
    expect(startMutate).toHaveBeenCalledWith({ data: { facultyUrl: "https://faculty.example.edu/ada" } }, expect.anything());
    expect(screen.getByTestId("input-request-code")).toBeInTheDocument();
  });
  it("shows the server's sentence for a stop address and stays on step 1", async () => {
    startMutate.mockImplementation((_b, { onError }) => onError({ status: 422, data: { error: "This is a personal address. Use the one your university gave you." } }));
    render(<InstructorAccessDialog open onOpenChange={() => {}} email="ada@gmail.com" />);
    await userEvent.type(screen.getByTestId("input-request-faculty-url"), "https://faculty.example.edu/ada");
    await userEvent.click(screen.getByTestId("button-send-request-code"));
    expect(screen.getByTestId("alert-request-error")).toHaveTextContent("This is a personal address.");
    expect(screen.queryByTestId("input-request-code")).toBeNull();
  });
  it("step 2 confirms the code and then says the request is waiting", async () => {
    startMutate.mockImplementation((_b, { onSuccess }) => onSuccess({ pending: true }));
    confirmMutate.mockImplementation((_b, { onSuccess }) => onSuccess({ status: "waiting" }));
    render(<InstructorAccessDialog open onOpenChange={() => {}} email="ada@example.edu" />);
    await userEvent.type(screen.getByTestId("input-request-faculty-url"), "https://faculty.example.edu/ada");
    await userEvent.click(screen.getByTestId("button-send-request-code"));
    await userEvent.type(screen.getByTestId("input-request-code"), "123456");
    await userEvent.click(screen.getByTestId("button-confirm-request"));
    expect(confirmMutate).toHaveBeenCalledWith({ data: { code: "123456" } }, expect.anything());
    expect(screen.getByTestId("text-request-waiting")).toHaveTextContent(/waiting/i);
  });
});
```
`InstructorRequestsTab.test.tsx`:
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const decide = vi.fn();
let data: unknown;
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock("@workspace/api-client-react", () => ({
  useGetAdminInstructorRequests: () => ({ data, isError: false, refetch: vi.fn() }),
  useDecideInstructorRequest: () => ({ mutate: decide, isPending: false }),
  getGetAdminInstructorRequestsQueryKey: () => ["req"],
}));
import { InstructorRequestsTab } from "@/pages/admin/InstructorRequestsTab";
const row = (o: object) => ({ id: 1, email: "ada@example.edu", firstName: "Ada", lastName: "Example", facultyUrl: "https://faculty.example.edu/ada", checkResult: "pass", flagReason: null, status: "waiting", decidedBy: null, decidedAt: null, createdAt: "2027-01-02T00:00:00.000Z", ...o });
beforeEach(() => { vi.clearAllMocks(); data = { waiting: [row({}), row({ id: 2, email: "xyz123@example.edu", checkResult: "flag", flagReason: "Short letters plus digits." })], approved: [row({ id: 3, status: "approved", decidedBy: "admin@example.edu" })], declined: [row({ id: 4, status: "declined" })] }; });

describe("InstructorRequestsTab", () => {
  it("groups the requests and shows the flag reason only on a flagged row", () => {
    render(<InstructorRequestsTab />);
    expect(screen.getByTestId("requests-waiting")).toHaveTextContent("ada@example.edu");
    expect(within(screen.getByTestId("request-2")).getByText(/short letters plus digits/i)).toBeInTheDocument();
    expect(within(screen.getByTestId("request-1")).queryByText(/short letters/i)).toBeNull();
    expect(screen.getByTestId("requests-approved")).toBeInTheDocument();
    expect(screen.getByTestId("requests-declined")).toBeInTheDocument();
  });
  it("Approve, Decline and Undo send the matching decision", async () => {
    render(<InstructorRequestsTab />);
    await userEvent.click(within(screen.getByTestId("request-1")).getByRole("button", { name: "Approve" }));
    expect(decide).toHaveBeenLastCalledWith({ id: 1, data: { decision: "approve" } }, expect.anything());
    await userEvent.click(within(screen.getByTestId("request-2")).getByRole("button", { name: "Decline" }));
    expect(decide).toHaveBeenLastCalledWith({ id: 2, data: { decision: "decline" } }, expect.anything());
    await userEvent.click(within(screen.getByTestId("request-3")).getByRole("button", { name: "Undo" }));
    expect(decide).toHaveBeenLastCalledWith({ id: 3, data: { decision: "undo" } }, expect.anything());
  });
  it("a refused undo shows the reason in plain words (has_cohorts)", async () => {
    decide.mockImplementation((_v, { onError }) => onError({ status: 409, data: { error: "has_cohorts" } }));
    render(<InstructorRequestsTab />);
    await userEvent.click(within(screen.getByTestId("request-3")).getByRole("button", { name: "Undo" }));
    expect(screen.getByRole("alert")).toHaveTextContent("This instructor still has cohorts. Ask them to delete their cohorts first.");
  });
});
```
Run both: FAIL (modules missing).

- [ ] **Step 6: Studio components**

`components/InstructorAccessDialog.tsx`: a `Dialog` (same primitives as `DeleteAccountDialog`); props `{ open, onOpenChange, email }`; state `step` (`"url" | "code" | "done"`), `facultyUrl`, `code`, `error`; step 1: label "Your faculty page" (`data-testid="input-request-faculty-url"`, type url), `button-send-request-code` disabled unless `/^https?:\/\//i.test(facultyUrl)` or pending; on submit `start.mutate({ data: { facultyUrl } }, { onSuccess: () => setStep("code"), onError: (e) => setError(describeWriteError(e, "Could not start your request.")) })`; shows `alert-request-error`; step 2: `input-request-code` (6 digits, same sanitiser as `CodeStep`) and `button-confirm-request` → `confirm.mutate({ data: { code } }, { onSuccess: () => setStep("done"), onError })` mapping `error === "code_invalid"` to "That code is not right, or it has expired. Close this and start again for a new code."; step 3: `text-request-waiting` "Your request is waiting for approval. When it is approved, the Instructor panel link appears the next time you load a page." Explain the email: "We send a code to {email}". `components/AccountLinks.tsx`: add prop `canRequestInstructor?: boolean` and `email?: string`; when true render a button `data-testid="link-request-instructor"` ("Ask for instructor access") before Delete my account that opens the dialog. `AppShell` takes `isStudent?: boolean` and passes `canRequestInstructor={isStudent}` and `email={userEmail}` to `AccountLinks` (hero branch only, where AccountLinks lives); `App.tsx` passes `isStudent={user.role === "student"}` in `authedOnly`. `pages/admin/InstructorRequestsTab.tsx`: `useGetAdminInstructorRequests()`; three sections with `data-testid` `requests-waiting|approved|declined`, each row `data-testid={`request-${id}`}` showing name, email, a link to the faculty page (`rel="noopener noreferrer" target="_blank"`), the check result chip, the flag reason when `flagReason`, and buttons (waiting: Approve and Decline; approved or declined: Undo) calling `decide.mutate({ id, data: { decision } }, { onSuccess: refresh, onError: (e) => setError(...) })`; the error mapper turns `data.error === "has_cohorts"` into "This instructor still has cohorts. Ask them to delete their cohorts first." and anything else through `describeWriteError`; one `role="alert"` region. Add the tab to `AdminDashboard.tsx`: `Tab` gains `"requests"`, `TABS` gains `["requests", "Instructor requests"]`, and `wide` becomes `tab === "road" || tab === "settings" || tab === "requests"`, rendering `<InstructorRequestsTab />` for it (like Settings, it ignores the date range).

- [ ] **Step 7: Run, sweep, gate, changelog, commit**

Run both new studio tests (3 + 3 PASS), `AppShell.test.tsx`, `App.test.tsx`, `AdminDashboard.test.tsx` (add the new hooks to their `@workspace/api-client-react` mocks only if a failure names a missing export). `rg -n "AccountLinks|isAdmin=" artifacts/studio/src` to confirm both AppShell call sites. `DATABASE_URL=... pnpm gate`. Changelog `### IPD1.8: instructor requests and approvals`. Commit `[IPD1.8] add instructor access requests and admin decisions`.

**Definition of Done:** request, confirm, decision, undo (including the two-connection undo-versus-cohort-creation race) and has_cohorts all proven against Postgres; a failed send is a retryable 503, proven for the request flow too; flag reason proven absent from every requester response; admin 404 proven for students and instructors; Orval regenerated with the spec; dialog and tab tests green; `pnpm gate` green; changelog appended.

## Task IPD1.9: The instructor gate, cohorts and the panel shell

**Role:** backend-engineer (gate, `loadOwnedCohort`, routes, account-deletion guard, OpenAPI); frontend-engineer edits `App.tsx`, `AppShell`, the panel and the delete dialog in the same worktree; ONE commit. **Overkill check:** no; cohort CRUD, the gate, ownership and the panel route share one contract (`/instructor/cohorts`), and X1 (an instructor with a cohort cannot delete their account) must land with the table's first writer.

**Files:**
- Modify: `artifacts/api-server/src/middlewares/auth.ts` (add `requireInstructor` after `requireAdmin` `:93-105`)
- Create: `artifacts/api-server/src/services/cohorts.ts`, `artifacts/api-server/src/routes/instructor.ts`
- Modify: `artifacts/api-server/src/routes/index.ts` (mount `instructorRouter` right after `adminRouter`), `artifacts/api-server/src/services/deleteAccount.ts`, `artifacts/api-server/src/routes/auth.ts` (the 409 mapping at `:325-328`)
- Modify: `scripts/src/purge-test-users.ts` (delete the purged users' cohorts first; `:257` deletes users and `cohorts.instructor_id` is RESTRICT; add the exact `ipd-`/`example.edu` pair and the `onlyIds` scope, Step 5c), `scripts/src/__tests__/purgeTestUsers.test.ts`, `artifacts/api-server/src/migrations/deleteAccount.ts` (the CLI reports the new `has_cohorts` outcome, exit code 21)
- Modify: `lib/api-spec/openapi.yaml` + Orval regen
- Create: `artifacts/studio/src/pages/instructor/{InstructorPanel,NewCohortDialog,CohortSettingsDialog}.tsx`
- Modify: `artifacts/studio/src/App.tsx` (`:57-58`, `:93`), `artifacts/studio/src/components/AppShell.tsx`, `artifacts/studio/src/components/DeleteAccountDialog.tsx`
- Test: `artifacts/api-server/src/__tests__/{instructorGate,instructorCohorts,instructorOwnership,deleteAccountCohorts}.test.ts`; studio `InstructorPanel.test.tsx`, `CohortSettingsDialog.test.tsx`, additions to `App.test.tsx`, `AppShell.test.tsx`, `DeleteAccountDialog.test.tsx`

**Interfaces:**
- Produces (`middlewares/auth.ts`): `requireInstructor(req, res, next)` (404 on every failure, exact role `'instructor'`, sets `req.userId`).
- Produces (`services/cohorts.ts`): `generateLinkCode(): string` (16 random bytes, base64url), `createCohortFor(instructorId, values): Promise<Cohort | null>` (one transaction: `SELECT role FROM users WHERE id = $1 FOR SHARE`, `null` unless it is still `instructor`, then the insert), `loadOwnedCohort(req, res): Promise<Cohort | null>` (the ONLY query that reaches a cohort by id; 404 on a miss and returns `null`), `withTouch<T>(cohortId, fn): Promise<T>` (runs `fn` in a transaction and sets `touched_at = now()` in the same transaction), `deleteCohortTx(tx, cohortId)`, `cohortJson(row, joinedCount)`.
- Produces (`routes/instructor.ts`): default export `instructorRouter`; `instructorRoutesForTests`.
- Produces (OpenAPI/hooks): `useListCohorts`, `useCreateCohort`, `useGetCohort`, `useUpdateCohort`, `useDeleteCohort`; schema `Cohort { id, name, term, studentDomain, joinedCount, createdAt }`.
- `deleteAccountData` outcome type becomes `"deleted" | "busy" | "has_cohorts"`.

**Rules baked into this task (spec §3.4, §4.1, §11):** every `/instructor/cohorts/:id/**` handler calls `loadOwnedCohort` FIRST, before any body parsing (so a non-owner gets 404 even with a garbage body, never a 400/422 that would confirm the id exists); every write goes through `withTouch` (delete excepted: the row is gone); no module-level dereference of a `@workspace/db` table (several suites mock that module with a partial factory; touch tables only inside functions).

- [ ] **Step 1: Failing tests: the gate and the cohort CRUD (real Postgres)**

Create `artifacts/api-server/src/__tests__/instructorCohorts.test.ts`:
```ts
import { describe, it, expect, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool, usersTable, cohortsTable, cohortMembersTable } from "@workspace/db";
import app from "../app.js";
import { registerAccount } from "./fixtures/registerAccount.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";

const ids: string[] = [];
type Acct = { id: string; email: string; cookie: string };
async function acct(role: "student" | "instructor" | "admin" = "instructor", patch: Record<string, unknown> = {}): Promise<Acct> {
  const email = `ipd19-${role}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.edu`;
  const res = await registerAccount({ email, password: "correct horse battery", acceptTerms: true });
  expect(res.status).toBe(201);
  ids.push(res.body.user.id);
  if (role !== "student" || Object.keys(patch).length) await db.update(usersTable).set({ role, ...patch }).where(eq(usersTable.id, res.body.user.id));
  return { id: res.body.user.id, email, cookie: (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("nos_session="))!.split(";")[0]! };
}
beforeEach(() => resetLoginRateLimiterForTests());
afterAll(async () => {
  if (ids.length) {
    await pool.query("delete from cohorts where instructor_id = any($1)", [ids]);
    await db.delete(usersTable).where(inArray(usersTable.id, ids));
  }
});
const create = (a: Acct, body: object = { name: "Logistics 101" }) => request(app).post("/api/instructor/cohorts").set("Cookie", a.cookie).send(body);

describe("requireInstructor: every failure is the same 404", () => {
  it("signed out, student, admin, stale terms and a deleted account all get 404 { error: 'Not found' }", async () => {
    const student = await acct("student");
    const admin = await acct("admin");
    const stale = await acct("instructor", { termsVersion: "2000-01-01" });
    const gone = await acct("instructor");
    await db.delete(usersTable).where(eq(usersTable.id, gone.id));
    ids.splice(ids.indexOf(gone.id), 1);
    for (const cookie of [null, student.cookie, admin.cookie, stale.cookie, gone.cookie]) {
      for (const [m, p] of [["get", "/api/instructor/cohorts"], ["post", "/api/instructor/cohorts"], ["get", "/api/instructor/nope"]] as const) {
        const r = (request(app) as unknown as Record<string, (u: string) => request.Test>)[m]!(p);
        const res = await (cookie ? r.set("Cookie", cookie) : r).send({ name: "x" });
        expect(res.status, `${m} ${p}`).toBe(404);
        expect(res.body).toEqual({ error: "Not found" });
      }
    }
  });
  it("an instructor reaches the list", async () => {
    const i = await acct();
    const res = await request(app).get("/api/instructor/cohorts").set("Cookie", i.cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [] });
  });
});

describe("cohort CRUD", () => {
  it("creates with a random link code, link on, no labs off, and lists only this instructor's cohorts", async () => {
    const a = await acct(); const b = await acct();
    const res = await create(a, { name: "  Logistics 101  ", term: "Spring 2027", studentDomain: "  Example.EDU " });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: "Logistics 101", term: "Spring 2027", studentDomain: "example.edu", joinedCount: 0 });
    const [row] = await db.select().from(cohortsTable).where(eq(cohortsTable.id, res.body.id));
    expect(row!.linkCode).toMatch(/^[A-Za-z0-9_-]{22}$/); // 16 bytes, base64url
    expect(row).toMatchObject({ linkOn: true, modelsOff: [], instructorId: a.id });
    expect((await request(app).get("/api/instructor/cohorts").set("Cookie", a.cookie)).body.items.map((c: { id: number }) => c.id)).toEqual([res.body.id]);
    expect((await request(app).get("/api/instructor/cohorts").set("Cookie", b.cookie)).body.items).toEqual([]);
  });
  it("refuses a blank name, a name over 120 characters, and a malformed domain with one plain sentence", async () => {
    const a = await acct();
    for (const [body, sentence] of [
      [{ name: "   " }, "Name the cohort."],
      [{ name: "x".repeat(121) }, "A cohort name is at most 120 characters."],
      [{ name: "ok", studentDomain: "not a domain" }, "The student email domain looks like example.edu."],
    ] as const) {
      const res = await create(a, body);
      expect(res.status).toBe(422);
      expect(res.body).toEqual({ error: sentence });
    }
  });
  it("PATCH renames, sets and clears term and domain; GET returns the same shape with the member count", async () => {
    const a = await acct();
    const { body: c } = await create(a);
    const patched = await request(app).patch(`/api/instructor/cohorts/${c.id}`).set("Cookie", a.cookie).send({ name: "Renamed", term: null, studentDomain: "sub.example.edu" });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ name: "Renamed", term: null, studentDomain: "sub.example.edu" });
    await pool.query("insert into cohort_members (cohort_id, email, joined_at) values ($1, 'ipd19-m@example.edu', now())", [c.id]);
    const got = await request(app).get(`/api/instructor/cohorts/${c.id}`).set("Cookie", a.cookie);
    expect(got.body).toMatchObject({ id: c.id, name: "Renamed", joinedCount: 1 });
  });
  it("DELETE needs the exact name (trimmed) and then removes the cohort and its members", async () => {
    const a = await acct();
    const { body: c } = await create(a, { name: "Delete me" });
    await pool.query("insert into cohort_members (cohort_id, email) values ($1, 'ipd19-d@example.edu')", [c.id]);
    const wrong = await request(app).delete(`/api/instructor/cohorts/${c.id}`).set("Cookie", a.cookie).send({ confirmName: "delete me" });
    expect(wrong.status).toBe(422);
    expect(wrong.body).toEqual({ error: "Type the cohort name exactly to delete it." });
    expect((await db.select().from(cohortsTable).where(eq(cohortsTable.id, c.id))).length).toBe(1);
    const ok = await request(app).delete(`/api/instructor/cohorts/${c.id}`).set("Cookie", a.cookie).send({ confirmName: "  Delete me " });
    expect(ok.status).toBe(204);
    expect((await db.select().from(cohortsTable).where(eq(cohortsTable.id, c.id))).length).toBe(0);
    expect((await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.cohortId, c.id))).length).toBe(0);
  });
});

describe("creation and an approval undo serialise on the user row (spec §3.3), two real connections", () => {
  it("a creator that arrives while an undo holds the user row WAITS, then reads 'student' and answers 404; no cohort is written", async () => {
    const a = await acct();                    // an instructor
    const demoter = await pool.connect();      // an undo mid-flight: the demotion is written, the transaction not yet committed
    try {
      await demoter.query("BEGIN");
      await demoter.query("UPDATE users SET role = 'student' WHERE id = $1", [a.id]);
      let settled = false;
      const creating = create(a, { name: "Raced" }).then((r) => { settled = true; return r; }); // the gate still reads the committed 'instructor'
      await new Promise((r) => setTimeout(r, 500));
      expect(settled, "creation must block on the user row, not insert past the undo").toBe(false);
      await demoter.query("COMMIT");
      const res = await creating;
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found" });
    } finally {
      await demoter.query("ROLLBACK").catch(() => undefined);
      demoter.release();
    }
    expect((await pool.query("select count(*)::int as n from cohorts where instructor_id = $1", [a.id])).rows[0].n).toBe(0);
  });
});

describe("touched_at: every instructor write sets it, reads never do (spec §4.6)", () => {
  it("GET leaves it alone, PATCH moves it to now", async () => {
    const a = await acct();
    const { body: c } = await create(a);
    const old = new Date(Date.now() - 80 * 86_400_000);
    await db.update(cohortsTable).set({ touchedAt: old }).where(eq(cohortsTable.id, c.id));
    await request(app).get(`/api/instructor/cohorts/${c.id}`).set("Cookie", a.cookie).expect(200);
    await request(app).get("/api/instructor/cohorts").set("Cookie", a.cookie).expect(200);
    expect((await db.select().from(cohortsTable).where(eq(cohortsTable.id, c.id)))[0]!.touchedAt.getTime()).toBe(old.getTime());
    await request(app).patch(`/api/instructor/cohorts/${c.id}`).set("Cookie", a.cookie).send({ term: "T" }).expect(200);
    expect(Math.abs((await db.select().from(cohortsTable).where(eq(cohortsTable.id, c.id)))[0]!.touchedAt.getTime() - Date.now())).toBeLessThan(60_000);
  });
});
```
Run: FAIL (the instructor routes answer 404 to everyone, including the instructor).

- [ ] **Step 2: Failing test for ownership (source scan plus a dynamic walk)**

Create `artifacts/api-server/src/__tests__/instructorOwnership.test.ts`:
```ts
// IPD1.9 -- hard rule 5. Two halves, as for the admin gate: a source scan (no handler can forget loadOwnedCohort or the
// touch) and a behavioural walk over the REAL router stack (another instructor's cohort id, and an unknown id, are 404
// even with a garbage body).
import { describe, it, expect, afterAll, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool, usersTable } from "@workspace/db";
import app from "../app.js";
import { registerAccount } from "./fixtures/registerAccount.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { instructorRoutesForTests } from "../routes/instructor.js";

const src = readFileSync(new URL("../routes/instructor.ts", import.meta.url), "utf8");
const index = readFileSync(new URL("../routes/index.ts", import.meta.url), "utf8");
const HANDLER = /^instructor\.(get|post|patch|put|delete)\(\s*"(\/cohorts\/:id[^"]*)"/;

function handlers() {
  const lines = src.split("\n");
  const starts = lines.map((l, i) => (HANDLER.test(l) ? i : -1)).filter((i) => i >= 0);
  return starts.map((s, k) => {
    const m = HANDLER.exec(lines[s]!)!;
    return { method: m[1]!, path: m[2]!, body: lines.slice(s, k + 1 < starts.length ? starts[k + 1] : lines.length).join("\n") };
  });
}

describe("source scan", () => {
  const hs = handlers();
  it("finds the cohort-scoped handlers (not vacuous)", () => expect(hs.length).toBeGreaterThanOrEqual(5));
  it("every /cohorts/:id handler calls loadOwnedCohort BEFORE it parses a body", () => {
    for (const h of hs) {
      const own = h.body.indexOf("loadOwnedCohort(");
      expect(own, `${h.method} ${h.path}`).toBeGreaterThan(-1);
      const parse = h.body.search(/\.safeParse\(|req\.body/);
      if (parse !== -1) expect(own, `${h.method} ${h.path} parses before the ownership check`).toBeLessThan(parse);
    }
  });
  it("every write handler goes through withTouch (delete deletes the row instead)", () => {
    for (const h of hs.filter((x) => x.method !== "get")) {
      expect(/withTouch\(|deleteCohortTx\(/.test(h.body), `${h.method} ${h.path}`).toBe(true);
    }
  });
  it("no handler reads a cohort by id any other way (loadOwnedCohort is the only query)", () => {
    expect(src).not.toMatch(/from\(cohortsTable\)[^;]*req\.params\.id/s);
    expect((src.match(/req\.params\.id/g) ?? []).length).toBe(0); // the id is read inside loadOwnedCohort only
  });
  it("instructorRouter is mounted right after adminRouter, before any router that mounts requireAuth path-lessly", () => {
    const order = [...index.matchAll(/router\.use\((\w+)\)/g)].map((m) => m[1]);
    expect(order.indexOf("instructorRouter")).toBe(order.indexOf("adminRouter") + 1);
  });
});

const ids: string[] = [];
async function instr() {
  const email = `ipd19-own-${Date.now()}-${Math.random().toString(36).slice(2)}@example.edu`;
  const res = await registerAccount({ email, password: "correct horse battery", acceptTerms: true });
  ids.push(res.body.user.id);
  await db.update(usersTable).set({ role: "instructor" }).where(eq(usersTable.id, res.body.user.id));
  return (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("nos_session="))!.split(";")[0]!;
}
beforeEach(() => resetLoginRateLimiterForTests());
afterAll(async () => {
  await pool.query("delete from cohorts where instructor_id = any($1)", [ids]);
  await db.delete(usersTable).where(inArray(usersTable.id, ids));
});

describe("behaviour: another instructor's cohort and an unknown id are 404 on EVERY :id route", () => {
  it("walks the real router stack", async () => {
    const stack = instructorRoutesForTests.stack as { route?: { path: string; methods: Record<string, boolean> } }[];
    const routes = stack.flatMap((l) => (l.route && l.route.path.startsWith("/cohorts/:id") ? [l.route] : []));
    expect(routes.length).toBeGreaterThanOrEqual(5);
    const owner = await instr(); const intruder = await instr();
    const created = await request(app).post("/api/instructor/cohorts").set("Cookie", owner).send({ name: "Mine" });
    const mine = created.body.id as number;
    for (const route of routes) {
      for (const method of Object.keys(route.methods).filter((m) => route.methods[m])) {
        for (const id of [mine, 2_000_000_000]) {
          const path = "/api/instructor" + route.path.replace(":id", String(id)).replace(/:\w+/g, "1");
          const res = await (request(app) as unknown as Record<string, (u: string) => request.Test>)[method]!(path).set("Cookie", intruder).send({ garbage: true });
          expect(res.status, `${method} ${path} as the wrong instructor`).toBe(404);
          expect(res.body).toEqual({ error: "Not found" });
        }
      }
    }
    // non-vacuity: the OWNER is not 404 on the same walk's GET
    expect((await request(app).get(`/api/instructor/cohorts/${mine}`).set("Cookie", owner)).status).toBe(200);
  });
});
```
Run: FAIL (cannot import `../routes/instructor.js`).

- [ ] **Step 3: The gate, the service and the routes**

Add to `middlewares/auth.ts` after `requireAdmin`:
```ts
/** IPD1 -- instructor gate. EVERY failure answers 404 (signed out, stale terms, deleted account, student, admin, failed lookup). */
export async function requireInstructor(req: Request, res: Response, next: NextFunction) {
  let user: Awaited<ReturnType<typeof sessionUser>>;
  try { user = await sessionUser(req); } catch {
    logger.error({ step: "instructor-session-lookup" }, "instructor session lookup failed");
    res.status(404).json({ error: "Not found" });
    return;
  }
  // Exact raw value, not parseRole: an unknown role must never pass this gate, and admins do not get the panel.
  if (!user || user.role !== "instructor") { res.status(404).json({ error: "Not found" }); return; }
  req.userId = user.id;
  next();
}
```
Create `services/cohorts.ts`:
```ts
import { randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import { and, count, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db, cohortsTable, cohortMembersTable, usersTable, type Cohort } from "@workspace/db";
import { logger } from "../lib/logger.js";

export const generateLinkCode = () => randomBytes(16).toString("base64url");

/** The shape of a drizzle transaction handle, so helpers can take one without importing drizzle's generics. */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const notFound = (res: Response) => { res.status(404).json({ error: "Not found" }); };

/**
 * The ONLY query that reaches a cohort by id (hard rule 5): `WHERE id = $1 AND instructor_id = req.userId`. A miss is 404,
 * never 403, and it is answered BEFORE any body is parsed. Returns null after it has answered.
 */
export async function loadOwnedCohort(req: Request, res: Response): Promise<Cohort | null> {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1 || id > 2147483647) { notFound(res); return null; }
  try {
    const [row] = await db.select().from(cohortsTable).where(and(eq(cohortsTable.id, id), eq(cohortsTable.instructorId, req.userId!)));
    if (!row) { notFound(res); return null; }
    return row;
  } catch {
    logger.error({ step: "cohort-load" }, "cohort lookup failed");
    res.status(500).json({ error: "Could not load the cohort." });
    return null;
  }
}

/**
 * Spec §3.3/§4.1: creation locks the creator's user row FOR SHARE and requires role 'instructor' IN THE SAME TRANSACTION as the
 * insert. An approval undo locks that row FOR UPDATE before it checks for cohorts and demotes, so the two serialise: either the
 * cohort commits first (undo then answers has_cohorts) or the undo commits first (this then sees 'student' and returns null,
 * which the route answers 404 exactly like the gate). A student can never end up owning a cohort.
 */
export async function createCohortFor(
  instructorId: string,
  v: { name: string; term: string | null; studentDomain: string | null },
): Promise<Cohort | null> {
  return db.transaction(async (tx) => {
    const [u] = await tx.select({ role: usersTable.role }).from(usersTable).where(eq(usersTable.id, instructorId)).for("share");
    if (!u || u.role !== "instructor") return null;
    const [row] = await tx.insert(cohortsTable).values({ instructorId, ...v, linkCode: generateLinkCode() }).returning();
    return row!;
  });
}

/** Every instructor write runs through here: the write and `touched_at = now()` commit together (spec §4.6). */
export async function withTouch<T>(cohortId: number, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    const out = await fn(tx);
    await tx.update(cohortsTable).set({ touchedAt: sql`now()` }).where(eq(cohortsTable.id, cohortId));
    return out;
  });
}

/** The one cohort delete (manual delete here, expiry in IPD1.13): members cascade through the FK. */
export async function deleteCohortTx(tx: Tx, cohortId: number): Promise<void> {
  await tx.delete(cohortsTable).where(eq(cohortsTable.id, cohortId));
}

/** Members who have joined and not left. */
export async function joinedCount(cohortId: number): Promise<number> {
  const [r] = await db.select({ n: count() }).from(cohortMembersTable)
    .where(and(eq(cohortMembersTable.cohortId, cohortId), isNotNull(cohortMembersTable.joinedAt), isNull(cohortMembersTable.leftAt)));
  return Number(r?.n ?? 0);
}

export const cohortJson = (c: Cohort, joined: number) => ({
  id: c.id, name: c.name, term: c.term, studentDomain: c.studentDomain, joinedCount: joined, createdAt: c.createdAt.toISOString(),
});

export const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
```
Create `routes/instructor.ts`:
```ts
import { Router, type IRouter } from "express";
import { desc, eq, sql } from "drizzle-orm";
import { db, cohortsTable } from "@workspace/db";
import {
  CreateCohortBody, UpdateCohortBody, DeleteCohortBody, ListCohortsResponse, CreateCohortResponse, GetCohortResponse, UpdateCohortResponse,
} from "@workspace/api-zod";
import { requireInstructor } from "../middlewares/auth.js";
import { logger } from "../lib/logger.js";
import { DOMAIN, cohortJson, createCohortFor, deleteCohortTx, joinedCount, loadOwnedCohort, withTouch } from "../services/cohorts.js";

// Every instructor endpoint lives on `instructor`, reachable ONLY through the gated mount below (same shape as routes/admin.ts).
// A cohort-scoped handler calls loadOwnedCohort FIRST (instructorOwnership.test.ts scans for it).
const router: IRouter = Router();
const instructor: IRouter = Router();
router.use("/instructor", requireInstructor, instructor, (_q, r) => { r.status(404).json({ error: "Not found" }); });
export const instructorRoutesForTests = instructor;

const NAME_SENTENCE = "Name the cohort.";
const LONG_SENTENCE = "A cohort name is at most 120 characters.";
const DOMAIN_SENTENCE = "The student email domain looks like example.edu.";
const clean = (v: string | null | undefined) => { const t = v?.trim(); return t ? t : null; };

function fieldError(d: { name?: string; term?: string | null; studentDomain?: string | null }): string | null {
  if (d.name !== undefined) { const n = d.name.trim(); if (!n) return NAME_SENTENCE; if (n.length > 120) return LONG_SENTENCE; }
  if (d.term != null && d.term.trim().length > 60) return "A term is at most 60 characters.";
  if (d.studentDomain != null && d.studentDomain.trim() !== "" && !DOMAIN.test(d.studentDomain.trim().toLowerCase())) return DOMAIN_SENTENCE;
  return null;
}

instructor.get("/cohorts", async (req, res) => {
  try {
    const rows = await db.select().from(cohortsTable).where(eq(cohortsTable.instructorId, req.userId!)).orderBy(desc(cohortsTable.createdAt), desc(cohortsTable.id));
    const items = await Promise.all(rows.map(async (c) => cohortJson(c, await joinedCount(c.id))));
    res.json(ListCohortsResponse.parse({ items }));
  } catch { logger.error({ step: "cohort-list" }, "cohort list failed"); res.status(500).json({ error: "Could not load your cohorts." }); }
});

instructor.post("/cohorts", async (req, res) => {
  const body = CreateCohortBody.safeParse(req.body);
  if (!body.success) { res.status(422).json({ error: NAME_SENTENCE }); return; }
  const bad = fieldError(body.data);
  if (bad) { res.status(422).json({ error: bad }); return; }
  try {
    const row = await createCohortFor(req.userId!, { name: body.data.name.trim(), term: clean(body.data.term), studentDomain: clean(body.data.studentDomain)?.toLowerCase() ?? null });
    if (!row) { res.status(404).json({ error: "Not found" }); return; }   // demoted between the gate and the insert: same answer as the gate
    res.status(201).json(CreateCohortResponse.parse(cohortJson(row, 0)));
  } catch { logger.error({ step: "cohort-create" }, "cohort create failed"); res.status(500).json({ error: "Could not create the cohort." }); }
});

instructor.get("/cohorts/:id", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res);
  if (!cohort) return;
  try { res.json(GetCohortResponse.parse(cohortJson(cohort, await joinedCount(cohort.id)))); }
  catch { logger.error({ step: "cohort-get" }, "cohort get failed"); res.status(500).json({ error: "Could not load the cohort." }); }
});

instructor.patch("/cohorts/:id", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res);
  if (!cohort) return;
  const body = UpdateCohortBody.safeParse(req.body);
  if (!body.success) { res.status(422).json({ error: "Check the cohort details." }); return; }
  const bad = fieldError(body.data);
  if (bad) { res.status(422).json({ error: bad }); return; }
  const d = body.data;
  try {
    const row = await withTouch(cohort.id, async (tx) => {
      const [r] = await tx.update(cohortsTable).set({
        ...(d.name !== undefined && { name: d.name.trim() }),
        ...(d.term !== undefined && { term: clean(d.term) }),
        ...(d.studentDomain !== undefined && { studentDomain: clean(d.studentDomain)?.toLowerCase() ?? null }),
      }).where(eq(cohortsTable.id, cohort.id)).returning();
      return r!;
    });
    res.json(UpdateCohortResponse.parse(cohortJson(row, await joinedCount(row.id))));
  } catch { logger.error({ step: "cohort-update" }, "cohort update failed"); res.status(500).json({ error: "Could not save the cohort." }); }
});

instructor.delete("/cohorts/:id", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res);
  if (!cohort) return;
  const body = DeleteCohortBody.safeParse(req.body);
  if (!body.success || body.data.confirmName.trim() !== cohort.name) { res.status(422).json({ error: "Type the cohort name exactly to delete it." }); return; }
  try {
    await db.transaction((tx) => deleteCohortTx(tx, cohort.id));
    res.status(204).send();
  } catch { logger.error({ step: "cohort-delete" }, "cohort delete failed"); res.status(500).json({ error: "Could not delete the cohort." }); }
});

export default router;
```
(`sql` import is unused; drop it if `noUnusedLocals` complains: it is false in `tsconfig.base.json`, so only tidiness.) Mount: in `routes/index.ts` add `import instructorRouter from "./instructor.js";` and `router.use(instructorRouter);` directly after `router.use(adminRouter);` (before `emailCodesRouter`).

- [ ] **Step 4: OpenAPI and regen**

Add under `paths` (tag `Instructor`; add `- name: Instructor` to the top-level `tags`):
```yaml
  /instructor/cohorts:
    get:
      tags: [Instructor]
      operationId: listCohorts
      summary: This instructor's cohorts, newest first
      description: Instructor only. Every other caller, signed out or not, gets 404.
      responses:
        '200': { description: OK, content: { application/json: { schema: { $ref: '#/components/schemas/CohortList' } } } }
        '404': { description: Not found (also for every non-instructor caller)., content: { application/json: { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    post:
      tags: [Instructor]
      operationId: createCohort
      summary: Create a cohort
      requestBody: { required: true, content: { application/json: { schema: { $ref: '#/components/schemas/CreateCohortBody' } } } }
      responses:
        '201': { description: Created., content: { application/json: { schema: { $ref: '#/components/schemas/Cohort' } } } }
        '404': { description: Not found., content: { application/json: { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
        '422': { description: One plain sentence., content: { application/json: { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
  /instructor/cohorts/{id}:
    parameters:
      - { name: id, in: path, required: true, schema: { type: integer, minimum: 1, maximum: 2147483647 } }
    get:
      tags: [Instructor]
      operationId: getCohort
      summary: One cohort. Another instructor's cohort and an unknown id are both 404.
      responses:
        '200': { description: OK, content: { application/json: { schema: { $ref: '#/components/schemas/Cohort' } } } }
        '404': { description: Not found., content: { application/json: { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    patch:
      tags: [Instructor]
      operationId: updateCohort
      summary: Rename a cohort or change its term or student domain
      requestBody: { required: true, content: { application/json: { schema: { $ref: '#/components/schemas/UpdateCohortBody' } } } }
      responses:
        '200': { description: Saved., content: { application/json: { schema: { $ref: '#/components/schemas/Cohort' } } } }
        '404': { description: Not found., content: { application/json: { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
        '422': { description: One plain sentence., content: { application/json: { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    delete:
      tags: [Instructor]
      operationId: deleteCohort
      summary: Delete a cohort and its memberships (the cohort name must be typed exactly)
      requestBody: { required: true, content: { application/json: { schema: { $ref: '#/components/schemas/DeleteCohortBody' } } } }
      responses:
        '204': { description: Deleted. }
        '404': { description: Not found., content: { application/json: { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
        '422': { description: The typed name does not match., content: { application/json: { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
```
Schemas:
```yaml
    Cohort:
      type: object
      required: [id, name, term, studentDomain, joinedCount, createdAt]
      properties:
        id: { type: integer }
        name: { type: string }
        term: { type: string, nullable: true }
        studentDomain: { type: string, nullable: true }
        joinedCount: { type: integer, description: Members who have joined and not left. }
        createdAt: { type: string, format: date-time }
    CohortList:
      type: object
      required: [items]
      properties:
        items: { type: array, items: { $ref: '#/components/schemas/Cohort' } }
    CreateCohortBody:
      type: object
      required: [name]
      properties:
        name: { type: string, maxLength: 400 }
        term: { type: string, nullable: true, maxLength: 400 }
        studentDomain: { type: string, nullable: true, maxLength: 400 }
    UpdateCohortBody:
      type: object
      properties:
        name: { type: string, maxLength: 400 }
        term: { type: string, nullable: true, maxLength: 400 }
        studentDomain: { type: string, nullable: true, maxLength: 400 }
    DeleteCohortBody:
      type: object
      required: [confirmName]
      properties:
        confirmName: { type: string, maxLength: 400 }
```
(the generous `maxLength` keeps oversize input a 422 sentence from the route instead of a Zod failure; the route is the authority on 120 and 60.) Also change the `deleteAccount` 409 response to `$ref: '#/components/schemas/DeleteAccountConflict'` with
```yaml
    DeleteAccountConflict:
      type: object
      required: [error]
      properties:
        error: { type: string }
        code: { type: string, enum: [has_cohorts], description: Present only when the account owns a cohort. }
```
Run `pnpm --filter @workspace/api-spec run codegen` and confirm the generated names (`CreateCohortBody`, `UpdateCohortBody`, `DeleteCohortBody`, `ListCohortsResponse`, `CreateCohortResponse`, `GetCohortResponse`, `UpdateCohortResponse`; hooks `useListCohorts`, `useCreateCohort`, `useGetCohort`, `useUpdateCohort`, `useDeleteCohort`, `getListCohortsQueryKey`) with `rg`. Run the three new api test files: expect PASS. Falsify: remove the `eq(cohortsTable.instructorId, req.userId!)` clause in `loadOwnedCohort`; the walk and the cross-instructor tests must fail; revert.

- [ ] **Step 5: X1: account deletion with a cohort (failing test first)**

Create `deleteAccountCohorts.test.ts`:
```ts
import { describe, it, expect, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool, usersTable, cohortsTable } from "@workspace/db";
import app from "../app.js";
import { registerAccount } from "./fixtures/registerAccount.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { deleteAccountData } from "../services/deleteAccount.js";

const ids: string[] = [];
async function instr() {
  const email = `ipd19-del-${Date.now()}-${Math.random().toString(36).slice(2)}@example.edu`;
  const res = await registerAccount({ email, password: "correct horse battery", acceptTerms: true });
  ids.push(res.body.user.id);
  await db.update(usersTable).set({ role: "instructor" }).where(eq(usersTable.id, res.body.user.id));
  return { id: res.body.user.id as string, cookie: (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("nos_session="))!.split(";")[0]! };
}
const addCohort = (id: string) => pool.query("insert into cohorts (instructor_id, name, link_code) values ($1, 'C', $2) returning id", [id, `lc-${Date.now()}-${Math.random()}`]);
beforeEach(() => resetLoginRateLimiterForTests());
afterAll(async () => { await pool.query("delete from cohorts where instructor_id = any($1)", [ids]); await db.delete(usersTable).where(inArray(usersTable.id, ids)); });

describe("X1: an instructor who owns a cohort cannot delete their account", () => {
  it("the service answers has_cohorts and deletes nothing; after the cohort goes the delete succeeds", async () => {
    const u = await instr();
    const { rows } = await addCohort(u.id);
    expect(await deleteAccountData(u.id)).toBe("has_cohorts");
    expect((await db.select().from(usersTable).where(eq(usersTable.id, u.id))).length).toBe(1);
    await pool.query("delete from cohorts where id = $1", [rows[0].id]);
    expect(await deleteAccountData(u.id)).toBe("deleted");
    ids.splice(ids.indexOf(u.id), 1);
  });

  it("the route answers 409 with the sentence and code has_cohorts, and keeps the session", async () => {
    const u = await instr();
    await addCohort(u.id);
    const res = await request(app).delete("/api/auth/account").set("Cookie", u.cookie).send({ password: "correct horse battery" });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "Delete your cohorts first.", code: "has_cohorts" });
    expect((await request(app).get("/api/auth/user").set("Cookie", u.cookie)).body.user.id).toBe(u.id);
  });

  it("a concurrent cohort insert and account delete never BOTH succeed (the DB RESTRICT backs the route)", async () => {
    for (let i = 0; i < 15; i++) {
      const u = await instr();
      const [del, ins] = await Promise.allSettled([deleteAccountData(u.id), addCohort(u.id)]);
      const deleted = del.status === "fulfilled" && del.value === "deleted";
      const inserted = ins.status === "fulfilled";
      expect(deleted && inserted, `iteration ${i}`).toBe(false);
      const [still] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, u.id));
      if (still) expect(deleted).toBe(false);
      if (deleted) ids.splice(ids.indexOf(u.id), 1);
    }
  });
});
```
Run: FAIL (`has_cohorts` not returned; the plain delete hits the RESTRICT FK as a 500). In `services/deleteAccount.ts`: change the outcome type to `"deleted" | "busy" | "has_cohorts"`, import `cohortsTable`, and insert right after the `users ... for("update")` line:
```ts
    // IPD1 / X1 -- the users row is locked, so a concurrent cohort insert (its FK takes FOR KEY SHARE on this row) either
    // committed before this check, which sees it, or waits for this delete and then fails its FK. cohorts.instructor_id
    // is ON DELETE RESTRICT, so the database refuses even if this check were missed.
    const [owns] = await tx.select({ id: cohortsTable.id }).from(cohortsTable).where(eq(cohortsTable.instructorId, userId)).limit(1);
    if (owns) return "has_cohorts" as const;
```
Update the function's header comment (lock order unchanged: scenarios, then the user). In `routes/auth.ts` after the `busy` branch add:
```ts
  if (outcome === "has_cohorts") {
    res.status(409).json({ error: "Delete your cohorts first.", code: "has_cohorts" });
    return;
  }
```
Run the test: 3 PASS; also `deleteAccountIntegration.test.ts` and `deleteAccountRoute.test.ts` (the latter mocks `deleteAccountData`; extend its outcome table if it enumerates outcomes).

- [ ] **Step 5b: The two scripts that delete users must learn about cohorts (found in the code, not the spec)**

`scripts/src/purge-test-users.ts` is the Playwright run's teardown (`e2e/global.teardown.ts` calls it with `--execute`) and deletes users in FK order. After this task an instructor test account owns a cohort, `cohorts.instructor_id` is RESTRICT, so the unchanged purge would fail its transaction and leave every instructor account behind. First extend `scripts/src/__tests__/purgeTestUsers.test.ts` with a case that creates a test-domain instructor with a cohort and a member and asserts the purge removes the user, the cohort and the member, calling `purgeTestUsers(db, { onlyIds: [<its own fixture ids>] })` (the scoped form Step 5c introduces; never the unscoped function against the shared `nos_dev`) (run it: FAIL on a `23503` foreign-key violation). Then in `purge-test-users.ts` import `cohortsTable` and, inside the existing transaction and BEFORE `tx.delete(usersTable)` at `:257`, add `await tx.delete(cohortsTable).where(inArray(cohortsTable.instructorId, fresh.userIds));` (members cascade) and mention it in the "Deletes in FK order" comment at `:174`. In `migrations/deleteAccount.ts` widen the `status` union at `:15` to include `"has_cohorts"` and add `else if (r.status === "has_cohorts") { code = 21; console.log("HAS COHORTS: this instructor owns a cohort. Nothing deleted. Delete the cohorts first."); }` next to the `busy` branch at `:59`; update the exit-code line at `:5`. Run `pnpm --filter @workspace/scripts test` and `pnpm --filter api-server exec vitest run src/__tests__/deleteAccountIntegration.test.ts`: PASS.

**Step 5c: the purge learns IPD1.14's e2e actors, precisely (spec for the test-user rule; found in the code).** `TEST_DOMAINS` does not contain `example.edu` and `TEST_LOCAL_PREFIXES` does not contain `ipd-`, so every Playwright actor `ipd-<name>-<stamp>@example.edu` that IPD1.14 creates would survive the teardown purge (which treats its own failure as non-fatal), and the leaked instructors would also keep cohorts alive. Adding `example.edu` to `TEST_DOMAINS` would pair EVERY test prefix with it, which is broader than needed, so add one exact pair instead. In `purge-test-users.ts`:
```ts
/**
 * Exact (prefix, domain) pairs that are test residue although the domain is not in TEST_DOMAINS. IPD1.14's Playwright actors are
 * `ipd-<name>-<stamp>@example.edu`. A pair matches ONLY its own prefix on its own domain: `diag-x@example.edu` and
 * `ipd-x@realschool.edu` are both left alone. Do not "simplify" this into TEST_LOCAL_PREFIXES x TEST_DOMAINS.
 */
export const TEST_ADDRESS_PAIRS: ReadonlyArray<{ prefix: string; domain: string }> = [{ prefix: "ipd-", domain: "example.edu" }];
```
and in `countTestUsers` compose the predicate as `or(and(matchesPrefix, matchesDomain), ...TEST_ADDRESS_PAIRS.map((p) => and(sql`${lowerEmail} LIKE ${`${esc(p.prefix)}%`}`, sql`${lowerEmail} LIKE ${`%@${esc(p.domain)}`}`)))` (same `lower()` folding and `_`/`%` escaping as the existing predicates; the protected-address guard still wraps the whole). Also give the DESTRUCTIVE function an optional id scope, per the root Gotcha that a test must never be able to run an unscoped destructive function against the shared `nos_dev`: `purgeTestUsers(database: Db = db, opts: { onlyIds?: readonly string[] } = {})` intersects `fresh.userIds` with `opts.onlyIds` when it is given (the CLI and the teardown pass nothing, so their behaviour is unchanged; tests pass only their own fixture ids). Append to `scripts/src/__tests__/purgeTestUsers.test.ts` (it already imports `describe, it, expect, afterEach`, `inArray, like`, `db, pool, usersTable`, and has `insertUsers`; add `import { readFileSync } from "node:fs";` and `purgeTestUsers, TEST_ADDRESS_PAIRS` to the existing import from `../purge-test-users.js`):
```ts
describe("IPD1.14 e2e actors: every one, and every cohort they own, is collected (and nothing broader)", () => {
  const SPEC = new URL("../../../artifacts/studio/e2e/instructor-panel.spec.ts", import.meta.url);
  const ACTORS = ["ipd-admin", "ipd-signup", "ipd-instr", "ipd-teach", "ipd-s1", "ipd-s2", "ipd-set", "ipd-exp", "ipd-nf", "ipd-nf2"];
  const actor = (n: string) => ({ id: `pt-${n}`, email: `${n}-1767225600000-a1b2c3@example.edu` });
  const KEEP = [
    { id: "pt-keep-domain", email: "ipd-keep@realschool.edu" },   // the prefix on another domain
    { id: "pt-keep-prefix", email: "person@example.edu" },        // the domain with no test prefix
    { id: "pt-keep-other", email: "diag-keep@example.edu" },      // a listed prefix on example.edu: example.edu is NOT a general test domain
  ];
  afterEach(async () => {
    await pool.query("delete from cohorts where instructor_id like 'pt-%'");   // RESTRICT: cohorts first, or a failed assertion leaks users
    await db.delete(usersTable).where(like(usersTable.id, "pt-%"));
  });

  it("the spec's actor names are all in the purge namespace (a new actor that forgets the prefix fails here)", () => {
    const src = readFileSync(SPEC, "utf8");
    const named = [...src.matchAll(/actor\(browser, "(?:student|instructor|admin)", "([a-z0-9-]+)"\)/g)].map((m) => m[1]!);
    const direct = [...src.matchAll(/`([a-z0-9-]+)-\$\{stamp\(\)\}@example\.edu`/g)].map((m) => m[1]!);
    expect(named.length + direct.length, "non-vacuous: the scan found the spec's actors").toBeGreaterThanOrEqual(8);
    for (const local of [...named, ...direct]) expect(TEST_ADDRESS_PAIRS.some((p) => local.startsWith(p.prefix) && p.domain === "example.edu"), local).toBe(true);
    for (const m of src.matchAll(/`([^`]*)@example\.edu`/g)) expect(m[1]!.startsWith("${local}") || m[1]!.startsWith("ipd-"), m[1]).toBe(true);
  });

  it("removes each actor, the cohorts the instructors own, their members, requests and pending codes, and leaves the look-alikes", async () => {
    const actors = ACTORS.map(actor);
    await insertUsers([...actors, ...KEEP]);
    const id = (n: string) => `pt-${n}`;
    await pool.query("insert into cohorts (instructor_id, name, link_code) values ($1, 'E2E class', 'pt-lc-1'), ($2, 'Idle class', 'pt-lc-2')", [id("ipd-teach"), id("ipd-exp")]);
    await pool.query("insert into cohort_members (cohort_id, user_id, email, joined_at) select c.id, $1, 'a@example.edu', now() from cohorts c where c.link_code = 'pt-lc-1'", [id("ipd-s1")]);
    await pool.query("insert into cohort_members (cohort_id, email, invite_sent_at) select c.id, 'b@example.edu', now() from cohorts c where c.link_code = 'pt-lc-1'");
    await pool.query("insert into instructor_requests (user_id, faculty_url, check_result) values ($1, 'https://faculty.example.edu/a', 'pass')", [id("ipd-signup")]);
    await pool.query("insert into email_codes (purpose, email, user_id, payload, code_hash, browser_hash, code_ends_at) values ('instructor_request', 'n@example.edu', $1, '{}', 'x', 'y', now())", [id("ipd-nf")]);
    expect((await pool.query("select count(*)::int as n from cohorts where link_code like 'pt-lc-%'")).rows[0].n).toBe(2); // non-vacuous

    const counted = (await countTestUsers()).userIds;
    for (const a of actors) expect(counted, a.email).toContain(a.id);
    for (const k of KEEP) expect(counted, k.email).not.toContain(k.id);

    const result = await purgeTestUsers(db, { onlyIds: [...actors, ...KEEP].map((u) => u.id) });
    expect(result.userCount).toBe(actors.length);
    const left = (await db.select({ id: usersTable.id }).from(usersTable).where(like(usersTable.id, "pt-%"))).map((r) => r.id).sort();
    expect(left).toEqual(KEEP.map((k) => k.id).sort());
    expect((await pool.query("select count(*)::int as n from cohorts where link_code like 'pt-lc-%'")).rows[0].n).toBe(0);
    expect((await pool.query("select count(*)::int as n from cohort_members where email in ('a@example.edu','b@example.edu')")).rows[0].n).toBe(0);
    expect((await pool.query("select count(*)::int as n from instructor_requests where user_id = $1", [id("ipd-signup")])).rows[0].n).toBe(0);
    expect((await pool.query("select count(*)::int as n from email_codes where email = 'n@example.edu'")).rows[0].n).toBe(0);
  });
});
```
Run it BEFORE the predicate change (the first case passes only once the pair exists; the second fails: `ipd-*` actors are not counted) and again after (PASS). Falsify once: change the pair's domain to `example.com`; the first case must fail.

- [ ] **Step 6: Studio: failing tests**

`InstructorPanel.test.tsx` (mocks the generated hooks):
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const createMutate = vi.fn();
let list: { data?: { items: unknown[] }; isLoading?: boolean; isError?: boolean };
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }), keepPreviousData: undefined }));
vi.mock("@workspace/api-client-react", () => ({
  useListCohorts: () => ({ refetch: vi.fn(), ...list }),
  useCreateCohort: () => ({ mutate: createMutate, isPending: false, reset: vi.fn() }),
  useUpdateCohort: () => ({ mutate: vi.fn(), isPending: false, reset: vi.fn() }),
  useDeleteCohort: () => ({ mutate: vi.fn(), isPending: false, reset: vi.fn() }),
  getListCohortsQueryKey: () => ["cohorts"],
}));
import { InstructorPanel } from "@/pages/instructor/InstructorPanel";
const c = (o: object) => ({ id: 1, name: "Logistics 101", term: "Spring 2027", studentDomain: "example.edu", joinedCount: 3, createdAt: "2027-01-02T00:00:00.000Z", ...o });
beforeEach(() => { vi.clearAllMocks(); window.history.replaceState(null, "", "/instructor"); list = { data: { items: [c({}), c({ id: 2, name: "Supply Chains" })] } }; });

describe("InstructorPanel", () => {
  it("shows the first cohort and a switcher listing every cohort", () => {
    render(<InstructorPanel />);
    expect(screen.getByTestId("cohort-title")).toHaveTextContent("Logistics 101");
    const sw = screen.getByTestId("cohort-switcher");
    expect(within(sw).getAllByRole("option").map((o) => o.textContent)).toEqual(["Logistics 101", "Supply Chains"]);
  });
  it("switching cohort changes the header", async () => {
    render(<InstructorPanel />);
    await userEvent.selectOptions(screen.getByTestId("cohort-switcher"), "2");
    expect(screen.getByTestId("cohort-title")).toHaveTextContent("Supply Chains");
  });
  it("?cohort= picks the starting cohort (the expiry email links here)", () => {
    window.history.replaceState(null, "", "/instructor?cohort=2");
    render(<InstructorPanel />);
    expect(screen.getByTestId("cohort-title")).toHaveTextContent("Supply Chains");
  });
  it("with no cohorts it asks for the first one, and the dialog posts name, term and domain", async () => {
    list = { data: { items: [] } };
    createMutate.mockImplementation((_b, { onSuccess }) => onSuccess(c({ id: 9, name: "New" })));
    render(<InstructorPanel />);
    expect(screen.getByTestId("empty-cohorts")).toHaveTextContent(/create your first cohort/i);
    await userEvent.click(screen.getByTestId("button-new-cohort"));
    await userEvent.type(screen.getByTestId("input-cohort-name"), "New");
    await userEvent.type(screen.getByTestId("input-cohort-term"), "Fall 2027");
    await userEvent.type(screen.getByTestId("input-cohort-domain"), "example.edu");
    await userEvent.click(screen.getByTestId("button-create-cohort"));
    expect(createMutate).toHaveBeenCalledWith({ data: { name: "New", term: "Fall 2027", studentDomain: "example.edu" } }, expect.anything());
  });
  it("Create is disabled with a blank name", async () => {
    list = { data: { items: [] } };
    render(<InstructorPanel />);
    await userEvent.click(screen.getByTestId("button-new-cohort"));
    expect(screen.getByTestId("button-create-cohort")).toBeDisabled();
  });
  it("shows a retry when the list fails", () => {
    list = { isError: true };
    render(<InstructorPanel />);
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
  });
});
```
`CohortSettingsDialog.test.tsx` (props `{ cohort, open, onOpenChange, onDeleted }`; testids `input-settings-name`, `input-settings-term`, `input-settings-domain`, `button-save-cohort`, `input-confirm-cohort-name`, `button-confirm-delete-cohort`, `alert-cohort-error`):
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const updateMutate = vi.fn(); const deleteMutate = vi.fn(); const invalidate = vi.fn();
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: invalidate }) }));
vi.mock("@workspace/api-client-react", () => ({
  useUpdateCohort: () => ({ mutate: updateMutate, isPending: false, reset: vi.fn() }),
  useDeleteCohort: () => ({ mutate: deleteMutate, isPending: false, reset: vi.fn() }),
  getListCohortsQueryKey: () => ["cohorts"],
}));
import { CohortSettingsDialog } from "@/pages/instructor/CohortSettingsDialog";

const cohort = { id: 1, name: "Logistics 101", term: "Spring 2027", studentDomain: "example.edu", joinedCount: 3, createdAt: "2027-01-02T00:00:00.000Z" };
const onOpenChange = vi.fn(); const onDeleted = vi.fn();
const open = () => render(<CohortSettingsDialog cohort={cohort as never} open onOpenChange={onOpenChange} onDeleted={onDeleted} />);
beforeEach(() => vi.clearAllMocks());

describe("CohortSettingsDialog: edit", () => {
  it("prefills name, term and domain, and Save is disabled until something changes", async () => {
    open();
    expect(screen.getByTestId("input-settings-name")).toHaveValue("Logistics 101");
    expect(screen.getByTestId("input-settings-term")).toHaveValue("Spring 2027");
    expect(screen.getByTestId("input-settings-domain")).toHaveValue("example.edu");
    expect(screen.getByTestId("button-save-cohort")).toBeDisabled();
  });
  it("saving sends ONLY the changed fields", async () => {
    open();
    await userEvent.clear(screen.getByTestId("input-settings-name"));
    await userEvent.type(screen.getByTestId("input-settings-name"), "Renamed");
    await userEvent.click(screen.getByTestId("button-save-cohort"));
    expect(updateMutate).toHaveBeenCalledTimes(1);
    expect(updateMutate).toHaveBeenCalledWith({ id: 1, data: { name: "Renamed" } }, expect.anything());
  });
  it("clearing the term sends term: null (not an empty string)", async () => {
    open();
    await userEvent.clear(screen.getByTestId("input-settings-term"));
    await userEvent.click(screen.getByTestId("button-save-cohort"));
    expect(updateMutate).toHaveBeenCalledWith({ id: 1, data: { term: null } }, expect.anything());
  });
  it("a server sentence (422) shows in alert-cohort-error, never a raw HTTP message", async () => {
    updateMutate.mockImplementation((_v, { onError }) => onError(Object.assign(new Error("HTTP 422 Unprocessable Entity"), { status: 422, data: { error: "The student email domain looks like example.edu." } })));
    open();
    await userEvent.clear(screen.getByTestId("input-settings-domain"));
    await userEvent.type(screen.getByTestId("input-settings-domain"), "not a domain");
    await userEvent.click(screen.getByTestId("button-save-cohort"));
    const alert = screen.getByTestId("alert-cohort-error");
    expect(alert).toHaveTextContent("The student email domain looks like example.edu.");
    expect(alert.textContent).not.toMatch(/HTTP/);
  });
});

describe("CohortSettingsDialog: delete needs the exact name", () => {
  it("the delete button is disabled until the typed text equals the name after trimming (case-sensitive)", async () => {
    open();
    const del = screen.getByTestId("button-confirm-delete-cohort");
    expect(del).toBeDisabled();
    await userEvent.type(screen.getByTestId("input-confirm-cohort-name"), "logistics 101");
    expect(del).toBeDisabled();
    await userEvent.clear(screen.getByTestId("input-confirm-cohort-name"));
    await userEvent.type(screen.getByTestId("input-confirm-cohort-name"), "  Logistics 101 ");
    expect(del).toBeEnabled();
  });
  it("sends the trimmed name, then closes and tells the panel", async () => {
    deleteMutate.mockImplementation((_v, { onSuccess }) => onSuccess());
    open();
    await userEvent.type(screen.getByTestId("input-confirm-cohort-name"), "  Logistics 101 ");
    await userEvent.click(screen.getByTestId("button-confirm-delete-cohort"));
    expect(deleteMutate).toHaveBeenCalledWith({ id: 1, data: { confirmName: "Logistics 101" } }, expect.anything());
    expect(onDeleted).toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(invalidate).toHaveBeenCalled();
  });
  it("a failed delete keeps the dialog open and shows the sentence", async () => {
    deleteMutate.mockImplementation((_v, { onError }) => onError(Object.assign(new Error("x"), { status: 500, data: { error: "Could not delete the cohort." } })));
    open();
    await userEvent.type(screen.getByTestId("input-confirm-cohort-name"), "Logistics 101");
    await userEvent.click(screen.getByTestId("button-confirm-delete-cohort"));
    expect(screen.getByTestId("alert-cohort-error")).toHaveTextContent("Could not delete the cohort.");
    expect(onDeleted).not.toHaveBeenCalled();
  });
});
```
`App.test.tsx` additions (the file's `renderAt` user type becomes `{ email: string; id?: string; role?: string; labsOff?: string[] }`; add the stub next to the others: `vi.mock("@/pages/instructor/InstructorPanel", () => ({ InstructorPanel: () => <div>InstructorPanelPage</div> }));` and `vi.mock("@/pages/admin/AdminDashboard", ...)` only if the file does not already stub it):
```tsx
describe("Gate routing: /instructor (IPD1.9)", () => {
  it("renders the panel for an instructor, inside AppShell", () => {
    renderAt("/instructor", { email: "teacher@example.edu", role: "instructor" });
    expect(screen.getByText("InstructorPanelPage")).toBeInTheDocument();
    expect(screen.getByTestId("app-shell")).toBeInTheDocument();
  });
  it.each(["student", "admin"])("a %s gets NotFound, never the panel (admins do not get it)", (role) => {
    renderAt("/instructor", { email: "x@example.edu", role });
    expect(screen.queryByText("InstructorPanelPage")).not.toBeInTheDocument();
    expect(screen.getByText("fallback-wordmark")).toBeInTheDocument();           // NotFound renders under the small wordmark, as in the existing unknown-path case
  });
  it("a signed-out visitor is redirected to /login", () => {
    const { history } = renderAt("/instructor", null);
    expect(screen.getByText("SignInPage:login")).toBeInTheDocument();
    expect(screen.queryByText("InstructorPanelPage")).not.toBeInTheDocument();
    expect(history.at(-1)).toBe("/login");
  });
});
```
(The `AppShell` stub in `App.test.tsx` also records the props the Gate passes, so one more case pins the wiring: extend the stub to render `data-instructor={String(isInstructor)}` and `data-student={String(isStudent)}`, and assert `renderAt("/", { role: "instructor" })` gives `data-instructor="true"` and `renderAt("/", { role: "student" })` gives `data-student="true"`.)
`AppShell.test.tsx` additions (change the file's wouter mock to `vi.mock("wouter", () => ({ useLocation: () => ["/", mockNavigate], useRoute: (p: string) => [p === routeOn], Link: ({ children, href, ...rest }: { children: React.ReactNode; href?: string } & Record<string, unknown>) => <a href={href} {...rest}>{children}</a> }));` with `let routeOn = "";` reset to `""` in the existing `beforeEach`; the current mock exports no `Link`, which only worked because nothing rendered one):
```tsx
describe("AppShell: the Instructor panel link (IPD1.9)", () => {
  it.each([["default header", {}], ["hero header", { hero: true, heroTitle: "Network Design Labs" }]] as const)("an instructor sees link-instructor pointing at /instructor in the %s", (_n, extra) => {
    renderShell(<AppShell userEmail="t@example.edu" isInstructor {...extra}><div>c</div></AppShell>);
    expect(screen.getByTestId("link-instructor")).toHaveAttribute("href", "/instructor");
    expect(screen.getByTestId("link-instructor")).toHaveTextContent("Instructor panel");
  });
  it("a student (or anyone without isInstructor) sees no link", () => {
    renderShell(<AppShell userEmail="s@example.edu" isStudent><div>c</div></AppShell>);
    expect(screen.queryByTestId("link-instructor")).not.toBeInTheDocument();
    expect(screen.queryByTestId("link-back-to-labs-instructor")).not.toBeInTheDocument();
  });
  it("on /instructor the link becomes Back to Labs, pointing home", () => {
    routeOn = "/instructor";
    renderShell(<AppShell userEmail="t@example.edu" isInstructor><div>c</div></AppShell>);
    expect(screen.queryByTestId("link-instructor")).not.toBeInTheDocument();
    const back = screen.getByTestId("link-back-to-labs-instructor");
    expect(back).toHaveAttribute("href", "/");
    expect(back).toHaveTextContent("Back to Labs");
  });
  it("an admin sees the Admin link and not the instructor link (the two roles are exclusive)", () => {
    renderShell(<AppShell userEmail="a@example.edu" isAdmin><div>c</div></AppShell>);
    expect(screen.getByTestId("link-admin")).toBeInTheDocument();
    expect(screen.queryByTestId("link-instructor")).not.toBeInTheDocument();
  });
});
```
`DeleteAccountDialog.test.tsx` addition (the file's wouter mock gains `Link`: `vi.mock("wouter", () => ({ useLocation: () => ["/", mockNavigate], Link: ({ children, href, ...rest }: { children: React.ReactNode; href?: string } & Record<string, unknown>) => <a href={href} {...rest}>{children}</a> }));`):
```tsx
  it("has_cohorts shows the server's sentence and a link to the Instructor panel that also closes the dialog", async () => {
    state = { isPending: false, isError: true, error: Object.assign(new Error("HTTP 409 Conflict"), { status: 409, data: { error: "Delete your cohorts first.", code: "has_cohorts" } }) };
    const onOpenChange = vi.fn();
    render(<DeleteAccountDialog open onOpenChange={onOpenChange} />);
    expect(screen.getByTestId("alert-delete-error")).toHaveTextContent("Delete your cohorts first.");
    const link = screen.getByTestId("link-delete-cohorts-first");
    expect(link).toHaveAttribute("href", "/instructor");
    await userEvent.click(link);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
  it("any other 409 shows no cohort link", () => {
    state = { isPending: false, isError: true, error: Object.assign(new Error("x"), { status: 409, data: { error: "A solve is still queued or running for your account. Wait for it to finish, then try again." } }) };
    render(<DeleteAccountDialog open onOpenChange={() => {}} />);
    expect(screen.queryByTestId("link-delete-cohorts-first")).not.toBeInTheDocument();
  });
```
Components stay behaviour-specified (props, testids and copy above); these tests pin that behaviour in full. Run all: FAIL.

- [ ] **Step 7: Studio implementation**

`App.tsx`: `authedOnly(children, heroTitle?, hero?)` passes `isInstructor={user.role === "instructor"}` and `isStudent={user.role === "student"}` to `AppShell`; add `<Route path="/instructor">{authedOnly(user?.role === "instructor" ? <InstructorPanel /> : <NotFound />)}</Route>` after the `/admin` route (`NotFound` for a student, exactly as `/admin`; a signed-out visitor is redirected by `authedOnly`). `AppShell`: new props `isInstructor?: boolean` and `isStudent?: boolean` (the latter already added in IPD1.8); in BOTH header variants render `{isInstructor && (onInstructor ? <Link href="/" data-testid="link-back-to-labs-instructor" ...>Back to Labs</Link> : <Link href="/instructor" data-testid="link-instructor" ...>Instructor panel</Link>)}` using the same `whiteBtn` / `btn-band` classes as the Admin link; `const [onInstructor] = useRoute("/instructor");`. `DeleteAccountDialog`: read `const code = (deleteAccount.error as { data?: { code?: string } } | null)?.data?.code;` and when `code === "has_cohorts"` render, inside the existing `Alert`, `<Link href="/instructor" data-testid="link-delete-cohorts-first" onClick={() => onOpenChange(false)}>Open the Instructor panel</Link>` after the sentence. `pages/instructor/InstructorPanel.tsx`:
```tsx
import { useState } from "react";
import { Settings } from "lucide-react";
import { useListCohorts, type Cohort } from "@workspace/api-client-react";
import { NewCohortDialog } from "./NewCohortDialog";
import { CohortSettingsDialog } from "./CohortSettingsDialog";

// Tabs are appended by later tasks (Students, Models) as their content lands; each entry is [key, label, component].
const TABS: Array<[string, string, (p: { cohort: Cohort }) => JSX.Element]> = [
  ["thisWeek", "This week", ({ cohort }) => <ThisWeek cohort={cohort} />],
];

function ThisWeek({ cohort }: { cohort: Cohort }) {
  return (
    <section aria-label="This week" className="grid gap-3">
      <p data-testid="text-joined-count" className="text-sm">{cohort.joinedCount} {cohort.joinedCount === 1 ? "student has" : "students have"} joined.</p>
    </section>
  );
}

export function InstructorPanel() {
  const list = useListCohorts();
  const [picked, setPicked] = useState<number | null>(() => {
    const raw = new URLSearchParams(window.location.search).get("cohort");
    return raw && /^\d+$/.test(raw) ? Number(raw) : null;
  });
  const [tab, setTab] = useState(TABS[0]![0]);
  const [newOpen, setNewOpen] = useState(false);
  const [gearOpen, setGearOpen] = useState(false);

  if (list.isError) return <div className="py-10 text-center text-sm">Couldn't load your cohorts. <button type="button" className="underline" onClick={() => void list.refetch()}>Retry</button></div>;
  if (!list.data) return <div className="py-10 text-center text-sm text-muted-foreground">Loading…</div>;
  const items = list.data.items;
  const cohort = items.find((c) => c.id === picked) ?? items[0];
  const Active = TABS.find(([k]) => k === tab)![2];

  return (
    <div data-testid="instructor-panel" className="px-7 pb-10 pt-4">
      <div className="flex flex-wrap items-center gap-2.5 border-b border-border pb-3">
        <h1 className="mr-2 text-base font-semibold">Instructor panel</h1>
        {cohort && (
          <label className="text-[13px]">Cohort{" "}
            <select data-testid="cohort-switcher" value={cohort.id} onChange={(e) => setPicked(Number(e.target.value))} className="rounded-md py-1">
              {items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        <button type="button" data-testid="button-new-cohort" className="rounded-md border border-input px-3 py-1 text-[13px]" onClick={() => setNewOpen(true)}>New cohort</button>
        {cohort && <button type="button" data-testid="button-cohort-settings" aria-label="Cohort settings" className="grid size-8 place-items-center rounded-md border border-input" onClick={() => setGearOpen(true)}><Settings className="size-4" aria-hidden="true" /></button>}
      </div>
      {!cohort ? (
        <p data-testid="empty-cohorts" className="py-10 text-center text-sm">You have no cohorts yet. Create your first cohort to get a class link.</p>
      ) : (
        <>
          <div className="mt-4"><h2 data-testid="cohort-title" className="text-lg font-semibold">{cohort.name}</h2>{cohort.term && <p className="text-[13px] text-muted-foreground">{cohort.term}</p>}</div>
          <div role="tablist" aria-label="Cohort sections" className="mb-3.5 mt-4 flex gap-0.5 border-b border-border">
            {TABS.map(([k, label]) => <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-3.5 py-2 text-sm ${tab === k ? "border-primary font-semibold" : "border-transparent text-muted-foreground"}`}>{label}</button>)}
          </div>
          <div role="tabpanel"><Active cohort={cohort} /></div>
          <CohortSettingsDialog cohort={cohort} open={gearOpen} onOpenChange={setGearOpen} onDeleted={() => setPicked(null)} />
        </>
      )}
      <NewCohortDialog open={newOpen} onOpenChange={setNewOpen} onCreated={(c) => setPicked(c.id)} />
    </div>
  );
}
```
`NewCohortDialog.tsx` (Dialog, three inputs with the testids used in the test, `useCreateCohort`, on success invalidate `getListCohortsQueryKey()`, call `onCreated(created)`, close; error through `describeWriteError` into `alert-cohort-error`; Create disabled with a blank name) and `CohortSettingsDialog.tsx` (Dialog with name, term and domain inputs prefilled (`input-settings-name`, `input-settings-term`, `input-settings-domain`), `button-save-cohort` disabled until a field differs, Save sending only changed fields through `useUpdateCohort` (a cleared term or domain is `null`); a "Delete this cohort" section: an input `input-confirm-cohort-name`, button `button-confirm-delete-cohort` disabled until `typed.trim() === cohort.name`, `useDeleteCohort` with `{ id, data: { confirmName: typed.trim() } }`, then `onDeleted()`; the same `alert-cohort-error`). Follow `DeleteAccountDialog.tsx` for the Dialog markup.

- [ ] **Step 8: Run, sweep, gate, changelog, commit**

Run the new studio tests (about 12) and the four edited suites; `pnpm --filter studio test`. Sweep: `rg -n "isAdmin=|AppShell" artifacts/studio/src artifacts/studio/e2e` for every AppShell call and mock. `DATABASE_URL=... pnpm gate`. Changelog `### IPD1.9: instructor gate, cohorts and panel shell` (spec deviation: one `/instructor` route with local tab state instead of `/instructor/:rest*`). Commit `[IPD1.9] add the instructor gate, cohorts and the panel shell`.

**Definition of Done:** gate 404s proven for five caller kinds; ownership proven by source scan AND a walk of the real router stack, falsified once; `touched_at` proven for write and read; X1 proven in the service, the route and a concurrency loop; Orval regenerated with the spec; panel and dialog tests green; `pnpm gate` green; changelog appended.

## Task IPD1.10: Class link, join, invites, roster and the privacy notice

**Role:** backend-engineer (services, instructor and public routes, OpenAPI); frontend-engineer edits the panel, the join and invite pages and sign-up in the same worktree; ONE commit. **Overkill check:** no; PRD IP-1.5 to IP-1.7 name the link, the invite and the roster as one onboarding flow, and they share `cohort_members` and one join transaction. A link alone cannot add a named student; invites alone cannot serve a 200-student lecture.

**Files:**
- Create: `artifacts/api-server/src/services/cohortJoin.ts`, `artifacts/api-server/src/lib/cohortEmail.ts`, `artifacts/api-server/src/routes/cohortJoin.ts`
- Modify: `artifacts/api-server/src/routes/instructor.ts` (link, roster and invite handlers), `artifacts/api-server/src/services/cohorts.ts` (`cohortJson` gains the link), `artifacts/api-server/src/routes/auth.ts` (register accepts `joinLinkCode`), `artifacts/api-server/src/services/emailCodes.ts` (`completeSignup` joins), `artifacts/api-server/src/routes/emailCodes.ts` (invite sign-up), `artifacts/api-server/src/routes/index.ts` (mount `cohortJoinRouter` after `emailCodesRouter`)
- Modify: `lib/api-spec/openapi.yaml` + Orval regen
- Create (studio): `pages/auth/{JoinPage,InvitePage}.tsx`, `components/PrivacyNoticeNote.tsx`, `pages/instructor/{PrepareForClass,StudentsTab}.tsx`
- Modify (studio): `App.tsx` (routes `/join/:code`, `/invite`), `pages/auth/SignIn.tsx` (`?next=`, `?join=`), `pages/instructor/InstructorPanel.tsx` (tabs)
- Test: `artifacts/api-server/src/__tests__/{cohortJoin,cohortInvites,cohortMemberStatus}.test.ts`; studio `JoinPage.test.tsx`, `InvitePage.test.tsx`, `StudentsTab.test.tsx`, `PrepareForClass.test.tsx`, `PrivacyNoticeNote.test.tsx`, additions to `SignIn.test.tsx`, `App.test.tsx`

**Interfaces:**
- Produces (`services/cohortJoin.ts`): `memberStatus(row: {leftAt; joinedAt; inviteEndsAt; inviteSentAt}, now?): "left" | "joined" | "link_ended" | "invited" | "not_sent"`; `joinByLink(userId: string, email: string, code: string): Promise<"joined" | "needs_invite" | "domain" | "not_found" | "not_student">`; `joinByInvite(userId, email, token): Promise<"joined" | "wrong_email" | "not_found">`; `previewInvite(token): Promise<{ email; cohortName; instructorName } | null>`; `linkInfo(code): Promise<{ cohortName; instructorName; domainRequired: boolean } | null>`; `addInvites(cohort, emails: string[], instructorId): Promise<AddInvitesResult>`; `sendInvite(cohort, memberId, instructorId): Promise<"sent" | "limited" | "not_found" | "failed">`; `inviteLimiter`.
- Produces (`lib/cohortEmail.ts`): `inviteEmailSubject(cohortName: string): string` (`You are invited to <name> on Network Design Labs`), `inviteEmailHtml(p: { instructorName; cohortName; token }): string` (link `${APP_BASE_URL}/invite#token=<token>`; every interpolated name is HTML-escaped).
- Produces (routes): instructor: `PATCH /cohorts/:id/link`, `POST /cohorts/:id/link/replace`, `GET /cohorts/:id/members`, `POST /cohorts/:id/invites`, `POST /cohorts/:id/members/:memberId/send|cancel|remove`; public/auth: `GET /join/:code/info`, `POST /join/:code`, `POST /invite/preview`, `POST /invite/accept`, `POST /auth/register/invite`.
- `Cohort` schema gains `linkUrl: string`, `linkOn: boolean`.

**Findings (hard rule 8):** (1) `POST /auth/register` with `inviteToken` becomes `POST /auth/register/invite` (one operation, one success status). (2) The spec says the roster carries "the names the instructor typed in"; `cohort_members` (spec §2.1) has no name column and the invite flow takes addresses only, so the roster shows email, derived status and dates. (3) Signed-out invite acceptance keeps the token in `sessionStorage` across a login detour, because the fragment does not survive a navigation.

- [ ] **Step 1: Failing unit test for the derived status**

Create `__tests__/cohortMemberStatus.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { memberStatus } from "../services/cohortJoin.js";

const now = new Date("2027-02-01T12:00:00Z");
const d = (s: string) => new Date(s);
describe("memberStatus (spec §2.1: derived, never stored)", () => {
  it.each([
    [{ leftAt: d("2027-01-30T00:00:00Z"), joinedAt: d("2027-01-10T00:00:00Z"), inviteEndsAt: null, inviteSentAt: null }, "left"],
    [{ leftAt: null, joinedAt: d("2027-01-10T00:00:00Z"), inviteEndsAt: d("2027-01-01T00:00:00Z"), inviteSentAt: d("2026-12-20T00:00:00Z") }, "joined"],
    [{ leftAt: null, joinedAt: null, inviteEndsAt: d("2027-01-31T00:00:00Z"), inviteSentAt: d("2027-01-17T00:00:00Z") }, "link_ended"],
    [{ leftAt: null, joinedAt: null, inviteEndsAt: d("2027-02-10T00:00:00Z"), inviteSentAt: d("2027-01-27T00:00:00Z") }, "invited"],
    [{ leftAt: null, joinedAt: null, inviteEndsAt: null, inviteSentAt: null }, "not_sent"],
  ])("%j is %s", (row, want) => expect(memberStatus(row, now)).toBe(want));
  it("left beats joined, and joined beats an ended link", () => {
    expect(memberStatus({ leftAt: d("2027-01-01T00:00:00Z"), joinedAt: d("2026-12-01T00:00:00Z"), inviteEndsAt: null, inviteSentAt: null }, now)).toBe("left");
  });
});
```
Run: FAIL (module missing).

- [ ] **Step 2: Failing real-Postgres tests for join and invites**

Create `artifacts/api-server/src/__tests__/fixtures/cohortFixtures.ts` (shared by both files; every row is created through the real routes or tables and deleted by exact id):
```ts
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool, usersTable } from "@workspace/db";
import app from "../../app.js";
import { registerAccount } from "./registerAccount.js";

export type Acct = { id: string; email: string; cookie: string };
export const created: string[] = [];
export async function acct(role: "student" | "instructor" | "admin" = "student", local = "ipd110", domain = "example.edu", names?: [string, string]): Promise<Acct> {
  const email = `${local}-${Date.now()}-${Math.random().toString(36).slice(2)}@${domain}`;
  const res = await registerAccount({ email, password: "correct horse battery", acceptTerms: true });
  if (res.status !== 201) throw new Error(`register failed: ${res.status}`);
  created.push(res.body.user.id);
  const patch: Record<string, unknown> = { ...(role !== "student" && { role }), ...(names && { firstName: names[0], lastName: names[1] }) };
  if (Object.keys(patch).length) await db.update(usersTable).set(patch).where(eq(usersTable.id, res.body.user.id));
  return { id: res.body.user.id, email, cookie: (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("nos_session="))!.split(";")[0]! };
}
export async function cohortFor(instr: Acct, body: object = { name: "Logistics 101" }) {
  const res = await request(app).post("/api/instructor/cohorts").set("Cookie", instr.cookie).send(body);
  if (res.status !== 201) throw new Error(`cohort create failed: ${res.status}`);
  const code = String(res.body.linkUrl).split("/join/")[1]!;
  return { id: res.body.id as number, code, linkUrl: res.body.linkUrl as string };
}
export const open = async (userId: string) => (await pool.query("select cohort_id from cohort_members where user_id = $1 and joined_at is not null and left_at is null", [userId])).rows as { cohort_id: number }[];
export async function cleanup() {
  if (!created.length) return;
  await pool.query("delete from cohorts where instructor_id = any($1)", [created]);
  await db.delete(usersTable).where(inArray(usersTable.id, created));
}
```
Create `__tests__/cohortJoin.test.ts`:
```ts
import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, pool, cohortsTable, cohortMembersTable, emailCodesTable, usersTable } from "@workspace/db";
const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("../lib/email.js", () => ({ sendEmail }));
import app from "../app.js";
import { acct, cohortFor, open, cleanup, created } from "./fixtures/cohortFixtures.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { resetCodeLimitersForTests } from "../services/emailCodes.js";

beforeEach(() => { sendEmail.mockReset(); sendEmail.mockResolvedValue(undefined); resetLoginRateLimiterForTests(); resetCodeLimitersForTests(); });
afterAll(cleanup);
const join = (code: string, cookie?: string) => { const r = request(app).post(`/api/join/${code}`); return cookie ? r.set("Cookie", cookie).send() : r.send(); };

describe("GET /join/:code/info is public and reveals only the class and the instructor's name", () => {
  it("answers the cohort name, the instructor's name (or a fallback) and whether a domain is required", async () => {
    const named = await acct("instructor", "ipd110i", "example.edu", ["Ada", "Example"]);
    const plain = await acct("instructor");
    const a = await cohortFor(named, { name: "Class A", studentDomain: "example.edu" });
    const b = await cohortFor(plain, { name: "Class B" });
    expect((await request(app).get(`/api/join/${a.code}/info`)).body).toEqual({ cohortName: "Class A", instructorName: "Ada Example", domainRequired: true });
    expect((await request(app).get(`/api/join/${b.code}/info`)).body).toEqual({ cohortName: "Class B", instructorName: "Your instructor", domainRequired: false });
  });
  it("404 for an unknown code and for a link that is off; replace invalidates the old code", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    expect((await request(app).get("/api/join/no-such-code/info")).status).toBe(404);
    await request(app).patch(`/api/instructor/cohorts/${c.id}/link`).set("Cookie", i.cookie).send({ on: false }).expect(200);
    expect((await request(app).get(`/api/join/${c.code}/info`)).status).toBe(404);
    await request(app).patch(`/api/instructor/cohorts/${c.id}/link`).set("Cookie", i.cookie).send({ on: true }).expect(200);
    expect((await request(app).get(`/api/join/${c.code}/info`)).status).toBe(200);
    const replaced = await request(app).post(`/api/instructor/cohorts/${c.id}/link/replace`).set("Cookie", i.cookie).send();
    expect(replaced.status).toBe(200);
    expect(replaced.body.linkUrl).not.toBe(c.linkUrl);
    expect((await request(app).get(`/api/join/${c.code}/info`)).status).toBe(404);
  });
});

describe("POST /join/:code (spec §4.2)", () => {
  it("needs a session", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    expect((await join(c.code)).status).toBe(401);
  });
  it("a student with no domain rule joins: one open row with joined_at and user_id", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct("student", "ipd110s", "elsewhere.org");
    const res = await join(c.code, s.cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ cohort: { id: c.id, name: "Logistics 101" } });
    expect(await open(s.id)).toEqual([{ cohort_id: c.id }]);
  });
  it("the domain rule: the domain and its subdomains pass; look-alikes are 403 domain and write nothing", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i, { name: "Dom", studentDomain: "example.edu" });
    const ok = await acct("student", "a", "example.edu"); const sub = await acct("student", "b", "student.example.edu");
    const bad1 = await acct("student", "c", "notexample.edu"); const bad2 = await acct("student", "d", "example.edu.evil.com");
    for (const s of [ok, sub]) expect((await join(c.code, s.cookie)).status).toBe(200);
    for (const s of [bad1, bad2]) { const r = await join(c.code, s.cookie); expect(r.status).toBe(403); expect(r.body).toEqual({ error: "domain" }); expect(await open(s.id)).toEqual([]); }
  });
  it("instructors and admins cannot join: 403 not_student", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    for (const who of [await acct("instructor"), await acct("admin")]) { const r = await join(c.code, who.cookie); expect(r.status).toBe(403); expect(r.body).toEqual({ error: "not_student" }); }
  });
  it("a student who was removed cannot rejoin by the link (409 needs_invite) and no row is written", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct();
    await join(c.code, s.cookie).expect(200);
    const [m] = await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.userId, s.id));
    await request(app).post(`/api/instructor/cohorts/${c.id}/members/${m!.id}/remove`).set("Cookie", i.cookie).send().expect(200);
    const again = await join(c.code, s.cookie);
    expect(again.status).toBe(409);
    expect(again.body).toEqual({ error: "needs_invite" });
    expect((await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.userId, s.id))).length).toBe(1);
  });
  it("one open class per student: joining B closes the open row in A", async () => {
    const i = await acct("instructor"); const a = await cohortFor(i, { name: "A" }); const b = await cohortFor(i, { name: "B" }); const s = await acct();
    await join(a.code, s.cookie).expect(200); await join(b.code, s.cookie).expect(200);
    expect(await open(s.id)).toEqual([{ cohort_id: b.id }]);
    const [closed] = (await pool.query("select left_at from cohort_members where cohort_id = $1 and user_id = $2", [a.id, s.id])).rows;
    expect(closed.left_at).not.toBeNull();
  });
  it("concurrent joins to two cohorts leave exactly ONE open row, and neither request is a 500", async () => {
    const i = await acct("instructor"); const a = await cohortFor(i, { name: "A" }); const b = await cohortFor(i, { name: "B" });
    for (let n = 0; n < 10; n++) {
      const s = await acct();
      const res = await Promise.all([join(a.code, s.cookie), join(b.code, s.cookie)]);
      for (const r of res) expect(r.status, `iteration ${n}`).toBeLessThan(500);
      expect((await open(s.id)).length, `iteration ${n}`).toBe(1);
    }
  });
});

describe("sign-up with a class link code (spec §3.1, §4.2)", () => {
  const PW = "correct horse battery";
  it("the domain rule is checked at REGISTER: an outside address is refused before any row or email", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i, { name: "Dom", studentDomain: "example.edu" });
    const email = `ipd110-out-${Date.now()}@elsewhere.org`;
    const res = await request(app).post("/api/auth/register").send({ email, password: PW, acceptTerms: true, joinLinkCode: c.code });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "domain" });
    expect(sendEmail).not.toHaveBeenCalled();
    expect((await db.select().from(emailCodesTable).where(eq(emailCodesTable.email, email))).length).toBe(0);
  });
  it("a good address registers, confirms and lands in the class; an unknown code is 404 at register", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i, { name: "Dom", studentDomain: "example.edu" });
    const email = `ipd110-in-${Date.now()}@example.edu`;
    const reg = await request(app).post("/api/auth/register").send({ email, password: PW, acceptTerms: true, joinLinkCode: c.code });
    expect(reg.status).toBe(202);
    const code = /\b(\d{6})\b/.exec(sendEmail.mock.calls.at(-1)![2] as string)![1]!;
    const cookie = (reg.headers["set-cookie"] as unknown as string[]).find((x) => x.startsWith("nos_code="))!.split(";")[0]!;
    const conf = await request(app).post("/api/auth/register/confirm").set("Cookie", cookie).send({ email, code });
    expect(conf.status).toBe(201);
    created.push(conf.body.user.id);
    expect(await open(conf.body.user.id)).toEqual([{ cohort_id: c.id }]);
    expect((await request(app).post("/api/auth/register").send({ email: `x-${Date.now()}@example.edu`, password: PW, acceptTerms: true, joinLinkCode: "nope" })).status).toBe(404);
  });

  // Register validated the code and the domain; confirm must validate them AGAIN, inside its transaction (spec §3.1 item 2).
  async function pendingJoin(cohort: { id: number; code: string }, tag: string) {
    const email = `ipd110-${tag}-${Date.now()}@example.edu`;
    const reg = await request(app).post("/api/auth/register").send({ email, password: PW, acceptTerms: true, joinLinkCode: cohort.code });
    expect(reg.status).toBe(202);
    const code = /\b(\d{6})\b/.exec(sendEmail.mock.calls.at(-1)![2] as string)![1]!;
    const cookie = (reg.headers["set-cookie"] as unknown as string[]).find((x) => x.startsWith("nos_code="))!.split(";")[0]!;
    return { email, code, cookie };
  }
  const confirmJoin = (p: { email: string; code: string; cookie: string }) => request(app).post("/api/auth/register/confirm").set("Cookie", p.cookie).send({ email: p.email, code: p.code });
  async function expectRolledBack(p: { email: string }, res: request.Response) {
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "join_unavailable" });
    expect(((res.headers["set-cookie"] as unknown as string[]) ?? []).some((c) => c.startsWith("nos_session="))).toBe(false);   // not signed in
    expect((await db.select().from(usersTable).where(eq(usersTable.email, p.email))).length).toBe(0);                          // NO user
    expect((await db.select().from(emailCodesTable).where(eq(emailCodesTable.email, p.email))).length).toBe(0);                // pending row deleted
  }
  it("the link turned OFF between register and confirm: 409 join_unavailable, no user, no session, pending row deleted", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const p = await pendingJoin(c, "off");
    await request(app).patch(`/api/instructor/cohorts/${c.id}/link`).set("Cookie", i.cookie).send({ on: false }).expect(200);
    await expectRolledBack(p, await confirmJoin(p));
  });
  it("the class domain CHANGED between register and confirm so the pending address is now outside: same rollback", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i, { name: "Dom", studentDomain: "example.edu" });
    const p = await pendingJoin(c, "dom");
    await request(app).patch(`/api/instructor/cohorts/${c.id}`).set("Cookie", i.cookie).send({ studentDomain: "other.edu" }).expect(200);
    await expectRolledBack(p, await confirmJoin(p));
  });
  it("the link REPLACED between register and confirm (the old code no longer exists): same rollback", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const p = await pendingJoin(c, "rep");
    await request(app).post(`/api/instructor/cohorts/${c.id}/link/replace`).set("Cookie", i.cookie).send().expect(200);
    await expectRolledBack(p, await confirmJoin(p));
  });
  it("the cohort DELETED between register and confirm: same rollback", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const p = await pendingJoin(c, "del");
    await request(app).delete(`/api/instructor/cohorts/${c.id}`).set("Cookie", i.cookie).send({ confirmName: "Logistics 101" }).expect(204);
    await expectRolledBack(p, await confirmJoin(p));
  });
  it("after the rollback the address is free: a fresh sign-up WITHOUT the class link succeeds", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const p = await pendingJoin(c, "free");
    await request(app).patch(`/api/instructor/cohorts/${c.id}/link`).set("Cookie", i.cookie).send({ on: false }).expect(200);
    await expectRolledBack(p, await confirmJoin(p));
    const again = await request(app).post("/api/auth/register").send({ email: p.email, password: PW, acceptTerms: true });
    expect(again.status).toBe(202);
  });
  it("control: the link still on and the domain unchanged joins (the rollback tests are not vacuous)", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i, { name: "Dom", studentDomain: "example.edu" });
    const p = await pendingJoin(c, "ok");
    const res = await confirmJoin(p);
    expect(res.status).toBe(201);
    created.push(res.body.user.id);
    expect(await open(res.body.user.id)).toEqual([{ cohort_id: c.id }]);
  });
});
```
Create `__tests__/cohortInvites.test.ts`:
```ts
import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, pool, cohortMembersTable } from "@workspace/db";
const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("../lib/email.js", () => ({ sendEmail }));
import app from "../app.js";
import { acct, cohortFor, open, cleanup, created } from "./fixtures/cohortFixtures.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { resetCodeLimitersForTests } from "../services/emailCodes.js";
import { inviteLimiter } from "../services/cohortJoin.js";

beforeEach(() => { sendEmail.mockReset(); sendEmail.mockResolvedValue(undefined); resetLoginRateLimiterForTests(); resetCodeLimitersForTests(); inviteLimiter.reset(); });
afterAll(cleanup);
const invite = (i: { cookie: string }, id: number, emails: string[]) => request(app).post(`/api/instructor/cohorts/${id}/invites`).set("Cookie", i.cookie).send({ emails });
const tokenOf = (call: unknown[]) => /\/invite#token=([A-Za-z0-9_-]{43})/.exec(call[2] as string)![1]!;
const stamp = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

describe("adding invites", () => {
  it("normalises, de-duplicates, reports invalid and already-in-class, creates one row and one email per new address", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct();
    await request(app).post(`/api/join/${c.code}`).set("Cookie", s.cookie).send().expect(200);
    const a = `ipd110-a-${stamp()}@example.edu`;
    const res = await invite(i, c.id, [`  ${a.toUpperCase()} `, a, "not-an-email", s.email]);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ added: 1, invalid: ["not-an-email"], alreadyInClass: 1, sent: 1, failed: 0, limited: false });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const [to, subject, html] = sendEmail.mock.calls[0]!;
    expect(to).toBe(a);
    expect(subject).toBe("You are invited to Logistics 101 on Network Design Labs");
    expect(html).toMatch(/\/invite#token=[A-Za-z0-9_-]{43}"/);
    expect(html).not.toContain("?token");
    expect(subject).not.toContain(tokenOf(sendEmail.mock.calls[0]!));
  });
  it("stores only the SHA-256 of the token, and the roster never carries a token or a hash", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const e = `ipd110-h-${stamp()}@example.edu`;
    await invite(i, c.id, [e]);
    const token = tokenOf(sendEmail.mock.calls[0]!);
    const [row] = await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.email, e));
    expect(row!.inviteTokenHash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(row!.inviteEndsAt!.getTime() - row!.inviteSentAt!.getTime()).toBe(14 * 86_400_000);
    const roster = await request(app).get(`/api/instructor/cohorts/${c.id}/members`).set("Cookie", i.cookie);
    expect(roster.body.items[0]).toMatchObject({ email: e, status: "invited" });
    expect(JSON.stringify(roster.body)).not.toContain(token);
    expect(JSON.stringify(roster.body)).not.toContain(row!.inviteTokenHash!);
    expect(roster.body.counts).toMatchObject({ invited: 1, joined: 0, not_sent: 0 });
  });
  it("201 addresses is a 422 with a sentence", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const res = await invite(i, c.id, Array.from({ length: 201 }, (_, n) => `ipd110-m${n}-${stamp()}@example.edu`));
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: "At most 200 addresses at a time." });
  });
  it("the daily cap is 500 emails per instructor: the rest are saved as Not sent", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const batch = (n: number) => Array.from({ length: 200 }, (_, k) => `ipd110-c${n}-${k}-${stamp()}@example.edu`);
    expect((await invite(i, c.id, batch(1))).body.limited).toBe(false);
    expect((await invite(i, c.id, batch(2))).body.limited).toBe(false);
    const third = await invite(i, c.id, batch(3));
    expect(third.body).toMatchObject({ added: 200, sent: 100, limited: true });
    expect(sendEmail).toHaveBeenCalledTimes(500);
    expect((await request(app).get(`/api/instructor/cohorts/${c.id}/members`).set("Cookie", i.cookie)).body.counts.not_sent).toBe(100);
  }, 60_000);
});

describe("resend, cancel, remove", () => {
  it("resend writes a NEW token and the old one stops working; a link_ended row can be resent", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const e = `ipd110-r-${stamp()}@example.edu`;
    await invite(i, c.id, [e]);
    const first = tokenOf(sendEmail.mock.calls[0]!);
    const [m] = await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.email, e));
    await pool.query("update cohort_members set invite_ends_at = now() - interval '1 day' where id = $1", [m!.id]);
    expect((await request(app).get(`/api/instructor/cohorts/${c.id}/members`).set("Cookie", i.cookie)).body.items[0].status).toBe("link_ended");
    await request(app).post(`/api/instructor/cohorts/${c.id}/members/${m!.id}/send`).set("Cookie", i.cookie).send().expect(200);
    const second = tokenOf(sendEmail.mock.calls.at(-1)!);
    expect(second).not.toBe(first);
    expect((await request(app).post("/api/invite/preview").send({ token: first })).status).toBe(404);
    expect((await request(app).post("/api/invite/preview").send({ token: second })).status).toBe(200);
  });
  it("cancel deletes a not-joined row and 409s on a joined one; remove is the reverse", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct(); const e = `ipd110-x-${stamp()}@example.edu`;
    await invite(i, c.id, [e]);
    await request(app).post(`/api/join/${c.code}`).set("Cookie", s.cookie).send().expect(200);
    const rows = await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.cohortId, c.id));
    const pending = rows.find((r) => !r.joinedAt)!; const joined = rows.find((r) => r.joinedAt)!;
    const post = (id: number, verb: string) => request(app).post(`/api/instructor/cohorts/${c.id}/members/${id}/${verb}`).set("Cookie", i.cookie).send();
    expect((await post(joined.id, "cancel")).status).toBe(409);
    expect((await post(pending.id, "remove")).status).toBe(409);
    expect((await post(pending.id, "cancel")).status).toBe(200);
    expect((await post(joined.id, "remove")).status).toBe(200);
  });
  it("another instructor cannot cancel or remove this cohort's members (404, row unchanged)", async () => {
    const i = await acct("instructor"); const other = await acct("instructor"); const c = await cohortFor(i); const s = await acct();
    await request(app).post(`/api/join/${c.code}`).set("Cookie", s.cookie).send().expect(200);
    const [m] = await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.userId, s.id));
    const res = await request(app).post(`/api/instructor/cohorts/${c.id}/members/${m!.id}/remove`).set("Cookie", other.cookie).send();
    expect(res.status).toBe(404);
    expect((await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.id, m!.id)))[0]!.leftAt).toBeNull();
  });
});

describe("accepting", () => {
  async function invited(instr: { cookie: string }, cohortId: number, email: string) { await invite(instr, cohortId, [email]); return tokenOf(sendEmail.mock.calls.at(-1)!); }
  it("preview is public and answers the address, class and instructor; unknown, expired and cancelled tokens are 404", async () => {
    const i = await acct("instructor", "ipd110i", "example.edu", ["Ada", "Example"]); const c = await cohortFor(i); const e = `ipd110-p-${stamp()}@example.edu`;
    const t = await invited(i, c.id, e);
    expect((await request(app).post("/api/invite/preview").send({ token: t })).body).toEqual({ email: e, cohortName: "Logistics 101", instructorName: "Ada Example" });
    expect((await request(app).post("/api/invite/preview").send({ token: "x".repeat(43) })).status).toBe(404);
    await pool.query("update cohort_members set invite_ends_at = now() - interval '1 second' where email = $1", [e]);
    expect((await request(app).post("/api/invite/preview").send({ token: t })).status).toBe(404);
  });
  it("signed in as the invited address: joins, clears the token (single use); as another address: 403 wrong_email and nothing written", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const s = await acct("student", "ipd110-inv", "example.edu"); const stranger = await acct();
    const t = await invited(i, c.id, s.email);
    const wrong = await request(app).post("/api/invite/accept").set("Cookie", stranger.cookie).send({ token: t });
    expect(wrong.status).toBe(403); expect(wrong.body).toEqual({ error: "wrong_email" });
    expect(await open(stranger.id)).toEqual([]);
    expect((await request(app).post("/api/invite/accept").set("Cookie", s.cookie).send({ token: t })).status).toBe(200);
    expect(await open(s.id)).toEqual([{ cohort_id: c.id }]);
    expect((await request(app).post("/api/invite/accept").set("Cookie", s.cookie).send({ token: t })).status).toBe(404);
  });
  it("an invite skips the domain rule and the left-before rule", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i, { name: "Dom", studentDomain: "example.edu" });
    const s = await acct("student", "ipd110-away", "elsewhere.org");
    expect((await request(app).post(`/api/join/${c.code}`).set("Cookie", s.cookie).send()).status).toBe(403); // the link refuses the domain
    const t = await invited(i, c.id, s.email);
    expect((await request(app).post("/api/invite/accept").set("Cookie", s.cookie).send({ token: t })).status).toBe(200);
    const [m] = await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.userId, s.id));
    await request(app).post(`/api/instructor/cohorts/${c.id}/members/${m!.id}/remove`).set("Cookie", i.cookie).send().expect(200);
    const t2 = await invited(i, c.id, s.email); // removed earlier: invite again
    expect((await request(app).post("/api/invite/accept").set("Cookie", s.cookie).send({ token: t2 })).status).toBe(200);
    expect(await open(s.id)).toEqual([{ cohort_id: c.id }]);
  });
  it("sign-up by invite skips the code, creates the student with the invited address, joins them and signs them in", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const e = `ipd110-new-${stamp()}@example.edu`;
    const t = await invited(i, c.id, e);
    const res = await request(app).post("/api/auth/register/invite").send({ token: t, password: "correct horse battery", acceptTerms: true });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: e, role: "student" });
    created.push(res.body.user.id);
    expect(await open(res.body.user.id)).toEqual([{ cohort_id: c.id }]);
    expect((res.headers["set-cookie"] as unknown as string[]).some((x) => x.startsWith("nos_session="))).toBe(true);
    expect((await request(app).post("/api/auth/register/invite").send({ token: t, password: "correct horse battery", acceptTerms: true })).status).toBe(404); // single use
  });
  it("an address that already has an account is 409 at invite sign-up; acceptTerms is required", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct();
    const t = await invited(i, c.id, s.email);
    expect((await request(app).post("/api/auth/register/invite").send({ token: t, password: "correct horse battery", acceptTerms: true })).status).toBe(409);
    expect((await request(app).post("/api/auth/register/invite").send({ token: t, password: "correct horse battery" })).status).toBe(400);
  });
});
```
Run both: FAIL (routes and services missing).

- [ ] **Step 3: `lib/cohortEmail.ts` and `services/cohortJoin.ts`**

```ts
// lib/cohortEmail.ts
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const DEFAULT_BASE_URL = "https://app.networkdesignbook.com";

export const inviteEmailSubject = (cohortName: string) => `You are invited to ${cohortName} on Network Design Labs`;

/** The link is a URL FRAGMENT (like the reset link): it is never sent to the server, so the token stays out of access logs. */
export function inviteEmailHtml(p: { instructorName: string; cohortName: string; token: string }): string {
  const base = process.env.APP_BASE_URL ?? DEFAULT_BASE_URL;
  return [
    `<p>${esc(p.instructorName)} invited you to the class <strong>${esc(p.cohortName)}</strong> on Network Design Labs.</p>`,
    `<p><a href="${base}/invite#token=${p.token}">Accept the invitation</a></p>`,
    "<p>The link works for 14 days. If you did not expect this email, ignore it: nothing changes until you accept.</p>",
  ].join("\n");
}
```
`services/cohortJoin.ts`: implement exactly the interfaces above. Required behaviours (each is pinned by a test in Step 2):
```ts
import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { db, cohortsTable, cohortMembersTable, usersTable, type Cohort } from "@workspace/db";
import { makeRateLimiter } from "../lib/rateLimit.js";
import { sendEmail } from "../lib/email.js";
import { logger } from "../lib/logger.js";
import { inviteEmailHtml, inviteEmailSubject } from "../lib/cohortEmail.js";
import { domainAllowed } from "./emailCheck.js";
import type { Tx } from "./cohorts.js";

export const INVITE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const inviteLimiter = makeRateLimiter(500, 24 * 60 * 60 * 1000); // per instructor, per day; check() once per email
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");

export type MemberRow = Pick<typeof cohortMembersTable.$inferSelect, "leftAt" | "joinedAt" | "inviteEndsAt" | "inviteSentAt">;
export function memberStatus(r: MemberRow, now: Date = new Date()): "left" | "joined" | "link_ended" | "invited" | "not_sent" {
  if (r.leftAt) return "left";
  if (r.joinedAt) return "joined";
  if (r.inviteEndsAt && r.inviteEndsAt < now) return "link_ended";
  if (r.inviteSentAt) return "invited";
  return "not_sent";
}

const isUnique = (e: unknown) => (e as { code?: string })?.code === "23505" || (e as { cause?: { code?: string } })?.cause?.code === "23505";
async function retryOnce<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { if (!isUnique(e)) throw new Error("join failed"); return fn(); }
}

/** Spec §4.2 step 4, in the caller's transaction. `viaLink` enforces the left-before rule. */
export async function joinTx(tx: Tx, p: { cohortId: number; userId: string; email: string; viaLink: boolean }): Promise<"joined" | "needs_invite"> {
  if (p.viaLink) {
    const [closed] = await tx.select({ id: cohortMembersTable.id }).from(cohortMembersTable)
      .where(and(eq(cohortMembersTable.cohortId, p.cohortId), eq(cohortMembersTable.email, p.email), isNotNull(cohortMembersTable.leftAt))).limit(1);
    if (closed) return "needs_invite";
  }
  await tx.update(cohortMembersTable).set({ leftAt: sql`now()` }).where(and(
    eq(cohortMembersTable.userId, p.userId), isNotNull(cohortMembersTable.joinedAt), isNull(cohortMembersTable.leftAt), ne(cohortMembersTable.cohortId, p.cohortId)));
  const [open] = await tx.select().from(cohortMembersTable)
    .where(and(eq(cohortMembersTable.cohortId, p.cohortId), eq(cohortMembersTable.email, p.email), isNull(cohortMembersTable.leftAt)));
  if (!open) await tx.insert(cohortMembersTable).values({ cohortId: p.cohortId, userId: p.userId, email: p.email, joinedAt: sql`now()` });
  else if (!open.joinedAt) await tx.update(cohortMembersTable).set({ userId: p.userId, joinedAt: sql`now()`, inviteTokenHash: null }).where(eq(cohortMembersTable.id, open.id));
  return "joined";
}
```
and the rest in the same file:
- `loadJoinableCohort(code)`: `select ... where link_code = $1 and link_on` (row or null).
- `joinByLink(userId, email, code)`: look the user's role up (`usersTable.role !== "student"` → `"not_student"`), load the cohort (`null` → `"not_found"`), `cohort.studentDomain && domainAllowed(email, cohort.studentDomain) !== "ok"` → `"domain"`, then `retryOnce(() => db.transaction((tx) => joinTx(tx, {..., viaLink: true})))`.
- `joinByInvite(userId, email, token)`: select the open row by `invite_token_hash = hashToken(token)` joined to its cohort with `left_at IS NULL AND joined_at IS NULL AND invite_ends_at > now()`; none → `"not_found"`; `row.email !== email.toLowerCase()` → `"wrong_email"` (writes nothing); else `retryOnce(joinTx({ viaLink: false }))` (the open row exists, so it is updated and its token hash cleared).
- `previewInvite(token)` / `linkInfo(code)`: the instructor name is `` `${first} ${last}`.trim() `` or `"Your instructor"`.
- `addInvites(cohort, rawEmails, instructorId)`: trim, lower-case, de-duplicate, split valid (`/^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/`) from `invalid`; select the cohort's open rows to compute `alreadyInClass`; insert one row per remaining address (`onConflictDoNothing` on the open-email unique index); then call `sendInvite` for each new row until `inviteLimiter.check(instructorId)` is true (then stop and report `limited: true`, leaving the rest `not_sent`). Return `{ added, invalid, alreadyInClass, sent, failed, limited }`.
- `sendInvite(cohort, memberId, instructorId)`: member must belong to `cohort.id` and not be joined/left (else `"not_found"`); `inviteLimiter.check(instructorId)` true → `"limited"`; write a fresh token (`invite_token_hash`, `invite_sent_at = now()`, `invite_ends_at = now() + 14 days`) THEN `sendEmail`; a send failure is logged (no addresses in the log line) and returns `"failed"` (the row stays `invited`; the instructor can resend).
Run `cohortMemberStatus.test.ts` now: PASS (7 cases).

- [ ] **Step 4: Routes**

`routes/cohortJoin.ts` (public and authenticated routes; `requireAuth` inline where needed; a `makeRateLimiter(60, 60_000)` per IP on `info` and `preview` so codes cannot be scanned):
```ts
router.get("/join/:code/info", async (req, res) => {
  if (infoLimiter.check(clientKey(req.ip ?? "unknown"))) { res.status(429).json({ error: "Too many requests, try again shortly" }); return; }
  const info = await linkInfo(String(req.params.code));
  if (!info) { res.status(404).json({ error: "Not found" }); return; }
  res.json(GetJoinLinkInfoResponse.parse(info));
});
router.post("/join/:code", requireAuth, async (req, res) => {
  const user = await findUserById(req.userId!);
  if (!user?.email) { res.status(401).json({ error: "Not authenticated" }); return; }
  const out = await joinByLink(user.id, user.email.toLowerCase(), String(req.params.code));
  if (out === "not_found") { res.status(404).json({ error: "Not found" }); return; }
  if (out === "domain" || out === "not_student") { res.status(403).json({ error: out }); return; }
  if (out === "needs_invite") { res.status(409).json({ error: "needs_invite" }); return; }
  res.json(JoinCohortByLinkResponse.parse({ cohort: await cohortBrief(req.params.code) }));
});
router.post("/invite/preview", async (req, res) => {
  if (infoLimiter.check(clientKey(req.ip ?? "unknown"))) { res.status(429).json({ error: "Too many requests, try again shortly" }); return; }
  const body = PreviewInviteBody.safeParse(req.body);
  if (!body.success) { res.status(404).json({ error: "Not found" }); return; }
  try {
    const p = await previewInvite(body.data.token);
    if (!p) { res.status(404).json({ error: "Not found" }); return; }
    res.json(PreviewInviteResponse.parse(p));
  } catch { logger.error({ step: "invite-preview" }, "invite preview failed"); res.status(500).json({ error: "Could not check the invitation." }); }
});
router.post("/invite/accept", requireAuth, async (req, res) => {
  const body = AcceptInviteBody.safeParse(req.body);
  if (!body.success) { res.status(404).json({ error: "Not found" }); return; }
  try {
    const user = await findUserById(req.userId!);
    if (!user?.email) { res.status(401).json({ error: "Not authenticated" }); return; }
    const out = await joinByInvite(user.id, user.email.toLowerCase(), body.data.token);
    if (out === "not_found") { res.status(404).json({ error: "Not found" }); return; }
    if (out === "wrong_email") { res.status(403).json({ error: "wrong_email" }); return; }
    res.json({ joined: true });
  } catch { logger.error({ step: "invite-accept" }, "invite accept failed"); res.status(500).json({ error: "Could not accept the invitation." }); }
});
router.post("/auth/register/invite", async (req, res) => {
  if (registerIpLimiter.check(clientKey(req.ip ?? "unknown"))) { res.status(429).json({ error: "Too many sign-up attempts, try again shortly", retryAfterSec: 60 }); return; }
  const body = RegisterWithInviteBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: "Enter a password of 8 to 128 characters." }); return; }
  if (body.data.acceptTerms !== true) { res.status(400).json({ error: "Accept the Terms of Service and the Privacy Notice to create an account." }); return; }
  try {
    const invite = await previewInvite(body.data.token);
    if (!invite) { res.status(404).json({ error: "Not found" }); return; }
    const passwordHash = await argon2.hash(body.data.password);
    const out = await signUpByInvite(body.data.token, invite.email, passwordHash, body.data.firstName, body.data.lastName);
    if (out.kind === "not_found") { res.status(404).json({ error: "Not found" }); return; }
    if (out.kind === "taken") { res.status(409).json({ error: "An account with this email already exists" }); return; }
    setSessionCookie(res, out.user);
    res.status(201).json(RegisterWithInviteResponse.parse({ user: toAuthUser(out.user) }));
  } catch { logger.error({ step: "register-invite" }, "invite sign-up failed"); res.status(500).json({ error: "Could not create your account." }); }
});
```
and `signUpByInvite(token, email, passwordHash, firstName?, lastName?)` in `services/cohortJoin.ts`: one transaction that (1) re-selects the invite row by token hash `FOR UPDATE` (open, not joined, not expired; none: `{ kind: "not_found" }`), (2) rejects an existing account (`lower(email) = $1`: `{ kind: "taken" }`), (3) inserts the student (role student, terms version and DB-side time recorded, `onConflictDoNothing` on email, none returned: `{ kind: "taken" }`), (4) `joinTx(tx, { cohortId: row.cohortId, userId: user.id, email, viaLink: false })`, and returns `{ kind: "created", user }`.

In `routes/instructor.ts` add (each calls `loadOwnedCohort` first; writes go through `withTouch`):
```ts
instructor.patch("/cohorts/:id/link", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  const body = SetCohortLinkBody.safeParse(req.body);
  if (!body.success) { res.status(422).json({ error: "Choose on or off." }); return; }
  const row = await withTouch(cohort.id, async (tx) => (await tx.update(cohortsTable).set({ linkOn: body.data.on }).where(eq(cohortsTable.id, cohort.id)).returning())[0]!);
  res.json(SetCohortLinkResponse.parse(cohortJson(row, await joinedCount(row.id))));
});
instructor.post("/cohorts/:id/link/replace", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  try {
    const row = await withTouch(cohort.id, async (tx) => (await tx.update(cohortsTable).set({ linkCode: generateLinkCode() }).where(eq(cohortsTable.id, cohort.id)).returning())[0]!);
    res.json(ReplaceCohortLinkResponse.parse(cohortJson(row, await joinedCount(row.id))));
  } catch { logger.error({ step: "cohort-link-replace" }, "link replace failed"); res.status(500).json({ error: "Could not replace the link." }); }
});
instructor.get("/cohorts/:id/members", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  try {
    const rows = await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.cohortId, cohort.id)).orderBy(asc(cohortMembersTable.email));
    const now = new Date();
    const items = rows.map((m) => ({
      id: m.id, email: m.email, status: memberStatus(m, now), inviteSentAt: m.inviteSentAt?.toISOString() ?? null,
      inviteEndsAt: m.inviteEndsAt?.toISOString() ?? null, joinedAt: m.joinedAt?.toISOString() ?? null, leftAt: m.leftAt?.toISOString() ?? null,
    }));
    const counts = { not_sent: 0, invited: 0, link_ended: 0, joined: 0, left: 0 };
    for (const it of items) counts[it.status] += 1;
    res.json(ListCohortMembersResponse.parse({ items, counts }));
  } catch { logger.error({ step: "cohort-members" }, "member list failed"); res.status(500).json({ error: "Could not load the students." }); }
});
instructor.post("/cohorts/:id/invites", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  const body = AddCohortInvitesBody.safeParse(req.body);
  if (!body.success) { res.status(422).json({ error: "Enter at least one email address." }); return; }
  if (body.data.emails.length > 200) { res.status(422).json({ error: "At most 200 addresses at a time." }); return; }
  try { res.json(AddCohortInvitesResponse.parse(await addInvites(cohort, body.data.emails, req.userId!))); }
  catch { logger.error({ step: "cohort-invites" }, "adding invites failed"); res.status(500).json({ error: "Could not add the invitations." }); }
});
instructor.post("/cohorts/:id/members/:memberId/send", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  const memberId = Number(req.params.memberId);
  try {
    const out = Number.isInteger(memberId) && memberId > 0 ? await sendInvite(cohort, memberId, req.userId!) : "not_found";
    if (out === "not_found") { res.status(404).json({ error: "Not found" }); return; }
    if (out === "limited") { res.status(429).json({ error: "Daily invitation limit reached. Try again tomorrow." }); return; }
    res.json({ status: out });
  } catch { logger.error({ step: "cohort-invite-send" }, "invite send failed"); res.status(500).json({ error: "Could not send the invitation." }); }
});
instructor.post("/cohorts/:id/members/:memberId/cancel", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  const memberId = Number(req.params.memberId);
  if (!Number.isInteger(memberId) || memberId < 1) { res.status(404).json({ error: "Not found" }); return; }
  try {
    const out = await withTouch(cohort.id, async (tx) => {
      const [row] = await tx.select().from(cohortMembersTable).where(and(eq(cohortMembersTable.id, memberId), eq(cohortMembersTable.cohortId, cohort.id)));
      if (!row) return "not_found" as const;
      if (row.joinedAt) return "joined" as const;
      await tx.delete(cohortMembersTable).where(eq(cohortMembersTable.id, memberId));
      return "ok" as const;
    });
    if (out === "not_found") { res.status(404).json({ error: "Not found" }); return; }
    if (out === "joined") { res.status(409).json({ error: "This student has joined. Remove them instead." }); return; }
    res.json({ status: "cancelled" });
  } catch { logger.error({ step: "cohort-member-cancel" }, "member cancel failed"); res.status(500).json({ error: "Could not cancel the invitation." }); }
});
instructor.post("/cohorts/:id/members/:memberId/remove", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  const memberId = Number(req.params.memberId);
  if (!Number.isInteger(memberId) || memberId < 1) { res.status(404).json({ error: "Not found" }); return; }
  try {
    const out = await withTouch(cohort.id, async (tx) => {
      const [row] = await tx.select().from(cohortMembersTable).where(and(eq(cohortMembersTable.id, memberId), eq(cohortMembersTable.cohortId, cohort.id)));
      if (!row) return "not_found" as const;
      if (!row.joinedAt || row.leftAt) return "not_joined" as const;
      await tx.update(cohortMembersTable).set({ leftAt: sql`now()` }).where(eq(cohortMembersTable.id, memberId));
      return "ok" as const;
    });
    if (out === "not_found") { res.status(404).json({ error: "Not found" }); return; }
    if (out === "not_joined") { res.status(409).json({ error: "This student is not in the class." }); return; }
    res.json({ status: "removed" });
  } catch { logger.error({ step: "cohort-member-remove" }, "member remove failed"); res.status(500).json({ error: "Could not remove the student." }); }
});
A member is ALWAYS selected `WHERE id = $memberId AND cohort_id = cohort.id`, never by id alone (the ownership walk and the explicit cross-instructor case pin it). `cohortJson` gains `linkUrl: \`${process.env.APP_BASE_URL ?? "https://app.networkdesignbook.com"}/join/${c.linkCode}\`` and `linkOn: c.linkOn`. In `routes/auth.ts` register: after the existence check, `if (parsed.data.joinLinkCode)` call `loadJoinableCohort` and the domain rule: unknown or off → 404 `{ error: "Not found" }`; outside → 403 `{ error: "domain" }`; both before any write or email; store `joinLinkCode` in the payload. `completeSignup` (IPD1.7's function, now with the join) re-validates the link INSIDE the confirm transaction (spec §3.1 item 2): register checked the code and the domain, but the instructor can turn the link off, replace it or change the domain before the student confirms, so the check at register proves nothing at confirm. Replace the function body with:
```ts
import { and, eq, sql } from "drizzle-orm";
import { cohortsTable } from "@workspace/db";
import { joinTx } from "./cohortJoin.js";
import { domainAllowed } from "./emailCheck.js";

export type SignupOutcome = { kind: "created"; user: User } | { kind: "taken" } | { kind: "join_unavailable" };

/** One transaction (spec §3.1 item 2): the user, the instructor request, the class membership, and the pending row's deletion. */
export async function completeSignup(row: EmailCode): Promise<SignupOutcome> {
  const p = row.payload as SignupPayload;
  const check = p.wantsInstructor ? await runEmailCheck(row.email) : null;
  let unavailable = false;            // a flag, not a caught error: drizzle errors carry params (api-server/CLAUDE.md), so nothing here binds one
  try {
    const out = await db.transaction(async (tx) => {
      const [dup] = await tx.select({ id: usersTable.id }).from(usersTable).where(sql`lower(${usersTable.email}) = ${row.email}`);
      const [user] = dup ? [] : await tx.insert(usersTable).values({
        email: row.email, passwordHash: p.passwordHash, firstName: p.firstName ?? null, lastName: p.lastName ?? null, role: "student",
        termsVersion: CURRENT_TERMS_VERSION, termsAcceptedAt: sql`now()`,
      }).onConflictDoNothing({ target: usersTable.email }).returning();
      if (!user) {
        await tx.delete(emailCodesTable).where(eq(emailCodesTable.id, row.id));
        return { kind: "taken" } as const;
      }
      if (p.wantsInstructor && p.facultyUrl) {
        await tx.insert(instructorRequestsTable).values({
          userId: user.id, facultyUrl: p.facultyUrl, checkResult: check?.result === "pass" ? "pass" : "flag",
          flagReason: check?.result === "pass" ? null : check?.reason || "check result changed before confirmation",
        });
      }
      if (p.joinLinkCode) {
        // FOR SHARE: a concurrent link-off, replace or delete takes the row FOR UPDATE and so is serialised with this check.
        const [cohort] = await tx.select().from(cohortsTable)
          .where(and(eq(cohortsTable.linkCode, p.joinLinkCode), eq(cohortsTable.linkOn, true))).for("share");
        if (!cohort || (cohort.studentDomain && domainAllowed(row.email, cohort.studentDomain) !== "ok")) {
          unavailable = true;
          throw new Error("join unavailable");   // rolls back EVERYTHING above: no user, no request, no membership
        }
        await joinTx(tx, { cohortId: cohort.id, userId: user.id, email: row.email, viaLink: true });
      }
      await tx.delete(emailCodesTable).where(eq(emailCodesTable.id, row.id));
      return { kind: "created", user } as const;
    });
    return out;
  } catch {
    if (!unavailable) throw new Error("sign-up could not be completed");
  }
  // The pending sign-up is spent either way: the address is free again and the student starts over (spec §3.1).
  await db.delete(emailCodesTable).where(eq(emailCodesTable.id, row.id));
  return { kind: "join_unavailable" };
}
```
In `routes/emailCodes.ts` (the confirm route) add, right after the `taken` branch: `if (out.kind === "join_unavailable") { res.status(409).json({ error: "join_unavailable" }); return; }` (the `clearCookie` already ran above it). OpenAPI: the confirm operation's `'409'` description becomes "The address was registered while the code was pending (`ErrorEnvelope`), or the class link the sign-up carried is no longer available (`{ error: join_unavailable }`); either way the pending row is deleted and no account exists." (keep the one `ErrorEnvelope` schema: `error` is a free string, and the studio keys on the exact string `join_unavailable`).

- [ ] **Step 5: OpenAPI, regenerate, run**

Add the operations `setCohortLink` (PATCH `/instructor/cohorts/{id}/link`, body `{ on: boolean }`), `replaceCohortLink` (POST `.../link/replace`), `listCohortMembers` (GET `.../members` returning `{ items: [{ id, email, status enum [not_sent, invited, link_ended, joined, left], inviteSentAt, inviteEndsAt, joinedAt, leftAt }], counts: { not_sent, invited, link_ended, joined, left } }`), `addCohortInvites` (POST `.../invites`, body `{ emails: string[] }` maxItems 200 on the schema's own bound only as a generous 1000 so the route owns the 422 sentence; response `{ added, invalid: string[], alreadyInClass, sent, failed, limited }`), `sendCohortInvite`, `cancelCohortMember`, `removeCohortMember` (POST `.../members/{memberId}/send|cancel|remove`), and the public/auth operations `getJoinLinkInfo` (GET `/join/{code}/info`), `joinCohortByLink` (POST `/join/{code}`, 200 `{ cohort: { id, name } }`, 403 and 409 with `JoinError { error: enum [domain, not_student, needs_invite, wrong_email] }`), `previewInvite` (POST `/invite/preview`), `acceptInvite` (POST `/invite/accept`), `registerWithInvite` (POST `/auth/register/invite`, 201 `AuthUserEnvelope`). `RegisterRequest` gains `joinLinkCode: { type: string, maxLength: 64 }`; `Cohort` gains required `linkUrl` and `linkOn`. Run `pnpm --filter @workspace/api-spec run codegen` and confirm every name used above with `rg` (`SetCohortLinkBody`, `AddCohortInvitesBody`, `PreviewInviteBody`, `AcceptInviteBody`, `RegisterWithInviteBody`, `GetJoinLinkInfoResponse`, `JoinCohortByLinkResponse`; hooks `useGetJoinLinkInfo`, `useJoinCohortByLink`, `usePreviewInvite`, `useAcceptInvite`, `useRegisterWithInvite`, `useListCohortMembers`, `useAddCohortInvites`, `useSendCohortInvite`, `useCancelCohortMember`, `useRemoveCohortMember`, `useSetCohortLink`, `useReplaceCohortLink`). Mount `cohortJoinRouter` after `emailCodesRouter` in `routes/index.ts`. Run `cohortJoin`, `cohortInvites`, `cohortMemberStatus`, `instructorOwnership` (its walk now covers the new member routes) and `emailCodes` tests: all PASS. Falsify two: drop `ne(cohortMembersTable.cohortId, p.cohortId)`'s companion update (the one-open-class test must fail) and remove the `viaLink` closed-row check (the `needs_invite` test must fail); revert.

- [ ] **Step 6: Studio: failing tests, then components**

Tests (write first, each failing for the missing module). **The five pages and tabs below stay behaviour-specified (props, hooks, testids and copy are fixed by these tests); the tests are written out in full and pin that behaviour completely, so an implementer who satisfies them has satisfied the plan.** Shared mock shapes: `wouter` mocked as `{ useLocation: () => ["/", mockNavigate], Link: ({ children, href, ...rest }) => <a href={href} {...rest}>{children}</a> }`, `@tanstack/react-query` as `{ useQueryClient: () => ({ setQueryData, invalidateQueries }) }`, and `@/components/auth/CoverShell` as `{ CoverShell: ({ children }) => <div>{children}</div>, NewTabMark: () => null }` where a page renders inside the cover.

`PrivacyNoticeNote.test.tsx`:
```tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { PrivacyNoticeNote, COHORT_PRIVACY_NOTICE } from "@/components/PrivacyNoticeNote";

describe("PrivacyNoticeNote", () => {
  it("renders the notice constant verbatim, and the constant says groups as small as 2 can be identifiable", () => {
    render(<PrivacyNoticeNote />);
    expect(screen.getByTestId("privacy-notice-cohort")).toHaveTextContent(COHORT_PRIVACY_NOTICE);
    expect(COHORT_PRIVACY_NOTICE).toMatch(/groups as small as 2/i);
  });
  it("links the full Privacy Notice in a new tab", () => {
    render(<PrivacyNoticeNote />);
    const a = screen.getByTestId("link-privacy-notice");
    expect(a.getAttribute("href")).toMatch(/\/privacy$/);
    expect(a).toHaveAttribute("target", "_blank");
    expect(a).toHaveAttribute("rel", "noopener noreferrer");
  });
});
```
`JoinPage.test.tsx` (`JoinPage({ code }: { code: string })`; hooks `useGetJoinLinkInfo(code, { query: { retry: false } })`, `useGetCurrentAuthUser()`, `useJoinCohortByLink()` called as `mutate({ code }, ...)`):
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mockNavigate = vi.fn(); const invalidate = vi.fn(); const joinMutate = vi.fn();
vi.mock("wouter", () => ({
  useLocation: () => ["/", mockNavigate],
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href?: string } & Record<string, unknown>) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: invalidate }) }));
vi.mock("@/components/auth/CoverShell", () => ({ CoverShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>, NewTabMark: () => null }));
let info: { data?: unknown; isError?: boolean; isLoading?: boolean };
let me: { data?: { user: unknown } };
vi.mock("@workspace/api-client-react", () => ({
  useGetJoinLinkInfo: () => info,
  useGetCurrentAuthUser: () => me,
  useJoinCohortByLink: () => ({ mutate: joinMutate, isPending: false }),
  getGetCurrentAuthUserQueryKey: () => ["getCurrentAuthUser"],
}));
import { JoinPage } from "@/pages/auth/JoinPage";

const INFO = { cohortName: "Logistics 101", instructorName: "Ada Example", domainRequired: true };
beforeEach(() => { vi.clearAllMocks(); info = { data: INFO }; me = { data: { user: { id: "u1", email: "s@example.edu", role: "student" } } }; });

describe("JoinPage", () => {
  it("an unknown or switched-off link is the inactive state, not an error toast", () => {
    info = { isError: true };
    render(<JoinPage code="nope" />);
    expect(screen.getByTestId("join-inactive")).toHaveTextContent("This class link is not active.");
    expect(screen.queryByTestId("button-join-class")).toBeNull();
  });
  it("shows a loading line while the link is looked up", () => {
    info = { isLoading: true };
    render(<JoinPage code="abc" />);
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });
  it("a signed-in student sees the class, the instructor and the notice, and Join posts the code", async () => {
    render(<JoinPage code="abc" />);
    expect(screen.getByTestId("text-join-class")).toHaveTextContent("Logistics 101");
    expect(screen.getByTestId("text-join-instructor")).toHaveTextContent("Ada Example");
    expect(screen.getByTestId("privacy-notice-cohort")).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("button-join-class"));
    expect(joinMutate).toHaveBeenCalledWith({ code: "abc" }, expect.anything());
  });
  it("on success it refreshes the auth user (labsOff and cohort change) and goes home", async () => {
    joinMutate.mockImplementation((_v, { onSuccess }) => onSuccess({ cohort: { id: 1, name: "Logistics 101" } }));
    render(<JoinPage code="abc" />);
    await userEvent.click(screen.getByTestId("button-join-class"));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["getCurrentAuthUser"] });
    expect(mockNavigate).toHaveBeenCalledWith("/", { replace: true });
  });
  it.each([
    ["domain", 403, "This class link is only for school email addresses. Use the one your school gave you."],
    ["needs_invite", 409, "You left this class earlier. Ask your instructor to invite you again."],
    ["not_student", 403, "Only student accounts can join a class."],
  ])("maps the server code %s to one plain sentence in alert-join-error", async (code, status, sentence) => {
    joinMutate.mockImplementation((_v, { onError }) => onError(Object.assign(new Error(`HTTP ${status}`), { status, data: { error: code } })));
    render(<JoinPage code="abc" />);
    await userEvent.click(screen.getByTestId("button-join-class"));
    const alert = screen.getByTestId("alert-join-error");
    expect(alert).toHaveTextContent(sentence);
    expect(alert.textContent).not.toMatch(/HTTP|needs_invite|not_student/);
  });
  it("signed out: offers log in (back to this page) and sign up (carrying the code), and no join button", () => {
    me = { data: { user: null } };
    render(<JoinPage code="abc" />);
    expect(screen.getByTestId("link-join-login")).toHaveAttribute("href", "/login?next=/join/abc");
    expect(screen.getByTestId("link-join-register")).toHaveAttribute("href", "/register?join=abc");
    expect(screen.queryByTestId("button-join-class")).toBeNull();
    expect(screen.getByTestId("privacy-notice-cohort")).toBeInTheDocument();
  });
  it("says a domain is required when the class has one", () => {
    render(<JoinPage code="abc" />);
    expect(screen.getByTestId("text-join-domain")).toHaveTextContent(/school email/i);
  });
  it("says nothing about a domain when the class has none", () => {
    info = { data: { ...INFO, domainRequired: false } };
    render(<JoinPage code="abc" />);
    expect(screen.queryByTestId("text-join-domain")).toBeNull();
  });
});
```
`InvitePage.test.tsx` (`InvitePage()`; the token comes from `window.location.hash` or, after a login detour, `sessionStorage` key `nos_invite_token`; hooks `usePreviewInvite()` (`mutate({ data: { token } }, ...)`), `useAcceptInvite()`, `useRegisterWithInvite()` (`mutate({ data: { token, password, acceptTerms: true } }, ...)`), `useGetCurrentAuthUser()`):
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mockNavigate = vi.fn(); const setQueryData = vi.fn(); const invalidate = vi.fn();
const previewMutate = vi.fn(); const acceptMutate = vi.fn(); const registerMutate = vi.fn();
vi.mock("wouter", () => ({
  useLocation: () => ["/invite", mockNavigate],
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href?: string } & Record<string, unknown>) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ setQueryData, invalidateQueries: invalidate }) }));
vi.mock("@/components/auth/CoverShell", () => ({ CoverShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>, NewTabMark: () => null }));
let me: { data?: { user: unknown } };
vi.mock("@workspace/api-client-react", () => ({
  useGetCurrentAuthUser: () => me,
  usePreviewInvite: () => ({ mutate: previewMutate, isPending: false }),
  useAcceptInvite: () => ({ mutate: acceptMutate, isPending: false }),
  useRegisterWithInvite: () => ({ mutate: registerMutate, isPending: false }),
  getGetCurrentAuthUserQueryKey: () => ["getCurrentAuthUser"],
}));
import { InvitePage } from "@/pages/auth/InvitePage";

const PREVIEW = { email: "ada.s@example.edu", cohortName: "Logistics 101", instructorName: "Ada Example" };
const TOKEN = "t".repeat(43);
const valid = () => previewMutate.mockImplementation((_v, { onSuccess }) => onSuccess(PREVIEW));
beforeEach(() => {
  vi.clearAllMocks(); sessionStorage.clear();
  window.history.replaceState(null, "", `/invite#token=${TOKEN}`);
  me = { data: { user: null } };
});

describe("InvitePage: the token", () => {
  it("reads the fragment token, strips it from the address bar, and previews it", () => {
    valid();
    render(<InvitePage />);
    expect(previewMutate).toHaveBeenCalledWith({ data: { token: TOKEN } }, expect.anything());
    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/invite");
  });
  it("after a login detour (no fragment) it reads the token back from sessionStorage", () => {
    window.history.replaceState(null, "", "/invite");
    sessionStorage.setItem("nos_invite_token", TOKEN);
    valid();
    render(<InvitePage />);
    expect(previewMutate).toHaveBeenCalledWith({ data: { token: TOKEN } }, expect.anything());
  });
  it("no token at all (nothing in the fragment or in sessionStorage) is the inactive state, with no preview call", () => {
    window.history.replaceState(null, "", "/invite");
    render(<InvitePage />);
    expect(screen.getByTestId("invite-inactive")).toBeInTheDocument();
    expect(previewMutate).not.toHaveBeenCalled();
  });
  it("a rejected token (expired, cancelled, used) is the inactive state with a way to ask again", () => {
    previewMutate.mockImplementation((_v, { onError }) => onError({ status: 404, data: { error: "Not found" } }));
    render(<InvitePage />);
    expect(screen.getByTestId("invite-inactive")).toHaveTextContent(/no longer valid|ask your instructor/i);
  });
});

describe("InvitePage: signed in", () => {
  it("as the invited address (case-insensitive) it offers Accept, and accepting refreshes the user and goes home", async () => {
    valid(); me = { data: { user: { id: "u1", email: "Ada.S@Example.edu", role: "student" } } };
    acceptMutate.mockImplementation((_v, { onSuccess }) => onSuccess({ joined: true }));
    render(<InvitePage />);
    expect(screen.getByTestId("text-invite-class")).toHaveTextContent("Logistics 101");
    await userEvent.click(screen.getByTestId("button-accept-invite"));
    expect(acceptMutate).toHaveBeenCalledWith({ data: { token: TOKEN } }, expect.anything());
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["getCurrentAuthUser"] });
    expect(mockNavigate).toHaveBeenCalledWith("/", { replace: true });
    expect(sessionStorage.getItem("nos_invite_token")).toBeNull();
  });
  it("as another address it says so and offers no accept button", () => {
    valid(); me = { data: { user: { id: "u2", email: "someone.else@example.edu", role: "student" } } };
    render(<InvitePage />);
    expect(screen.getByTestId("invite-wrong-email")).toHaveTextContent("ada.s@example.edu");
    expect(screen.queryByTestId("button-accept-invite")).toBeNull();
  });
});

describe("InvitePage: signed out", () => {
  it("shows the invited address locked, a password, the terms box and the notice; Create is disabled until both are valid", async () => {
    valid();
    render(<InvitePage />);
    expect(screen.getByTestId("input-invite-email")).toHaveValue("ada.s@example.edu");
    expect(screen.getByTestId("input-invite-email")).toBeDisabled();
    expect(screen.getByTestId("privacy-notice-cohort")).toBeInTheDocument();
    const create = screen.getByTestId("button-create-invite-account");
    expect(create).toBeDisabled();
    await userEvent.type(screen.getByTestId("input-invite-password"), "short");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    expect(create).toBeDisabled();                       // under 8 characters
    await userEvent.clear(screen.getByTestId("input-invite-password"));
    await userEvent.type(screen.getByTestId("input-invite-password"), "correcthorse");
    expect(create).toBeEnabled();
  });
  it("Create posts token, password and acceptTerms, writes the auth cache and goes home", async () => {
    valid();
    const envelope = { user: { id: "u9", email: "ada.s@example.edu", role: "student" } };
    registerMutate.mockImplementation((_v, { onSuccess }) => onSuccess(envelope));
    render(<InvitePage />);
    await userEvent.type(screen.getByTestId("input-invite-password"), "correcthorse");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-create-invite-account"));
    expect(registerMutate).toHaveBeenCalledWith({ data: { token: TOKEN, password: "correcthorse", acceptTerms: true } }, expect.anything());
    expect(setQueryData).toHaveBeenCalledWith(["getCurrentAuthUser"], envelope);
    expect(mockNavigate).toHaveBeenCalledWith("/", { replace: true });
    expect(sessionStorage.getItem("nos_invite_token")).toBeNull();
  });
  it("an account that already exists is told to log in, and the log-in link keeps the token for the detour", async () => {
    valid();
    registerMutate.mockImplementation((_v, { onError }) => onError(Object.assign(new Error("HTTP 409"), { status: 409, data: { error: "An account with this email already exists" } })));
    render(<InvitePage />);
    await userEvent.type(screen.getByTestId("input-invite-password"), "correcthorse");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-create-invite-account"));
    expect(screen.getByTestId("alert-invite-error")).toHaveTextContent(/already exists/i);
    const login = screen.getByTestId("link-invite-login");
    expect(login).toHaveAttribute("href", "/login?next=/invite");
    await userEvent.click(login);
    expect(sessionStorage.getItem("nos_invite_token")).toBe(TOKEN);
  });
});
```
`StudentsTab.test.tsx` (`StudentsTab({ cohort })`; hooks `useListCohortMembers(cohort.id)`, `useAddCohortInvites()` (`mutate({ id, data: { emails } }, ...)`), `useSendCohortInvite()`, `useCancelCohortMember()`, `useRemoveCohortMember()` (each `mutate({ id, memberId }, ...)`); the summary sentence is `<added> added, <sent> sent` then `, <n> already in the class`, `, <n> not valid: <list>`, `, <n> could not be sent` only when non-zero):
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const invalidate = vi.fn();
const addMutate = vi.fn(); const sendMutate = vi.fn(); const cancelMutate = vi.fn(); const removeMutate = vi.fn();
let list: { data?: unknown; isError?: boolean; refetch?: () => void };
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: invalidate }) }));
vi.mock("@workspace/api-client-react", () => ({
  useListCohortMembers: () => ({ refetch: vi.fn(), ...list }),
  useAddCohortInvites: () => ({ mutate: addMutate, isPending: false }),
  useSendCohortInvite: () => ({ mutate: sendMutate, isPending: false }),
  useCancelCohortMember: () => ({ mutate: cancelMutate, isPending: false }),
  useRemoveCohortMember: () => ({ mutate: removeMutate, isPending: false }),
  getListCohortMembersQueryKey: (id: number) => ["members", id],
}));
import { StudentsTab } from "@/pages/instructor/StudentsTab";

const cohort = { id: 7, name: "Logistics 101" } as never;
const m = (id: number, status: string) => ({ id, email: `s${id}@example.edu`, status, inviteSentAt: null, inviteEndsAt: null, joinedAt: null, leftAt: null });
beforeEach(() => {
  vi.clearAllMocks();
  list = { data: { items: [m(1, "joined"), m(2, "invited"), m(3, "not_sent"), m(4, "link_ended"), m(5, "left")], counts: { joined: 1, invited: 1, not_sent: 1, link_ended: 1, left: 1 } } };
});

describe("StudentsTab: the roster", () => {
  it("one row per member, each with a status chip in plain words", () => {
    render(<StudentsTab cohort={cohort} />);
    for (const [id, label] of [[1, "Joined"], [2, "Invited"], [3, "Not sent"], [4, "Link ended"], [5, "Left"]] as const) {
      const row = screen.getByTestId(`member-row-${id}`);
      expect(row).toHaveTextContent(`s${id}@example.edu`);
      expect(screen.getByTestId(`member-status-${id}`)).toHaveTextContent(label);
      expect(within(row).getByText(`s${id}@example.edu`)).toBeInTheDocument();
    }
  });
  it("actions follow the status: Remove only for joined, Cancel and Resend only for not-joined rows, nothing for left", () => {
    render(<StudentsTab cohort={cohort} />);
    const has = (kind: string, id: number) => screen.queryByTestId(`button-${kind}-${id}`) !== null;
    expect([has("remove", 1), has("cancel", 1), has("resend", 1)]).toEqual([true, false, false]);
    for (const id of [2, 3, 4]) expect([has("remove", id), has("cancel", id), has("resend", id)], `row ${id}`).toEqual([false, true, true]);
    expect([has("remove", 5), has("cancel", 5), has("resend", 5)]).toEqual([false, false, false]);
  });
  it("Resend, Cancel and Remove call the matching mutation with the cohort id and the member id", async () => {
    render(<StudentsTab cohort={cohort} />);
    await userEvent.click(screen.getByTestId("button-resend-2"));
    expect(sendMutate).toHaveBeenCalledWith({ id: 7, memberId: 2 }, expect.anything());
    await userEvent.click(screen.getByTestId("button-cancel-3"));
    expect(cancelMutate).toHaveBeenCalledWith({ id: 7, memberId: 3 }, expect.anything());
    await userEvent.click(screen.getByTestId("button-remove-1"));
    expect(removeMutate).toHaveBeenCalledWith({ id: 7, memberId: 1 }, expect.anything());
  });
  it("a successful action refreshes the roster", async () => {
    removeMutate.mockImplementation((_v, { onSuccess }) => onSuccess({ status: "removed" }));
    render(<StudentsTab cohort={cohort} />);
    await userEvent.click(screen.getByTestId("button-remove-1"));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["members", 7] });
  });
  it("a failed load shows a retry; an empty class says so", () => {
    list = { isError: true };
    const { unmount } = render(<StudentsTab cohort={cohort} />);
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
    unmount();
    list = { data: { items: [], counts: { joined: 0, invited: 0, not_sent: 0, link_ended: 0, left: 0 } } };
    render(<StudentsTab cohort={cohort} />);
    expect(screen.getByTestId("text-no-members")).toBeInTheDocument();
  });
});

describe("StudentsTab: adding students", () => {
  it("Send is disabled with no text; the emails are split on commas, spaces and newlines", async () => {
    render(<StudentsTab cohort={cohort} />);
    expect(screen.getByTestId("button-send-invites")).toBeDisabled();
    await userEvent.type(screen.getByTestId("input-invite-emails"), "a@example.edu, b@example.edu{enter}c@example.edu   d@example.edu");
    await userEvent.click(screen.getByTestId("button-send-invites"));
    expect(addMutate).toHaveBeenCalledWith({ id: 7, data: { emails: ["a@example.edu", "b@example.edu", "c@example.edu", "d@example.edu"] } }, expect.anything());
  });
  it("shows the summary sentence the server's counts produce, and clears the box", async () => {
    addMutate.mockImplementation((_v, { onSuccess }) => onSuccess({ added: 3, invalid: ["nope"], alreadyInClass: 1, sent: 3, failed: 0, limited: false }));
    render(<StudentsTab cohort={cohort} />);
    await userEvent.type(screen.getByTestId("input-invite-emails"), "a@example.edu b@example.edu c@example.edu");
    await userEvent.click(screen.getByTestId("button-send-invites"));
    expect(screen.getByTestId("text-invite-summary")).toHaveTextContent("3 added, 3 sent, 1 already in the class, 1 not valid: nope");
    expect(screen.getByTestId("input-invite-emails")).toHaveValue("");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["members", 7] });
  });
  it("names failures, and says what the daily limit did when it was reached", async () => {
    addMutate.mockImplementation((_v, { onSuccess }) => onSuccess({ added: 5, invalid: [], alreadyInClass: 0, sent: 2, failed: 1, limited: true }));
    render(<StudentsTab cohort={cohort} />);
    await userEvent.type(screen.getByTestId("input-invite-emails"), "a@example.edu");
    await userEvent.click(screen.getByTestId("button-send-invites"));
    const summary = screen.getByTestId("text-invite-summary");
    expect(summary).toHaveTextContent("5 added, 2 sent, 1 could not be sent");
    expect(summary).toHaveTextContent("Daily invitation limit reached. The rest are saved as Not sent.");
  });
  it("more than 200 addresses is refused in the page with the server's own sentence, without a call", async () => {
    render(<StudentsTab cohort={cohort} />);
    const many = Array.from({ length: 201 }, (_, i) => `s${i}@example.edu`).join(" ");
    await userEvent.click(screen.getByTestId("input-invite-emails"));
    await userEvent.paste(many);
    await userEvent.click(screen.getByTestId("button-send-invites"));
    expect(addMutate).not.toHaveBeenCalled();
    expect(screen.getByTestId("alert-students-error")).toHaveTextContent("At most 200 addresses at a time.");
  });
  it("a server error shows its sentence in alert-students-error, never a raw message", async () => {
    addMutate.mockImplementation((_v, { onError }) => onError(Object.assign(new Error("HTTP 500 Internal Server Error"), { status: 500, data: { error: "Could not add the invitations." } })));
    render(<StudentsTab cohort={cohort} />);
    await userEvent.type(screen.getByTestId("input-invite-emails"), "a@example.edu");
    await userEvent.click(screen.getByTestId("button-send-invites"));
    const alert = screen.getByTestId("alert-students-error");
    expect(alert).toHaveTextContent("Could not add the invitations.");
    expect(alert.textContent).not.toMatch(/HTTP/);
  });
});
```
`PrepareForClass.test.tsx` (`PrepareForClass({ cohort })`, cohort carries `id`, `linkUrl`, `linkOn`; hooks `useSetCohortLink()` (`mutate({ id, data: { on } }, ...)`) and `useReplaceCohortLink()` (`mutate({ id }, ...)`)):
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const invalidate = vi.fn(); const setLink = vi.fn(); const replaceLink = vi.fn();
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: invalidate }) }));
vi.mock("@workspace/api-client-react", () => ({
  useSetCohortLink: () => ({ mutate: setLink, isPending: false }),
  useReplaceCohortLink: () => ({ mutate: replaceLink, isPending: false }),
  getListCohortsQueryKey: () => ["cohorts"],
}));
import { PrepareForClass } from "@/pages/instructor/PrepareForClass";

const URL1 = "https://app.example.test/join/AbCdEfGhIjKlMnOpQrStUv";
const cohort = (o: object = {}) => ({ id: 7, name: "Logistics 101", linkUrl: URL1, linkOn: true, ...o }) as never;
beforeEach(() => vi.clearAllMocks());

describe("PrepareForClass", () => {
  it("lists the four preparation steps in order", () => {
    render(<PrepareForClass cohort={cohort()} />);
    const items = screen.getByTestId("prepare-steps").querySelectorAll("li");
    expect([...items].map((li) => li.textContent)).toEqual([
      "Create your cohort",
      "Share the class link or send invitations",
      "Check the Students tab",
      "Turn off the labs you are not teaching",
    ]);
  });
  it("shows the class link in a read-only field", () => {
    render(<PrepareForClass cohort={cohort()} />);
    const input = screen.getByTestId("input-class-link");
    expect(input).toHaveValue(URL1);
    expect(input).toHaveAttribute("readonly");
  });
  it("Copy writes the link to the clipboard and says so", async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(navigator.clipboard, "writeText");
    render(<PrepareForClass cohort={cohort()} />);
    await user.click(screen.getByTestId("button-copy-link"));
    expect(spy).toHaveBeenCalledWith(URL1);
    expect(screen.getByTestId("text-copied")).toHaveTextContent("Copied");
  });
  it("Replace asks first, says the old link stops working, and only then replaces", async () => {
    render(<PrepareForClass cohort={cohort()} />);
    await userEvent.click(screen.getByTestId("button-replace-link"));
    expect(screen.getByTestId("text-replace-warning")).toHaveTextContent("The old link stops working immediately.");
    expect(replaceLink).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("button-cancel-replace-link"));
    expect(replaceLink).not.toHaveBeenCalled();
    expect(screen.queryByTestId("text-replace-warning")).toBeNull();
    await userEvent.click(screen.getByTestId("button-replace-link"));
    await userEvent.click(screen.getByTestId("button-confirm-replace-link"));
    expect(replaceLink).toHaveBeenCalledWith({ id: 7 }, expect.anything());
  });
  it("the On/Off switch reflects linkOn and sends the opposite", async () => {
    render(<PrepareForClass cohort={cohort()} />);
    const sw = screen.getByTestId("switch-link-on");
    expect(sw).toHaveAttribute("role", "switch");
    expect(sw).toHaveAttribute("aria-checked", "true");
    await userEvent.click(sw);
    expect(setLink).toHaveBeenCalledWith({ id: 7, data: { on: false } }, expect.anything());
  });
  it("when the link is off it says students cannot join with it", () => {
    render(<PrepareForClass cohort={cohort({ linkOn: false })} />);
    expect(screen.getByTestId("switch-link-on")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByTestId("text-link-off")).toHaveTextContent("The class link is off. Students cannot join with it.");
  });
  it("a successful change refreshes the cohort list; a failure shows its sentence", async () => {
    setLink.mockImplementationOnce((_v, { onSuccess }) => onSuccess({}));
    render(<PrepareForClass cohort={cohort()} />);
    await userEvent.click(screen.getByTestId("switch-link-on"));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["cohorts"] });
    setLink.mockImplementationOnce((_v, { onError }) => onError(Object.assign(new Error("x"), { status: 500, data: { error: "Could not save the link." } })));
    await userEvent.click(screen.getByTestId("switch-link-on"));
    expect(screen.getByTestId("alert-link-error")).toHaveTextContent("Could not save the link.");
  });
});
```
`SignIn.test.tsx` additions (the IPD1.7 `@workspace/api-client-react` mock's `useConfirmRegistration` now spreads a `confirmState` variable, default `{ isPending: false, isError: false }`, reset in `beforeEach`; `window.history.replaceState(null, "", "/")` in `beforeEach` so a previous case's query string cannot leak):
```tsx
describe("SignIn: class link and invite hand-offs (IPD1.10)", () => {
  async function fillAndRegister() {
    await userEvent.type(screen.getByTestId("input-email"), "student@example.edu");
    await userEvent.type(screen.getByTestId("input-password"), "correcthorse");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-register"));
  }
  it("with ?join=abc the register body carries joinLinkCode and the cohort notice is shown", async () => {
    window.history.replaceState(null, "", "/register?join=abc");
    render(<SignIn initialMode="register" />);
    expect(screen.getByTestId("privacy-notice-cohort")).toBeInTheDocument();
    await fillAndRegister();
    expect(mockRegisterMutate).toHaveBeenCalledWith({ data: { email: "student@example.edu", password: "correcthorse", acceptTerms: true, joinLinkCode: "abc" } }, expect.anything());
  });
  it("without ?join the body has no joinLinkCode and there is no cohort notice", async () => {
    render(<SignIn initialMode="register" />);
    expect(screen.queryByTestId("privacy-notice-cohort")).toBeNull();
    await fillAndRegister();
    const body = mockRegisterMutate.mock.calls[0]![0].data;
    expect(body).toEqual({ email: "student@example.edu", password: "correcthorse", acceptTerms: true });
    expect("joinLinkCode" in body).toBe(false);
  });
  it.each(["/join/abc", "/invite"])("a successful LOGIN with ?next=%s navigates there", async (next) => {
    window.history.replaceState(null, "", `/login?next=${next}`);
    mockLoginMutate.mockImplementation((_b, { onSuccess }) => onSuccess({ user: { id: "u1", email: "s@example.edu", role: "student" } }));
    render(<SignIn initialMode="login" />);
    await userEvent.type(screen.getByTestId("input-email"), "s@example.edu");
    await userEvent.type(screen.getByTestId("input-password"), "correcthorse");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-login"));
    expect(mockNavigate).toHaveBeenCalledWith(next, { replace: true });
  });
  it.each(["https://evil.example", "//evil.example", "/admin", "/join/a/../../admin", "/join/", "/invite/extra", "javascript:alert(1)"])("a ?next=%s is ignored: login goes to /", async (next) => {
    window.history.replaceState(null, "", `/login?next=${encodeURIComponent(next)}`);
    mockLoginMutate.mockImplementation((_b, { onSuccess }) => onSuccess({ user: { id: "u1", email: "s@example.edu", role: "student" } }));
    render(<SignIn initialMode="login" />);
    await userEvent.type(screen.getByTestId("input-email"), "s@example.edu");
    await userEvent.type(screen.getByTestId("input-password"), "correcthorse");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-login"));
    expect(mockNavigate).toHaveBeenCalledWith("/", { replace: true });
  });
  it("a confirm answered 409 join_unavailable says the link is gone and that no account was made", async () => {
    window.history.replaceState(null, "", "/register?join=abc");
    mockRegisterMutate.mockImplementation((_b, { onSuccess }) => onSuccess({ pending: true }));
    confirmState = { isPending: false, isError: true, error: Object.assign(new Error("HTTP 409"), { status: 409, data: { error: "join_unavailable" } }) };
    render(<SignIn initialMode="register" />);
    await fillAndRegister();
    const alert = await screen.findByTestId("alert-code-error");
    expect(alert).toHaveTextContent("This class link is no longer available, so your account was not created. Ask your instructor for a new link.");
    expect(alert.textContent).not.toMatch(/join_unavailable|HTTP/);
  });
});
```
`App.test.tsx` additions (stubs next to the others: `vi.mock("@/pages/auth/JoinPage", () => ({ JoinPage: ({ code }: { code: string }) => <div>JoinPage:{code}</div> }));` and `vi.mock("@/pages/auth/InvitePage", () => ({ InvitePage: () => <div>InvitePage</div> }));`):
```tsx
describe("Gate routing: /join/:code and /invite are reachable signed in AND signed out (IPD1.10)", () => {
  it.each([[null], [{ email: "s@example.edu", role: "student" }]])("/join/abc renders the join page with its code, with no redirect (user %j)", (user) => {
    const { history } = renderAt("/join/abc", user);
    expect(screen.getByText("JoinPage:abc")).toBeInTheDocument();
    expect(screen.queryByText("SignInPage:login")).not.toBeInTheDocument();
    expect(history).not.toContain("/login");
  });
  it.each([[null], [{ email: "s@example.edu", role: "student" }]])("/invite renders the invite page with no redirect (user %j)", (user) => {
    const { history } = renderAt("/invite", user);
    expect(screen.getByText("InvitePage")).toBeInTheDocument();
    expect(history).not.toContain("/login");
  });
});
```
Components: `PrivacyNoticeNote.tsx` exports `COHORT_PRIVACY_NOTICE` (placeholder copy pending the owner's Privacy Notice update, spec §15 and Owner decision 2; the line above the constant carries the exact marker comment `// PLACEHOLDER-COPY: owner supplies the final text before the PR merge (IPD1.16 Step 10)`, which IPD1.16 greps for and refuses to merge over: "Your instructor sees counts of how many students in the class were active, solved a lab or got stuck. Groups as small as 2 can be identifiable. Your instructor cannot see your name next to any of it, and cannot read your messages.") and a `PrivacyNoticeNote` component rendering it in `privacy-notice-cohort` with a plain `<a target="_blank" rel="noopener noreferrer" data-testid="link-privacy-notice">` to `/privacy` (the same new-tab pattern as `TermsConsent`). `JoinPage({ code })` testids: `text-join-class`, `text-join-instructor`, `text-join-domain`, `join-inactive`, `button-join-class`, `alert-join-error`, `link-join-login`, `link-join-register`. `InvitePage()` testids: `invite-inactive`, `text-invite-class`, `invite-wrong-email`, `button-accept-invite`, `input-invite-email`, `input-invite-password`, `button-create-invite-account`, `alert-invite-error`, `link-invite-login` (it writes the token to `sessionStorage` on click, then goes to `/login?next=/invite`); both reuse `TermsConsent` (`checkbox-accept-terms`) and `PrivacyNoticeNote`. StudentsTab also exposes `text-no-members` and `alert-students-error`; PrepareForClass also exposes `prepare-steps`, `text-copied`, `text-replace-warning`, `button-confirm-replace-link`, `button-cancel-replace-link`, `text-link-off`, `alert-link-error`. `JoinPage.tsx`, `InvitePage.tsx` per the tests, using `useGetCurrentAuthUser` for the session, `useGetJoinLinkInfo(code)` (a 404 is the inactive state, not an error toast), `describeWriteError` for any other failure. `InvitePage` stores the token in `sessionStorage` key `nos_invite_token` before the login detour and reads it back when the fragment is empty. `SignIn.tsx` (the confirm error mapping also turns `data.error === "join_unavailable"` into "This class link is no longer available, so your account was not created. Ask your instructor for a new link.", shown by `CodeStep` in `alert-code-error`): read `new URLSearchParams(window.location.search)` once for `join` and `next`; `next` is honoured only when it matches `/^\/(join\/[A-Za-z0-9_-]+|invite)$/`; the register body adds `joinLinkCode` only when `join` is present; the notice shows when `join` is present. Testids the components MUST expose (IPD1.14's Playwright spec drives them): PrepareForClass `input-class-link` (read-only input holding `linkUrl`), `button-copy-link`, `button-replace-link`, `switch-link-on` (role switch); StudentsTab `input-invite-emails` (textarea), `button-send-invites`, `text-invite-summary`, per row `member-row-<id>`, `member-status-<id>`, `button-resend-<id>`, `button-cancel-<id>`, `button-remove-<id>`. `App.tsx`: `<Route path="/join/:code">` and `<Route path="/invite">`, both rendering their page whatever `user` is (the page owns the signed-out branch). `PrepareForClass.tsx` and `StudentsTab.tsx` per the tests; `InstructorPanel.tsx`: `ThisWeek` renders `<PrepareForClass cohort={cohort} />` above the joined line, and `TABS` gains `["students", "Students", StudentsTab]`.

- [ ] **Step 7: Run, sweep, gate, changelog, commit**

Run `pnpm --filter studio test` and `pnpm --filter api-server test`; `rg -n "joinLinkCode|inviteToken|/invite" artifacts/studio/e2e` (none expected). `DATABASE_URL=... pnpm gate`. Changelog `### IPD1.10: class link, join, invites and roster` (the three findings; "production: `cohorts` and `cohort_members` must exist before deploy (IPD1.16)"). Commit `[IPD1.10] add the class link, invites, roster and privacy notice`.

**Definition of Done:** every join rule, the one-open-class switch, 10 concurrent-join iterations, invite tokens (hashed, single use, fragment link, never in the subject, a log or the roster), the 500 a day cap and the status table proven against Postgres, two falsified; Orval regenerated with the spec; all new studio tests green; `pnpm gate` green; changelog appended.

## Task IPD1.11: Labs on or off per class (`lockedFor`)

**Role:** backend-engineer (middleware, every call site, instructor route, auth payload, OpenAPI); frontend-engineer edits the studio half in the same worktree; ONE commit. **Overkill check:** no; the existing lock is global (`manifest.capabilities.locked`) and a per-class lock must be decided per user at the one server check; the guard test already proves that a call site cannot forget it. **Hard rule 5 ordering is preserved:** the lock check stays AFTER the ownership 404 and BEFORE any write.

**Files:**
- Modify: `artifacts/api-server/src/middlewares/lockedModel.ts`
- Modify (every call site, 31 occurrences; `rg -n "isModelLocked\(" artifacts/api-server/src/routes`): `routes/scenarios.ts` (`:203`, `:210`, `:224`, `:259`, `:315`, `:369`, `:402`, `:506`, `:570`, `:606`, `:636`, `:659`, `:683`, `:764`, `:1753`, `:1828`, `:2110`), `routes/watbot.ts` (`:123`, `:158`, `:229`), `routes/superNetwork.ts` (`:34`, `:69`), `routes/distanceBands.ts` (`:40`, `:99`)
- Modify: `artifacts/api-server/src/routes/instructor.ts` (`PATCH /cohorts/:id/models`), `artifacts/api-server/src/services/cohorts.ts` (`cohortJson` gains `modelsOff`), `artifacts/api-server/src/services/authUser.ts`, `artifacts/api-server/src/routes/auth.ts` (five response sites), `artifacts/api-server/src/routes/emailCodes.ts` and `routes/cohortJoin.ts` (confirm and invite sign-up responses)
- Modify: `lib/api-spec/openapi.yaml` + Orval regen
- Create (studio): `src/lib/chapterLock.ts`, `src/pages/instructor/ModelsTab.tsx`, `src/components/workspace/watbot/CohortPrivacyBanner.tsx`
- Modify (studio): `src/App.tsx`, `src/pages/Landing.tsx`, `src/pages/instructor/InstructorPanel.tsx` (tab), `src/components/workspace/watbot/WatBotPanel.tsx`
- Test: `artifacts/api-server/src/__tests__/lockedFor.test.ts`; rewrite `lockedModelGuards.test.ts`; studio `chapterLock.test.ts`, `ModelsTab.test.tsx`, `CohortPrivacyBanner.test.tsx`, additions to `Landing.lockedRendering.test.tsx`, `App.test.tsx`

**Interfaces:**
- Produces (`lockedModel.ts`): `lockedFor(req: Request, modelId: string | null | undefined): Promise<boolean>`; `modelsOffFor(req: Request): Promise<readonly string[]>` (one indexed query per request, memoised on `req.cohortModelsOff`); `isLockedWith(modelsOff: readonly string[], modelId: string | null | undefined): boolean` (pure, for list filtering). `isModelLocked` and `setLockedModelsForTests` stay exactly as they are.
- Produces (`services/authUser.ts`): `authUserPayload(user): Promise<{ id; email; role; labsOff: string[]; cohort: { id: number; name: string } | null }>` replacing every `toAuthUser(user)` response site (empty `labsOff` and `cohort: null` for a student with no class and for instructors and admins).
- Produces (OpenAPI/hooks): `AuthUser` gains OPTIONAL `labsOff: string[]` and `cohort: { id, name } | null`; `Cohort` gains required `modelsOff: string[]`; `useSetCohortModels`.
- Studio: `isChapterLocked(chapter: Chapter, labsOff?: readonly string[]): boolean`, `lockReason(chapter, labsOff): "site" | "instructor" | null`.

**Finding (hard rule 8):** the spec writes `lockedFor(userId, modelId)` and asks it to memoise on `req`; memoising needs the request, so the signature is `lockedFor(req, modelId)`.

- [ ] **Step 1: Rewrite the guard test first (it must fail on the current routes)**

In `__tests__/lockedModelGuards.test.ts` change every `"isModelLocked("` to `"lockedFor("` (the three `includes`/`indexOf` calls at `:56`, `:67`, `:85`) and update the header comment's sample line to `if (await lockedFor(req, <row>.modelId)) { respondLocked(res); return; }`; the list case at `:86` becomes `expect(list).toMatch(/modelsOffFor\(|lockedFor\(/)` (the list filters with `isLockedWith`). Append:
```ts
describe("no route reaches the manifest-only lock directly (IPD1.11)", () => {
  // A route that calls isModelLocked(...) directly silently ignores a class's turned-off labs. The allow-list is empty on purpose.
  const ALLOWED: string[] = [];
  const strip = (s: string) => s.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  const files = ["scenarios.ts", "watbot.ts", "superNetwork.ts", "distanceBands.ts", "solveHistory.ts", "landingSummary.ts", "dataset.ts", "models.ts", "referenceDistances.ts", "referenceCosts.ts"];
  it("calls isModelLocked( nowhere under routes/ (comments excluded)", () => {
    const offenders = files.filter((f) => !ALLOWED.includes(f) && strip(readFileSync(join(ROUTES, f), "utf8")).includes("isModelLocked("));
    expect(offenders).toEqual([]);
  });
  it("lockedFor( appears at least 25 times across the guarded files (non-vacuity)", () => {
    const n = ["scenarios.ts", "watbot.ts", "superNetwork.ts", "distanceBands.ts"].reduce((a, f) => a + (readFileSync(join(ROUTES, f), "utf8").match(/lockedFor\(/g) ?? []).length, 0);
    expect(n).toBeGreaterThanOrEqual(25);
  });
});
```
Run `pnpm --filter api-server exec vitest run src/__tests__/lockedModelGuards.test.ts`: FAIL (handlers still call `isModelLocked(`).

- [ ] **Step 2: Failing real-Postgres behaviour test**

Create `__tests__/lockedFor.test.ts`:
```ts
import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, pool, cohortsTable, cohortMembersTable } from "@workspace/db";
vi.mock("../lib/email.js", () => ({ sendEmail: vi.fn().mockResolvedValue(undefined) }));
import app from "../app.js";
import { acct, cohortFor, open, cleanup } from "./fixtures/cohortFixtures.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { setLockedModelsForTests, modelsOffFor, lockedFor, isLockedWith } from "../middlewares/lockedModel.js";
import { MODEL_DEFAULT_INPUTS } from "../services/changedInputs.js";

const PM = { ...MODEL_DEFAULT_INPUTS["p-median-us"]!, addedWarehouses: [], addedCustomers: [], distanceOverrides: [] };
const TC = MODEL_DEFAULT_INPUTS["transport-coal"]!;
beforeEach(() => { resetLoginRateLimiterForTests(); setLockedModelsForTests([]); });
afterAll(async () => { setLockedModelsForTests(null); await cleanup(); });
const setOff = (i: { cookie: string }, id: number, modelsOff: string[]) => request(app).patch(`/api/instructor/cohorts/${id}/models`).set("Cookie", i.cookie).send({ modelsOff });
const mk = (s: { cookie: string }, modelId: string, inputs: object) => request(app).post("/api/scenarios").set("Cookie", s.cookie).send({ name: "ipd111", modelId, inputs });

describe("a class's turned-off labs lock for its members only", () => {
  it("create, read, list and WatBot are 403 'This chapter is locked.' for a member; other labs and non-members are unaffected", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const member = await acct(); const outsider = await acct();
    await request(app).post(`/api/join/${c.code}`).set("Cookie", member.cookie).send().expect(200);
    const before = await mk(member, "p-median-us", PM); expect(before.status).toBe(201);
    expect((await setOff(i, c.id, ["p-median-us"])).status).toBe(200);
    const locked = await mk(member, "p-median-us", PM);
    expect(locked.status).toBe(403); expect(locked.body).toEqual({ error: "This chapter is locked." });
    expect((await request(app).get(`/api/scenarios/${before.body.id}`).set("Cookie", member.cookie)).status).toBe(403);
    expect((await request(app).get("/api/scenarios").set("Cookie", member.cookie)).body.map((s: { id: number }) => s.id)).not.toContain(before.body.id);
    expect((await request(app).post("/api/watbot/conversations").set("Cookie", member.cookie).send({ modelId: "p-median-us" })).status).toBe(403);
    expect((await mk(member, "transport-coal", TC)).status).toBe(201);          // another lab is on
    expect((await mk(outsider, "p-median-us", PM)).status).toBe(201);            // not a member: unaffected
    expect((await request(app).get("/api/scenarios").set("Cookie", i.cookie)).status).toBe(200); // the instructor is never locked by their own class
  });
  it("ownership comes first: a member with the lab off asking for ANOTHER user's scenario still gets 404, never 403", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const member = await acct(); const other = await acct();
    await request(app).post(`/api/join/${c.code}`).set("Cookie", member.cookie).send().expect(200);
    const theirs = await mk(other, "p-median-us", PM);
    await setOff(i, c.id, ["p-median-us"]);
    for (const [m, p] of [["get", `/api/scenarios/${theirs.body.id}`], ["delete", `/api/scenarios/${theirs.body.id}`]] as const) {
      const res = await (request(app) as unknown as Record<string, (u: string) => request.Test>)[m]!(p).set("Cookie", member.cookie);
      expect(res.status, `${m}`).toBe(404);
    }
  });
  it("leaving the class lifts the lock, and moving to a class with the lab on changes the answer (one membership at a time)", async () => {
    const i = await acct("instructor"); const a = await cohortFor(i, { name: "A" }); const b = await cohortFor(i, { name: "B" }); const s = await acct();
    await setOff(i, a.id, ["p-median-us"]);
    await request(app).post(`/api/join/${a.code}`).set("Cookie", s.cookie).send().expect(200);
    expect((await mk(s, "p-median-us", PM)).status).toBe(403);
    await request(app).post(`/api/join/${b.code}`).set("Cookie", s.cookie).send().expect(200);
    expect((await open(s.id)).map((r) => r.cohort_id)).toEqual([b.id]);
    expect((await mk(s, "p-median-us", PM)).status).toBe(201);
  });
  it("the manifest lock still wins for everyone (the existing seam)", async () => {
    setLockedModelsForTests(["transport-coal"]);
    const s = await acct();
    expect((await mk(s, "transport-coal", TC)).status).toBe(403);
  });
});

describe("modelsOffFor memoises on the request: one query per request", () => {
  it("a second call with the same req object does not query again", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct();
    await request(app).post(`/api/join/${c.code}`).set("Cookie", s.cookie).send().expect(200);
    await setOff(i, c.id, ["max-coverage-us"]);
    const req = { userId: s.id } as never;
    const spy = vi.spyOn(db, "select");
    expect(await modelsOffFor(req)).toEqual(["max-coverage-us"]);
    expect(await lockedFor(req, "max-coverage-us")).toBe(true);
    expect(await lockedFor(req, "p-median-us")).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    expect(isLockedWith(["a"], "a")).toBe(true);
    expect(isLockedWith(["a"], "b")).toBe(false);
    expect(isLockedWith([], undefined)).toBe(false);
  });
});

describe("PATCH /instructor/cohorts/:id/models", () => {
  it("validates every id against the loaded manifests (422 on an unknown id, nothing saved), persists, and touches the cohort", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const bad = await setOff(i, c.id, ["p-median-us", "no-such-model"]);
    expect(bad.status).toBe(422);
    expect(bad.body).toEqual({ error: "Unknown lab: no-such-model." });
    expect((await db.select().from(cohortsTable).where(eq(cohortsTable.id, c.id)))[0]!.modelsOff).toEqual([]);
    await db.update(cohortsTable).set({ touchedAt: new Date(Date.now() - 80 * 86_400_000) }).where(eq(cohortsTable.id, c.id));
    const ok = await setOff(i, c.id, ["p-median-us", "p-median-us", "transport-coal"]);
    expect(ok.status).toBe(200);
    expect(ok.body.modelsOff).toEqual(["p-median-us", "transport-coal"]); // de-duplicated, order kept
    expect(Math.abs((await db.select().from(cohortsTable).where(eq(cohortsTable.id, c.id)))[0]!.touchedAt.getTime() - Date.now())).toBeLessThan(60_000);
  });
});

describe("the auth payload tells the studio which labs are off (spec §4.4)", () => {
  it("GET /auth/user, login and confirm carry labsOff and cohort; a student with no class, an instructor and an admin get [] and null", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i, { name: "Class Z" }); const s = await acct(); const lone = await acct(); const admin = await acct("admin");
    await request(app).post(`/api/join/${c.code}`).set("Cookie", s.cookie).send().expect(200);
    await setOff(i, c.id, ["p-median-us"]);
    const me = await request(app).get("/api/auth/user").set("Cookie", s.cookie);
    expect(me.body.user).toMatchObject({ labsOff: ["p-median-us"], cohort: { id: c.id, name: "Class Z" } });
    const login = await request(app).post("/api/auth/login").send({ email: s.email, password: "correct horse battery" });
    expect(login.body.user).toMatchObject({ labsOff: ["p-median-us"], cohort: { id: c.id, name: "Class Z" } });
    for (const u of [lone, i, admin]) {
      expect((await request(app).get("/api/auth/user").set("Cookie", u.cookie)).body.user).toMatchObject({ labsOff: [], cohort: null });
    }
    expect((await request(app).get("/api/auth/user")).body).toEqual({ user: null });
  });
});
```
Run: FAIL (`lockedFor` etc. missing; `PATCH /models` 404).

- [ ] **Step 3: Middleware, then the mechanical call-site change**

Append to `middlewares/lockedModel.ts` (imports `and, eq, isNotNull, isNull` from drizzle-orm; `db, cohortsTable, cohortMembersTable` from `@workspace/db`; `Request` from express):
```ts
declare global { namespace Express { interface Request { cohortModelsOff?: readonly string[] } } }

/** The labs the caller's open class turned off. One indexed query, memoised on the request. Instructors and admins are never members, so they get []. */
export async function modelsOffFor(req: Request): Promise<readonly string[]> {
  if (req.cohortModelsOff) return req.cohortModelsOff;
  if (!req.userId) return (req.cohortModelsOff = []);
  const [row] = await db.select({ off: cohortsTable.modelsOff }).from(cohortMembersTable)
    .innerJoin(cohortsTable, eq(cohortsTable.id, cohortMembersTable.cohortId))
    .where(and(eq(cohortMembersTable.userId, req.userId), isNotNull(cohortMembersTable.joinedAt), isNull(cohortMembersTable.leftAt))).limit(1);
  return (req.cohortModelsOff = row?.off ?? []);
}

/** Pure: the manifest lock OR membership in a given turned-off list (for filtering a list without a query per row). */
export const isLockedWith = (modelsOff: readonly string[], modelId: string | null | undefined): boolean =>
  !!modelId && (isModelLocked(modelId) || modelsOff.includes(modelId));

/** True when `modelId` is locked FOR THIS CALLER: manifest-locked, or turned off by the caller's class (spec §4.4). */
export async function lockedFor(req: Request, modelId: string | null | undefined): Promise<boolean> {
  if (!modelId) return false;
  if (isModelLocked(modelId)) return true;
  return (await modelsOffFor(req)).includes(modelId);
}
```
(a database failure throws, Express 5 forwards it to the error handler as a 500: the lock fails CLOSED, never open.) Then, from the repo root:
```bash
for f in scenarios watbot superNetwork distanceBands; do
  perl -0pi -e 's/isModelLocked\(((?:[^()]|\([^()]*\))*)\)/await lockedFor(req, $1)/g' artifacts/api-server/src/routes/$f.ts
  perl -0pi -e 's/import \{ isModelLocked, respondLocked \}/import { lockedFor, modelsOffFor, isLockedWith, respondLocked }/' artifacts/api-server/src/routes/$f.ts
done
rg -n "isModelLocked|lockedFor\(" artifacts/api-server/src/routes | head -50
```
Then fix by hand the one expression the regex mis-shapes: `routes/scenarios.ts` `:210` `const visibleRows = rows.filter(row => !isModelLocked(row.modelId));` becomes `const off = await modelsOffFor(req);` followed by `const visibleRows = rows.filter(row => !isLockedWith(off, row.modelId));`; and the two conditional forms `modelId && await lockedFor(...)` / `existing && await lockedFor(...)` need no change. A `lockedFor` inside a non-async callback (for example inside `.filter(...)`) is the only compile error to expect: `pnpm --filter api-server run typecheck` names each. Update the comment at `scenarios.ts:303` that quotes `isModelLocked` to name `lockedFor`. Run the guard test: PASS (the "after a write" ordering test now measures `lockedFor(`).

- [ ] **Step 4: Cohort models route, auth payload, OpenAPI**

`routes/instructor.ts`:
```ts
instructor.patch("/cohorts/:id/models", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  const body = SetCohortModelsBody.safeParse(req.body);
  if (!body.success) { res.status(422).json({ error: "Send the list of labs to turn off." }); return; }
  const unknown = body.data.modelsOff.find((id) => !KNOWN_MODEL_IDS.includes(id));
  if (unknown !== undefined) { res.status(422).json({ error: `Unknown lab: ${unknown}.` }); return; }
  const modelsOff = [...new Set(body.data.modelsOff)];
  try {
    const row = await withTouch(cohort.id, async (tx) => (await tx.update(cohortsTable).set({ modelsOff }).where(eq(cohortsTable.id, cohort.id)).returning())[0]!);
    res.json(SetCohortModelsResponse.parse(cohortJson(row, await joinedCount(row.id))));
  } catch { logger.error({ step: "cohort-models" }, "models update failed"); res.status(500).json({ error: "Could not save the labs." }); }
});
```
(`KNOWN_MODEL_IDS` from `../registry/modelRegistry.js`.) `cohortJson` adds `modelsOff: c.modelsOff`. `services/authUser.ts` adds:
```ts
export async function authUserPayload(user: { id: string; email: string | null; role: string }) {
  const base = toAuthUser(user);
  if (base.role !== "student") return { ...base, labsOff: [] as string[], cohort: null };
  const [row] = await db.select({ id: cohortsTable.id, name: cohortsTable.name, off: cohortsTable.modelsOff }).from(cohortMembersTable)
    .innerJoin(cohortsTable, eq(cohortsTable.id, cohortMembersTable.cohortId))
    .where(and(eq(cohortMembersTable.userId, user.id), isNotNull(cohortMembersTable.joinedAt), isNull(cohortMembersTable.leftAt))).limit(1);
  return { ...base, labsOff: row?.off ?? [], cohort: row ? { id: row.id, name: row.name } : null };
}
```
and every response site that built `{ user: toAuthUser(user) }` (login, reset-password, GET /auth/user, confirm, register/invite) becomes `{ user: await authUserPayload(user) }`; keep `toAuthUser` for the helper above. OpenAPI: `AuthUser.properties` gains
```yaml
        labsOff: { type: array, items: { type: string }, description: Lab model ids the user's class turned off. Empty for a student with no class, and for instructors and admins. }
        cohort: { type: object, nullable: true, required: [id, name], properties: { id: { type: integer }, name: { type: string } }, description: The student's open class, if any. }
```
(both optional in the schema so existing studio fixtures keep compiling; the server always sends them), `Cohort` gains required `modelsOff`, and a new operation `setCohortModels`: `PATCH /instructor/cohorts/{id}/models`, body `SetCohortModelsBody { modelsOff: array of string }`, responses `200 Cohort`, `404`, `422 ErrorEnvelope`. Run codegen and confirm names (`SetCohortModelsBody`, `SetCohortModelsResponse`, `useSetCohortModels`). Run `lockedFor.test.ts`, `lockedModelGuards.test.ts`, `instructorOwnership.test.ts`, `auth.test.ts` (its mocked `login` cases now call `authUserPayload`, which queries `cohortMembersTable` for a student: extend the mock's `usersTable` factory entries with `cohortsTable: {}, cohortMembersTable: {}` and make `mockDb.select` return the same empty chain, which yields `labsOff: []`; do NOT loosen any assertion). Expected: all PASS. Falsify: make `modelsOffFor` return `[]` always; the member 403 case must fail; revert.

- [ ] **Step 5: Studio: failing tests, then code**

`src/lib/chapterLock.ts`:
```ts
import type { Chapter } from "@/lib/chapters";

/** The chapter is locked for THIS user: the site locked it (chapters.ts, mirrored in the manifest), or their instructor turned it off. */
export const isChapterLocked = (c: Chapter, labsOff: readonly string[] = []): boolean => c.locked === true || labsOff.includes(c.modelId);
export const lockReason = (c: Chapter, labsOff: readonly string[] = []): "site" | "instructor" | null =>
  c.locked === true ? "site" : labsOff.includes(c.modelId) ? "instructor" : null;
export const LOCK_COPY = { site: "This chapter is locked.", instructor: "Your instructor has turned this lab off" } as const;
```
Tests (write first). **`ModelsTab` and `CohortPrivacyBanner` stay behaviour-specified; the tests below are written out in full and pin them completely.**

`chapterLock.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import type { Chapter } from "@/lib/chapters";
import { isChapterLocked, lockReason, LOCK_COPY } from "@/lib/chapterLock";

// `as unknown as Chapter`: the fixtures sit OUTSIDE the closed StudioModelType union on purpose (see Landing.lockedRendering.test.tsx).
const open = { path: "/c-open", modelId: "fixture-open-model" } as unknown as Chapter;
const site = { path: "/c-site", modelId: "fixture-site-model", locked: true } as unknown as Chapter;

describe("chapterLock", () => {
  it("an unlocked chapter with no class locks is open", () => {
    expect(isChapterLocked(open)).toBe(false);
    expect(lockReason(open)).toBeNull();
  });
  it("labsOff defaults to [] (a caller with no class)", () => {
    expect(isChapterLocked(open, undefined)).toBe(false);
    expect(lockReason(open, undefined)).toBeNull();
  });
  it("a lab the instructor turned off is locked, with the instructor reason", () => {
    expect(isChapterLocked(open, ["fixture-open-model"])).toBe(true);
    expect(lockReason(open, ["fixture-open-model"])).toBe("instructor");
  });
  it("another lab in labsOff does not lock this one", () => {
    expect(isChapterLocked(open, ["some-other-model"])).toBe(false);
  });
  it("the site lock wins, and reads 'site' even when the instructor also turned the lab off", () => {
    expect(isChapterLocked(site)).toBe(true);
    expect(lockReason(site)).toBe("site");
    expect(lockReason(site, ["fixture-site-model"])).toBe("site");
  });
  it("the two copies are the contract strings", () => {
    expect(LOCK_COPY).toEqual({ site: "This chapter is locked.", instructor: "Your instructor has turned this lab off" });
  });
});
```
`Landing.lockedRendering.test.tsx` addition (change the file's `renderLanding()` to `renderLanding(props: { labsOff?: string[] } = {})` rendering `<Landing {...props} />`, then append):
```tsx
describe("Landing: a lab the instructor turned off (labsOff)", () => {
  const OFF = "Your instructor has turned this lab off";
  const offProps = { labsOff: [OPEN_CHAPTER.modelId] };

  it("the card renders but is inert, greyed and labelled Locked, with the instructor copy as its title", () => {
    renderLanding(offProps);
    expect(screen.getByText(/Fixture Open Lab/)).toBeInTheDocument();
    expect(screen.queryByTestId(`link-${OPEN_CHAPTER.path}`)).not.toBeInTheDocument();
    expect(screen.getByTestId(`locked-${OPEN_CHAPTER.path}`)).toHaveAttribute("title", OFF);
    expect(screen.getByTestId(`landing-card-${OPEN_CHAPTER.modelId}`)).toHaveAttribute("data-locked", "true");
    expect(screen.getByTestId(`landing-card-locked-${OPEN_CHAPTER.modelId}`)).toHaveTextContent("Locked");
  });
  it("a Recent-Solves row for that lab is inert with the same title (the lock holds on both entry points)", () => {
    mockUseGetSolveHistory.mockReturnValue({ data: [historyRow(30, 9, OPEN_CHAPTER.modelId, "Open Base")] });
    renderLanding(offProps);
    expect(screen.getByText("Open Base")).toBeInTheDocument();
    expect(screen.queryByTestId("link-solve-history-30")).not.toBeInTheDocument();
    expect(screen.getByTestId("locked-solve-history-30")).toHaveAttribute("title", OFF);
  });
  it("the site-locked chapter keeps its own lock copy, not the instructor's", () => {
    renderLanding(offProps);
    expect(screen.getByTestId(`locked-${LOCKED_CHAPTER.path}`)).not.toHaveAttribute("title", OFF);
  });
  it("with no labsOff (or an unrelated id) the open chapter is untouched", () => {
    renderLanding({ labsOff: ["some-other-model"] });
    expect(screen.getByTestId(`link-${OPEN_CHAPTER.path}`)).toHaveAttribute("href", OPEN_CHAPTER.path);
    expect(screen.getByTestId(`landing-card-${OPEN_CHAPTER.modelId}`)).not.toHaveAttribute("data-locked");
  });
});
```
`App.test.tsx` addition (the file's `renderAt` user type already carries `role?: string` from IPD1.9; add `labsOff?: string[]`; the real `CHAPTERS` are used, `/chapter-3` is `p-median-us` and `/chapter-4` is `max-coverage-us`):
```tsx
describe("Gate routing: a lab the instructor turned off (IPD1.11)", () => {
  it("sends a student home from the chapter route, like a site-locked chapter", () => {
    const { history } = renderAt("/chapter-3", { email: "s@example.edu", role: "student", labsOff: ["p-median-us"] });
    expect(screen.getByText("LandingPage")).toBeInTheDocument();
    expect(screen.queryByText("WorkspacePage")).not.toBeInTheDocument();
    expect(history.at(-1)).toBe("/");
  });
  it("another lab in labsOff does not affect this chapter", () => {
    renderAt("/chapter-3", { email: "s@example.edu", role: "student", labsOff: ["max-coverage-us"] });
    expect(screen.getByText("WorkspacePage")).toBeInTheDocument();
  });
  it("a user with no labsOff field at all (an older payload) still reaches the chapter", () => {
    renderAt("/chapter-3", { email: "s@example.edu", role: "student" });
    expect(screen.getByText("WorkspacePage")).toBeInTheDocument();
  });
  it("a signed-out visitor still goes to /login first (the lock never reveals that the route exists)", () => {
    renderAt("/chapter-3", null);
    expect(screen.getByText("SignInPage:login")).toBeInTheDocument();
  });
});
```
(The file's Landing stub receives the props; extend it to `Landing: ({ labsOff }: { labsOff?: string[] }) => <div data-testid="landing-stub" data-labs-off={(labsOff ?? []).join(",")}>LandingPage</div>` and add one case: `renderAt("/", { email: "s@example.edu", role: "student", labsOff: ["p-median-us"] })` gives `data-labs-off="p-median-us"`.)

`ModelsTab.test.tsx` (`ModelsTab({ cohort })`; the cohort carries `id` and `modelsOff`; hook `useSetCohortModels()` called as `mutate({ id, data: { modelsOff } }, ...)`):
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Chapter } from "@/lib/chapters";

const { CH } = vi.hoisted(() => ({
  CH: [
    { path: "/c-a", modelId: "fixture-a", chapter: "Chapter 90", title: "Lab A" },
    { path: "/c-b", modelId: "fixture-b", chapter: "Chapter 91", title: "Lab B" },
    { path: "/c-h", modelId: "fixture-hidden", chapter: "Chapter 92", title: "Hidden Lab", hiddenFromLanding: true },
    { path: "/c-s", modelId: "fixture-site", chapter: "Chapter 93", title: "Site Locked Lab", locked: true },
  ] as unknown as Chapter[],
}));
vi.mock("@/lib/chapters", () => ({ CHAPTERS: CH }));
const invalidate = vi.fn(); const setModels = vi.fn();
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: invalidate }) }));
vi.mock("@workspace/api-client-react", () => ({
  useSetCohortModels: () => ({ mutate: setModels, isPending: false }),
  getListCohortsQueryKey: () => ["cohorts"],
}));
import { ModelsTab } from "@/pages/instructor/ModelsTab";

const cohort = (modelsOff: string[] = []) => ({ id: 7, name: "Logistics 101", modelsOff }) as never;
beforeEach(() => vi.clearAllMocks());

describe("ModelsTab", () => {
  it("one switch per lab the instructor can control: hidden and site-locked chapters are not offered", () => {
    render(<ModelsTab cohort={cohort()} />);
    expect(screen.getByTestId("lab-switch-fixture-a")).toBeInTheDocument();
    expect(screen.getByTestId("lab-switch-fixture-b")).toBeInTheDocument();
    expect(screen.queryByTestId("lab-switch-fixture-hidden")).toBeNull();
    expect(screen.queryByTestId("lab-switch-fixture-site")).toBeNull();
  });
  it("a lab is ON (checked) unless it is in modelsOff, so a new lab starts on", () => {
    render(<ModelsTab cohort={cohort(["fixture-b"])} />);
    expect(screen.getByTestId("lab-switch-fixture-a")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("lab-switch-fixture-b")).toHaveAttribute("aria-checked", "false");
  });
  it("turning a lab off sends the FULL new array", async () => {
    render(<ModelsTab cohort={cohort()} />);
    await userEvent.click(screen.getByTestId("lab-switch-fixture-a"));
    expect(setModels).toHaveBeenCalledWith({ id: 7, data: { modelsOff: ["fixture-a"] } }, expect.anything());
  });
  it("turning a second lab off keeps the first; turning one back on removes only it", async () => {
    const { unmount } = render(<ModelsTab cohort={cohort(["fixture-b"])} />);
    await userEvent.click(screen.getByTestId("lab-switch-fixture-a"));
    expect(setModels).toHaveBeenLastCalledWith({ id: 7, data: { modelsOff: ["fixture-b", "fixture-a"] } }, expect.anything());
    unmount();
    render(<ModelsTab cohort={cohort(["fixture-b", "fixture-a"])} />);
    await userEvent.click(screen.getByTestId("lab-switch-fixture-b"));
    expect(setModels).toHaveBeenLastCalledWith({ id: 7, data: { modelsOff: ["fixture-a"] } }, expect.anything());
  });
  it("says saved scenarios are untouched and new labs start on", () => {
    render(<ModelsTab cohort={cohort()} />);
    expect(screen.getByTestId("text-models-note")).toHaveTextContent("Saved scenarios are untouched. New labs start on.");
  });
  it("a successful save refreshes the cohort list; a failure shows its sentence, never a raw message", async () => {
    setModels.mockImplementationOnce((_v, { onSuccess }) => onSuccess({}));
    render(<ModelsTab cohort={cohort()} />);
    await userEvent.click(screen.getByTestId("lab-switch-fixture-a"));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["cohorts"] });
    setModels.mockImplementationOnce((_v, { onError }) => onError(Object.assign(new Error("HTTP 422 Unprocessable Entity"), { status: 422, data: { error: "Unknown lab: fixture-a." } })));
    await userEvent.click(screen.getByTestId("lab-switch-fixture-a"));
    const alert = screen.getByTestId("alert-models-error");
    expect(alert).toHaveTextContent("Unknown lab: fixture-a.");
    expect(alert.textContent).not.toMatch(/HTTP/);
  });
});
```
`CohortPrivacyBanner.test.tsx` (`CohortPrivacyBanner()` takes no props; it reads `useGetCurrentAuthUser().data.user.cohort`, remembers a dismissal under `localStorage["nos_cohort_notice_<cohortId>"]`, and renders `PrivacyNoticeNote` in `cohort-privacy-banner` with a `button-dismiss-cohort-notice`):
```tsx
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

let me: { data?: { user: unknown } };
vi.mock("@workspace/api-client-react", () => ({ useGetCurrentAuthUser: () => me }));
import { CohortPrivacyBanner } from "@/components/workspace/watbot/CohortPrivacyBanner";
import { COHORT_PRIVACY_NOTICE } from "@/components/PrivacyNoticeNote";

const member = (cohortId: number) => ({ data: { user: { id: "u1", email: "s@example.edu", role: "student", labsOff: [], cohort: { id: cohortId, name: "Logistics 101" } } } });
beforeEach(() => { localStorage.clear(); me = member(4); });
afterEach(() => vi.restoreAllMocks());

describe("CohortPrivacyBanner", () => {
  it("renders nothing for a user with no cohort, and for a signed-out visitor", () => {
    me = { data: { user: { id: "u1", email: "s@example.edu", role: "student", labsOff: [], cohort: null } } };
    const { unmount } = render(<CohortPrivacyBanner />);
    expect(screen.queryByTestId("cohort-privacy-banner")).toBeNull();
    unmount();
    me = { data: { user: null } };
    render(<CohortPrivacyBanner />);
    expect(screen.queryByTestId("cohort-privacy-banner")).toBeNull();
  });
  it("shows the notice to a class member on first open", () => {
    render(<CohortPrivacyBanner />);
    expect(screen.getByTestId("cohort-privacy-banner")).toHaveTextContent(COHORT_PRIVACY_NOTICE);
  });
  it("Dismiss hides it and remembers it for THIS cohort only", async () => {
    const { unmount } = render(<CohortPrivacyBanner />);
    await userEvent.click(screen.getByTestId("button-dismiss-cohort-notice"));
    expect(screen.queryByTestId("cohort-privacy-banner")).toBeNull();
    expect(localStorage.getItem("nos_cohort_notice_4")).not.toBeNull();
    unmount();
    const reopened = render(<CohortPrivacyBanner />);                 // reopened: remembered
    expect(screen.queryByTestId("cohort-privacy-banner")).toBeNull();
    reopened.unmount();
    me = member(5);                                                   // a different cohort: shown again
    render(<CohortPrivacyBanner />);
    expect(screen.getByTestId("cohort-privacy-banner")).toBeInTheDocument();
  });
  it("with storage that throws it shows every time, never throws, and still hides after Dismiss in this session", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
    const { unmount } = render(<CohortPrivacyBanner />);
    expect(screen.getByTestId("cohort-privacy-banner")).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("button-dismiss-cohort-notice"));
    expect(screen.queryByTestId("cohort-privacy-banner")).toBeNull();
    unmount();
    render(<CohortPrivacyBanner />);                                  // a new open: shown again (it never fails closed)
    expect(screen.getByTestId("cohort-privacy-banner")).toBeInTheDocument();
  });
});
``` Implementation: `Landing` takes `labsOff?: string[]` (default `[]`) and replaces its two `c.locked === true` / `chapterForModelId(...)?.locked === true` tests with `isChapterLocked(...)`, using `LOCK_COPY[lockReason(...)]` for the `title`; `App.tsx` passes `labsOff={user.labsOff ?? []}` to `<Landing />` and uses `isChapterLocked(c, user?.labsOff ?? [])` in the chapter `Route` (a locked chapter's route STAYS registered, per the file's own rule). `ModelsTab.tsx` lists `CHAPTERS.filter((c) => !c.hiddenFromLanding && !c.locked)` with a `Switch` (`@/components/ui/switch`) per lab, `data-testid={`lab-switch-${c.modelId}`}`, a `text-models-note` paragraph ("Saved scenarios are untouched. New labs start on."), `alert-models-error` for a failed save (`describeWriteError`), and a successful save invalidates `getListCohortsQueryKey()`; `InstructorPanel.TABS` gains `["models", "Models", ModelsTab]`. `CohortPrivacyBanner.tsx` uses `useGetCurrentAuthUser()`, renders `PrivacyNoticeNote` inside `cohort-privacy-banner` with `button-dismiss-cohort-notice`, wraps every `localStorage` call in try/catch (a throw means "not remembered", held in component state for the session), and is rendered once at the top of `WatBotPanel.tsx`'s body; add `useGetCurrentAuthUser: () => ({ data: { user: null } })` to the `@workspace/api-client-react` mock in `WatBotPanel`'s existing test file(s) if a failure names it (`rg -l "WatBotPanel" artifacts/studio/src/__tests__`).

- [ ] **Step 6: Sweep, gate, changelog, commit**

`rg -n "locked === true|\.locked\b" artifacts/studio/src` and make sure no other reader of `c.locked` should consult `labsOff`; `rg -n "isModelLocked" artifacts/api-server/src` shows only `middlewares/lockedModel.ts` and tests. `DATABASE_URL=... pnpm gate`. Changelog `### IPD1.11: per-class lab locks` (the signature finding; the 31 sites; fail-closed note). Commit `[IPD1.11] turn labs off per class with lockedFor`.

**Definition of Done:** the guard test counts `lockedFor(` at every site and forbids `isModelLocked(` in routes; member 403, non-member untouched, ownership-first 404, class switch and manifest lock proven against Postgres; memoisation proven by a query count; the auth payload proven for six caller kinds; Orval regenerated with the spec; studio tests green; `pnpm gate` green; changelog appended.

## Task IPD1.12: The Activity view (last 7 days, per lab)

**Role:** backend-engineer (service, route, OpenAPI); frontend-engineer edits the card in the same worktree; ONE commit. **Overkill check:** no; one SQL query over tables that already exist (`solve_jobs`, `watbot_messages`, `cohort_members`), no new table, no per-student data leaves the server (counts only; the response carries no email, no user id and no student id parameter exists).

**Files:**
- Create: `artifacts/api-server/src/services/cohortActivity.ts`
- Modify: `artifacts/api-server/src/routes/instructor.ts` (`GET /cohorts/:id/activity`)
- Modify: `lib/api-spec/openapi.yaml` + Orval regen
- Create (studio): `artifacts/studio/src/pages/instructor/ActivityCard.tsx`
- Modify (studio): `artifacts/studio/src/pages/instructor/InstructorPanel.tsx` (`ThisWeek` renders the card)
- Test: `artifacts/api-server/src/__tests__/cohortActivity.test.ts` (real Postgres), studio `ActivityCard.test.tsx`

**Interfaces:**
- Produces: `cohortActivity(cohortId: number, modelsOff: readonly string[], now?: Date): Promise<{ windowDays: 7; joined: number; labs: Array<{ modelId: string; active: number; solved: number; stuck: number }> }>`; route `GET /instructor/cohorts/:id/activity`; hook `useGetCohortActivity`.
- Consumes: `joinedCount` (IPD1.9), `KNOWN_MODEL_IDS` and `isModelLocked` (existing).

**Definitions (spec §4.5):** the window is the last 7 days ending now ("Last 7 days"). For each lab: **active** = distinct members with any solve job or student message; **solved** = distinct members with a `succeeded` job; **stuck** = distinct members with a student message whose `message_type = 'stuck_or_wants_answer'`. **Membership attribution:** a row counts for a cohort only when its `created_at` (`queued_at` for jobs) falls in `[joined_at, coalesce(left_at, 'infinity'))` of one of that cohort's member rows. The lab of a job is `solve_jobs.model_id` (NOT a join to `scenarios`, so a deleted scenario's solves still count); the lab of a message is its conversation's `model_id`. Labs the site has locked or the class has turned off are not listed; every other known lab is listed, zeros included.

- [ ] **Step 1: Failing test**

Create `__tests__/cohortActivity.test.ts`:
```ts
import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, pool, cohortsTable, scenariosTable, solveJobsTable, watbotConversationsTable, watbotMessagesTable } from "@workspace/db";
vi.mock("../lib/email.js", () => ({ sendEmail: vi.fn().mockResolvedValue(undefined) }));
import app from "../app.js";
import { acct, cohortFor, cleanup, type Acct } from "./fixtures/cohortFixtures.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { setLockedModelsForTests } from "../middlewares/lockedModel.js";
import { cohortActivity } from "../services/cohortActivity.js";
import { MODEL_DEFAULT_INPUTS } from "../services/changedInputs.js";

beforeEach(() => { resetLoginRateLimiterForTests(); setLockedModelsForTests([]); });
afterAll(async () => { setLockedModelsForTests(null); await cleanup(); });
const DAY = 86_400_000;
const ago = (d: number) => new Date(Date.now() - d * DAY);
const joinNow = (code: string, s: Acct) => request(app).post(`/api/join/${code}`).set("Cookie", s.cookie).send().expect(200);
const job = (userId: string, modelId: string, status: string, queuedAt: Date, scenarioId: number | null = null) =>
  db.insert(solveJobsTable).values({ userId, scenarioId, modelId, status, inputsHash: "h", queuedAt });
async function say(userId: string, modelId: string, createdAt: Date, messageType: string | null = "concept_question") {
  const [conv] = await db.insert(watbotConversationsTable).values({ userId, modelId, title: "t" }).returning();
  await db.insert(watbotMessagesTable).values({ conversationId: conv!.id, userId, role: "student", blocks: [], messageType: messageType as never, createdAt });
}
const lab = (r: Awaited<ReturnType<typeof cohortActivity>>, id: string) => r.labs.find((l) => l.modelId === id)!;

describe("cohortActivity: distinct members per lab over the last 7 days", () => {
  it("counts active, solved and stuck once per member, ignores events outside the window, and lists the labs that are on (zeros included)", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const [s1, s2, s3] = [await acct(), await acct(), await acct()];
    for (const s of [s1, s2, s3]) await joinNow(c.code, s);
    await job(s1.id, "p-median-us", "succeeded", ago(1)); await job(s1.id, "p-median-us", "succeeded", ago(2)); // one member, twice
    await job(s2.id, "p-median-us", "failed", ago(1));
    await say(s2.id, "p-median-us", ago(1), "stuck_or_wants_answer");
    await say(s3.id, "transport-coal", ago(10));                      // outside the 7 days
    await job(s3.id, "p-median-us", "succeeded", ago(8));            // outside the 7 days
    const r = await cohortActivity(c.id, []);
    expect(r.windowDays).toBe(7);
    expect(r.joined).toBe(3);
    expect(lab(r, "p-median-us")).toEqual({ modelId: "p-median-us", active: 2, solved: 1, stuck: 1 });
    expect(lab(r, "transport-coal")).toEqual({ modelId: "transport-coal", active: 0, solved: 0, stuck: 0 });
    expect(r.labs.map((l) => l.modelId)).toContain("max-coverage-us");
  });

  it("attributes by membership window: events before joining or after leaving do not count for this cohort", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const other = await cohortFor(i, { name: "Other" });
    const s = await acct();
    await job(s.id, "p-median-us", "succeeded", ago(4));                      // before joining: not counted
    await joinNow(c.code, s);
    await pool.query("update cohort_members set joined_at = $1 where user_id = $2 and cohort_id = $3", [ago(3), s.id, c.id]);
    await job(s.id, "p-median-us", "succeeded", ago(2));                      // inside the membership window: counted
    await joinNow(other.code, s);                                            // joining another class closes this row
    await pool.query("update cohort_members set left_at = $1 where user_id = $2 and cohort_id = $3", [ago(1.5), s.id, c.id]);
    await job(s.id, "transport-coal", "succeeded", ago(1));                   // after leaving this class: not counted
    const r = await cohortActivity(c.id, []);
    expect(lab(r, "p-median-us")).toEqual({ modelId: "p-median-us", active: 1, solved: 1, stuck: 0 });
    expect(lab(r, "transport-coal").active).toBe(0);
    expect(r.joined).toBe(0); // the student is a former member now
  });

  it("a deleted scenario's solves still count (the lab comes from solve_jobs.model_id, never a scenarios join)", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct();
    await joinNow(c.code, s);
    const [sc] = await db.insert(scenariosTable).values({ name: "gone", userId: s.id, modelId: "p-median-us", inputs: MODEL_DEFAULT_INPUTS["p-median-us"]! }).returning();
    await job(s.id, "p-median-us", "succeeded", new Date(), sc!.id);
    await request(app).delete(`/api/scenarios/${sc!.id}`).set("Cookie", s.cookie).expect(204);
    expect((await db.select().from(solveJobsTable).where(eq(solveJobsTable.userId, s.id)))[0]!.scenarioId).toBeNull();
    expect(lab(await cohortActivity(c.id, []), "p-median-us")).toMatchObject({ active: 1, solved: 1 });
  });

  it("labs the class turned off, and labs the site locked, are not listed", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    expect((await cohortActivity(c.id, ["p-median-us"])).labs.map((l) => l.modelId)).not.toContain("p-median-us");
    setLockedModelsForTests(["transport-coal"]);
    expect((await cohortActivity(c.id, [])).labs.map((l) => l.modelId)).not.toContain("transport-coal");
  });
});

describe("GET /instructor/cohorts/:id/activity", () => {
  it("answers counts only (no email, no user id), uses the cohort's own models_off, and a read never touches the cohort", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct();
    await joinNow(c.code, s);
    await job(s.id, "p-median-us", "succeeded", ago(1));
    await request(app).patch(`/api/instructor/cohorts/${c.id}/models`).set("Cookie", i.cookie).send({ modelsOff: ["transport-coal"] }).expect(200);
    const old = new Date(Date.now() - 80 * DAY);
    await db.update(cohortsTable).set({ touchedAt: old }).where(eq(cohortsTable.id, c.id));
    const res = await request(app).get(`/api/instructor/cohorts/${c.id}/activity`).set("Cookie", i.cookie);
    expect(res.status).toBe(200);
    expect(res.body.labs.find((l: { modelId: string }) => l.modelId === "p-median-us")).toEqual({ modelId: "p-median-us", active: 1, solved: 1, stuck: 0 });
    expect(res.body.labs.map((l: { modelId: string }) => l.modelId)).not.toContain("transport-coal");
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(s.email); expect(text).not.toContain(s.id);
    expect((await db.select().from(cohortsTable).where(eq(cohortsTable.id, c.id)))[0]!.touchedAt.getTime()).toBe(old.getTime());
  });
});
```
Run: FAIL (cannot import `../services/cohortActivity.js`).

- [ ] **Step 2: The service**

```ts
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { KNOWN_MODEL_IDS } from "../registry/modelRegistry.js";
import { isModelLocked } from "../middlewares/lockedModel.js";
import { joinedCount } from "./cohorts.js";

// IPD1.12 -- spec §4.5. Distinct MEMBERS per lab over the last 7 days. Counts only: no user id leaves this module.
export const ACTIVITY_WINDOW_DAYS = 7;

export interface LabActivity { modelId: string; active: number; solved: number; stuck: number }

export async function cohortActivity(cohortId: number, modelsOff: readonly string[], now: Date = new Date()) {
  const since = new Date(now.getTime() - ACTIVITY_WINDOW_DAYS * 86_400_000);
  const { rows } = await db.execute(sql`
    WITH win AS (
      SELECT user_id, joined_at AS from_at, COALESCE(left_at, 'infinity'::timestamptz) AS to_at
      FROM cohort_members WHERE cohort_id = ${cohortId} AND joined_at IS NOT NULL AND user_id IS NOT NULL
    ), ev AS (
      SELECT sj.model_id, sj.user_id, CASE WHEN sj.status = 'succeeded' THEN 'solved' ELSE 'active' END AS kind
      FROM solve_jobs sj JOIN win ON win.user_id = sj.user_id AND sj.queued_at >= win.from_at AND sj.queued_at < win.to_at
      WHERE sj.queued_at >= ${since} AND sj.queued_at <= ${now} AND sj.model_id IS NOT NULL
      UNION ALL
      SELECT wc.model_id, wm.user_id, CASE WHEN wm.message_type = 'stuck_or_wants_answer' THEN 'stuck' ELSE 'active' END AS kind
      FROM watbot_messages wm JOIN watbot_conversations wc ON wc.id = wm.conversation_id
      JOIN win ON win.user_id = wm.user_id AND wm.created_at >= win.from_at AND wm.created_at < win.to_at
      WHERE wm.role = 'student' AND wm.created_at >= ${since} AND wm.created_at <= ${now}
    )
    SELECT model_id,
           COUNT(DISTINCT user_id)::int AS active,
           (COUNT(DISTINCT user_id) FILTER (WHERE kind = 'solved'))::int AS solved,
           (COUNT(DISTINCT user_id) FILTER (WHERE kind = 'stuck'))::int AS stuck
    FROM ev GROUP BY model_id`);
  const byModel = new Map((rows as Array<{ model_id: string; active: number; solved: number; stuck: number }>).map((r) => [r.model_id, r]));
  const labs: LabActivity[] = KNOWN_MODEL_IDS.filter((id) => !isModelLocked(id) && !modelsOff.includes(id)).map((id) => {
    const r = byModel.get(id);
    return { modelId: id, active: r?.active ?? 0, solved: r?.solved ?? 0, stuck: r?.stuck ?? 0 };
  });
  return { windowDays: ACTIVITY_WINDOW_DAYS as 7, joined: await joinedCount(cohortId), labs };
}
```
(`solved` and `stuck` members are also `active`: every event row, whatever its kind, is an activity row, so `COUNT(DISTINCT user_id)` over all rows is "active".) Add to `routes/instructor.ts`:
```ts
instructor.get("/cohorts/:id/activity", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  try { res.json(GetCohortActivityResponse.parse(await cohortActivity(cohort.id, cohort.modelsOff))); }
  catch { logger.error({ step: "cohort-activity" }, "cohort activity failed"); res.status(500).json({ error: "Could not load the activity." }); }
});
```
OpenAPI: `GET /instructor/cohorts/{id}/activity`, `operationId: getCohortActivity`, 200 `CohortActivity { windowDays: integer enum [7], joined: integer, labs: array of CohortLabActivity { modelId: string, active: integer, solved: integer, stuck: integer } }`, 404 `ErrorEnvelope`. Run codegen; confirm `GetCohortActivityResponse` and `useGetCohortActivity`. Run `cohortActivity.test.ts` and `instructorOwnership.test.ts` (the walk now covers `/activity`): PASS. Falsify: remove the `AND sj.queued_at < win.to_at` line; the "after leaving" case must fail; revert.

- [ ] **Step 3: Studio: failing test, then the card**

`ActivityCard.test.tsx`:
```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

let state: { data?: unknown; isError?: boolean };
vi.mock("@workspace/api-client-react", () => ({ useGetCohortActivity: () => ({ refetch: vi.fn(), ...state }) }));
import { ActivityCard } from "@/pages/instructor/ActivityCard";

describe("ActivityCard", () => {
  it("titles the window, shows one row per lab with its counts, and says counts are students, never names", () => {
    state = { data: { windowDays: 7, joined: 12, labs: [
      { modelId: "p-median-us", active: 5, solved: 3, stuck: 1 },
      { modelId: "transport-coal", active: 0, solved: 0, stuck: 0 },
    ] } };
    render(<ActivityCard cohortId={7} />);
    expect(screen.getByRole("heading", { name: /last 7 days/i })).toBeInTheDocument();
    const row = screen.getByTestId("activity-row-p-median-us");
    expect(within(row).getByText("Chapter 3")).toBeInTheDocument();
    expect(row).toHaveTextContent(/5/); expect(row).toHaveTextContent(/3/); expect(row).toHaveTextContent(/1/);
    expect(screen.getByTestId("activity-note")).toHaveTextContent("Counts are students, never names.");
    expect(screen.getByTestId("activity-note")).toHaveTextContent("of 12");
  });
  it("says nothing has happened yet when every count is zero", () => {
    state = { data: { windowDays: 7, joined: 2, labs: [{ modelId: "p-median-us", active: 0, solved: 0, stuck: 0 }] } };
    render(<ActivityCard cohortId={7} />);
    expect(screen.getByTestId("activity-empty")).toHaveTextContent("No activity in the last 7 days.");
  });
  it("offers a retry when the load fails", () => {
    state = { isError: true };
    render(<ActivityCard cohortId={7} />);
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
  });
});
```
`ActivityCard.tsx`: `useGetCohortActivity(cohortId)`; heading `Last 7 days`; a table (`<table>` with `Lab`, `Active`, `Solved`, `Stuck or asked for the answer` columns; lab labels from `chapterForModelId(modelId)` as `chapter` + `title` so `Chapter 3` appears in the row, falling back to the model id); one row per lab `data-testid={`activity-row-${modelId}`}`; `activity-note` text `Counts are students, never names. Active, solved and stuck are out of {joined} students in the class.`; `activity-empty` when every lab is zero (the table is still hidden behind it); retry button on error. `ThisWeek` in `InstructorPanel.tsx` renders `<ActivityCard cohortId={cohort.id} />` below `PrepareForClass`. Add `useGetCohortActivity` to the panel test's hook mock. Run `ActivityCard.test.tsx` (3) and `InstructorPanel.test.tsx`: PASS.

- [ ] **Step 4: Gate, changelog, commit**

`DATABASE_URL=... pnpm gate`. Changelog `### IPD1.12: instructor activity view`. Commit `[IPD1.12] add the 7-day activity view`.

**Definition of Done:** distinct-member counting, the two window edges, the deleted-scenario case, locked and off labs, absence of any student identifier in the response and read-does-not-touch proven against Postgres, one falsified; Orval regenerated with the spec; card tests green; `pnpm gate` green; changelog appended.

## Task IPD1.13: The nightly job: housekeeping and 90-day cohort expiry, with the banner and Keep

**Role:** backend-engineer (job, service, routes, email, OpenAPI, `index.ts`); frontend-engineer edits the banner in the same worktree; ONE commit. **Overkill check:** no; spec §4.6 requires the warning, the banner, Keep and the deletion, and §6.3 puts them in one advisory-locked job whose Phase-2 grouping later joins under the same lock; an outside cron adds infrastructure the repo does not have, while `roadRouteWorker` already proves the in-process advisory-lock pattern.

**Files:**
- Create: `artifacts/api-server/src/services/cohortExpiry.ts`, `artifacts/api-server/src/jobs/nightly.ts`
- Modify: `artifacts/api-server/src/lib/cohortEmail.ts` (warning email), `artifacts/api-server/src/services/cohorts.ts` (`cohortView`, `cohortViews`), `artifacts/api-server/src/routes/instructor.ts` (every `cohortJson(...)` call becomes `await cohortView(...)`; add `POST /cohorts/:id/keep`), `artifacts/api-server/src/index.ts` (start and stop)
- Modify: `lib/api-spec/openapi.yaml` (`Cohort.deletesOn`, `keepCohort`) + Orval regen
- Create (studio): `artifacts/studio/src/pages/instructor/ExpiryBanner.tsx`
- Modify (studio): `artifacts/studio/src/pages/instructor/InstructorPanel.tsx`
- Test: `artifacts/api-server/src/__tests__/{cohortExpiry,nightlyJob}.test.ts` (real Postgres, two real connections), studio `ExpiryBanner.test.tsx`

**Interfaces:**
- Produces (`services/cohortExpiry.ts`): `WARN_AFTER_DAYS = 83`, `DELETE_AFTER_DAYS = 90`, `WARN_LEAD_DAYS = 7`; `cohortActivityTimes(ids?: number[], conn?: Pick<typeof db, "execute">): Promise<Map<number, Date>>` (`conn` defaults to the pool and is the delete transaction's own handle there); `deleteIfStillExpired(cohortId: number, now?: Date): Promise<boolean>`; `deletesOnFor(activity: Date, warnedAt: Date | null): Date | null`; `runExpiry(now?: Date): Promise<{ warned: number; deleted: number; failed: number }>`; `deleteOldEmailCodes(now?: Date): Promise<number>`.
- Produces (`jobs/nightly.ts`): `NIGHTLY_LOCK_KEY = 7_204_003`, `chicagoParts(now): { date: string; hour: number }`, `nightlyTick(now?: Date): Promise<"skipped_early" | "already_ran" | "no_lock" | "ran">`, `startNightly()`, `stopNightly(): Promise<void>`, `setNightlyLockKeyForTests(k: number | null)`, `resetNightlyForTests()`.
- Produces (`services/cohorts.ts`): `cohortView(c: Cohort): Promise<CohortJson>`, `cohortViews(rows: Cohort[]): Promise<CohortJson[]>` (both add `deletesOn: string | null`).
- Produces (OpenAPI/hooks): `Cohort.deletesOn` (date-time, nullable), `useKeepCohort`.

**Rules (spec §4.6, restated because every one is tested):** activity is the LATEST of `touched_at`, the newest `joined_at` among the cohort's member rows, and the newest student `watbot_messages.created_at` and `solve_jobs.queued_at` attributed to the cohort under the membership window; it is computed by one query and never stored. Warn when activity is at least 83 days old and `expiry_warned_at` is null or not newer than the activity; `expiry_warned_at` is set only after `sendEmail` succeeds. Delete when activity is at least 90 days old AND `expiry_warned_at` is newer than that activity AND `expiry_warned_at` is at least 7 days old. `deletesOn = greatest(expiry_warned_at + 7 days, activity + 90 days)` while a fresh warning exists, else null. Log `cohort_expired` with the cohort id only. **Concurrency (spec §4.6):** the delete runs in ONE transaction that locks the cohort row `FOR UPDATE` and then its `cohort_members` rows `FOR UPDATE` (serialising instructor writes, joins, removals and re-joins), recomputes activity and re-reads `expiry_warned_at` on that same connection, and deletes only if all three conditions still hold. Documented ceiling: a student message or solve committed in the same instant touches neither table, so it is not blocked and is not guaranteed to save a cohort that has already had 90 idle days and a delivered 7-day warning; activity committed BEFORE the transaction starts always cancels the delete.

- [ ] **Step 1: Failing expiry tests (real Postgres, injected `now`)**

Create `__tests__/cohortExpiry.test.ts`:
```ts
import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, pool, cohortsTable, cohortMembersTable, emailCodesTable } from "@workspace/db";
const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("../lib/email.js", () => ({ sendEmail }));
import app from "../app.js";
import { logger } from "../lib/logger.js";
import { acct, cohortFor, cleanup } from "./fixtures/cohortFixtures.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { runExpiry, cohortActivityTimes, deleteIfStillExpired, deleteOldEmailCodes } from "../services/cohortExpiry.js";

const DAY = 86_400_000;
beforeEach(() => { sendEmail.mockReset(); sendEmail.mockResolvedValue(undefined); resetLoginRateLimiterForTests(); });
afterAll(cleanup);
const daysAgo = (n: number, from = new Date()) => new Date(from.getTime() - n * DAY);
const row = async (id: number) => (await db.select().from(cohortsTable).where(eq(cohortsTable.id, id)))[0];

/** A cohort whose only activity is `touchedDaysAgo` days old (its creation, instructor write and any membership are aged). */
async function agedCohort(touchedDaysAgo: number) {
  const instr = await acct("instructor", "ipd113i", "example.edu", ["Ada", "Example"]);
  const c = await cohortFor(instr, { name: `Expiring ${Math.random().toString(36).slice(2)}` });
  await db.update(cohortsTable).set({ touchedAt: daysAgo(touchedDaysAgo), createdAt: daysAgo(touchedDaysAgo + 1) }).where(eq(cohortsTable.id, c.id));
  return { instr, ...c };
}

describe("activity is the latest of touch, joins, messages and solves", () => {
  it("computes it in one query and never stores it (only touched_at is a column)", async () => {
    const { id } = await agedCohort(80);
    const s = await acct(); await request(app).post(`/api/join/${(await row(id))!.linkCode}`).set("Cookie", s.cookie).send().expect(200);
    await pool.query("update cohort_members set joined_at = $1 where cohort_id = $2", [daysAgo(40), id]);
    expect(Math.round((Date.now() - (await cohortActivityTimes([id])).get(id)!.getTime()) / DAY)).toBe(40);
    await pool.query("insert into solve_jobs (user_id, model_id, status, inputs_hash, queued_at) values ($1,'p-median-us','succeeded','h',$2)", [s.id, daysAgo(10)]);
    expect(Math.round((Date.now() - (await cohortActivityTimes([id])).get(id)!.getTime()) / DAY)).toBe(10);
    expect(Object.keys((await row(id))!)).not.toContain("activity");
  });
});

describe("the warning (day 83)", () => {
  it("sends ONE warning to the instructor with the deletion date and a plain panel link, then records it; a second run the same night sends nothing", async () => {
    const { id, instr } = await agedCohort(84);
    const r = await runExpiry();
    expect(r).toMatchObject({ warned: 1, deleted: 0, failed: 0 });
    const call = sendEmail.mock.calls.find((c) => c[0] === instr.email)!;
    expect(call[1]).toMatch(/^Your cohort Expiring .* will be deleted on /);
    expect(call[2]).toContain(`/instructor?cohort=${id}`);
    expect(call[2]).not.toMatch(/token|#/i);                    // a plain panel URL that needs the usual sign-in
    expect((await row(id))!.expiryWarnedAt).toBeInstanceOf(Date);
    sendEmail.mockClear();
    expect(await runExpiry()).toMatchObject({ warned: 0, deleted: 0 });
    expect(sendEmail).not.toHaveBeenCalled();
  });
  it("a failed send leaves expiry_warned_at unset and the next run retries, so deletion is never less than 7 days after a DELIVERED warning", async () => {
    const { id } = await agedCohort(84);
    sendEmail.mockRejectedValueOnce(new Error("Resend 500"));
    expect(await runExpiry()).toMatchObject({ warned: 0, failed: 1 });
    expect((await row(id))!.expiryWarnedAt).toBeNull();
    expect(await runExpiry()).toMatchObject({ warned: 1, failed: 0 });
    expect((await row(id))!.expiryWarnedAt).toBeInstanceOf(Date);
  });
  it("nothing happens before day 83", async () => {
    const { id } = await agedCohort(82);
    await runExpiry();
    expect((await row(id))!.expiryWarnedAt).toBeNull();
    expect(sendEmail.mock.calls.filter((c) => String(c[1]).includes("will be deleted"))).toEqual([]);
  });
});

describe("the deletion matrix (needs age >= 90 AND a fresher warning AND warning >= 7 days old)", () => {
  async function warnedCohort(activityAge: number, warnedAgo: number) {
    const c = await agedCohort(activityAge);
    await db.update(cohortsTable).set({ expiryWarnedAt: daysAgo(warnedAgo) }).where(eq(cohortsTable.id, c.id));
    return c;
  }
  it.each([
    ["age 90, warned 7 days ago: deleted", 90, 7, true],
    ["age 95, warned 8 days ago: deleted", 95, 8, true],
    ["age 90, warned only 6 days ago: kept", 90, 6, false],
    ["age 89, warned 7 days ago: kept (not 90 yet)", 89, 7, false],
  ] as const)("%s", async (_n, age, warned, gone) => {
    const { id } = await warnedCohort(age, warned);
    await runExpiry();
    expect(!!(await row(id))).toBe(!gone);
  });
  it("an unwarned cohort at 95 days is WARNED, never deleted in the same run", async () => {
    const { id } = await agedCohort(95);
    await runExpiry();
    const r = await row(id);
    expect(r).toBeDefined();
    expect(r!.expiryWarnedAt).toBeInstanceOf(Date);
  });
  it("a warning that predates later activity no longer counts: the cohort is warned again, not deleted", async () => {
    const { id } = await agedCohort(95);
    await db.update(cohortsTable).set({ expiryWarnedAt: daysAgo(120), touchedAt: daysAgo(95) }).where(eq(cohortsTable.id, id)); // warning is OLDER than the activity
    await runExpiry();
    const r = await row(id);
    expect(r).toBeDefined();
    expect(r!.expiryWarnedAt!.getTime()).toBeGreaterThan(daysAgo(1).getTime());
  });
  it("deleting cascades the memberships and logs cohort_expired with the cohort id only", async () => {
    const { id } = await warnedCohort(100, 10);
    await pool.query("insert into cohort_members (cohort_id, email) values ($1, 'ipd113-m@example.edu')", [id]);
    const log = vi.spyOn(logger, "info");
    await runExpiry();
    expect((await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.cohortId, id))).length).toBe(0);
    const entry = log.mock.calls.find((c) => JSON.stringify(c).includes("cohort_expired"))!;
    expect(JSON.stringify(entry)).toContain(String(id));
    expect(JSON.stringify(entry)).not.toMatch(/@|Expiring/);
    log.mockRestore();
  });
});

describe("the delete transaction rechecks under locks (spec §4.6 concurrency)", () => {
  async function eligible() {
    const c = await agedCohort(100);
    await db.update(cohortsTable).set({ expiryWarnedAt: daysAgo(10) }).where(eq(cohortsTable.id, c.id));
    return c;
  }
  it("control: an unchanged eligible cohort IS deleted by deleteIfStillExpired (the cancel cases below are not vacuous)", async () => {
    const { id } = await eligible();
    expect(await deleteIfStillExpired(id)).toBe(true);
    expect(await row(id)).toBeUndefined();
  });
  it("an instructor write committed before the transaction starts cancels it (the nightly run's candidate list was stale)", async () => {
    const { id } = await eligible();
    await db.update(cohortsTable).set({ touchedAt: new Date() }).where(eq(cohortsTable.id, id));
    expect(await deleteIfStillExpired(id)).toBe(false);
    expect(await row(id)).toBeDefined();
  });
  it("a student solve committed before the transaction starts cancels it (activity is recomputed ON the delete's own connection)", async () => {
    const { id, code } = await eligible(); const s = await acct();
    await request(app).post(`/api/join/${code}`).set("Cookie", s.cookie).send().expect(200);
    await db.update(cohortsTable).set({ touchedAt: daysAgo(100) }).where(eq(cohortsTable.id, id));
    await pool.query("update cohort_members set joined_at = $1 where cohort_id = $2", [daysAgo(100), id]);
    await pool.query("insert into solve_jobs (user_id, model_id, status, inputs_hash) values ($1,'p-median-us','succeeded','h')", [s.id]); // queued_at = now
    expect(await deleteIfStillExpired(id)).toBe(false);
    expect(await row(id)).toBeDefined();
  });
  it("a re-join in flight (two real connections): the delete WAITS on the member row, then sees the new activity and keeps the cohort", async () => {
    const { id, code } = await eligible(); const s = await acct();
    await request(app).post(`/api/join/${code}`).set("Cookie", s.cookie).send().expect(200);
    await db.update(cohortsTable).set({ touchedAt: daysAgo(100) }).where(eq(cohortsTable.id, id));
    await pool.query("update cohort_members set joined_at = $1 where cohort_id = $2", [daysAgo(100), id]);
    const joiner = await pool.connect();
    try {
      await joiner.query("BEGIN");
      await joiner.query("UPDATE cohort_members SET joined_at = now() WHERE cohort_id = $1", [id]);   // row locked, uncommitted
      let settled = false;
      const del = deleteIfStillExpired(id).then((r) => { settled = true; return r; });
      await new Promise((r) => setTimeout(r, 500));
      expect(settled, "the delete must wait for the member row, not race past it").toBe(false);
      await joiner.query("COMMIT");
      expect(await del).toBe(false);
    } finally {
      await joiner.query("ROLLBACK").catch(() => undefined);
      joiner.release();
    }
    expect(await row(id)).toBeDefined();
  });
  it("an instructor write in flight (two real connections): the delete WAITS on the cohort row, then sees the new touch and keeps the cohort", async () => {
    const { id } = await eligible();
    const writer = await pool.connect();
    try {
      await writer.query("BEGIN");
      await writer.query("UPDATE cohorts SET touched_at = now() WHERE id = $1", [id]);                 // what withTouch does, uncommitted
      let settled = false;
      const del = deleteIfStillExpired(id).then((r) => { settled = true; return r; });
      await new Promise((r) => setTimeout(r, 500));
      expect(settled, "the delete must wait for the cohort row, not race past it").toBe(false);
      await writer.query("COMMIT");
      expect(await del).toBe(false);
    } finally {
      await writer.query("ROLLBACK").catch(() => undefined);
      writer.release();
    }
    expect(await row(id)).toBeDefined();
  });
});

describe("anything after the warning cancels it", () => {
  async function warned() {
    const c = await agedCohort(95);
    await db.update(cohortsTable).set({ expiryWarnedAt: daysAgo(10) }).where(eq(cohortsTable.id, c.id));
    return c;
  }
  const staysAlive = async (id: number) => { await runExpiry(); expect(await row(id)).toBeDefined(); };
  it("an instructor write (PATCH) cancels it", async () => {
    const { id, instr } = await warned();
    await request(app).patch(`/api/instructor/cohorts/${id}`).set("Cookie", instr.cookie).send({ term: "Fall" }).expect(200);
    await staysAlive(id);
  });
  it("a join cancels it", async () => {
    const { id, code } = await warned();
    await request(app).post(`/api/join/${code}`).set("Cookie", (await acct()).cookie).send().expect(200);
    await staysAlive(id);
  });
  it("a student message or a solve cancels it", async () => {
    const { id, code } = await warned(); const s = await acct();
    await request(app).post(`/api/join/${code}`).set("Cookie", s.cookie).send().expect(200);
    await db.update(cohortsTable).set({ touchedAt: daysAgo(95) }).where(eq(cohortsTable.id, id));
    await pool.query("update cohort_members set joined_at = $1 where cohort_id = $2", [daysAgo(95), id]);
    await pool.query("insert into solve_jobs (user_id, model_id, status, inputs_hash) values ($1,'p-median-us','succeeded','h')", [s.id]); // queued_at = now
    await staysAlive(id);
  });
  it("Keep restarts the 90 days: touched_at is now, the warning is cleared, and the next run does nothing", async () => {
    const { id, instr } = await warned();
    const res = await request(app).post(`/api/instructor/cohorts/${id}/keep`).set("Cookie", instr.cookie).send();
    expect(res.status).toBe(200);
    expect(res.body.deletesOn).toBeNull();
    const r = (await row(id))!;
    expect(r.expiryWarnedAt).toBeNull();
    expect(Math.abs(r.touchedAt.getTime() - Date.now())).toBeLessThan(60_000);
    sendEmail.mockClear();
    await runExpiry();
    expect(sendEmail).not.toHaveBeenCalled();
  });
  it("a READ never touches the cohort (open the panel as often as you like)", async () => {
    const { id, instr } = await agedCohort(80);
    for (const p of [`/api/instructor/cohorts`, `/api/instructor/cohorts/${id}`, `/api/instructor/cohorts/${id}/members`]) await request(app).get(p).set("Cookie", instr.cookie).expect(200);
    expect(Math.round((Date.now() - (await row(id))!.touchedAt.getTime()) / DAY)).toBe(80);
  });
});

describe("the banner: deletesOn = greatest(warned + 7 days, activity + 90 days) while a fresh warning exists", () => {
  it("is null until warned, then the later of the two dates; null again after a newer touch", async () => {
    const { id, instr } = await agedCohort(84);
    const get = async () => (await request(app).get(`/api/instructor/cohorts/${id}`).set("Cookie", instr.cookie)).body.deletesOn as string | null;
    expect(await get()).toBeNull();
    const warnedAt = daysAgo(1);
    await db.update(cohortsTable).set({ expiryWarnedAt: warnedAt }).where(eq(cohortsTable.id, id));
    const want = Math.max(warnedAt.getTime() + 7 * DAY, daysAgo(84).getTime() + 90 * DAY);
    expect(Math.abs(new Date((await get())!).getTime() - want)).toBeLessThan(60_000);
    await db.update(cohortsTable).set({ touchedAt: new Date() }).where(eq(cohortsTable.id, id));
    expect(await get()).toBeNull();
    const list = await request(app).get("/api/instructor/cohorts").set("Cookie", instr.cookie);
    expect(list.body.items.find((c: { id: number }) => c.id === id).deletesOn).toBeNull();
  });
});

describe("housekeeping", () => {
  it("deletes email_codes rows older than 24 hours and only those", async () => {
    const mk = (email: string, hoursAgo: number) => pool.query("insert into email_codes (purpose, email, payload, code_hash, browser_hash, code_ends_at, created_at) values ('signup', $1, '{}', 'x', 'y', now(), now() - ($2 || ' hours')::interval)", [email, String(hoursAgo)]);
    await mk("ipd113-old@example.edu", 25); await mk("ipd113-new@example.edu", 23);
    expect(await deleteOldEmailCodes()).toBeGreaterThanOrEqual(1);
    const left = (await db.select().from(emailCodesTable)).map((r) => r.email);
    expect(left).toContain("ipd113-new@example.edu"); expect(left).not.toContain("ipd113-old@example.edu");
    await pool.query("delete from email_codes where email = 'ipd113-new@example.edu'");
  });
});
```
Run: FAIL (cannot import `../services/cohortExpiry.js`).

- [ ] **Step 2: Failing scheduler test (two real connections)**

Create `__tests__/nightlyJob.test.ts`:
```ts
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { pool } from "@workspace/db";
import * as expiry from "../services/cohortExpiry.js";
import { chicagoParts, nightlyTick, setNightlyLockKeyForTests, resetNightlyForTests, NIGHTLY_LOCK_KEY } from "../jobs/nightly.js";

const KEY = 7_204_090; // this file's own advisory-lock key, so a parallel run of the real job (or another test file) cannot interfere
beforeEach(() => { setNightlyLockKeyForTests(KEY); resetNightlyForTests(); });
afterEach(() => { vi.restoreAllMocks(); setNightlyLockKeyForTests(null); });

describe("chicagoParts (America/Chicago, DST-safe)", () => {
  it.each([
    ["2027-07-01T07:30:00Z", { date: "2027-07-01", hour: 2 }],   // CDT, UTC-5
    ["2027-01-15T07:30:00Z", { date: "2027-01-15", hour: 1 }],   // CST, UTC-6
    ["2027-01-15T08:00:00Z", { date: "2027-01-15", hour: 2 }],
    ["2027-01-15T05:59:00Z", { date: "2027-01-14", hour: 23 }],  // still the previous Chicago day
  ])("%s", (iso, want) => expect(chicagoParts(new Date(iso))).toEqual(want));
  it("the lock key is the one next to the road keys", () => expect(NIGHTLY_LOCK_KEY).toBe(7_204_003));
});

describe("nightlyTick", () => {
  it("does nothing before 02:00 Chicago time", async () => {
    const spy = vi.spyOn(expiry, "runExpiry");
    expect(await nightlyTick(new Date("2027-01-15T07:30:00Z"))).toBe("skipped_early"); // 01:30 CST
    expect(spy).not.toHaveBeenCalled();
  });
  it("runs housekeeping and expiry once per Chicago day (an in-process memo; both are idempotent)", async () => {
    const run = vi.spyOn(expiry, "runExpiry").mockResolvedValue({ warned: 0, deleted: 0, failed: 0 });
    const hk = vi.spyOn(expiry, "deleteOldEmailCodes").mockResolvedValue(0);
    expect(await nightlyTick(new Date("2027-01-15T08:30:00Z"))).toBe("ran");
    expect(await nightlyTick(new Date("2027-01-15T20:00:00Z"))).toBe("already_ran");
    expect(run).toHaveBeenCalledTimes(1); expect(hk).toHaveBeenCalledTimes(1);
    expect(await nightlyTick(new Date("2027-01-16T08:30:00Z"))).toBe("ran"); // next Chicago day
    expect(run).toHaveBeenCalledTimes(2);
  });
  it("a second connection cannot take the lock while the first holds it; it can after release; the lock is always released", async () => {
    const run = vi.spyOn(expiry, "runExpiry").mockResolvedValue({ warned: 0, deleted: 0, failed: 0 });
    vi.spyOn(expiry, "deleteOldEmailCodes").mockResolvedValue(0);
    const holder = await pool.connect();
    try {
      await holder.query("select pg_advisory_lock($1)", [KEY]);
      expect(await nightlyTick(new Date("2027-01-15T08:30:00Z"))).toBe("no_lock");
      expect(run).not.toHaveBeenCalled();
    } finally {
      await holder.query("select pg_advisory_unlock($1)", [KEY]);
      holder.release();
    }
    expect(await nightlyTick(new Date("2027-01-15T08:30:00Z"))).toBe("ran");
    const probe = await pool.connect();
    try { expect((await probe.query("select pg_try_advisory_lock($1) as ok", [KEY])).rows[0].ok).toBe(true); await probe.query("select pg_advisory_unlock($1)", [KEY]); }
    finally { probe.release(); }
  });
  it("a failing job releases the lock and does not mark the day done, so the next tick retries", async () => {
    const run = vi.spyOn(expiry, "runExpiry").mockRejectedValueOnce(new Error("boom")).mockResolvedValue({ warned: 0, deleted: 0, failed: 0 });
    vi.spyOn(expiry, "deleteOldEmailCodes").mockResolvedValue(0);
    await expect(nightlyTick(new Date("2027-01-15T08:30:00Z"))).rejects.toThrow("boom");
    expect(await nightlyTick(new Date("2027-01-15T08:45:00Z"))).toBe("ran");
    expect(run).toHaveBeenCalledTimes(2);
  });
});
```
Run: FAIL (module missing).

- [ ] **Step 3: The expiry service and the email**

`lib/cohortEmail.ts` gains:
```ts
export const expiryEmailSubject = (cohortName: string, date: string) => `Your cohort ${cohortName} will be deleted on ${date}`;
/** A plain panel URL that needs the usual sign-in: never a one-click action token (spec §4.6). */
export function expiryEmailHtml(p: { instructorName: string; cohortName: string; date: string; cohortId: number }): string {
  const base = process.env.APP_BASE_URL ?? DEFAULT_BASE_URL;
  return [
    `<p>${esc(p.instructorName)}, your cohort <strong>${esc(p.cohortName)}</strong> has had no activity for 83 days.</p>`,
    `<p>It will be deleted on <strong>${esc(p.date)}</strong>, together with its student list. Students' own accounts and work are not affected.</p>`,
    `<p><a href="${base}/instructor?cohort=${p.cohortId}">Open the cohort</a> and choose Keep this cohort to restart the 90 days. Any change you make to the cohort also keeps it.</p>`,
  ].join("\n");
}
```
`services/cohortExpiry.ts`:
```ts
import { eq, lt, sql } from "drizzle-orm";
import { db, cohortsTable, cohortMembersTable, usersTable, emailCodesTable } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { sendEmail } from "../lib/email.js";
import { expiryEmailHtml, expiryEmailSubject } from "../lib/cohortEmail.js";
import { deleteCohortTx } from "./cohorts.js";

export const WARN_AFTER_DAYS = 83, DELETE_AFTER_DAYS = 90, WARN_LEAD_DAYS = 7;
const DAY = 86_400_000;

/** One query: the latest of touched_at, the newest join, and the newest student message and solve inside a membership window. Never stored. */
export async function cohortActivityTimes(ids?: number[], conn: Pick<typeof db, "execute"> = db): Promise<Map<number, Date>> {
  const { rows } = await conn.execute(sql`
    SELECT c.id, GREATEST(
      c.touched_at,
      (SELECT max(m.joined_at) FROM cohort_members m WHERE m.cohort_id = c.id),
      (SELECT max(wm.created_at) FROM cohort_members m JOIN watbot_messages wm ON wm.user_id = m.user_id AND wm.role = 'student'
         AND wm.created_at >= m.joined_at AND wm.created_at < COALESCE(m.left_at, 'infinity'::timestamptz)
       WHERE m.cohort_id = c.id AND m.joined_at IS NOT NULL),
      (SELECT max(sj.queued_at) FROM cohort_members m JOIN solve_jobs sj ON sj.user_id = m.user_id
         AND sj.queued_at >= m.joined_at AND sj.queued_at < COALESCE(m.left_at, 'infinity'::timestamptz)
       WHERE m.cohort_id = c.id AND m.joined_at IS NOT NULL)
    ) AS activity
    FROM cohorts c ${ids ? sql`WHERE c.id = ANY(${ids})` : sql``}`);
  return new Map((rows as Array<{ id: number; activity: string | Date }>).map((r) => [r.id, new Date(r.activity)]));
}

export function deletesOnFor(activity: Date, warnedAt: Date | null): Date | null {
  if (!warnedAt || warnedAt <= activity) return null;
  return new Date(Math.max(warnedAt.getTime() + WARN_LEAD_DAYS * DAY, activity.getTime() + DELETE_AFTER_DAYS * DAY));
}

/**
 * Spec §4.6. ONE transaction: lock the cohort row FOR UPDATE, then its member rows FOR UPDATE (this serialises instructor writes,
 * joins, removals and re-joins against the delete), recompute activity and re-read the warning ON THIS CONNECTION (never the pool),
 * and delete only if all three conditions still hold. Returns whether it deleted.
 *
 * ponytail: documented CEILING, not an oversight. A student message or solve job commits without touching the cohort or its member
 * rows, so one committed in the same instant as this delete is not blocked and is not guaranteed to save a cohort that already had
 * 90 idle days plus a delivered 7-day warning. Locking watbot_messages and solve_jobs to close a one-statement window on a cohort
 * nobody has used for three months was rejected as disproportionate (spec §4.6). Activity committed BEFORE this starts always wins.
 */
export async function deleteIfStillExpired(cohortId: number, now: Date = new Date()): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ warnedAt: cohortsTable.expiryWarnedAt }).from(cohortsTable).where(eq(cohortsTable.id, cohortId)).for("update");
    if (!row?.warnedAt) return false;
    await tx.select({ id: cohortMembersTable.id }).from(cohortMembersTable).where(eq(cohortMembersTable.cohortId, cohortId)).for("update");
    const latest = (await cohortActivityTimes([cohortId], tx)).get(cohortId);
    if (!latest) return false;
    const idleLongEnough = now.getTime() - latest.getTime() >= DELETE_AFTER_DAYS * DAY;
    const warningIsFresh = row.warnedAt > latest;
    const warnedLongEnough = now.getTime() - row.warnedAt.getTime() >= WARN_LEAD_DAYS * DAY;
    if (!(idleLongEnough && warningIsFresh && warnedLongEnough)) return false;
    await deleteCohortTx(tx, cohortId);
    return true;
  });
}

const chicagoDate = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "long", day: "numeric" }).format(d);

export async function runExpiry(now: Date = new Date()): Promise<{ warned: number; deleted: number; failed: number }> {
  const out = { warned: 0, deleted: 0, failed: 0 };
  const activity = await cohortActivityTimes();
  const cohorts = await db.select({
    id: cohortsTable.id, name: cohortsTable.name, warnedAt: cohortsTable.expiryWarnedAt,
    email: usersTable.email, first: usersTable.firstName, last: usersTable.lastName,
  }).from(cohortsTable).innerJoin(usersTable, eq(usersTable.id, cohortsTable.instructorId));
  for (const c of cohorts) {
    const a = activity.get(c.id)!;
    const ageDays = (now.getTime() - a.getTime()) / DAY;
    const fresh = !!c.warnedAt && c.warnedAt > a;
    if (ageDays >= DELETE_AFTER_DAYS && fresh && now.getTime() - c.warnedAt!.getTime() >= WARN_LEAD_DAYS * DAY) {
      try {
        // The list above is only a candidate list; the transaction re-decides under locks (see deleteIfStillExpired).
        const gone = await deleteIfStillExpired(c.id, now);
        if (gone) { out.deleted += 1; logger.info({ event: "cohort_expired", cohortId: c.id }, "cohort_expired"); }
      } catch { out.failed += 1; logger.error({ step: "cohort-expiry-delete", cohortId: c.id }, "cohort expiry delete failed"); }
    } else if (ageDays >= WARN_AFTER_DAYS && !fresh) {
      if (!c.email) continue;
      const date = chicagoDate(new Date(Math.max(now.getTime() + WARN_LEAD_DAYS * DAY, a.getTime() + DELETE_AFTER_DAYS * DAY)));
      try {
        await sendEmail(c.email, expiryEmailSubject(c.name, date), expiryEmailHtml({ instructorName: `${c.first ?? ""} ${c.last ?? ""}`.trim() || "Hello", cohortName: c.name, date, cohortId: c.id }));
        await db.update(cohortsTable).set({ expiryWarnedAt: now }).where(eq(cohortsTable.id, c.id)); // only AFTER a delivered send
        out.warned += 1;
      } catch { out.failed += 1; logger.error({ step: "cohort-expiry-warn", cohortId: c.id }, "cohort expiry warning failed; retried next night"); }
    }
  }
  return out;
}

export async function deleteOldEmailCodes(now: Date = new Date()): Promise<number> {
  const gone = await db.delete(emailCodesTable).where(lt(emailCodesTable.createdAt, new Date(now.getTime() - DAY))).returning({ id: emailCodesTable.id });
  return gone.length;
}
```
A send failure logs the cohort id only, never the address.

- [ ] **Step 4: The job and its start**

`jobs/nightly.ts`:
```ts
import * as Sentry from "@sentry/node";
import { pool } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { deleteOldEmailCodes, runExpiry } from "../services/cohortExpiry.js";

// IPD1.13 -- spec §6.3 (Phase 1 slice): housekeeping and cohort expiry only. Phase 2 adds grouping under this SAME lock and tick.
export const NIGHTLY_LOCK_KEY = 7_204_003;   // next to the road keys 7_204_001 and 7_204_002
const TICK_MS = 15 * 60 * 1000;
let lockKey = NIGHTLY_LOCK_KEY;
export const setNightlyLockKeyForTests = (k: number | null) => { lockKey = k ?? NIGHTLY_LOCK_KEY; };

let lastRunDate: string | null = null;      // in-process memo; both jobs are idempotent, so a restart that re-runs once the same day is harmless
export const resetNightlyForTests = () => { lastRunDate = null; };

export function chicagoParts(now: Date): { date: string; hour: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
    .formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

export async function nightlyTick(now: Date = new Date()): Promise<"skipped_early" | "already_ran" | "no_lock" | "ran"> {
  const { date, hour } = chicagoParts(now);
  if (hour < 2) return "skipped_early";
  if (lastRunDate === date) return "already_ran";
  const client = await pool.connect();          // ONE client holds the session lock for the whole tick
  try {
    const { rows } = await client.query("select pg_try_advisory_lock($1) as ok", [lockKey]);
    if (!rows[0].ok) return "no_lock";
    try {
      await deleteOldEmailCodes(now);
      await runExpiry(now);
      lastRunDate = date;
      return "ran";
    } finally {
      await client.query("select pg_advisory_unlock($1)", [lockKey]);
    }
  } finally {
    client.release();
  }
}

let timer: ReturnType<typeof setInterval> | null = null;
let first: ReturnType<typeof setTimeout> | null = null;
let inFlight: Promise<unknown> = Promise.resolve();
const tick = () => { inFlight = nightlyTick().catch((err) => { logger.error({ step: "nightly-tick" }, "nightly tick failed"); Sentry.captureException(err); }); };

/** Started from index.ts, never from app.ts: tests import the app and must not start a timer. */
export function startNightly(): void {
  if (timer) return;
  timer = setInterval(tick, TICK_MS);
  first = setTimeout(tick, 30_000);             // a restart after 02:00 catches up the same day
}
export async function stopNightly(): Promise<void> {
  if (timer) clearInterval(timer); if (first) clearTimeout(first);
  timer = null; first = null;
  await inFlight;
}
```
In `index.ts`: import `{ startNightly, stopNightly } from "./jobs/nightly.js"`; call `startNightly();` next to `startRoadRouteWorker();` inside the listen callback; add `stopNightly(),` to the shutdown `Promise.all`. `nightlyTick`'s thrown error in the "failing job" test is surfaced because the test calls `nightlyTick` directly (the timer wrapper catches).

- [ ] **Step 5: The banner API and Keep**

In `services/cohorts.ts` add:
```ts
import { cohortActivityTimes, deletesOnFor } from "./cohortExpiry.js";
export type CohortJson = ReturnType<typeof cohortJson>;
export async function cohortViews(rows: Cohort[]): Promise<CohortJson[]> {
  const act = await cohortActivityTimes(rows.map((r) => r.id));
  return Promise.all(rows.map(async (c) => ({ ...cohortJson(c, await joinedCount(c.id)), deletesOn: deletesOnFor(act.get(c.id) ?? c.touchedAt, c.expiryWarnedAt)?.toISOString() ?? null })));
}
export const cohortView = async (c: Cohort) => (await cohortViews([c]))[0]!;
```
and make `cohortJson` return `deletesOn: null` by default so its type carries the field. In `routes/instructor.ts` replace each `cohortJson(row, await joinedCount(row.id))` with `await cohortView(row)`, and the list handler's `Promise.all(rows.map(...))` with `await cohortViews(rows)`; `GetCohortResponse.parse(await cohortView(cohort))`. Add:
```ts
instructor.post("/cohorts/:id/keep", async (req, res) => {
  const cohort = await loadOwnedCohort(req, res); if (!cohort) return;
  try {
    const row = await withTouch(cohort.id, async (tx) => (await tx.update(cohortsTable).set({ expiryWarnedAt: null }).where(eq(cohortsTable.id, cohort.id)).returning())[0]!);
    res.json(KeepCohortResponse.parse(await cohortView(row)));
  } catch { logger.error({ step: "cohort-keep" }, "keep failed"); res.status(500).json({ error: "Could not keep the cohort." }); }
});
```
(`withTouch` sets `touched_at = now()`; clearing `expiry_warned_at` in the same transaction is exactly spec §4.6's Keep.) OpenAPI: `Cohort` gains required `deletesOn: { type: string, format: date-time, nullable: true }`; new operation `keepCohort` `POST /instructor/cohorts/{id}/keep` (200 `Cohort`, 404 `ErrorEnvelope`). Run codegen; confirm `KeepCohortResponse` and `useKeepCohort`. Run `cohortExpiry.test.ts`, `nightlyJob.test.ts`, `instructorOwnership.test.ts` (the walk covers `/keep`): all PASS. Falsify four: set `expiryWarnedAt` BEFORE `sendEmail` (the failed-send test must fail); change `>= WARN_LEAD_DAYS * DAY` to `>= 0` (the "warned only 6 days ago: kept" case must fail); delete the member-row `.for("update")` select in `deleteIfStillExpired` (the re-join-in-flight case must fail on `settled`); compute activity with the pool instead of `tx` (`cohortActivityTimes([cohortId])`, the in-flight cases must fail); revert all.

- [ ] **Step 6: Studio: failing test, then the banner**

`ExpiryBanner.test.tsx`:
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
const keep = vi.fn();
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock("@workspace/api-client-react", () => ({ useKeepCohort: () => ({ mutate: keep, isPending: false }), getListCohortsQueryKey: () => ["cohorts"] }));
import { ExpiryBanner } from "@/pages/instructor/ExpiryBanner";
beforeEach(() => vi.clearAllMocks());
describe("ExpiryBanner", () => {
  it("renders nothing without a deletion date", () => {
    render(<ExpiryBanner cohortId={4} deletesOn={null} />);
    expect(screen.queryByTestId("expiry-banner")).toBeNull();
  });
  it("names the date and the reason, and Keep calls the mutation", async () => {
    render(<ExpiryBanner cohortId={4} deletesOn="2027-03-03T12:00:00.000Z" />);
    expect(screen.getByTestId("expiry-banner")).toHaveTextContent("This cohort will be deleted on March 3, 2027 because it has had no activity for 90 days");
    await userEvent.click(screen.getByTestId("button-keep-cohort"));
    expect(keep).toHaveBeenCalledWith({ id: 4 }, expect.anything());
  });
});
```
`ExpiryBanner.tsx`: `role="status"`, text per the test with the date formatted in America/Chicago (`Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "long", day: "numeric" })`), button `button-keep-cohort` calling `keep.mutate({ id: cohortId }, { onSuccess: () => queryClient.invalidateQueries({ queryKey: getListCohortsQueryKey() }), onError: ... describeWriteError })`. `InstructorPanel.tsx` renders `<ExpiryBanner cohortId={cohort.id} deletesOn={cohort.deletesOn} />` between the title and the tabs. Run `ExpiryBanner.test.tsx` (2), `InstructorPanel.test.tsx`: PASS (add `useKeepCohort` to its hook mock).

- [ ] **Step 7: Gate, changelog, commit**

`DATABASE_URL=... pnpm gate`. Confirm no test starts the timer: `rg -n "startNightly" artifacts/api-server/src` shows only `index.ts` and the job file. Changelog `### IPD1.13: nightly housekeeping and cohort expiry` (the documented ceiling: instructor writes, joins and removals are serialised by the cohort and member row locks and activity is recomputed on the delete's own connection, but a student message or solve committed in the same instant is not blocked and is not guaranteed to save a cohort that already had 90 idle days and a delivered warning; "production: no new table, `cohorts.touched_at` and `expiry_warned_at` ship with IPD1.2's push"). Commit `[IPD1.13] expire idle cohorts after 90 days with a 7-day warning`.

**Definition of Done:** the whole spec §12 expiry list proven against Postgres (83-day warning once, failed send retried, cancel by write, join, message and solve, Keep, deletion matrix, reads never touch, and the delete transaction's recheck under two real connections), four falsified; the student-message ceiling is documented in the code and the spec, not hidden; the lock proven with two real connections, released on success and on failure; DST-safe Chicago clock tested; banner test green; Orval regenerated with the spec; `pnpm gate` green; changelog appended.

## Task IPD1.14: Real-browser QA (Playwright) and the sibling-spec sweep

**Role:** qa-sdet (executes on Sonnet; reviewed by a separate `fable`-model reviewer agent; exempt from karpathy and ponytail). **Overkill check:** no; the standing QA rule (a bundle needs a real-browser pass, not only unit tests) and the root Gotcha that a UI-changing bundle silently breaks prior bundles' specs. Everything here runs against LOCAL servers; nothing touches a deployed target.

**Files:**
- Create: `artifacts/studio/e2e/instructor-panel.spec.ts`, `artifacts/studio/e2e/helpers/instructorDb.ts`
- Modify: `scripts/src/__tests__/e2eDbGuard.test.ts` (raise the helper-count floor to 4)
- Modify (only as the sweep demands): sibling `artifacts/studio/e2e/*.spec.ts`, `artifacts/studio/e2e/CLAUDE.md`, `docs/superpowers/flake-registry.md` (new sightings only)

**Interfaces:**
- Consumes: `registerAccount` and `plantCode`/`KNOWN_CODE` (IPD1.7), `psqlLocal` (IPD1.7 Step 6b), `setRole` (`helpers/adminDb.ts`), the testids named in IPD1.7 to IPD1.13 (`code-step`, `input-code`, `button-confirm-code`, `signup-role-instructor`, `input-first-name`, `input-last-name`, `input-faculty-url`, `link-instructor`, `button-new-cohort`, `input-cohort-name`, `button-create-cohort`, `cohort-title`, `input-class-link`, `button-join-class`, `input-invite-emails`, `button-send-invites`, `member-row-<id>`, `lab-switch-<modelId>`, `landing-card-locked-<modelId>`, `requests-waiting`, `request-<id>`, `setting-row-<key>`, `expiry-banner`, `button-keep-cohort`).
- Produces: `helpers/instructorDb.ts` (through the guarded `psqlLocal` from IPD1.7 Step 6b: localhost only, `PURGE_ALLOW_HOST` for a disposable CI database).

- [ ] **Step 1: Bring up the two local servers (recipe in `artifacts/studio/e2e/CLAUDE.md`)**

```bash
cd /Users/shubhamkr/network-optimization-studio
export DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev"
DATABASE_URL=$DATABASE_URL PORT=3001 CODE_IP_LIMIT_PER_MIN=1000 EMAIL_DRY_RUN=1 pnpm --filter api-server run dev        # shell 1
PORT=5174 BASE_PATH=/ API_PROXY_TARGET=http://localhost:3001 VITE_POSTHOG_KEY=phc_local_dummy_key VITE_SENTRY_DSN=https://x@o.ingest.sentry.io/1 pnpm --filter studio run dev   # shell 2
curl -s localhost:3001/api/healthz && curl -s -o /dev/null -w "%{http_code}\n" localhost:5174/
```
Expected: `{"status":"ok","db":"ok"}` (or the repo's health shape) and `200`. `RESEND_API_KEY` stays unset and the API runs with `EMAIL_DRY_RUN=1` (register answers 503 `email_unavailable` when a send fails, so the local-only dry-run switch is what lets a local run sign up); the specs plant the code. `DATABASE_URL` must be the LOCAL database the API uses: the helpers refuse any other host (Step 2).

- [ ] **Step 2: The psql helper**

Create `artifacts/studio/e2e/helpers/instructorDb.ts`:
```ts
import { createHash } from "node:crypto";
import { psqlLocal as psql } from "./psqlLocal";

// IPD1.14 -- local e2e gate only. This helper plants invite hashes, ages cohorts and deletes settings, so it goes through the
// SAME guarded psqlLocal as every other helper (IPD1.7 Step 6b): it throws on any non-local DATABASE_URL before a process starts.
// Every value is bound by psql (`:'name'` on stdin).

export const cohortIdByName = (name: string): number => {
  const id = psql("SELECT id FROM cohorts WHERE name = :'name' ORDER BY id DESC LIMIT 1;\n", { name });
  if (!id) throw new Error(`no cohort named ${name}`);
  return Number(id);
};
/** Age a cohort's last activity and mark it warned, as 84 idle days and a warning one day ago would. */
export const ageAndWarn = (cohortId: number, touchedDaysAgo: number, warnedDaysAgo: number): void => {
  psql("UPDATE cohorts SET touched_at = now() - (:'t' || ' days')::interval, created_at = now() - (:'t' || ' days')::interval - interval '1 day', expiry_warned_at = now() - (:'w' || ' days')::interval WHERE id = :'id'::int RETURNING id;\n",
    { id: String(cohortId), t: String(touchedDaysAgo), w: String(warnedDaysAgo) });
};
export const warnedAt = (cohortId: number): string => psql("SELECT coalesce(expiry_warned_at::text, '') FROM cohorts WHERE id = :'id'::int;\n", { id: String(cohortId) });
/** The invite email carries a token the suite cannot read (only its hash is stored), so plant a known one. */
export const plantInviteToken = (cohortId: number, email: string, token: string): void => {
  const hash = createHash("sha256").update(token).digest("hex");
  const id = psql("UPDATE cohort_members SET invite_token_hash = :'h', invite_sent_at = now(), invite_ends_at = now() + interval '14 days' WHERE cohort_id = :'c'::int AND email = :'e' AND left_at IS NULL RETURNING id;\n", { h: hash, c: String(cohortId), e: email.toLowerCase() });
  if (!id) throw new Error(`no open invite row for ${email}`);
};
export const resetSetting = (key: string): void => { psql("DELETE FROM app_settings WHERE key = :'k' RETURNING key;\n", { k: key }); };
```

- [ ] **Step 3: Write the spec (it must FAIL before the earlier tasks' UI exists, so run it once against a checkout that lacks them if you are re-deriving it; on the finished branch it is the proof)**

Create `artifacts/studio/e2e/instructor-panel.spec.ts`:
```ts
/**
 * IPD1.14 -- Instructor Panel Phase 1, one real-browser journey per contract. Local gate only (needs DATABASE_URL: it plants
 * codes and invite tokens through psql and reads a column back). Every actor gets its own browser context.
 */
import { test, expect } from "./fixtures";
import type { Browser, Page } from "@playwright/test";
import { registerAccount } from "./helpers/registerAccount";
import { KNOWN_CODE, plantCode } from "./helpers/emailCodeDb";
import { setRole } from "./helpers/adminDb";
import { ageAndWarn, cohortIdByName, plantInviteToken, resetSetting, warnedAt } from "./helpers/instructorDb";
import { psqlLocal } from "./helpers/psqlLocal";

// NO skip call here: a run that cannot reach the local database must FAIL loudly, never report a green skip of the whole journey.
// The prerequisite is checked once, before any test, and psqlLocal also refuses a non-local host (so a mis-set DATABASE_URL cannot write to a real database).
test.beforeAll(() => {
  if (!process.env.DATABASE_URL) {
    throw new Error("instructor-panel.spec.ts needs DATABASE_URL pointing at the LOCAL database the api-server uses (for example postgresql://shubhamkr@localhost:5432/nos_dev): it plants codes and invite tokens through psql. Set it inline on the playwright command.");
  }
  psqlLocal("SELECT 1;\n", {});   // throws on a non-local host or an unreachable database, with the helper's own sentence
});
test.use({ storageState: undefined });
const PW = "correcthorse1";
const T = { timeout: 15_000 };
const stamp = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

async function actor(browser: Browser, role: "student" | "instructor" | "admin", local: string): Promise<{ page: Page; email: string }> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const email = `${local}-${stamp()}@example.edu`;
  const res = await registerAccount(ctx.request, { data: { email, password: PW, acceptTerms: true } });
  expect(res.status()).toBe(201);
  if (role !== "student") setRole(email, role);
  return { page, email };
}

async function createCohort(page: Page, name: string): Promise<string> {
  await page.goto("/instructor");
  await page.getByTestId("button-new-cohort").click();
  await page.getByTestId("input-cohort-name").fill(name);
  await page.getByTestId("button-create-cohort").click();
  await expect(page.getByTestId("cohort-title")).toHaveText(name, T);
  return page.getByTestId("input-class-link").inputValue();
}

test("sign-up with a code: no account until the code is confirmed", async ({ page }) => {
  const email = `ipd-signup-${stamp()}@example.edu`;
  await page.goto("/register");
  await page.getByTestId("input-email").fill(email);
  await page.getByTestId("input-password").fill(PW);
  await page.getByTestId("checkbox-accept-terms").click();
  await page.getByTestId("button-register").click();
  await expect(page.getByTestId("code-step")).toBeVisible(T);
  // not signed in yet: the cover is still the sign-in page
  expect((await page.request.get("/api/auth/user")).status()).toBe(200);
  expect((await (await page.request.get("/api/auth/user")).json()).user).toBeNull();
  await page.getByTestId("input-code").fill("000000");               // wrong first
  await page.getByTestId("button-confirm-code").click();
  await expect(page.getByTestId("alert-code-error")).toContainText(/not right|expired/i, T);
  plantCode(email);
  await page.getByTestId("input-code").fill(KNOWN_CODE);
  await page.getByTestId("button-confirm-code").click();
  await expect(page.getByTestId("landing-stats-line")).toBeVisible(T);
  expect((await (await page.request.get("/api/auth/user")).json()).user.email).toBe(email);
});

test("an instructor signs up, an admin approves, the Instructor panel link appears; a stop address is refused with a way back", async ({ browser, page }) => {
  // stop: a personal address
  await page.goto("/register");
  await page.getByTestId("signup-role-instructor").click();
  await page.getByTestId("input-email").fill("sample.person@gmail.com");
  await page.getByTestId("input-email").blur();
  await expect(page.getByTestId("alert-email-stop")).toContainText("This is a personal address", T);
  await expect(page.getByTestId("button-register")).toBeDisabled();
  await page.getByTestId("button-continue-as-student").click();
  await expect(page.getByTestId("input-faculty-url")).toHaveCount(0);

  // pass: a university address
  const email = `ipd-instr-${stamp()}@example.edu`;
  await page.getByTestId("signup-role-instructor").click();
  await page.getByTestId("input-first-name").fill("Ada");
  await page.getByTestId("input-last-name").fill("Example");
  await page.getByTestId("input-email").fill(email);
  await page.getByTestId("input-email").blur();
  await page.getByTestId("input-faculty-url").fill("https://faculty.example.edu/ada");
  await page.getByTestId("input-password").fill(PW);
  await page.getByTestId("checkbox-accept-terms").click();
  await page.getByTestId("button-register").click();
  await expect(page.getByTestId("code-step")).toBeVisible(T);
  plantCode(email);
  await page.getByTestId("input-code").fill(KNOWN_CODE);
  await page.getByTestId("button-confirm-code").click();
  await expect(page.getByTestId("landing-stats-line")).toBeVisible(T);
  await expect(page.getByTestId("link-instructor")).toHaveCount(0);   // a student until approved
  expect((await page.request.get("/api/instructor/cohorts")).status()).toBe(404);

  const admin = await actor(browser, "admin", "ipd-admin");
  await admin.page.goto("/admin");
  await admin.page.getByRole("tab", { name: "Instructor requests" }).click();
  const row = admin.page.locator('[data-testid^="request-"]', { hasText: email });
  await expect(row).toBeVisible(T);
  await row.getByRole("button", { name: "Approve" }).click();
  await expect(admin.page.getByTestId("requests-approved")).toContainText(email, T);

  await page.reload();
  await expect(page.getByTestId("link-instructor")).toBeVisible(T);
  await page.getByTestId("link-instructor").click();
  await expect(page.getByTestId("instructor-panel")).toBeVisible(T);
});

test("join by link, an invite accepted by a student, and a lab turned off shows Locked", async ({ browser }) => {
  const instr = await actor(browser, "instructor", "ipd-teach");
  const name = `Class ${stamp()}`;
  const link = await createCohort(instr.page, name);
  expect(link).toMatch(/\/join\/[A-Za-z0-9_-]{22}$/);

  // join by link
  const s1 = await actor(browser, "student", "ipd-s1");
  await s1.page.goto(new URL(link).pathname);
  await expect(s1.page.getByTestId("button-join-class")).toBeVisible(T);
  await s1.page.getByTestId("button-join-class").click();
  await expect(s1.page.getByTestId("landing-stats-line")).toBeVisible(T);
  await instr.page.reload();
  await expect(instr.page.getByTestId("text-joined-count")).toContainText("1 student has joined", T);

  // invite a second student, plant a known token, accept it
  const s2 = await actor(browser, "student", "ipd-s2");
  await instr.page.getByRole("tab", { name: "Students" }).click();
  await instr.page.getByTestId("input-invite-emails").fill(s2.email);
  await instr.page.getByTestId("button-send-invites").click();
  await expect(instr.page.getByTestId("text-invite-summary")).toContainText("1", T);
  const cohortId = cohortIdByName(name);
  plantInviteToken(cohortId, s2.email, "e2e-invite-token-" + "x".repeat(26));
  await s2.page.goto("/invite#token=e2e-invite-token-" + "x".repeat(26));
  await s2.page.getByTestId("button-accept-invite").click();
  await expect(s2.page.getByTestId("landing-stats-line")).toBeVisible(T);
  await instr.page.reload();
  await instr.page.getByRole("tab", { name: "Students" }).click();
  await expect(instr.page.locator('[data-testid^="member-status-"]', { hasText: /joined/i })).toHaveCount(2, T);

  // lab off
  await instr.page.getByRole("tab", { name: "Models" }).click();
  await instr.page.getByTestId("lab-switch-p-median-us").click();
  await s1.page.goto("/");
  await expect(s1.page.getByTestId("landing-card-locked-p-median-us")).toBeVisible(T);
  await expect(s1.page.getByTestId("link-/chapter-3")).toHaveCount(0);
  await expect(s1.page.getByTestId("locked-/chapter-3")).toHaveAttribute("title", "Your instructor has turned this lab off");
  await s1.page.goto("/chapter-3");
  await expect(s1.page).toHaveURL(/\/$/, T);                                  // a locked chapter's route sends the student home
  expect((await s1.page.request.post("/api/scenarios", { data: { name: "x", modelId: "p-median-us", inputs: {} } })).status()).toBe(403);
});

test("an admin edits a setting and resets it", async ({ browser }) => {
  const admin = await actor(browser, "admin", "ipd-set");
  try {
    await admin.page.goto("/admin");
    await admin.page.getByRole("tab", { name: "Settings" }).click();
    const row = admin.page.getByTestId("setting-row-watbot.studentDailyLimit");
    await expect(row).toContainText("Default", T);
    await row.getByRole("spinbutton").fill("33");
    await row.getByRole("button", { name: "Save" }).click();
    await expect(row).toContainText("Set here", T);
    await admin.page.reload();
    await admin.page.getByRole("tab", { name: "Settings" }).click();
    await expect(admin.page.getByTestId("setting-row-watbot.studentDailyLimit").getByRole("spinbutton")).toHaveValue("33", T);
    await admin.page.getByTestId("setting-row-watbot.studentDailyLimit").getByRole("button", { name: "Reset" }).click();
    await expect(admin.page.getByTestId("setting-row-watbot.studentDailyLimit")).toContainText("Default", T);
  } finally {
    resetSetting("watbot.studentDailyLimit");                                  // the key is global on the shared nos_dev
  }
});

test("the expiry banner appears after a warning and Keep clears it", async ({ browser }) => {
  const instr = await actor(browser, "instructor", "ipd-exp");
  const name = `Idle ${stamp()}`;
  await createCohort(instr.page, name);
  const id = cohortIdByName(name);
  ageAndWarn(id, 84, 1);
  await instr.page.goto(`/instructor?cohort=${id}`);
  await expect(instr.page.getByTestId("expiry-banner")).toContainText("will be deleted on", T);
  await expect(instr.page.getByTestId("expiry-banner")).toContainText("no activity for 90 days");
  await instr.page.getByTestId("button-keep-cohort").click();
  await expect(instr.page.getByTestId("expiry-banner")).toHaveCount(0, T);
  expect(warnedAt(id)).toBe("");
});

test("a student gets the not-found page at /instructor and an instructor cannot open /admin", async ({ browser }) => {
  const s = await actor(browser, "student", "ipd-nf");
  await s.page.goto("/instructor");
  await expect(s.page.getByText(/not found|404/i).first()).toBeVisible(T);
  const i = await actor(browser, "instructor", "ipd-nf2");
  await i.page.goto("/admin");
  await expect(i.page.getByText(/not found|404/i).first()).toBeVisible(T);
});
```
Notes the executor must keep: every `click` that follows a draft field uses an explicit blur (`e2e/CLAUDE.md`: `.fill()` alone can miss a draft-until-commit field; the email blur above is intentional), every interaction after a dialog or a tab change carries `{ timeout }`, and no `waitForTimeout`.

- [ ] **Step 4: Run it, root-cause every failure (no `test.skip`, no `@flaky`, no retry bump)**

Run: `E2E_BASE_URL=http://localhost:5174 DATABASE_URL=$DATABASE_URL pnpm --filter studio exec playwright test e2e/instructor-panel.spec.ts --workers=1 --retries=0`
Expected: 6 passed. Also run it once with `DATABASE_URL` unset and once with a non-local URL (for example `postgresql://u:p@db.example.test/x`): both must FAIL in `beforeAll` with the prerequisite or refusal sentence (6 failed, not 6 skipped), proving the guard is not decorative. A failure is either a product defect (report it to the owning task's role with the trace and fix on the branch as a new commit labelled `[IPD1.14-fix]` after the lead's approval) or a spec defect (fix the spec). Re-run twice in isolation before concluding anything; check `docs/superpowers/flake-registry.md` first and record a new sighting there only if it is a load flake.

- [ ] **Step 5: The sibling sweep (root Gotcha: a UI-changing bundle breaks prior specs that are still in `e2e:gate`)**

Run and read every hit:
```bash
cd /Users/shubhamkr/network-optimization-studio/artifacts/studio
rg -n 'mode-register|button-register|alert-register-error|input-email|text-user-email|link-admin|link-back-to-labs|button-logout|landing-card-locked|locked-/|This chapter is locked|text-password-hint|checkbox-accept-terms' e2e --glob '*.spec.ts' | rg -v 'instructor-panel.spec'
rg -n '/api/auth/register|auth/register' e2e --glob '*.spec.ts' --glob '*.ts' | rg -v 'helpers/registerAccount|terms-consent'
rg -n 'toHaveText\\("Locked"|data-locked' e2e
```
For each spec whose subject the bundle changed (sign-up UI: `terms-consent`, `bundle4-auth-landing`, `cover-sign-in`, `home-cover`, `posthog-analytics`, `sentry-capture`; header content: any spec asserting the exact set of header links; Landing lock copy: any spec asserting "This chapter is locked."), confirm it was already rewritten in IPD1.7 or rewrite it now to the new shape and run it green. Then run the whole gate once: `E2E_BASE_URL=http://localhost:5174 DATABASE_URL=$DATABASE_URL pnpm e2e:gate` (record the pass, fail and flaky counts, measured, never estimated) and `pnpm --filter studio run typecheck:e2e`. Stop both servers you started (never `pkill`).

- [ ] **Step 6: Changelog and commit**

Append `### IPD1.14: instructor panel e2e and the sibling sweep` (counts, the list of sibling specs touched, any flake sightings). Commit `[IPD1.14] add the instructor panel e2e spec and sweep sibling specs` (path list: the spec, the helper, each sibling spec touched, `e2e/CLAUDE.md`, the changelog). Dispatch the `fable` reviewer agent against the diff and fold its findings in a follow-up commit if any (`[IPD1.14] address review`).

**Definition of Done:** the six-test spec green twice in a row against local servers and FAILING (never skipping) with `DATABASE_URL` unset or non-local; `scripts/src/__tests__/e2eDbGuard.test.ts`'s helper-count floor raised from 3 to 4 (it now sees `instructorDb.ts`); every `ipd-` actor and its cohorts removed by the teardown purge (checked once by hand: `select count(*) from users where email like 'ipd-%@example.edu'` is 0 after a full run); the full `e2e:gate` green with counts recorded; no sibling spec references a testid or string this bundle changed without having been rewritten; no `test.skip`, `@flaky` or retry bump added; `fable` review verdict recorded in the changelog.

---

## Task IPD1.15: Whole-branch review (run on the MERGED state, close-out step 6)

**Role:** the lead reviews directly on Opus (AGENTS.md: engineering roles are reviewed by the lead; a reviewer subagent runs with `model: opus` when the lead is not an Opus); `ponytail:ponytail-review` is part of the pass; qa-sdet's diff (IPD1.1, IPD1.14) goes to the `fable` reviewer. It runs AFTER the local merge and BEFORE any push (root pipeline step 5): it reviews what will actually ship.

**Not a code task**: it produces findings, fixes land as new commits on `ipd-phase1` (close-out step 7), never on `main`.

- [ ] **Step 1: Mechanical checks, with the commands and what a pass looks like**

```bash
cd /Users/shubhamkr/network-optimization-studio
git log --oneline main~1..main | head -30                                  # the merge commit and the branch's commits, one per task
git diff --stat <pre-merge-main-sha>..main -- lib/api-zod/src/generated lib/api-client-react/src/generated lib/api-spec/openapi.yaml
```
Every commit that touches `generated/` also touches `openapi.yaml` (root rule 1: no hand edits); `git log --format=%s main~1..main | rg -v '^\[IPD1(\.[0-9]+|-PLAN)\]'` prints nothing but the merge commit; every task commit body ends with the Co-Authored-By line.
```bash
git diff --stat <pre-merge-main-sha>..main -- lib/db/src/schema/                         # non-empty: schema push is mandatory before deploy
git diff <pre-merge-main-sha>..main -- 'artifacts/api-server/src/solver/solve.py' 'artifacts/api-server/src/solver/solverProcessMessage.ts' 'artifacts/api-server/src/solver/resultEnvelope.ts'   # must be empty: no solver edit, identities unchanged
git log <pre-merge-main-sha>..main -p | rg -i -n '(@(gmail|outlook|yahoo|hotmail|icloud)\.|api[_-]?key|secret|password\s*[:=]\s*["'"'"'][^"'"'"']{8,})' | rg -v 'example\.(edu|test|com)|correct horse|correcthorse|acceptTerms|smoke-password-123|SMOKE_PASSWORD|SESSION_SECRET|RESEND_API_KEY' | head -20     # the public-repo scan: must print nothing real
```
Then, with zero concurrent vitest: `DATABASE_URL=... pnpm gate`, `python3 artifacts/api-server/src/solver/tests/e2e_accuracy.py` (99/99, unmodified), the journey sections `auth dataset pmedian transport delivery brazil`, and the full e2e gate.

- [ ] **Step 2: The review checklist (each item names the file to read; a finding is `path:line: severity: problem. fix.`)**

1. **Ownership (hard rule 5):** `routes/instructor.ts`: every `/cohorts/:id` handler calls `loadOwnedCohort` first (the scan and walk tests exist; read the handlers anyway for a query that bypasses them, for example a member lookup by id alone). `services/cohortJoin.ts`: `sendInvite`, cancel and remove select members by `(id, cohort_id)`.
2. **Gate:** `requireInstructor` is never reachable by an admin; `instructorRouter` precedes every `requireAuth` router; `routes/emailCodes.ts` and `routes/cohortJoin.ts` mount `requireAuth` per route, never router-wide.
3. **Secrets:** no code, token, hash or password in any log line, error, URL query string or response: grep `logger.` and `res.json` in the new files; the `nos_code` nonce only in the signed cookie; `flag_reason` only in the admin list.
4. **Drizzle error leaks:** every new `catch` around a query that carries an email, a hash or user text has NO error binding (or binds only to read a SQLSTATE and never rethrows or logs it); `rawSqlOrGuard.test.ts` green.
5. **Race and atomicity:** the confirm transaction (user, request, link re-validation `FOR SHARE`, membership, delete pending row; a failed re-validation rolls the whole thing back and answers 409 `join_unavailable`), the join transaction (close the old open row, upsert the new), `withTouch`, the expiry delete (cohort row and member rows `FOR UPDATE`, activity recomputed on the delete's own connection; the student-message ceiling is documented, not a finding), the approval-undo versus cohort-creation lock order (request row, then user row; creation takes the user row `FOR SHARE`), `deleteAccountData` lock order unchanged (scenarios, then the user, then the cohort check).
6. **Fail closed:** `lockedFor` throws (500) on a database error rather than answering "not locked"; the lock check still precedes every write (`lockedModelGuards.test.ts`).
7. **Contract:** `openapi.yaml` and the routes agree on status codes and shapes (read each new operation against its handler); `AuthUser.labsOff` and `cohort` are always sent by the server although optional in the schema.
8. **Deploy blast radius:** the schema diff is additive except `solve_jobs.scenario_id` (drop NOT NULL, FK re-added `ON DELETE SET NULL`) and the new nullable column; old code running against the new schema keeps working (it never writes NULL); new code against the OLD schema fails every `solve_jobs` read: the schema push must come first (close-out step 11).
9. **Old-code compatibility of the deploy order:** between the schema push and the deploy, the old API's register still answers 201 and creates accounts; the old `deleteAccountData` has no cohort check, but no cohort can exist before the new code ships.
10. **Ponytail pass:** one line per finding, location, what to cut. Candidates to look at: the `cohortViews` double query on the list route, the `Row` cast in `services/instructorRequests.ts` raw-SQL readers (replace with typed selects if they read cleanly), duplicated `isUnique` helpers (one in `emailCodes.ts`, one in `cohortJoin.ts`: lift into `lib/pgErrors.ts` if a reviewer agrees).
11. **Studio:** no `err.message` rendered (`rawErrorMessageSurface.test.ts`), every mutation has `onError`, no new `localStorage` access that can throw uncaught, density floors (12 px text, 24 x 24 px controls) at 1440 and 768 to 1180 px (look at the panel in a real browser at both widths; there is no phone target).
12. **Delivery and copy gates:** register and `POST /instructor-requests/start` answer 503 `email_unavailable` on a mailer failure and never 202 (`emailCodes.test.ts` and `instructorRequests.test.ts` witness it); `EMAIL_DRY_RUN` is honoured only when `NODE_ENV !== "production"` (`emailDryRun.test.ts`); `rg "PLACEHOLDER-COPY" artifacts/studio/src` is reported (it must be empty before the PR merge, IPD1.16 Step 10b).
13. **Tests:** every new table has a test through its real writer (`email_codes`: register route; `app_settings`: PUT route; `instructor_requests`: confirm and the admin decision; `cohorts` and `cohort_members`: the instructor and join routes; `solve_jobs.changed_inputs`: `enqueueScenarioSolve`); no hand-built fixture is the only witness for a row shape; every falsification noted in the changelog entries actually appears there.

- [ ] **Step 3: Record**

Write the verdict (findings by severity, each resolved or deferred with the owner's name for deferral) into the changelog under `### IPD1 whole-branch review`, to be committed on `ipd-phase1` in the fix commit (close-out step 7). A review that returns findings is not complete until they are fixed on the branch and the merged state re-reviewed.

---

## Task IPD1.16: Close-out (merge, review, PR, schema push, deploy, retro)

**Role:** the lead, with the owner's explicit approval at every STOP. **This task is a protocol, not code.** Authority: root `CLAUDE.md` "Branch discipline (standing)", `docs/ops/schema-push-before-deploy.md`, the `render-ops` skill. Each STOP below is a hard stop: approval for one step is approval for exactly that step.

- [ ] **Step 1: Branch complete.** `git rev-parse --abbrev-ref HEAD` prints `ipd-phase1`; `git status --short` is clean; `git log --oneline main..ipd-phase1` shows exactly the task commits IPD1.1 to IPD1.14 (plus any `[IPD1.14-fix]` or review commits), each `[IPD1.n] ...`.
- [ ] **Step 2: Final gate on the tip,** zero concurrent vitest: `cnt=$(ps aux | grep "[v]itest" | grep -v "zsh -c" | wc -l | tr -d ' '); [ "$cnt" = "0" ] || echo "vitest busy: $cnt"`, then `DATABASE_URL=... pnpm gate`, `python3 artifacts/api-server/src/solver/tests/e2e_accuracy.py` (99/99), the six journey sections, and `E2E_BASE_URL=http://localhost:<studio-port> pnpm e2e:gate`. Record the measured counts. Exit 3 from the gate means load, not code: re-run serially.
- [ ] **Step 3: Invoke `superpowers:finishing-a-development-branch`** now (implementation complete, gates green). Its output is a recommendation to put to the owner; invoking it grants nothing.
- [ ] **Step 4: STOP 1: ask the owner for approval to merge `ipd-phase1` into local `main`.** Do nothing until an explicit yes. Say what is in the range (14 task commits, one schema change, one OpenAPI change, no solver change).
- [ ] **Step 5: Merge to local `main` (after the yes).** `git fetch`; confirm local `main` is not stale: `git merge-base --is-ancestor $(git rev-parse origin/main) main` (and, if a deployed SHA is known, `git merge-base --is-ancestor <deployed-sha> main`); run `git switch main` ALONE, read its output, assert `git rev-parse --abbrev-ref HEAD` prints `main`; then `git merge --no-ff ipd-phase1 -m "Merge ipd-phase1: Instructor Panel Phase 1"`. Never chain these with `&&` through a pipe.
- [ ] **Step 6: Whole-branch review on the merged state** (task IPD1.15). Report findings to the owner.
- [ ] **Step 7: Findings: switch back before fixing.** `git switch ipd-phase1`, assert the branch name, fix as new commits (`[IPD1.n] ...` naming the task they correct, or `[IPD1-REVIEW] ...`), re-gate, then re-merge to `main` (Step 5) and re-review the delta. The fixes are NEW commits and rule 1 applies: never commit them on `main`.
- [ ] **Step 8: Push the branch and open the PR.** The range contains code, so it goes through a PR (owner rule 2026-12-28): `git push -u origin ipd-phase1`, `gh pr create --base main --title "Instructor Panel Phase 1" --body "..."` (body ends with the `🤖 Generated with [Claude Code](https://claude.com/claude-code)` line), then wait for CI and read the result (`gh pr checks`). A red run is reported, not merged over.
- [ ] **Step 9: Deploy facts for the approval request.** Run `pnpm deploy:preflight -- <deployed-sha>..HEAD` and paste its checklist (deploy surface, schema, migrations, new env vars; gate `docs/superpowers/gates/deploy_config.md`). Run `git diff --stat <deployed-sha>..HEAD -- lib/db/src/schema/` (non-empty: the push below is mandatory). List any code in `<live-sha>..HEAD` NOT yet deployed (the PR merge ships it too). Check, by NAME only (never print a value), that `nos-api` has `RESEND_API_KEY`, `EMAIL_FROM` and `APP_BASE_URL` set and that `CODE_IP_LIMIT_PER_MIN` and `EMAIL_DRY_RUN` are NOT set (use `mcp__render__list_environment_variables` read-only, per the `render-ops` skill; `pnpm deploy:preflight` only diffs the commit range and cannot read Render's environment, so THIS step is the check and its result is a line in the checklist you paste: `RESEND_API_KEY set on nos-api: yes | NO`). **A `NO` FAILS the checklist: do not request deploy approval and do not proceed to Step 12.** Tell the owner: after this deploy every sign-up and every instructor request would answer 503 `email_unavailable` and nobody could create an account. The API is deliberately NOT made unhealthy at boot over this (an API that refuses to start over a missing email key turns a degraded feature into an outage); this checklist line is the control, so it is never skipped or marked "assumed". Say that the API restart resets in-memory state (the WatBot monthly-cap flag, the in-process rate limiters).
- [ ] **Step 10: STOP 2: owner actions and approvals that must precede any production write.** Ask for, in one message: (a) approval for Claude to register the production smoke student account NOW, through the sign-up that is still the old single-step one, with credentials kept only in the operator's shell as `SMOKE_EMAIL` and `SMOKE_PASSWORD` (Owner decision 1; a production write, done only after this explicit yes); (b) explicit approval to apply the production schema change in Step 11; (c) **a hard STOP on the privacy copy (Owner decision 2): the owner supplies the FINAL cohort privacy-notice text (it replaces the placeholder `COHORT_PRIVACY_NOTICE`). `CURRENT_TERMS_VERSION` is not bumped (decided); only the public Privacy Notice page text changes.** The merge does not proceed with the placeholder. No production command runs before (b) is a yes, and Step 12 does not run before (c) is answered and Step 10b is done.
- [ ] **Step 10b: Land the owner's decisions on the branch (a new commit, never on `main`).** `git switch ipd-phase1` (assert the name), replace the text of `COHORT_PRIVACY_NOTICE` with the owner's copy and delete its `// PLACEHOLDER-COPY` marker line; update `PrivacyNoticeNote.test.tsx` only if it pinned the old words (it pins the "groups as small as 2" claim: if the owner's copy drops it, STOP and ask, because spec §13 requires the notice to say it). Update the public Privacy Notice page text in the same commit. Do NOT change `CURRENT_TERMS_VERSION` (Owner decision 2). Gate: `rg -n "PLACEHOLDER-COPY" artifacts/studio/src` must print NOTHING (a non-empty result blocks the merge); then `pnpm gate`, re-merge to `main` per Step 7, push the branch, and wait for CI green on the PR.
- [ ] **Step 11: Production schema push, BEFORE the PR merge (which deploys).** This is NOT part of any task and follows `docs/ops/schema-push-before-deploy.md` exactly. The change is five new tables PLUS `solve_jobs` (drop NOT NULL, drop and re-add the FK `ON DELETE SET NULL`, add the nullable `changed_inputs`): the runbook's step 2 says anything beyond adding a nullable column needs its own runbook written first, so write `docs/ops/ipd1-schema-push.md` (docs-only commit through a reviewed PR) containing the DDL below. Dump the five new tables' DDL from the push-built local database (`pg_dump "<local>" --schema-only --no-owner --no-privileges -t email_codes -t app_settings -t instructor_requests -t cohorts -t cohort_members`), prove `pnpm --filter @workspace/db push` against local reports "No changes detected" first, strip `\restrict`/`\unrestrict`/`SET transaction_timeout`, and wrap everything in one transaction:
  ```sql
  BEGIN;
  -- 1. the five CREATE TABLE / CREATE INDEX statements from pg_dump
  -- 2. solve_jobs (names verified with \d solve_jobs on LOCAL first; the FK name below is the drizzle default and must be confirmed)
  ALTER TABLE solve_jobs DROP CONSTRAINT solve_jobs_scenario_id_scenarios_id_fk;
  ALTER TABLE solve_jobs ALTER COLUMN scenario_id DROP NOT NULL;
  ALTER TABLE solve_jobs ADD CONSTRAINT solve_jobs_scenario_id_scenarios_id_fk FOREIGN KEY (scenario_id) REFERENCES scenarios(id) ON DELETE SET NULL;
  ALTER TABLE solve_jobs ADD COLUMN changed_inputs text[];
  COMMIT;
  ```
  Before applying: take a snapshot (the runbook's step 2 for non-additive changes), run read-only counts (`select count(*) from solve_jobs` so the FK re-validation scan cost is a measured number, active jobs 0 via `select count(*) from solve_jobs where status in ('queued','running')`), dry-run the file on a scratch database, allowlist the operator IP and remove it afterwards. Apply with `render psql <db id> -o text --confirm -c "$(cat schema.sql)"`. **Verify by querying, never by trusting the output:** `information_schema.columns` for `solve_jobs.scenario_id` (`is_nullable = YES`) and `changed_inputs`; `pg_constraint` for the FK's `confdeltype = 'n'`; `select count(*) from information_schema.tables where table_name in ('email_codes','app_settings','instructor_requests','cohorts','cohort_members')` equals 5; index and constraint counts equal local's. The old API keeps working against the new schema (it never writes NULL), so there is no window of breakage. Root rule: never `DROP` or `REASSIGN` the Render role pair.
- [ ] **Step 12: STOP 3: the PR merge is the deploy; it needs its own explicit approval naming the deploy.** Re-fetch first (memory: Render builds the `origin/main` tip, not your SHA; another session may have pushed). On the yes: merge the PR on GitHub with a merge commit, never squash. Immediately check `mcp__render__list_deploys` for BOTH services (the commit webhook can fire for one and not the other); trigger `nos-studio` only if its webhook did not fire and the owner has said so.
- [ ] **Step 13: Post-deploy verification (read-only, then the smoke).** `curl` the health endpoint and the studio root; `SMOKE_EMAIL=... SMOKE_PASSWORD=... pnpm smoke --env production` (the three credentialed checks pass); confirm a student gets 404 on `/api/instructor/cohorts` and `/api/admin/settings`; **cross-origin code check (Owner decision 5):** Claude completes ONE real sign-up through an emailed code on production in a real browser (studio origin to API origin), using a Mailosaur test inbox address, reads the code from Mailosaur, confirms, checks the session works, then deletes that account with the existing delete-account flow; a failure is reported and blocks calling the deploy verified. Optionally the owner also signs up once with a real Gmail address to confirm the code email lands in the inbox, not spam (a new sender domain has hit Gmail spam before), and approves one instructor request; tail `list_logs` for `email-code-issue`, `register-confirm` and `nightly-tick` errors. The first nightly tick is the next 02:00 Chicago: check the logs the next morning for `nightly-tick` failures (none expected) and that `cohort_expired` never appears for a cohort younger than 90 days.
- [ ] **Step 14: Records.** In a docs-only change (reviewed PR, or a direct docs-only push with the owner's approval) append the deploy record to `docs/CHANGELOG-implementation.md` (`### IPD1 deploy record`: SHAs, measured counts, the schema push verification numbers, smoke results; NO emails, IPs, resource ids or secrets, which go to the private `ShubhamKr07/nos-ops-private` repo with a one-line stub here).
- [ ] **Step 15: `/harness-retro IPD1`** (a branch is not finished until it has run): records the metrics row, logs each gate failure by cause, fires the second-occurrence gate rule. Then, with the owner's explicit approval and the read-only proof the root file requires (`git cherry main ipd-phase1`, clean status, exact path, no agent owning the branch), remove the per-task worktrees (`git worktree remove <exact path>`, never `rm -rf`) and retire `ipd-phase1`; never `git branch -D` without the second approval citing the cherry proof.

**Definition of Done:** the branch is merged by PR with CI green and `rg "PLACEHOLDER-COPY" artifacts/studio/src` empty; the checklist line `RESEND_API_KEY set on nos-api: yes` was recorded before the deploy approval; the production schema matches local (counts and `\d` compared); the smoke passes against production; the deploy record, the retro and the cleanup are done; every STOP above had an explicit yes from the owner.

---

## Spec coverage map (self-review)

| Spec section | Task |
|---|---|
| §2.1 `email_codes`, `app_settings`, `instructor_requests`, `cohorts`, `cohort_members` | IPD1.2 |
| §2.1 `solve_jobs` change, §4.5 scenario delete, readers, claim guard, `changed_inputs` | IPD1.3 |
| §3.1 email codes, register 202 or 503, confirm, limits, cookie (session-cookie attributes), email | IPD1.7 |
| §3.1 item 2 join re-validation at confirm (`join_unavailable`), item 4 invite sign-up (as `/auth/register/invite`) | IPD1.10 |
| §3.2 email check, every email-check case in the prototype's self-test (38: 26 `checkEmail` + 1 rule + 11 `linkEmail`) | IPD1.5 |
| §3.3 instructor requests, admin decisions, undo (user-row lock; creation side in IPD1.9) | IPD1.8 (new sign-up as instructor: IPD1.7) |
| §3.4 gate, `requireInstructor`, `loadOwnedCohort`, source scan | IPD1.9 |
| §4.1 cohorts CRUD (creation locks the user row), delete, X1 account deletion | IPD1.9 |
| §4.2 class link, join, domain rule, left-before, one open class | IPD1.10 |
| §4.3 invites, token scheme, 14 days, 500 a day | IPD1.10 |
| §4.4 labs on or off, `lockedFor`, `labsOff` | IPD1.11 |
| §4.5 Activity view, membership attribution (the `'dispatch'` claim guard is IPD1.3) | IPD1.12 |
| §4.6 expiry, warning, banner, Keep, deletion (locked recheck and the documented ceiling) | IPD1.13 |
| §5 privacy notice (join, invite, sign-up, WatBot first open) | IPD1.10 (component, pages), IPD1.11 (WatBot banner) |
| §6.3 scheduler lock, tick, housekeeping, expiry (Phase-1 slice) | IPD1.13 |
| §8 WatBot cap and daily limit from settings | IPD1.4 |
| §9 panel (This week, Models, Students), admin tabs | IPD1.9, IPD1.10, IPD1.11, IPD1.12, IPD1.13; IPD1.4 and IPD1.8 (admin) |
| §10 Phase-1 keys | IPD1.4 |
| §11 privacy and security | every task's rules; reviewed in IPD1.15 |
| §12 Phase-1 tests and the e2e spec | each task's own tests; IPD1.14 |
| §13 Phase 1 rollout (RESEND check, privacy copy and terms STOP) | IPD1.16 |

**Not in Phase 1 (spec sections intentionally absent):** §2.2, §2.3, §6.1, §6.2, §6.4 to §6.6, §7, `nightly.*` and `classFiles.*` settings keys, FR-44 (no prompt or tool change in Phase 1), the Teaching style tab.

**Plan complete.** Two execution options: subagent-driven (recommended: a fresh subagent per task from the pre-created worktrees, review between tasks per `AGENTS.md`) or inline execution with `superpowers:executing-plans`.
