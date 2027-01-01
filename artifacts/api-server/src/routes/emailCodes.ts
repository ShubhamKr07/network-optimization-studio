import { Router, type IRouter, type Request, type Response } from "express";
import { CheckInstructorEmailBody, CheckInstructorEmailResponse, ConfirmRegistrationBody, LoginUserResponse, StartInstructorRequestBody, ConfirmInstructorRequestBody } from "@workspace/api-zod";
import { clientKey, makeRateLimiter } from "../lib/rateLimit.js";
import { withNormalizedEmail } from "../lib/normalizeEmail.js";
import { runEmailCheck } from "../services/emailCheck.js";
import { logger } from "../lib/logger.js";
import { posthog } from "../lib/posthog.js";
import { checkCode, completeSignup, confirmIpLimiter, clearCodeCookie, discardCode, registerIpLimiter, codeCookieOptions, NOS_CODE_COOKIE } from "../services/emailCodes.js";
import { FACULTY_URL, startInstructorRequest, confirmInstructorRequest } from "../services/instructorRequests.js";
import { requireAuth } from "../middlewares/auth.js";
import { findUserById } from "../lib/sessionUser.js";
import { sendEmail } from "../lib/email.js";
import { codeEmailHtml, codeEmailSubject } from "../lib/codeEmail.js";
import * as Sentry from "@sentry/node";
import { setSessionCookie, authUserPayload } from "../services/authUser.js";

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

router.post("/auth/register/confirm", async (req: Request, res: Response) => {
  if (confirmIpLimiter.check(clientKey(req.ip ?? "unknown"))) { res.status(429).json({ error: "Too many attempts, try again shortly", retryAfterSec: 60 }); return; }
  const parsed = ConfirmRegistrationBody.safeParse(withNormalizedEmail(req.body));
  if (!parsed.success) { res.status(400).json({ error: "code_invalid" }); return; } // malformed reads the same as wrong
  const { email, code } = parsed.data;
  try {
    const checked = await checkCode("signup", email, code, req.signedCookies?.[NOS_CODE_COOKIE] as string | undefined);
    if (checked.kind === "invalid") { res.status(400).json({ error: "code_invalid" }); return; }
    const out = await completeSignup(checked.row);
    // The session cookie goes out FIRST: callers (and ~90 test/script sites) read `set-cookie[0]` as the session.
    if (out.kind === "created") setSessionCookie(res, out.user);
    clearCodeCookie(res);
    if (out.kind === "taken") { res.status(409).json({ error: "An account with this email already exists" }); return; }
    if (out.kind === "join_unavailable") { res.status(409).json({ error: "join_unavailable" }); return; }
    posthog?.capture({ distinctId: out.user.id, event: "user registered", properties: { role: out.user.role, $set: { email: out.user.email, role: out.user.role } } });
    res.status(201).json(LoginUserResponse.parse({ user: await authUserPayload(out.user) }));
  } catch {
    logger.error({ step: "register-confirm" }, "sign-up confirmation failed");
    res.status(500).json({ error: "Could not create your account." });
  }
});

// IPD1.8 -- an existing student asks for instructor access (each route carries requireAuth: this router also hosts public routes).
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
    clearCodeCookie(res);
    res.status(201).json({ status: "waiting" });
  } catch {
    logger.error({ step: "instructor-request-confirm" }, "instructor request confirm failed");
    res.status(500).json({ error: "Could not file your request." });
  }
});

export default router;
