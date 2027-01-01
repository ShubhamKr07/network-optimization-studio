import { Router, type IRouter, type Request, type Response } from "express";
import { CheckInstructorEmailBody, CheckInstructorEmailResponse, ConfirmRegistrationBody, LoginUserResponse } from "@workspace/api-zod";
import { clientKey, makeRateLimiter } from "../lib/rateLimit.js";
import { withNormalizedEmail } from "../lib/normalizeEmail.js";
import { runEmailCheck } from "../services/emailCheck.js";
import { logger } from "../lib/logger.js";
import { posthog } from "../lib/posthog.js";
import { checkCode, completeSignup, confirmIpLimiter, clearCodeCookie, NOS_CODE_COOKIE } from "../services/emailCodes.js";
import { setSessionCookie, toAuthUser } from "../services/authUser.js";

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
    posthog?.capture({ distinctId: out.user.id, event: "user registered", properties: { role: out.user.role, $set: { email: out.user.email, role: out.user.role } } });
    res.status(201).json(LoginUserResponse.parse({ user: toAuthUser(out.user) }));
  } catch {
    logger.error({ step: "register-confirm" }, "sign-up confirmation failed");
    res.status(500).json({ error: "Could not create your account." });
  }
});

export default router;
