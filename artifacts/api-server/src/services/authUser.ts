import type { CookieOptions, Response } from "express";
import { SESSION_COOKIE, SESSION_TTL_MS, sessionCookieValue } from "../middlewares/auth.js";
import { parseRole } from "../lib/roles.js";
import { openCohortFor } from "./cohorts.js";

/** The one set of cookie attributes (the onrender.com URLs are cross-site to the API): the session cookie and the nos_code cookie both start here. */
export function sessionCookieOptions(): CookieOptions {
  const crossOrigin = process.env.NODE_ENV === "production";
  return { httpOnly: true, signed: true, sameSite: crossOrigin ? "none" : "lax", secure: crossOrigin, path: "/", maxAge: SESSION_TTL_MS };
}

export function setSessionCookie(res: Response, user: { id: string; passwordHash: string | null }) {
  res.cookie(SESSION_COOKIE, sessionCookieValue(user), sessionCookieOptions());
}

export function toAuthUser(user: { id: string; email: string | null; role: string }) {
  return { id: user.id, email: user.email ?? "", role: parseRole(user.role) };
}

/** The auth response body: the user plus the labs their class turned off and the class itself (spec §4.4). Instructors and admins are never members. */
export async function authUserPayload(user: { id: string; email: string | null; role: string }) {
  const base = toAuthUser(user);
  if (base.role !== "student") return { ...base, labsOff: [] as string[], cohort: null };
  const row = await openCohortFor(user.id);
  return { ...base, labsOff: row?.modelsOff ?? [], cohort: row ? { id: row.id, name: row.name } : null };
}
