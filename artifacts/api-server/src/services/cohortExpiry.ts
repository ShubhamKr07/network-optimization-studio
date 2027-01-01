import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { db, cohortsTable, cohortMembersTable, usersTable, emailCodesTable } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { sendEmail } from "../lib/email.js";
import { expiryEmailHtml, expiryEmailSubject } from "../lib/cohortEmail.js";
import { deleteCohortTx } from "./cohorts.js";
import { displayName } from "./cohortJoin.js";

export const WARN_AFTER_DAYS = 83, DELETE_AFTER_DAYS = 90, WARN_LEAD_DAYS = 7;
const DAY = 86_400_000;

/** One query: the latest of touched_at, the newest join, and the newest student message and solve inside a membership window. Never stored. */
export async function cohortActivityTimes(ids?: number[], conn: Pick<typeof db, "execute"> = db): Promise<Map<number, Date>> {
  if (ids && ids.length === 0) return new Map();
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
    FROM cohorts c ${ids ? sql`WHERE c.id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})` : sql``}`);
  return new Map((rows as Array<{ id: number; activity: string | Date }>).map((r) => [r.id, new Date(r.activity)]));
}

/** A warning counts only if it is newer than the last activity. */
const isFresh = (warnedAt: Date | null, activity: Date): warnedAt is Date => !!warnedAt && warnedAt > activity;

export function deletesOnFor(activity: Date, warnedAt: Date | null): Date | null {
  if (!isFresh(warnedAt, activity)) return null;
  return new Date(Math.max(warnedAt.getTime() + WARN_LEAD_DAYS * DAY, activity.getTime() + DELETE_AFTER_DAYS * DAY));
}

/** The three deletion conditions, in ONE place (the candidate scan and the locked recheck both use it). */
function deletable(now: Date, activity: Date, warnedAt: Date | null): boolean {
  return now.getTime() - activity.getTime() >= DELETE_AFTER_DAYS * DAY
    && isFresh(warnedAt, activity)
    && now.getTime() - warnedAt.getTime() >= WARN_LEAD_DAYS * DAY;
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
    if (!latest || !deletable(now, latest, row.warnedAt)) return false;
    await deleteCohortTx(tx, cohortId);
    return true;
  });
}

const chicagoDate = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "long", day: "numeric" }).format(d);

/** `ids` restricts the run to those cohorts (tests on a shared database); production passes nothing and sees every cohort. */
export async function runExpiry(now: Date = new Date(), ids?: number[]): Promise<{ warned: number; deleted: number; failed: number }> {
  const out = { warned: 0, deleted: 0, failed: 0 };
  const activity = await cohortActivityTimes(ids);
  const cohorts = await db.select({
    id: cohortsTable.id, name: cohortsTable.name, warnedAt: cohortsTable.expiryWarnedAt,
    email: usersTable.email, first: usersTable.firstName, last: usersTable.lastName,
  }).from(cohortsTable).innerJoin(usersTable, eq(usersTable.id, cohortsTable.instructorId))
    .where(ids ? inArray(cohortsTable.id, ids) : undefined);
  for (const c of cohorts) {
    const a = activity.get(c.id);
    if (!a) continue;
    if (deletable(now, a, c.warnedAt)) {
      try {
        // The list above is only a candidate list; the transaction re-decides under locks (see deleteIfStillExpired).
        if (await deleteIfStillExpired(c.id, now)) { out.deleted += 1; logger.info({ event: "cohort_expired", cohortId: c.id }, "cohort_expired"); }
      } catch { out.failed += 1; logger.error({ step: "cohort-expiry-delete", cohortId: c.id }, "cohort expiry delete failed"); }
    } else if (now.getTime() - a.getTime() >= WARN_AFTER_DAYS * DAY && !isFresh(c.warnedAt, a)) {
      if (!c.email) continue;
      const date = chicagoDate(new Date(Math.max(now.getTime() + WARN_LEAD_DAYS * DAY, a.getTime() + DELETE_AFTER_DAYS * DAY)));
      try {
        await sendEmail(c.email, expiryEmailSubject(c.name, date), expiryEmailHtml({ instructorName: displayName({ firstName: c.first, lastName: c.last }, "Hello"), cohortName: c.name, date, cohortId: c.id }));
        await db.update(cohortsTable).set({ expiryWarnedAt: now }).where(eq(cohortsTable.id, c.id)); // only AFTER a delivered send
        out.warned += 1;
      } catch { out.failed += 1; logger.error({ step: "cohort-expiry-warn", cohortId: c.id }, "cohort expiry warning failed; retried next night"); }
    }
  }
  return out;
}

/** `emails` restricts the delete to those addresses (tests on a shared database); the nightly job passes nothing. */
export async function deleteOldEmailCodes(now: Date = new Date(), emails?: string[]): Promise<number> {
  const old = lt(emailCodesTable.createdAt, new Date(now.getTime() - DAY));
  const gone = await db.delete(emailCodesTable).where(emails ? and(old, inArray(emailCodesTable.email, emails)) : old).returning({ id: emailCodesTable.id });
  return gone.length;
}
