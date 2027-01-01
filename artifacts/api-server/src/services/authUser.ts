import type { Response } from "express";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { db, cohortsTable, cohortMembersTable } from "@workspace/db";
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

/** The auth response body: the user plus the labs their class turned off and the class itself (spec §4.4). Instructors and admins are never members. */
export async function authUserPayload(user: { id: string; email: string | null; role: string }) {
  const base = toAuthUser(user);
  if (base.role !== "student") return { ...base, labsOff: [] as string[], cohort: null };
  const [row] = await db.select({ id: cohortsTable.id, name: cohortsTable.name, off: cohortsTable.modelsOff }).from(cohortMembersTable)
    .innerJoin(cohortsTable, eq(cohortsTable.id, cohortMembersTable.cohortId))
    .where(and(eq(cohortMembersTable.userId, user.id), isNotNull(cohortMembersTable.joinedAt), isNull(cohortMembersTable.leftAt))).limit(1);
  return { ...base, labsOff: row?.off ?? [], cohort: row ? { id: row.id, name: row.name } : null };
}
