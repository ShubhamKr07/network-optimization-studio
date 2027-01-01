import { Router, type IRouter } from "express";
import argon2 from "argon2";
import {
  GetJoinLinkInfoResponse, JoinCohortByLinkResponse, PreviewInviteBody, PreviewInviteResponse, AcceptInviteBody, RegisterWithInviteBody, LoginUserResponse,
} from "@workspace/api-zod";
import { requireAuth } from "../middlewares/auth.js";
import { clientKey, makeRateLimiter } from "../lib/rateLimit.js";
import { logger } from "../lib/logger.js";
import { findUserById } from "../lib/sessionUser.js";
import { registerIpLimiter } from "../services/emailCodes.js";
import { setSessionCookie, authUserPayload } from "../services/authUser.js";
import { joinByInvite, joinByLink, joinedCohortBrief, linkInfo, previewInvite, signUpByInvite } from "../services/cohortJoin.js";

// IPD1.10 -- the student side of the class link and the invitations. Public lookups are rate limited so codes and tokens cannot be scanned.
const router: IRouter = Router();
const infoLimiter = makeRateLimiter(60, 60_000);
export function resetJoinLimiterForTests(): void { infoLimiter.reset(); }
const notFound = { error: "Not found" };
const tooMany = { error: "Too many requests, try again shortly" };

router.get("/join/:code/info", async (req, res) => {
  if (infoLimiter.check(clientKey(req.ip ?? "unknown"))) { res.status(429).json(tooMany); return; }
  try {
    const info = await linkInfo(String(req.params.code));
    if (!info) { res.status(404).json(notFound); return; }
    res.json(GetJoinLinkInfoResponse.parse(info));
  } catch { logger.error({ step: "join-info" }, "join info failed"); res.status(500).json({ error: "Could not check the class link." }); }
});

router.post("/join/:code", requireAuth, async (req, res) => {
  try {
    const user = await findUserById(req.userId!);
    if (!user?.email) { res.status(401).json({ error: "Not authenticated" }); return; }
    const out = await joinByLink(user.id, user.email.toLowerCase(), String(req.params.code));
    if (out === "not_found") { res.status(404).json(notFound); return; }
    if (out === "domain" || out === "not_student") { res.status(403).json({ error: out }); return; }
    if (out === "needs_invite") { res.status(409).json({ error: "needs_invite" }); return; }
    res.json(JoinCohortByLinkResponse.parse({ cohort: await joinedCohortBrief(user.id) }));
  } catch { logger.error({ step: "join" }, "join failed"); res.status(500).json({ error: "Could not join the class." }); }
});

router.post("/invite/preview", async (req, res) => {
  if (infoLimiter.check(clientKey(req.ip ?? "unknown"))) { res.status(429).json(tooMany); return; }
  const body = PreviewInviteBody.safeParse(req.body);
  if (!body.success) { res.status(404).json(notFound); return; }
  try {
    const p = await previewInvite(body.data.token);
    if (!p) { res.status(404).json(notFound); return; }
    res.json(PreviewInviteResponse.parse(p));
  } catch { logger.error({ step: "invite-preview" }, "invite preview failed"); res.status(500).json({ error: "Could not check the invitation." }); }
});

router.post("/invite/accept", requireAuth, async (req, res) => {
  const body = AcceptInviteBody.safeParse(req.body);
  if (!body.success) { res.status(404).json(notFound); return; }
  try {
    const user = await findUserById(req.userId!);
    if (!user?.email) { res.status(401).json({ error: "Not authenticated" }); return; }
    const out = await joinByInvite(user.id, user.email.toLowerCase(), body.data.token);
    if (out === "not_found") { res.status(404).json(notFound); return; }
    if (out === "wrong_email" || out === "not_student") { res.status(403).json({ error: out }); return; }
    res.json({ joined: true });
  } catch { logger.error({ step: "invite-accept" }, "invite accept failed"); res.status(500).json({ error: "Could not accept the invitation." }); }
});

router.post("/auth/register/invite", async (req, res) => {
  if (registerIpLimiter.check(clientKey(req.ip ?? "unknown"))) { res.status(429).json({ error: "Too many sign-up attempts, try again shortly", retryAfterSec: 60 }); return; }
  const body = RegisterWithInviteBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: "Enter a password of 8 to 128 characters." }); return; }
  if (body.data.acceptTerms !== true) { res.status(400).json({ error: "Accept the Terms of Service and the Privacy Notice to create an account." }); return; }
  // No error binding: a drizzle error's message carries the params (the address, the password hash).
  try {
    const invite = await previewInvite(body.data.token);
    if (!invite) { res.status(404).json(notFound); return; }
    const passwordHash = await argon2.hash(body.data.password);
    const out = await signUpByInvite(body.data.token, invite.email, passwordHash, body.data.firstName, body.data.lastName);
    if (out.kind === "not_found") { res.status(404).json(notFound); return; }
    if (out.kind === "taken") { res.status(409).json({ error: "An account with this email already exists" }); return; }
    setSessionCookie(res, out.user);
    res.status(201).json(LoginUserResponse.parse({ user: await authUserPayload(out.user) }));
  } catch { logger.error({ step: "register-invite" }, "invite sign-up failed"); res.status(500).json({ error: "Could not create your account." }); }
});

export default router;
