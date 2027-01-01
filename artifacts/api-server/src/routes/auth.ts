import { Router, type IRouter, type Request, type Response } from "express";
import { and, eq, gt, sql } from "drizzle-orm";
import argon2 from "argon2";
import { db, usersTable } from "@workspace/db";
import {
  RegisterUserBody,
  LoginUserBody,
  LoginUserResponse,
  LogoutUserResponse,
  GetCurrentAuthUserResponse,
  registerUserBodyPasswordMin,
  registerUserBodyPasswordMax,
  ForgotPasswordBody,
  ForgotPasswordResponse,
  ResetPasswordBody,
  ResetPasswordResponse,
  DeleteAccountBody,
  resetPasswordBodyPasswordMin,
  resetPasswordBodyPasswordMax,
} from "@workspace/api-zod";
import { SESSION_COOKIE, clearSessionCookie, requireAuth, sessionUser } from "../middlewares/auth.js";
import { setSessionCookie, authUserPayload } from "../services/authUser.js";
import { runEmailCheck, domainAllowed } from "../services/emailCheck.js";
import { issueCode, discardCode, registerIpLimiter, NOS_CODE_COOKIE, codeCookieOptions } from "../services/emailCodes.js";
import { codeEmailHtml, codeEmailSubject } from "../lib/codeEmail.js";
import { findUserById } from "../lib/sessionUser.js";
import { loadJoinableCohort } from "../services/cohortJoin.js";
import { deleteAccountData } from "../services/deleteAccount.js";
import type { TermsRequiredError } from "@workspace/api-zod";
import { CURRENT_TERMS_VERSION } from "../lib/terms.js";
import { posthog } from "../lib/posthog.js";
import { withNormalizedEmail } from "../lib/normalizeEmail.js";
import { sendEmail } from "../lib/email.js";
import { clientKey, makeRateLimiter } from "../lib/rateLimit.js";
import {
  RESET_TOKEN_TTL_MS,
  generateResetToken,
  hashResetToken,
  resetEmailHtml,
  resetEmailSubject,
} from "../lib/resetTokens.js";
import * as Sentry from "@sentry/node";
import { logger } from "../lib/logger.js";

const router: IRouter = Router();

/**
 * Case-insensitive lookup by email.
 *
 * `withNormalizedEmail` guarantees the *incoming* address is already lowercase,
 * so `eq(usersTable.email, email)` would be enough for every row written after
 * this change. It is NOT enough for rows written before it: an account stored
 * as `Foo@x.com` would stop matching its own owner's login the moment we began
 * lowercasing the input — turning the bug this fixes into a permanent lockout
 * for exactly the users who already hit it. Comparing `lower(email)` covers
 * both eras with one query.
 *
 * The cost is that the plain `unique()` index on `email` can't serve this
 * predicate (Postgres would need a `lower(email)` expression index). At
 * classroom scale — tens of rows — a sequential scan is irrelevant; see the
 * changelog entry for the follow-up that makes the constraint itself
 * case-insensitive.
 */
async function findUserByEmail(email: string) {
  // No error binding: a failed drizzle query's message carries its params, i.e.
  // the submitted email. Throws rather than returning undefined so an outage is
  // never mistaken for "no such account". See api-server/CLAUDE.md on
  // DrizzleQueryError.
  try {
    const [user] = await db
      .select()
      .from(usersTable)
      .where(sql`lower(${usersTable.email}) = ${email}`);
    return user;
  } catch {
    logger.error({ step: "user-lookup-by-email" }, "user lookup failed");
    throw new Error("user lookup failed");
  }
}

// Login rate limit: 20 attempts/min per client IP (in-memory, single-instance,
// no restart survival). History of the number: raised from 10 to 20 on
// 2026-09-25 for the co-located pilot cohort (~50 students re-logging in after
// session expiry). That reasoning assumed `req.ip` was the client address; it
// was not, because the app set no `trust proxy` and every caller shared Render's
// load-balancer address, i.e. ONE bucket for the whole internet. app.ts now sets
// `trust proxy: 2` (measured 2026-10-10), so students on one campus NAT still
// share a key, but everyone else gets their own. 20 is kept so nothing changes
// for them. If a NAT'd cohort must all re-login within a minute, key per-account.
// Keys are now real client IPs (unbounded), hence makeRateLimiter's eviction.
const LOGIN_RATE_LIMIT = 20;
const LOGIN_RATE_WINDOW_MS = 60 * 1000;
const loginLimiter = makeRateLimiter(LOGIN_RATE_LIMIT, LOGIN_RATE_WINDOW_MS);

// Test-only escape hatch: the counter is module-level and otherwise persists for
// the process lifetime, which a suite calling login dozens of times (from one
// loopback IP) would trip. Not used by any production code path.
export function resetLoginRateLimiterForTests(): void {
  loginLimiter.reset();
}

/** Test-only: live key count, to prove eviction bounds memory. */
export function loginLimiterSizeForTests(): number {
  return loginLimiter.size();
}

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

  // IPD1.10: a sign-up carrying a class link is refused before any row or email when the link is unknown/off or the address is outside
  // the class domain. Confirm checks both again inside its transaction (the instructor can change either in between).
  // An instructor sign-up never joins a class (only students can), so the code is dropped there.
  const joinLinkCode = wantsInstructor ? undefined : parsed.data.joinLinkCode;
  if (joinLinkCode) {
    let cohort: Awaited<ReturnType<typeof loadJoinableCohort>>;
    try { cohort = await loadJoinableCohort(joinLinkCode); } catch { res.status(500).json({ error: "Could not create your account." }); return; }
    if (!cohort) { res.status(404).json({ error: "Not found" }); return; }
    if (cohort.studentDomain && domainAllowed(email, cohort.studentDomain) !== "ok") { res.status(403).json({ error: "domain" }); return; }
  }

  // No error binding anywhere below: a failed drizzle statement's message carries the email and the argon2 hash.
  let issued: Awaited<ReturnType<typeof issueCode>>;
  try {
    const passwordHash = await argon2.hash(password);
    issued = await issueCode(
      { purpose: "signup", email, payload: { passwordHash, wantsInstructor: wantsInstructor === true, ...(firstName && { firstName }), ...(lastName && { lastName }), ...(wantsInstructor && facultyUrl && { facultyUrl }), ...(joinLinkCode && { joinLinkCode }) } },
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
  res.status(202).json({ pending: true });
});

router.post("/auth/login", async (req: Request, res: Response) => {
  // Parsing precedes both the rate-limit check and argon2 on purpose: an
  // over-length password is refused here, before any hashing work is spent on
  // it. The 401 is the same generic body every other failure returns, so a
  // caller still cannot tell an over-long password from a wrong one.
  const parsed = LoginUserBody.safeParse(withNormalizedEmail(req.body));
  if (!parsed.success) {
    res.status(401).json({ error: "Invalid email or password" });
    return;
  }
  const { email, password } = parsed.data;

  const ip = req.ip ?? "unknown";
  if (loginLimiter.check(ip)) {
    res.status(429).json({ error: "Too many login attempts, try again shortly" });
    return;
  }

  let user: Awaited<ReturnType<typeof findUserByEmail>>;
  try {
    user = await findUserByEmail(email);
  } catch {
    // Not a 401: that would tell the caller "wrong credentials" for a DB fault.
    res.status(500).json({ error: "Could not sign in." });
    return;
  }
  // Identical failure path whether the email doesn't exist or the password is
  // wrong — never let a caller distinguish the two (no user enumeration).
  const passwordHash = user?.passwordHash ?? null;
  const validPassword = passwordHash ? await argon2.verify(passwordHash, password) : false;
  if (!user || !validPassword) {
    res.status(401).json({ error: "Invalid email or password" });
    return;
  }

  // WQF-B3 — after the password check, never before: the terms state of an
  // account is not revealed to someone who does not hold its password.
  if (user.termsVersion !== CURRENT_TERMS_VERSION) {
    if (parsed.data.acceptTerms !== true) {
      const body: TermsRequiredError = { error: "terms_required" };
      res.status(403).json(body);
      return;
    }
    // D2 — written only when stale, so termsAcceptedAt is when THIS version
    // was first accepted. No error binding (drizzle params carry the user id).
    try {
      await db.update(usersTable)
        .set({ termsVersion: CURRENT_TERMS_VERSION, termsAcceptedAt: sql`now()` })
        .where(eq(usersTable.id, user.id));
    } catch {
      logger.error({ step: "login-terms-accept" }, "terms acceptance write failed");
      res.status(500).json({ error: "Could not sign in." });
      return;
    }
  }

  // Before the cookie: a failing cohort lookup must not answer 500 to a browser that already holds a session.
  const payload = await authUserPayload(user);
  setSessionCookie(res, user);

  posthog?.capture({
    distinctId: user.id,
    event: "user logged in",
    properties: {
      role: user.role,
      $set: { email: user.email, role: user.role },
    },
  });

  res.json(LoginUserResponse.parse({ user: payload }));
});

router.post("/auth/logout", (req: Request, res: Response) => {
  // Analytics only, so the unverified id prefix of the signed cookie is enough.
  const userId = (req.signedCookies?.[SESSION_COOKIE] as string | undefined)?.split(".")[0];
  clearSessionCookie(res);

  if (userId) {
    posthog?.capture({
      distinctId: userId,
      event: "user logged out",
    });
  }

  res.json(LogoutUserResponse.parse({ success: true }));
});

router.get("/auth/user", async (req: Request, res: Response) => {
  // Same check as requireAuth (SEC-2): an expired or reset-revoked cookie is
  // user: null here too. No error binding: a failed drizzle query's message
  // carries its params, i.e. the user id. See api-server/CLAUDE.md on DrizzleQueryError.
  let user: Awaited<ReturnType<typeof sessionUser>>;
  try {
    user = await sessionUser(req);
  } catch {
    logger.error({ step: "auth-user-lookup" }, "current user lookup failed");
    res.status(500).json({ error: "Could not load your account." });
    return;
  }
  if (user === null) clearSessionCookie(res); // WQF-B6 (D11) — the deleted account's cookie, on page load too
  res.json(GetCurrentAuthUserResponse.parse({ user: user ? await authUserPayload(user) : null }));
});

// WQF-B6 — in-app account deletion. The id is ALWAYS the session's own
// (rule #5); nothing in the body names a user. No PostHog event (D10): a
// capture keyed on this id would recreate the person just deleted.
router.delete("/auth/account", requireAuth, async (req: Request, res: Response) => {
  const parsed = DeleteAccountBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter your current password to delete your account." });
    return;
  }
  // D8 — same per-IP budget as log-in: a stolen cookie must not become an
  // unlimited password oracle, and argon2 is the expensive part.
  if (loginLimiter.check(req.ip ?? "unknown")) {
    res.status(429).json({ error: "Too many attempts, try again shortly" });
    return;
  }

  let user: Awaited<ReturnType<typeof findUserById>>;
  try {
    user = await findUserById(req.userId!);
  } catch {
    logger.error({ step: "account-delete-lookup" }, "account delete lookup failed");
    res.status(500).json({ error: "Could not delete your account. Nothing was deleted. Try again." });
    return;
  }
  if (!user) {
    // D11 — the row vanished after requireAuth (a concurrent delete): signed out, same as the auth boundary.
    clearSessionCookie(res);
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  const valid = user.passwordHash ? await argon2.verify(user.passwordHash, parsed.data.password) : false;
  if (!valid) {
    res.status(403).json({ error: "That password is not correct." });
    return;
  }

  // No error binding: a failed drizzle statement's message carries the user id.
  let outcome: Awaited<ReturnType<typeof deleteAccountData>>;
  try {
    outcome = await deleteAccountData(user.id);
  } catch {
    logger.error({ step: "account-delete" }, "account delete failed; transaction rolled back");
    res.status(500).json({ error: "Could not delete your account. Nothing was deleted. Try again." });
    return;
  }
  if (outcome === "busy") {
    res.status(409).json({ error: "A solve is still queued or running for your account. Wait for it to finish, then try again." });
    return;
  }
  if (outcome === "has_cohorts") {
    res.status(409).json({ error: "Delete your cohorts first.", code: "has_cohorts" });
    return;
  }
  clearSessionCookie(res);
  res.status(204).send();
});

// Reset-request limits. The per-ADDRESS limiter is the primary defence (what
// stops someone mailbombing a known student) and is the only per-caller one:
// this limiter predates `trust proxy: 2` (app.ts) and stays keyed by address;
// the global cap is deliberately global, a flood ceiling on mail
// sent, not a per-caller limit. Both answer 429 whether or not the account
// exists, so neither becomes an existence oracle.
const forgotGlobalLimiter = makeRateLimiter(120, 60 * 1000);
const FORGOT_GLOBAL_KEY = "global";
const forgotEmailLimiter = makeRateLimiter(3, 60 * 60 * 1000);
// SEC-4 — per client IP (real since `trust proxy: 2`), checked FIRST so one
// caller can neither spend the global ceiling (locking everyone else out) nor
// rotate addresses to send ~120 mails a minute.
const forgotIpLimiter = makeRateLimiter(10, 60 * 1000);
// SEC-4 — the per-address budget belongs to the MAILBOX: `a+1@x` and `a+2@x`
// both land in `a@x`'s inbox, so they share one key. Rate-limit key only; the
// lookup and the send still use the address as typed.
const mailboxKey = (email: string) => email.replace(/\+[^@]*(?=@)/, "");
// reset-password is unauthenticated and runs argon2 before its conditional
// UPDATE (hashing after a SELECT would reintroduce the race), so a garbage
// token costs as much CPU as a real one. What matters is argon2 CPU, so bound
// concurrent hashes directly instead of a request rate (which would be a
// shared bucket behind the proxy, see above). Checked first so a 429 is free.
const RESET_MAX_IN_FLIGHT = 4;
let resetInFlight = 0;

export function resetForgotPasswordLimitersForTests(): void {
  forgotGlobalLimiter.reset();
  forgotEmailLimiter.reset();
  forgotIpLimiter.reset();
  resetInFlight = 0;
}

/**
 * Everything that happens AFTER the 200 has already gone out. Issues a token
 * only for a row that can actually log in: `password_hash` is nullable, login
 * rejects a null one, and provisioning a first password here would quietly
 * turn reset into an account-conversion path nothing asked for.
 *
 * Repeat requests are last-token-wins — the newest overwrites an unexpired
 * one, and the email copy says so. Refusing while a live token exists would
 * strand a user whose first email failed to send for the rest of the hour.
 */
async function issueResetToken(email: string): Promise<void> {
  const user = await findUserByEmail(email);
  if (!user || !user.passwordHash) return;

  const token = generateResetToken();
  // No error binding: a failed drizzle query's message carries its params (the
  // token hash), and the caller logs and sends errors to Sentry. See
  // api-server/CLAUDE.md on DrizzleQueryError.
  try {
    await db
      .update(usersTable)
      .set({
        resetTokenHash: hashResetToken(token),
        resetTokenExpiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
      })
      .where(eq(usersTable.id, user.id));
  } catch {
    logger.error({ step: "reset-token-write" }, "password reset token write failed");
    return;
  }

  await sendEmail(email, resetEmailSubject, resetEmailHtml(token));

  posthog?.capture({ distinctId: user.id, event: "password reset requested" });
}

router.post("/auth/forgot-password", (req: Request, res: Response) => {
  const parsed = ForgotPasswordBody.safeParse(withNormalizedEmail(req.body));

  // `||` short-circuits, so a request already refused by an earlier limiter
  // does not also consume a later one's budget (an IP-refused flood never
  // touches the global cap or anyone's hourly mailbox budget).
  if (
    forgotIpLimiter.check(clientKey(req.ip ?? "unknown")) ||
    forgotGlobalLimiter.check(FORGOT_GLOBAL_KEY) ||
    (parsed.success && forgotEmailLimiter.check(mailboxKey(parsed.data.email)))
  ) {
    res.status(429).json({ error: "Too many reset requests, try again shortly" });
    return;
  }

  // Answer BEFORE any lookup or send. A real lookup plus a ~200ms Resend call
  // is measurable against an instant miss, which leaks account existence even
  // though the body is identical either way. The cost is that a failed send is
  // invisible to the caller — it goes to Sentry instead.
  res.json(ForgotPasswordResponse.parse({ success: true }));

  if (!parsed.success) return;

  void issueResetToken(parsed.data.email).catch((err: unknown) => {
    logger.error({ err }, "password reset email failed");
    Sentry.captureException(err);
  });
});

router.post("/auth/reset-password", async (req: Request, res: Response) => {
  if (resetInFlight >= RESET_MAX_IN_FLIGHT) {
    res.status(429).json({ error: "Too many reset attempts, try again shortly" });
    return;
  }
  resetInFlight++;
  try {
    await handleResetPassword(req, res);
  } finally {
    resetInFlight--;
  }
});

async function handleResetPassword(req: Request, res: Response): Promise<void> {
  const parsed = ResetPasswordBody.safeParse(req.body);
  if (!parsed.success) {
    // A bad token shape gets the SAME generic string as a wrong token, so a
    // malformed and a well-formed-but-unknown token stay indistinguishable.
    const passwordFailed = parsed.error.issues.some((i) => i.path[0] === "password");
    res.status(400).json({
      error: passwordFailed
        ? `password must be ${resetPasswordBodyPasswordMin}-${resetPasswordBodyPasswordMax} characters`
        : "This reset link is invalid or has expired.",
    });
    return;
  }
  const { token, password } = parsed.data;

  const passwordHash = await argon2.hash(password);

  // ONE conditional statement, not SELECT-then-UPDATE. The pair does not
  // enforce single use: two concurrent confirms of the same token both pass
  // the read and both write, racing to set different passwords. Here Postgres
  // arbitrates, and nulling both columns in this same statement is what makes
  // the token single-use. Hashing first means a losing racer only spent CPU.
  // No error binding: a failed drizzle query's message carries its params,
  // i.e. the new argon2 hash. See api-server/CLAUDE.md on DrizzleQueryError.
  let user: typeof usersTable.$inferSelect | undefined;
  try {
    [user] = await db
      .update(usersTable)
      .set({ passwordHash, resetTokenHash: null, resetTokenExpiresAt: null })
      .where(
        and(
          eq(usersTable.resetTokenHash, hashResetToken(token)),
          gt(usersTable.resetTokenExpiresAt, new Date()),
        ),
      )
      .returning();
  } catch {
    res.status(500).json({ error: "Could not set your new password." });
    return;
  }

  if (!user) {
    // One message for unknown AND expired — distinct messages would tell a
    // caller holding a guessed token whether it ever existed.
    res.status(400).json({ error: "This reset link is invalid or has expired." });
    return;
  }

  // WQF-B2 — sign in only a user who has accepted the current terms; anyone
  // else gets the same 200 body with NO cookie and must log in, where the box
  // is. Setting a cookie here would hand out a session sessionUser rejects.
  const payload = await authUserPayload(user);   // before the cookie, as in login
  if (user.termsVersion === CURRENT_TERMS_VERSION) setSessionCookie(res, user);

  posthog?.capture({
    distinctId: user.id,
    event: "password reset completed",
    properties: { role: user.role, $set: { email: user.email, role: user.role } },
  });

  res.json(ResetPasswordResponse.parse({ user: payload }));
}

export default router;
