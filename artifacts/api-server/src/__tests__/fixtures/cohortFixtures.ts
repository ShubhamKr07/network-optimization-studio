import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool, usersTable } from "@workspace/db";
import app from "../../app.js";
import { sendEmail } from "../../lib/email.js";
import { registerAccount } from "./registerAccount.js";

export type Acct = { id: string; email: string; cookie: string };
export const created: string[] = [];
export async function acct(role: "student" | "instructor" | "admin" = "student", local = "ipd110", domain = "example.edu", names?: [string, string]): Promise<Acct> {
  const email = `${local}-${Date.now()}-${Math.random().toString(36).slice(2)}@${domain}`;
  const res = await registerAccount({ email, password: "correct horse battery", acceptTerms: true });
  if (res.status !== 201) throw new Error(`register failed: ${res.status}`);
  created.push(res.body.user.id);
  // The suites mock the mailer; signing this account up sent a code email through the mock. Setup mail is not what they assert on.
  (sendEmail as unknown as { mockClear?: () => void }).mockClear?.();
  const patch: Record<string, unknown> = { ...(role !== "student" && { role }), ...(names && { firstName: names[0], lastName: names[1] }) };
  if (Object.keys(patch).length) await db.update(usersTable).set(patch).where(eq(usersTable.id, res.body.user.id));
  return { id: res.body.user.id, email, cookie: (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("nos_session="))!.split(";")[0]! };
}
export async function cohortFor(instr: Acct, body: object = { name: "Logistics 101" }) {
  const res = await request(app).post("/api/instructor/cohorts").set("Cookie", instr.cookie).send(body);
  if (res.status !== 201) throw new Error(`cohort create failed: ${res.status}`);
  const code = String(res.body.linkUrl).split("/join/")[1]!;
  return { id: res.body.id as number, code, linkUrl: res.body.linkUrl as string };
}
export const open = async (userId: string) => (await pool.query("select cohort_id from cohort_members where user_id = $1 and joined_at is not null and left_at is null", [userId])).rows as { cohort_id: number }[];
export async function cleanup() {
  if (!created.length) return;
  await pool.query("delete from cohorts where instructor_id = any($1)", [created]);
  await pool.query("delete from scenarios where user_id = any($1)", [created]); // IPD1.11: the lock suites create scenarios for their accounts
  await db.delete(usersTable).where(inArray(usersTable.id, created));
}
