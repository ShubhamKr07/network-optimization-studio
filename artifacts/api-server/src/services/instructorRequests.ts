import { and, desc, eq, isNull, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, usersTable, instructorRequestsTable, cohortsTable, cohortMembersTable, emailCodesTable, type User } from "@workspace/db";
import { issueCode, checkCode } from "./emailCodes.js";
import { runEmailCheck } from "./emailCheck.js";
import { isUniqueViolation } from "../lib/pgErrors.js";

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
    if (isUniqueViolation(e)) return { kind: "waiting" };
    throw new Error("instructor request could not be stored"); // never rethrow the drizzle error: it carries params
  }
  return { kind: "filed" };
}

type AdminRow = {
  id: number; email: string; firstName: string | null; lastName: string | null; facultyUrl: string; checkResult: "pass" | "flag";
  flagReason: string | null; status: "waiting" | "approved" | "declined"; decidedBy: string | null; decidedAt: string | null; createdAt: string;
};

async function adminRows(ex: Pick<typeof db, "select">, where?: SQL): Promise<AdminRow[]> {
  const r = instructorRequestsTable;
  const decider = alias(usersTable, "decider");
  const rows = await ex.select({ r, email: usersTable.email, firstName: usersTable.firstName, lastName: usersTable.lastName, decidedBy: decider.email })
    .from(r).innerJoin(usersTable, eq(usersTable.id, r.userId)).leftJoin(decider, eq(decider.id, r.decidedBy))
    .where(where).orderBy(sql`(${r.checkResult} = 'flag') DESC`, desc(r.createdAt));
  return rows.map((x) => ({
    id: x.r.id, email: x.email ?? "", firstName: x.firstName, lastName: x.lastName, facultyUrl: x.r.facultyUrl,
    checkResult: x.r.checkResult as AdminRow["checkResult"], flagReason: x.r.flagReason, status: x.r.status as AdminRow["status"],
    decidedBy: x.decidedBy, decidedAt: x.r.decidedAt?.toISOString() ?? null, createdAt: x.r.createdAt.toISOString(),
  }));
}

export async function listAdminRequests() {
  const groups = { waiting: [] as AdminRow[], approved: [] as AdminRow[], declined: [] as AdminRow[] };
  for (const r of await adminRows(db)) groups[r.status].push(r);
  return groups;
}

export type DecideOutcome = { ok: true; row: AdminRow } | { ok: false; status: 404 | 409; error: string };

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
        // Spec §3.3: lock the user row BEFORE looking for cohorts. Cohort creation reads the role FOR SHARE on the same row
        // (IPD1.9), so the two serialise: either the cohort committed first (seen below: has_cohorts) or this commits first
        // (creation then reads 'student' and answers 404). Lock order everywhere: request row, then user row.
        await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, r.userId)).for("update");
        const [owns] = await tx.select({ id: cohortsTable.id }).from(cohortsTable).where(eq(cohortsTable.instructorId, r.userId)).limit(1);
        if (owns) return { ok: false, status: 409, error: "has_cohorts" } as const;
        await tx.update(usersTable).set({ role: "student" }).where(and(eq(usersTable.id, r.userId), eq(usersTable.role, "instructor")));
      }
      await tx.update(instructorRequestsTable).set({ status: "waiting", decidedBy: null, decidedAt: null }).where(eq(instructorRequestsTable.id, id));
    } else {
      if (r.status !== "waiting") return { ok: false, status: 409, error: "That request has already been decided." } as const;
      if (decision === "approve") {
        await tx.update(usersTable).set({ role: "instructor" }).where(and(eq(usersTable.id, r.userId), eq(usersTable.role, "student")));
        // An instructor is never a member (spec §4.4): close any class the student was in, in the same transaction.
        await tx.update(cohortMembersTable).set({ leftAt: sql`now()` }).where(and(eq(cohortMembersTable.userId, r.userId), isNull(cohortMembersTable.leftAt)));
      }
      await tx.update(instructorRequestsTable).set({ status: decision === "approve" ? "approved" : "declined", decidedBy: adminId, decidedAt: sql`now()` }).where(eq(instructorRequestsTable.id, id));
    }
    const [row] = await adminRows(tx, eq(instructorRequestsTable.id, id));
    return { ok: true, row: row! } as const;
  });
}
