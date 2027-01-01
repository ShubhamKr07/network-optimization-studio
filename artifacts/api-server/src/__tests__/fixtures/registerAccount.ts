import request from "supertest";
import { eq } from "drizzle-orm";
import { db, emailCodesTable } from "@workspace/db";
import app from "../../app.js";
import { hashCode, resetCodeLimitersForTests } from "../../services/emailCodes.js";

export interface RegisterBody { email: string; password: string; acceptTerms?: boolean; [extra: string]: unknown }
const KNOWN_CODE = "123456";
// Register answers 503 when the mailer throws (spec §3.1), and these suites have no Resend key. The switch is local-only
// (ignored in production) and a suite that mocks `../lib/email.js` is unaffected; a suite that asserts on the mailer sets its own mock.
process.env.EMAIL_DRY_RUN ??= "1";

/**
 * Creates an account the way a student does: register (202), then confirm with the code. The code is planted by the
 * helper (the row's own id is hashed with a known code), so a test never depends on email delivery. Returns the
 * CONFIRM response (201, `body.user`, session cookie), the same shape the old single POST returned. A body that makes
 * register itself fail (400, 409, ...) returns that response unchanged so contract tests can still assert on it.
 */
export async function registerAccount(body: RegisterBody) {
  resetCodeLimitersForTests(); // the per-IP limit is a property of the route, not of every fixture that needs an account
  const reg = await request(app).post("/api/auth/register").send(body);
  if (reg.status !== 202) return reg;
  const email = String(body.email).trim().toLowerCase();
  const [row] = await db.select({ id: emailCodesTable.id }).from(emailCodesTable).where(eq(emailCodesTable.email, email));
  await db.update(emailCodesTable).set({ codeHash: hashCode(row!.id, KNOWN_CODE) }).where(eq(emailCodesTable.id, row!.id));
  const cookie = ((reg.headers["set-cookie"] as unknown as string[]) ?? []).find((c) => c.startsWith("nos_code="))!.split(";")[0]!;
  return request(app).post("/api/auth/register/confirm").set("Cookie", cookie).send({ email, code: KNOWN_CODE });
}
