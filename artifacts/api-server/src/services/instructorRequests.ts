import { and, eq, sql } from "drizzle-orm";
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
    const x = e as { code?: string; cause?: { code?: string } } | null;
    if (x?.code === "23505" || x?.cause?.code === "23505") return { kind: "waiting" };
    throw new Error("instructor request could not be stored"); // never rethrow the drizzle error: it carries params
  }
  return { kind: "filed" };
}

type Executor = Pick<typeof db, "execute">;
type AdminRow = {
  id: number; email: string; firstName: string | null; lastName: string | null; facultyUrl: string; checkResult: "pass" | "flag";
  flagReason: string | null; status: "waiting" | "approved" | "declined"; decidedBy: string | null; decidedAt: string | null; createdAt: string;
};

async function adminRows(ex: Executor, where: ReturnType<typeof sql>): Promise<AdminRow[]> {
  const res = await ex.execute(sql`
    SELECT r.id, r.faculty_url, r.check_result, r.flag_reason, r.status, r.decided_at, r.created_at,
           u.email AS u_email, u.first_name AS u_first, u.last_name AS u_last, d.email AS d_email
    FROM instructor_requests r JOIN users u ON u.id = r.user_id LEFT JOIN users d ON d.id = r.decided_by
    ${where} ORDER BY (r.check_result = 'flag') DESC, r.created_at DESC`);
  return (res.rows as Array<Record<string, unknown>>).map((x) => ({
    id: x.id as number, email: x.u_email as string, firstName: (x.u_first as string) ?? null, lastName: (x.u_last as string) ?? null,
    facultyUrl: x.faculty_url as string, checkResult: x.check_result as "pass" | "flag", flagReason: (x.flag_reason as string) ?? null,
    status: x.status as AdminRow["status"], decidedBy: (x.d_email as string) ?? null,
    decidedAt: x.decided_at ? new Date(x.decided_at as string).toISOString() : null, createdAt: new Date(x.created_at as string).toISOString(),
  }));
}

export async function listAdminRequests() {
  const groups = { waiting: [] as AdminRow[], approved: [] as AdminRow[], declined: [] as AdminRow[] };
  for (const r of await adminRows(db, sql``)) groups[r.status].push(r);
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
      if (decision === "approve") await tx.update(usersTable).set({ role: "instructor" }).where(and(eq(usersTable.id, r.userId), eq(usersTable.role, "student")));
      await tx.update(instructorRequestsTable).set({ status: decision === "approve" ? "approved" : "declined", decidedBy: adminId, decidedAt: sql`now()` }).where(eq(instructorRequestsTable.id, id));
    }
    const [row] = await adminRows(tx, sql`WHERE r.id = ${id}`);
    return { ok: true, row: row! } as const;
  });
}
