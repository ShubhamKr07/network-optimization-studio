import { and, asc, eq, inArray } from "drizzle-orm";
import { db, cohortsTable, scenariosTable, solveJobsTable, usersTable } from "@workspace/db";

export type DeleteAccountOutcome = "deleted" | "busy" | "has_cohorts";

/**
 * WQF-B5 — deletes ONE user's own rows. Every statement is scoped by `userId`;
 * there is no unscoped mode (root CLAUDE.md: a destructive helper must not be
 * able to run wide from a test). Order is forced by FKs without cascade:
 * solve_jobs.{user_id,scenario_id} and scenarios.user_id (schema/solve_jobs.ts:34-35,
 * schema/scenarios.ts:8). scenarios.{result_run_id,latest_solve_job_id} are
 * ON DELETE SET NULL, so deleting solve_jobs first is safe. watbot_* rows go
 * by ON DELETE CASCADE from users. result_cache and feedback carry no user
 * link and are never touched.
 *
 * Lock order is enqueueScenarioSolve's (jobRunner.ts: the scenario row FOR
 * UPDATE, then the users row FOR NO KEY UPDATE): this user's scenario rows
 * first, by id, then the users row FOR UPDATE. Taking the same locks in the
 * same order makes a concurrent enqueue on any of those scenarios queue instead
 * of deadlock: if the enqueue holds the scenario lock first, its job commits
 * and the active-job check below answers "busy"; if this transaction holds it
 * first, the enqueue's SELECT ... FOR UPDATE finds no row once this commits
 * and answers not_found. While the users row is locked, no new scenario or
 * solve job can be inserted for this user (their FKs take FOR KEY SHARE on it).
 * An instructor who owns a cohort is refused ("has_cohorts") after the user-row lock. Any database error rolls the whole transaction back, and the route answers
 * "Nothing was deleted" (plan D9). If a concurrent delete of the same account
 * committed first, every statement here matches nothing: the account is gone
 * either way, so there is no separate outcome for it.
 */
export async function deleteAccountData(userId: string): Promise<DeleteAccountOutcome> {
  // ponytail: lock order here is scenarios then users row, while decideRequest (approve) and the join path lock the users/request
  // rows and then touch cohort_members, so a concurrent approve/join against a delete of the SAME account can deadlock. Postgres
  // aborts one side, the transaction rolls back cleanly and the caller retries; the window is one account acting against itself.
  // Upgrade path if it ever shows in the logs: take a per-user pg_advisory_xact_lock(hashtext(userId)) first in all three paths.
  return db.transaction(async (tx) => {
    await tx.select({ id: scenariosTable.id }).from(scenariosTable)
      .where(eq(scenariosTable.userId, userId)).orderBy(asc(scenariosTable.id)).for("update");
    await tx.select({ id: usersTable.id }).from(usersTable)
      .where(eq(usersTable.id, userId)).for("update");

    // IPD1 / X1 -- the users row is locked, so a concurrent cohort insert (its FK takes FOR KEY SHARE on this row) either
    // committed before this check, which sees it, or waits for this delete and then fails its FK. cohorts.instructor_id
    // is ON DELETE RESTRICT, so the database refuses even if this check were missed.
    const [owns] = await tx.select({ id: cohortsTable.id }).from(cohortsTable).where(eq(cohortsTable.instructorId, userId)).limit(1);
    if (owns) return "has_cohorts" as const;

    const [active] = await tx.select({ id: solveJobsTable.id }).from(solveJobsTable)
      .where(and(eq(solveJobsTable.userId, userId), inArray(solveJobsTable.status, ["queued", "running"])))
      .limit(1);
    if (active) return "busy" as const;

    await tx.delete(solveJobsTable).where(eq(solveJobsTable.userId, userId));
    await tx.delete(scenariosTable).where(eq(scenariosTable.userId, userId));
    await tx.delete(usersTable).where(eq(usersTable.id, userId));
    return "deleted" as const;
  });
}
