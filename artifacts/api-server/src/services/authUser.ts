import type { Response } from "express";
import { SESSION_COOKIE, SESSION_TTL_MS, sessionCookieValue } from "../middlewares/auth.js";
import { parseRole } from "../lib/roles.js";

export function setSessionCookie(res: Response, user: { id: string; passwordHash: string | null }) {
  const crossOrigin = process.env.NODE_ENV === "production";
  res.cookie(SESSION_COOKIE, sessionCookieValue(user), {
    httpOnly: true,
    signed: true,
    sameSite: crossOrigin ? "none" : "lax",
    secure: crossOrigin,
    path: "/",
    maxAge: SESSION_TTL_MS,
  });
}

export function toAuthUser(user: { id: string; email: string | null; role: string }) {
  return { id: user.id, email: user.email ?? "", role: parseRole(user.role) };
}
