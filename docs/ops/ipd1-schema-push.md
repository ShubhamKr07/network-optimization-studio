# Runbook — Instructor Panel Phase 1 production schema change (IPD1)

**Applies to:** the `ipd-phase1` deploy. Companion to [`schema-push-before-deploy.md`](schema-push-before-deploy.md); its step 2 requires this file because the change is more than adding a nullable column. The SQL is [`ipd1-schema.sql`](ipd1-schema.sql).

**Do not run any of this until the owner has said yes to the production schema change.** Placeholders below (`<db id>`, `<operator IP>`) are filled in by the operator at run time and never committed.

## What it changes

- Creates five tables: `email_codes`, `app_settings`, `instructor_requests`, `cohorts`, `cohort_members` (12 indexes, 22 non-NOT-NULL constraints, 3 sequences). They reference `users` (6 FKs) and each other (`cohort_members` to `cohorts`).
- Changes `solve_jobs`: `scenario_id` drops NOT NULL; its FK `solve_jobs_scenario_id_scenarios_id_fk` is dropped and re-added `ON DELETE SET NULL` (was NO ACTION); new nullable `changed_inputs text[]`.
- All of it in ONE `BEGIN; ... COMMIT;`. Any error rolls back everything.

## Why a separate runbook

The `solve_jobs` part alters an existing, populated table: `DROP NOT NULL` and a FK drop/re-add. Re-adding the FK takes a lock on `solve_jobs` and `scenarios` and re-validates every `solve_jobs` row. The cost is a scan of the table, so measure the row count first. The five new tables are purely additive.

## Order

Run this BEFORE the PR merge that deploys `nos-api`. New code on the old schema fails every `select()` on `solve_jobs` (missing `changed_inputs`) and the new tables, which takes the whole app down (PWR, 2026-10-10). The old API keeps working on the NEW schema (it never writes a NULL `scenario_id` and ignores the new objects), so there is no breakage window after this step.

## Steps

1. **Allowlist the operator IP.** `curl -s https://api.ipify.org`, then add `<operator IP>` under the database's Networking section in the Render Dashboard. The hosted Render MCP cannot do DDL.
2. **Pre-checks (read-only).** Through `render psql <db id> -o text --confirm -c "<query>"`:
   ```sql
   select count(*) from solve_jobs;                                        -- record it: FK re-validation scans this many rows
   select count(*) from solve_jobs where status in ('queued','running');   -- expect 0 (no in-flight solves during the lock)
   select table_name from information_schema.tables where table_schema='public'
     and table_name in ('email_codes','app_settings','instructor_requests','cohorts','cohort_members'); -- expect 0 rows
   select column_name, is_nullable from information_schema.columns
     where table_name='solve_jobs' and column_name in ('scenario_id','changed_inputs'); -- expect scenario_id NO, no changed_inputs
   select conname, confdeltype from pg_constraint where conrelid='solve_jobs'::regclass and contype='f'; -- expect solve_jobs_scenario_id_scenarios_id_fk | a
   ```
   If active jobs are not 0, wait. If any of the five tables already exists, or the FK name differs, STOP: the file would fail (and roll back), and the plan needs revisiting.
3. **Snapshot first.** Take a manual backup in the Render Dashboard (database, Backups, Create backup) and wait until it completes. A second copy of the one table being altered is cheap: `pg_dump` of `solve_jobs` through a connection the operator opens, saved outside the repo.
4. **Apply.**
   ```bash
   render psql <db id> -o text --confirm -c "$(cat docs/ops/ipd1-schema.sql)"
   ```
   The CLI fetches the credential itself; no connection string enters the transcript. A failure rolls back the whole transaction, so retrying is safe.
5. **Verify by querying, never by trusting the output.**
   | Query | Expected |
   |---|---|
   | tables `email_codes, app_settings, instructor_requests, cohorts, cohort_members` in `information_schema.tables` | 5 |
   | `solve_jobs.scenario_id` `is_nullable` | `YES` |
   | `solve_jobs.changed_inputs` in `information_schema.columns` | present, `ARRAY` |
   | `confdeltype` of `solve_jobs_scenario_id_scenarios_id_fk` | `n` |
   | `pg_get_constraintdef` of `CK_instructor_requests_url` | contains `~*` |
   | `confdeltype` of the `cohorts` to `users` FK | `r` |
   | `count(*)` of `pg_indexes` for the five tables | 12 |
   | `count(*)` of `pg_constraint where contype <> 'n'` for the five tables | 22 (by type: c9, f7, p5, u1) |
   | `count(*)` of `pg_constraint where contype <> 'n'` for `solve_jobs` | 9 |
   | `count(*)` of `pg_indexes` for `solve_jobs` | 5 |
   | `select count(*) from solve_jobs` | same as the pre-check |
   Exclude `contype = 'n'`: PostgreSQL 18 (local) lists NOT NULL in `pg_constraint`, PostgreSQL 16 (production) does not, so unfiltered counts differ by version and mean nothing.
6. **Remove the allowlist entry** and prune stale ones.
7. Continue with the PR merge and deploy per the plan; they are separate approvals.

## Rollback

Normally none. The old API works against the new schema, so if the deploy is abandoned the extra tables and the nullable column are harmless. Reverting the schema is a separate, destructive decision and not scripted here: re-adding `NOT NULL` on `solve_jobs.scenario_id` fails as soon as one row has a NULL (which happens once a scenario with solves is deleted by the new code), and dropping the five tables loses any class data created since. If one is ever needed, restore from the step 3 snapshot or get the owner's decision first. Never `DROP` or `REASSIGN` the Render role pair (`nos_postgres_user` owns everything).

## If the apply fails

Read the error. The transaction rolled back: re-run the pre-checks, confirm nothing changed, fix the cause, run step 4 again. Known cause to avoid: a `SET transaction_timeout` line (PostgreSQL 17+ only) would be rejected by production's PostgreSQL 16; the file has none.

## Dry-run evidence (2027-01-01, not production)

Applied to a PostgreSQL 16.16 container built from the pre-branch schema (`63997959`) with two users, one scenario and two solve jobs: all verification rows above matched local, both `solve_jobs` rows survived, deleting the scenario set their `scenario_id` to NULL, and a second run of the file failed (`relation "app_settings" already exists`) leaving the schema unchanged.
