import { randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import { and, count, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db, cohortsTable, cohortMembersTable, usersTable, type Cohort } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { cohortActivityTimes, deletesOnFor } from "./cohortExpiry.js";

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

/** Members who have joined and not left, per cohort, in one grouped query. */
export async function joinedCounts(cohortIds: number[]): Promise<Map<number, number>> {
  if (!cohortIds.length) return new Map();
  const rows = await db.select({ id: cohortMembersTable.cohortId, n: count() }).from(cohortMembersTable)
    .where(and(inArray(cohortMembersTable.cohortId, cohortIds), isNotNull(cohortMembersTable.joinedAt), isNull(cohortMembersTable.leftAt)))
    .groupBy(cohortMembersTable.cohortId);
  return new Map(rows.map((r) => [r.id, Number(r.n)]));
}
export const joinedCount = async (cohortId: number): Promise<number> => (await joinedCounts([cohortId])).get(cohortId) ?? 0;

/**
 * The class this user is an open member of (joined, not left), or null. The ONE open-membership query: the session payload, the
 * model-lock middleware and the join response all read it. The drizzle error is never rethrown (it carries the user id as a param).
 */
export async function openCohortFor(userId: string): Promise<{ id: number; name: string; modelsOff: string[] } | null> {
  try {
    const [row] = await db.select({ id: cohortsTable.id, name: cohortsTable.name, modelsOff: cohortsTable.modelsOff }).from(cohortMembersTable)
      .innerJoin(cohortsTable, eq(cohortsTable.id, cohortMembersTable.cohortId))
      .where(and(eq(cohortMembersTable.userId, userId), isNotNull(cohortMembersTable.joinedAt), isNull(cohortMembersTable.leftAt))).limit(1);
    return row ?? null;
  } catch { throw new Error("cohort lookup failed"); }
}

export const cohortJson = (c: Cohort, joined: number) => ({
  id: c.id, name: c.name, term: c.term, studentDomain: c.studentDomain, joinedCount: joined, createdAt: c.createdAt.toISOString(),
  linkUrl: `${process.env.APP_BASE_URL ?? "https://app.networkdesignbook.com"}/join/${c.linkCode}`, linkOn: c.linkOn, modelsOff: c.modelsOff,
  deletesOn: null as string | null, // cohortView fills it; a brand-new cohort has no warning
});
export type CohortJson = ReturnType<typeof cohortJson>;

/** The banner date (spec §4.6) needs the computed activity, so every cohort response goes through here. */
export async function cohortViews(rows: Cohort[]): Promise<CohortJson[]> {
  const ids = rows.map((r) => r.id);
  const [act, joined] = await Promise.all([cohortActivityTimes(ids), joinedCounts(ids)]);
  return rows.map((c) => ({ ...cohortJson(c, joined.get(c.id) ?? 0), deletesOn: deletesOnFor(act.get(c.id) ?? c.touchedAt, c.expiryWarnedAt)?.toISOString() ?? null }));
}
export const cohortView = async (c: Cohort) => (await cohortViews([c]))[0]!;
