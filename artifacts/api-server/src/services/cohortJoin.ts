import { and, eq, inArray, isNotNull, isNull, ne, gt, sql } from "drizzle-orm";
import { db, cohortsTable, cohortMembersTable, usersTable, type Cohort } from "@workspace/db";
import { makeRateLimiter } from "../lib/rateLimit.js";
import { sendEmail } from "../lib/email.js";
import { logger } from "../lib/logger.js";
import { inviteEmailHtml, inviteEmailSubject } from "../lib/cohortEmail.js";
import { generateResetToken, hashResetToken } from "../lib/resetTokens.js";
import { CURRENT_TERMS_VERSION } from "../lib/terms.js";
import { domainAllowed } from "./emailCheck.js";
import { isUniqueViolation } from "../lib/pgErrors.js";
import { openCohortFor, withTouch, type Tx } from "./cohorts.js";

// Invite tokens reuse the reset-token scheme (resetTokens.ts): 32 random bytes, SHA-256 hex at rest, fragment-only links.
export const inviteLimiter = makeRateLimiter(500, 24 * 60 * 60 * 1000); // per instructor, per day; check() once per email

export type MemberRow = Pick<typeof cohortMembersTable.$inferSelect, "leftAt" | "joinedAt" | "inviteEndsAt" | "inviteSentAt">;
export function memberStatus(r: MemberRow, now: Date = new Date()): "left" | "joined" | "link_ended" | "invited" | "not_sent" {
  if (r.leftAt) return "left";
  if (r.joinedAt) return "joined";
  if (r.inviteEndsAt && r.inviteEndsAt < now) return "link_ended";
  if (r.inviteSentAt) return "invited";
  return "not_sent";
}

// Two joins racing for one student collide on UQ_cohort_members_open_class; the loser's retry then closes the winner's row.
async function retryOnce<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { if (!isUniqueViolation(e)) throw new Error("join failed"); return fn(); }
}

export const displayName = (u: { firstName: string | null; lastName: string | null }, fallback = "Your instructor") => `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || fallback;

/** The one student insert (sign-up confirm and invite sign-up). A duplicate email inserts nothing and returns undefined. */
export async function insertStudent(tx: Tx, v: { email: string; passwordHash: string; firstName?: string | null; lastName?: string | null }) {
  const [user] = await tx.insert(usersTable).values({
    email: v.email, passwordHash: v.passwordHash, firstName: v.firstName?.trim() || null, lastName: v.lastName?.trim() || null, role: "student",
    termsVersion: CURRENT_TERMS_VERSION, termsAcceptedAt: sql`now()`,
  }).onConflictDoNothing({ target: usersTable.email }).returning();
  return user;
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

export async function loadJoinableCohort(code: string): Promise<Cohort | null> {
  const [row] = await db.select().from(cohortsTable).where(and(eq(cohortsTable.linkCode, code), eq(cohortsTable.linkOn, true)));
  return row ?? null;
}

export async function linkInfo(code: string): Promise<{ cohortName: string; instructorName: string; domainRequired: boolean } | null> {
  const [row] = await db.select({ name: cohortsTable.name, domain: cohortsTable.studentDomain, first: usersTable.firstName, last: usersTable.lastName })
    .from(cohortsTable).innerJoin(usersTable, eq(usersTable.id, cohortsTable.instructorId))
    .where(and(eq(cohortsTable.linkCode, code), eq(cohortsTable.linkOn, true)));
  return row ? { cohortName: row.name, instructorName: displayName({ firstName: row.first, lastName: row.last }), domainRequired: !!row.domain } : null;
}

/**
 * The link's cohort is re-read INSIDE the join transaction with a FOR SHARE lock, so the link-on flag and the domain are
 * checked against the row a concurrent link-off, replace or domain change would have to wait for (spec §4.2, §3.1 item 2).
 */
export async function joinByLink(userId: string, email: string, code: string): Promise<"joined" | "needs_invite" | "domain" | "not_found" | "not_student"> {
  return retryOnce(() => db.transaction(async (tx) => {
    // First statement: lock order user -> member rows, same as approve (instructorRequests.ts). A role change to instructor
    // that committed before this sees the new role; one that commits after waits for this FOR SHARE.
    const [u] = await tx.select({ role: usersTable.role }).from(usersTable).where(eq(usersTable.id, userId)).for("share");
    if (u?.role !== "student") return "not_student" as const;
    const [cohort] = await tx.select().from(cohortsTable).where(and(eq(cohortsTable.linkCode, code), eq(cohortsTable.linkOn, true))).for("share");
    if (!cohort) return "not_found" as const;
    if (cohort.studentDomain && domainAllowed(email, cohort.studentDomain) !== "ok") return "domain" as const;
    return joinTx(tx, { cohortId: cohort.id, userId, email, viaLink: true });
  }));
}

/** The class the student now belongs to, for the join response. */
export async function joinedCohortBrief(userId: string): Promise<{ id: number; name: string } | null> {
  const row = await openCohortFor(userId);
  return row && { id: row.id, name: row.name };
}

const openInvite = (token: string) => and(
  eq(cohortMembersTable.inviteTokenHash, hashResetToken(token)), isNull(cohortMembersTable.leftAt), isNull(cohortMembersTable.joinedAt), gt(cohortMembersTable.inviteEndsAt, sql`now()`));

export async function previewInvite(token: string): Promise<{ email: string; cohortName: string; instructorName: string } | null> {
  const [row] = await db.select({ email: cohortMembersTable.email, name: cohortsTable.name, first: usersTable.firstName, last: usersTable.lastName })
    .from(cohortMembersTable).innerJoin(cohortsTable, eq(cohortsTable.id, cohortMembersTable.cohortId)).innerJoin(usersTable, eq(usersTable.id, cohortsTable.instructorId))
    .where(openInvite(token));
  return row ? { email: row.email, cohortName: row.name, instructorName: displayName({ firstName: row.first, lastName: row.last }) } : null;
}

export async function joinByInvite(userId: string, email: string, token: string): Promise<"joined" | "wrong_email" | "not_found" | "not_student"> {
  const [row] = await db.select({ email: cohortMembersTable.email }).from(cohortMembersTable).where(openInvite(token));
  if (!row) return "not_found";
  if (row.email !== email.toLowerCase()) return "wrong_email";
  // Re-read FOR UPDATE inside the transaction: an instructor can cancel or re-send between the read above and here.
  return retryOnce(() => db.transaction(async (tx) => {
    // First statement: lock order user -> member rows, same as approve (instructorRequests.ts). A role change to instructor
    // that committed before this sees the new role; one that commits after waits for this FOR SHARE.
    const [u] = await tx.select({ role: usersTable.role }).from(usersTable).where(eq(usersTable.id, userId)).for("share");
    if (u?.role !== "student") return "not_student" as const;
    const [locked] = await tx.select({ cohortId: cohortMembersTable.cohortId }).from(cohortMembersTable).where(openInvite(token)).for("update");
    if (!locked) return "not_found" as const;
    await joinTx(tx, { cohortId: locked.cohortId, userId, email: row.email, viaLink: false });
    return "joined" as const;
  }));
}

/** One transaction: re-select the invite FOR UPDATE, refuse an existing account, create the student, join. */
export async function signUpByInvite(token: string, email: string, passwordHash: string, firstName?: string, lastName?: string) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ cohortId: cohortMembersTable.cohortId }).from(cohortMembersTable).where(openInvite(token)).for("update");
    if (!row) return { kind: "not_found" } as const;
    const [dup] = await tx.select({ id: usersTable.id }).from(usersTable).where(sql`lower(${usersTable.email}) = ${email}`);
    const user = dup ? undefined : await insertStudent(tx, { email, passwordHash, firstName, lastName });
    if (!user) return { kind: "taken" } as const;
    await joinTx(tx, { cohortId: row.cohortId, userId: user.id, email, viaLink: false });
    return { kind: "created", user } as const;
  });
}

export type AddInvitesResult = { added: number; invalid: string[]; alreadyInClass: number; sent: number; failed: number; limited: boolean };
const EMAIL = /^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/;

export async function sendInvite(cohort: Cohort, memberId: number, instructorId: string): Promise<"sent" | "limited" | "not_found" | "joined" | "failed"> {
  const [m] = await db.select().from(cohortMembersTable).where(and(eq(cohortMembersTable.id, memberId), eq(cohortMembersTable.cohortId, cohort.id)));
  if (!m) return "not_found";
  if (m.joinedAt || m.leftAt) return "joined";
  if (inviteLimiter.check(instructorId)) return "limited";
  const token = generateResetToken();
  await withTouch(cohort.id, (tx) => tx.update(cohortMembersTable).set({
    inviteTokenHash: hashResetToken(token), inviteSentAt: sql`now()`, inviteEndsAt: sql`now() + interval '14 days'`,
  }).where(eq(cohortMembersTable.id, memberId)));
  const [u] = await db.select({ first: usersTable.firstName, last: usersTable.lastName }).from(usersTable).where(eq(usersTable.id, instructorId));
  try {
    await sendEmail(m.email, inviteEmailSubject(cohort.name), inviteEmailHtml({ instructorName: displayName({ firstName: u?.first ?? null, lastName: u?.last ?? null }), cohortName: cohort.name, token }));
    return "sent";
  } catch {
    logger.error({ step: "invite-email" }, "invitation email failed"); // no address in the log line
    return "failed";
  }
}

export async function addInvites(cohort: Cohort, rawEmails: string[], instructorId: string): Promise<AddInvitesResult> {
  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const raw of rawEmails) {
    const e = raw.trim().toLowerCase();
    if (!e || seen.has(e)) continue;
    seen.add(e);
    (EMAIL.test(e) ? valid : invalid).push(e);
  }
  const open = valid.length
    ? await db.select({ email: cohortMembersTable.email }).from(cohortMembersTable).where(and(eq(cohortMembersTable.cohortId, cohort.id), isNull(cohortMembersTable.leftAt), inArray(cohortMembersTable.email, valid)))
    : [];
  const inClass = new Set(open.map((o) => o.email));
  const fresh = valid.filter((e) => !inClass.has(e));
  const rows = fresh.length
    ? await withTouch(cohort.id, (tx) => tx.insert(cohortMembersTable).values(fresh.map((email) => ({ cohortId: cohort.id, email }))).onConflictDoNothing().returning({ id: cohortMembersTable.id }))
    : [];
  const out: AddInvitesResult = { added: rows.length, invalid, alreadyInClass: inClass.size, sent: 0, failed: 0, limited: false };
  // ponytail: sequential sends (200 at most); batch them if Resend latency makes one request too slow.
  for (const { id } of rows.sort((a, b) => a.id - b.id)) {
    const r = await sendInvite(cohort, id, instructorId);
    if (r === "sent") out.sent += 1;
    else if (r === "limited") { out.limited = true; break; }
    else out.failed += 1;
  }
  return out;
}
