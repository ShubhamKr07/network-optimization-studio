import { Router, type IRouter, type Request, type Response } from "express";
import { CheckInstructorEmailBody, CheckInstructorEmailResponse } from "@workspace/api-zod";
import { clientKey, makeRateLimiter } from "../lib/rateLimit.js";
import { withNormalizedEmail } from "../lib/normalizeEmail.js";
import { runEmailCheck } from "../services/emailCheck.js";
import { logger } from "../lib/logger.js";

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

export default router;
