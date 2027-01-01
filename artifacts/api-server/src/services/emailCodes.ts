import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { db, emailCodesTable, usersTable, instructorRequestsTable, cohortsTable, type EmailCode, type User } from "@workspace/db";
import type { CookieOptions, Response } from "express";
import { SESSION_SECRET } from "../middlewares/auth.js";
import { makeRateLimiter } from "../lib/rateLimit.js";
import { logger } from "../lib/logger.js";
import { CURRENT_TERMS_VERSION } from "../lib/terms.js";
import { runEmailCheck, domainAllowed } from "./emailCheck.js";
import { joinTx } from "./cohortJoin.js";

// IPD1.7 -- spec §3.1. These numbers are fixed in code, not settings (spec §10).
export const CODE_TTL_MS = 10 * 60 * 1000;
export const MAX_TRIES = 5;
export const MAX_SENDS = 3;
export const SEND_WINDOW_MS = 60 * 60 * 1000;
const PENDING_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const NOS_CODE_COOKIE = "nos_code";

type Purpose = "signup" | "instructor_request";
export type SignupPayload = { firstName?: string; lastName?: string; passwordHash: string; wantsInstructor: boolean; facultyUrl?: string; joinLinkCode?: string };

/** Same attributes as the session cookie (the onrender.com URLs are cross-site to the API), 30 minutes. */
export function codeCookieOptions(): CookieOptions {
  const crossOrigin = process.env.NODE_ENV === "production";
  return { httpOnly: true, signed: true, sameSite: crossOrigin ? "none" : "lax", secure: crossOrigin, path: "/", maxAge: 30 * 60 * 1000 };
}

/** Clears the cookie with the attributes it was set with: a clearing Set-Cookie without SameSite=None; Secure is rejected cross-site in production. */
export function clearCodeCookie(res: Response): void {
  const { maxAge: _maxAge, ...attrs } = codeCookieOptions();
  res.clearCookie(NOS_CODE_COOKIE, attrs);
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

export type SignupOutcome = { kind: "created"; user: User } | { kind: "taken" } | { kind: "join_unavailable" };

/** One transaction (spec §3.1 item 2): the user, the instructor request, the class membership, and the pending row's deletion. */
export async function completeSignup(row: EmailCode): Promise<SignupOutcome> {
  const p = row.payload as SignupPayload;
  const check = p.wantsInstructor ? await runEmailCheck(row.email) : null;
  let unavailable = false;            // a flag, not a caught error: drizzle errors carry params (api-server/CLAUDE.md), so nothing here binds one
  try {
    return await db.transaction(async (tx) => {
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
      if (p.joinLinkCode) {
        // Register checked the link and the domain, but the instructor can turn the link off, replace it or change the domain
        // before the student confirms. FOR SHARE: a concurrent link-off, replace or delete takes the row FOR UPDATE and so is serialised with this check.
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
  } catch {
    if (!unavailable) throw new Error("sign-up could not be completed");
  }
  // The pending sign-up is spent either way: the address is free again and the student starts over (spec §3.1).
  await db.delete(emailCodesTable).where(eq(emailCodesTable.id, row.id));
  return { kind: "join_unavailable" };
}
