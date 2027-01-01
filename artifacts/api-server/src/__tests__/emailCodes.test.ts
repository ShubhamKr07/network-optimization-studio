// IPD1.7 -- the sign-up code flow against real Postgres. The ONLY mock is the mailer (a real Resend call is unacceptable);
// codes are read from the email the route actually sent, so the writer, the hash and the cookie are all real.
import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { createHash, createHmac } from "node:crypto";
import { eq, inArray, like } from "drizzle-orm";
import { db, usersTable, emailCodesTable, instructorRequestsTable } from "@workspace/db";

const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("../lib/email.js", () => ({ sendEmail }));

import app from "../app.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { resetCodeLimitersForTests, hashCode, hashNonce, codeCookieOptions, MAX_TRIES } from "../services/emailCodes.js";
import { setSessionCookie } from "../services/authUser.js";
import { SESSION_SECRET } from "../middlewares/auth.js";
import { codeEmailSubject } from "../lib/codeEmail.js";
import { resetEmailCheckLimiterForTests } from "../routes/emailCodes.js";

const PW = "correct horse battery";
const created: string[] = [];
const emails: string[] = [];
const fresh = (tag = "s") => { const e = `ipd17-${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.edu`; emails.push(e); return e; };
beforeEach(() => { sendEmail.mockReset(); sendEmail.mockResolvedValue(undefined); resetCodeLimitersForTests(); resetLoginRateLimiterForTests(); resetEmailCheckLimiterForTests(); });
afterAll(async () => {
  if (emails.length) {
    await db.delete(emailCodesTable).where(inArray(emailCodesTable.email, emails));
    await db.delete(usersTable).where(inArray(usersTable.email, emails)); // instructor_requests cascade
  }
  if (created.length) await db.delete(usersTable).where(inArray(usersTable.id, created));
});

const register = (body: Record<string, unknown>, cookie?: string) => {
  const r = request(app).post("/api/auth/register");
  return (cookie ? r.set("Cookie", cookie) : r).send({ password: PW, acceptTerms: true, ...body });
};
const confirm = (body: Record<string, unknown>, cookie?: string) => {
  const r = request(app).post("/api/auth/register/confirm");
  return (cookie ? r.set("Cookie", cookie) : r).send(body);
};
const codeCookie = (res: request.Response) => ((res.headers["set-cookie"] as unknown as string[] | undefined) ?? []).find((c) => c.startsWith("nos_code="))?.split(";")[0];
const lastCode = () => {
  const [, subject, html] = sendEmail.mock.calls.at(-1)!;
  expect(subject).toBe(codeEmailSubject);
  return { subject: subject as string, html: html as string, code: /\b(\d{6})\b/.exec(html as string)![1]! };
};
const row = async (email: string) => (await db.select().from(emailCodesTable).where(eq(emailCodesTable.email, email)))[0];

describe("register: a pending row, a code by email, no account", () => {
  it("answers 202, stores a keyed hash bound to the browser cookie, emails the code in the BODY only, creates no user", async () => {
    const email = fresh();
    const res = await register({ email });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ pending: true });
    expect(res.headers["set-cookie"]).toBeDefined();
    const cookie = codeCookie(res)!;
    expect(cookie).toBeTruthy();
    expect((res.headers["set-cookie"] as unknown as string[]).join(";")).toMatch(/HttpOnly/i);
    expect((await db.select().from(usersTable).where(eq(usersTable.email, email))).length).toBe(0); // E1: no unconfirmed account
    const { subject, html, code } = lastCode();
    expect(subject).not.toContain(code);
    expect(code).toMatch(/^\d{6}$/);
    const r = (await row(email))!;
    expect(r.purpose).toBe("signup");
    expect(r.codeHash).toBe(createHmac("sha256", SESSION_SECRET).update(`${r.id}:${code}`).digest("hex"));
    expect(r.codeHash).not.toContain(code);
    expect(r.codeHash).toBe(hashCode(r.id, code));
    expect(Math.abs(r.codeEndsAt.getTime() - (Date.now() + 600_000))).toBeLessThan(15_000);
    expect(JSON.stringify(r.payload)).not.toContain(PW);
    expect((r.payload as { passwordHash: string }).passwordHash).toMatch(/^\$argon2/);
    const nonce = decodeURIComponent(cookie.split("=")[1]!).replace(/^s:/, "").split(".")[0]!;
    expect(r.browserHash).toBe(createHash("sha256").update(nonce).digest("hex"));
    expect(hashNonce(nonce)).toBe(r.browserHash);
  });

  it("an address that already has an account answers 409 as it always did, and sends nothing", async () => {
    const email = fresh();
    const c = await register({ email }); const { code } = lastCode();
    const ok = await confirm({ email, code }, codeCookie(c));
    created.push(ok.body.user.id);
    sendEmail.mockClear();
    const again = await register({ email });
    expect(again.status).toBe(409);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("stores the address trimmed and lower-cased", async () => {
    const email = fresh("case");
    const res = await register({ email: `  ${email.toUpperCase()}  ` });
    expect(res.status).toBe(202);
    expect(await row(email)).toBeDefined();
  });

  it("a failed send (mailer throws, e.g. RESEND_API_KEY unset) answers 503 email_unavailable: no cookie, no pending row, no user", async () => {
    sendEmail.mockRejectedValue(new Error("RESEND_API_KEY is not set"));
    const email = fresh("mailfail");
    const res = await register({ email });
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "email_unavailable" });
    expect(codeCookie(res)).toBeUndefined();
    expect(await row(email)).toBeUndefined();
    expect((await db.select().from(usersTable).where(eq(usersTable.email, email))).length).toBe(0);
  });

  it("the failed attempt is not charged as a send: the retry answers 202 and the row shows sends = 1", async () => {
    const email = fresh("retry");
    sendEmail.mockRejectedValueOnce(new Error("Resend 500"));
    expect((await register({ email })).status).toBe(503);
    const ok = await register({ email });
    expect(ok.status).toBe(202);
    expect((await row(email))!.sends).toBe(1);
    expect(codeCookie(ok)).toBeTruthy();
  });

  it("a failed RESEND from the same browser also answers 503 and removes the row, so no half-valid older code is left behind", async () => {
    const email = fresh("resendfail");
    const first = await register({ email });
    expect(first.status).toBe(202);
    sendEmail.mockRejectedValueOnce(new Error("Resend 500"));
    const again = await register({ email }, codeCookie(first));
    expect(again.status).toBe(503);
    expect(await row(email)).toBeUndefined();
    const { code } = lastCode(); // the code from the FIRST send
    expect((await confirm({ email, code }, codeCookie(first))).status).toBe(400);
  });

  it("the nos_code cookie carries exactly the session cookie's attributes (parity, production and development)", () => {
    for (const [env, sameSite, secure] of [["production", "none", true], ["development", "lax", false]] as const) {
      vi.stubEnv("NODE_ENV", env);
      try {
        const seen: Record<string, unknown>[] = [];
        const res = { cookie: (_n: string, _v: string, o: Record<string, unknown>) => { seen.push(o); } } as unknown as import("express").Response;
        setSessionCookie(res, { id: "u1", passwordHash: null });
        const { maxAge: _s, ...session } = seen[0]!;
        const { maxAge: _c, ...code } = codeCookieOptions() as Record<string, unknown>;
        expect(code).toEqual(session);                       // key for key: httpOnly, signed, sameSite, secure, path
        expect(code).toMatchObject({ httpOnly: true, signed: true, sameSite, secure });
        expect((codeCookieOptions() as { maxAge: number }).maxAge).toBe(30 * 60 * 1000);
      } finally { vi.unstubAllEnvs(); }
    }
  });

  it("the CLEARING Set-Cookie for nos_code carries the same SameSite/Secure/Path as the setting one (production: a clear without SameSite=None; Secure is rejected cross-site)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      const email = fresh("clear");
      const reg = await register({ email });
      const setting = ((reg.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("nos_code="))!);
      const { code } = lastCode();
      const ok = await confirm({ email, code }, codeCookie(reg));
      expect(ok.status).toBe(201);
      created.push(ok.body.user.id);
      const clearing = (ok.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("nos_code="))!;
      expect(clearing).toMatch(/Expires=Thu, 01 Jan 1970/);
      for (const attr of [/SameSite=None/i, /;\s*Secure/i, /Path=\//i, /HttpOnly/i]) {
        expect(setting).toMatch(attr);
        expect(clearing).toMatch(attr);
      }
    } finally { vi.unstubAllEnvs(); }
  });

  it("validates exactly as before: terms, password length, email", async () => {
    expect((await register({ email: fresh(), acceptTerms: false })).status).toBe(400);
    expect((await register({ email: fresh(), password: "short" })).status).toBe(400);
    expect((await register({ email: "not-an-email" })).status).toBe(400);
  });
});

describe("confirm", () => {
  it("creates the student, signs them in, deletes the pending row, records the terms version", async () => {
    const email = fresh();
    const c = await register({ email }); const { code } = lastCode();
    const res = await confirm({ email, code }, codeCookie(c));
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email, role: "student" });
    created.push(res.body.user.id);
    expect(await row(email)).toBeUndefined();
    const session = (res.headers["set-cookie"] as unknown as string[]).find((s) => s.startsWith("nos_session="))!.split(";")[0]!;
    expect((await request(app).get("/api/auth/user").set("Cookie", session)).body.user.email).toBe(email);
    expect((await request(app).get("/api/scenarios").set("Cookie", session)).status).toBe(200);
  });

  it("wrong browser, no cookie, unknown address and a wrong code all answer the SAME 400 code_invalid", async () => {
    const email = fresh();
    const c = await register({ email }); const { code } = lastCode();
    const other = await register({ email: fresh("other") });
    const bodies = [
      await confirm({ email, code }),                                  // right code, no cookie
      await confirm({ email, code }, codeCookie(other)),               // right code, someone else's cookie
      await confirm({ email: fresh("none"), code: "123456" }, codeCookie(c)), // no such row
      await confirm({ email, code: code === "000000" ? "000001" : "000000" }, codeCookie(c)), // wrong code
    ];
    for (const b of bodies) { expect(b.status).toBe(400); expect(b.body).toEqual({ error: "code_invalid" }); }
  });

  it("an expired code is refused even when right", async () => {
    const email = fresh();
    const c = await register({ email }); const { code } = lastCode();
    await db.update(emailCodesTable).set({ codeEndsAt: new Date(Date.now() - 1000) }).where(eq(emailCodesTable.email, email));
    expect((await confirm({ email, code }, codeCookie(c))).status).toBe(400);
  });

  it("the fifth wrong try locks the row: even the right code then answers 400", async () => {
    const email = fresh();
    const c = await register({ email }); const { code } = lastCode();
    const wrong = code === "000000" ? "000001" : "000000";
    for (let i = 0; i < MAX_TRIES; i++) expect((await confirm({ email, code: wrong }, codeCookie(c))).status).toBe(400);
    expect((await row(email))!.tries).toBe(MAX_TRIES);
    expect((await confirm({ email, code }, codeCookie(c))).status).toBe(400);
    expect((await db.select().from(usersTable).where(eq(usersTable.email, email))).length).toBe(0);
  });

  it("concurrent wrong guesses consume one try EACH (no two requests share a try)", async () => {
    const email = fresh();
    const c = await register({ email }); const { code } = lastCode();
    const wrong = code === "000000" ? "000001" : "000000";
    resetCodeLimitersForTests();
    await Promise.all(Array.from({ length: 5 }, () => confirm({ email, code: wrong }, codeCookie(c))));
    expect((await row(email))!.tries).toBe(5);
  });

  it("an address registered between register and confirm answers as a taken address and deletes the pending row", async () => {
    const email = fresh();
    const c = await register({ email }); const { code } = lastCode();
    const [u] = await db.insert(usersTable).values({ email, role: "student" }).returning();
    created.push(u!.id);
    const res = await confirm({ email, code }, codeCookie(c));
    expect(res.status).toBe(409);
    expect(await row(email)).toBeUndefined();
  });

  it("an existing account logs in with no code at all (E1)", async () => {
    const email = fresh();
    const c = await register({ email }); const { code } = lastCode();
    created.push((await confirm({ email, code }, codeCookie(c))).body.user.id);
    const login = await request(app).post("/api/auth/login").send({ email, password: PW });
    expect(login.status).toBe(200);
  });
});

describe("resend and limits", () => {
  it("a resend from the same browser reuses the row with a new code and resets tries; the old code stops working", async () => {
    const email = fresh();
    const c = await register({ email }); const first = lastCode().code;
    await confirm({ email, code: first === "000000" ? "000001" : "000000" }, codeCookie(c)); // spend a try
    const again = await register({ email }, codeCookie(c));
    expect(again.status).toBe(202);
    const r = (await row(email))!;
    expect(r.tries).toBe(0); expect(r.sends).toBe(2);
    const second = lastCode().code;
    const newCookie = codeCookie(again)!;
    if (second !== first) expect((await confirm({ email, code: first }, newCookie)).status).toBe(400);
    expect((await confirm({ email, code: second }, newCookie)).status).toBe(201);
    created.push((await db.select().from(usersTable).where(eq(usersTable.email, email)))[0]!.id);
  });

  it("the fourth send inside an hour answers 429 with retryAfterSec; the window resets after the hour", async () => {
    const email = fresh();
    let cookie = codeCookie(await register({ email }))!;
    for (let i = 0; i < 2; i++) cookie = codeCookie(await register({ email }, cookie))!;
    expect((await row(email))!.sends).toBe(3);
    const fourth = await register({ email }, cookie);
    expect(fourth.status).toBe(429);
    expect(fourth.body.retryAfterSec).toBeGreaterThan(0);
    expect(fourth.body.retryAfterSec).toBeLessThanOrEqual(3600);
    await db.update(emailCodesTable).set({ windowStartedAt: new Date(Date.now() - 3_700_000) }).where(eq(emailCodesTable.email, email));
    expect((await register({ email }, cookie)).status).toBe(202);
  });

  it("a register from a SECOND browser while the code is live is refused and leaves the first browser's code working; after expiry it takes over", async () => {
    const email = fresh();
    const a = await register({ email }); const codeA = lastCode().code;
    const b = await register({ email }); // no cookie: a different browser
    expect(b.status).toBe(429);
    expect(b.body.retryAfterSec).toBeGreaterThan(0);
    expect((await row(email))!.sends).toBe(1);
    await db.update(emailCodesTable).set({ codeEndsAt: new Date(Date.now() - 1000) }).where(eq(emailCodesTable.email, email));
    const taken = await register({ email });
    expect(taken.status).toBe(202);
    expect((await confirm({ email, code: codeA }, codeCookie(a))).status).toBe(400); // A's browser hash was replaced
    const codeB = lastCode().code;
    expect((await confirm({ email, code: codeB }, codeCookie(taken))).status).toBe(201);
    created.push((await db.select().from(usersTable).where(eq(usersTable.email, email)))[0]!.id);
  });

  it("the per-IP limiter answers 429 on the 11th register in a minute and on the 11th confirm", async () => {
    for (let i = 0; i < 10; i++) expect((await register({ email: fresh("ip") })).status).toBe(202);
    expect((await register({ email: fresh("ip") })).status).toBe(429);
    for (let i = 0; i < 10; i++) expect((await confirm({ email: fresh("ipc"), code: "123456" })).status).toBe(400);
    expect((await confirm({ email: fresh("ipc"), code: "123456" })).status).toBe(429);
  });

  it("rows older than 24 hours are removed lazily on the next write", async () => {
    const old = fresh("old");
    await register({ email: old });
    await db.update(emailCodesTable).set({ createdAt: new Date(Date.now() - 25 * 3_600_000) }).where(eq(emailCodesTable.email, old));
    await register({ email: fresh("trigger") });
    expect(await row(old)).toBeUndefined();
  });
});

describe("instructor sign-up (server repeats the page's email check)", () => {
  const instr = { wantsInstructor: true, firstName: "Ada", lastName: "Example", facultyUrl: "https://faculty.example.edu/ada" };
  it("a stop address is refused at register with the user-facing message and stores nothing", async () => {
    const email = `ipd17-stop-${Date.now()}@gmail.com`; emails.push(email);
    const res = await register({ email, ...instr });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: "This is a personal address. Use the one your university gave you." });
    expect(await row(email)).toBeUndefined();
  });
  it("needs the faculty page URL (http or https) and a name", async () => {
    expect((await register({ email: fresh("i1"), ...instr, facultyUrl: undefined })).status).toBe(400);
    expect((await register({ email: fresh("i2"), ...instr, facultyUrl: "ftp://x.example.edu" })).status).toBe(400);
    expect((await register({ email: fresh("i3"), ...instr, firstName: "" })).status).toBe(400);
  });
  it("a pass address creates the account as a STUDENT plus a waiting request with check_result pass, atomically", async () => {
    const email = fresh("pass");
    const c = await register({ email, ...instr }); const { code } = lastCode();
    const res = await confirm({ email, code }, codeCookie(c));
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe("student");
    created.push(res.body.user.id);
    const [req] = await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.userId, res.body.user.id));
    expect(req).toMatchObject({ status: "waiting", checkResult: "pass", flagReason: null, facultyUrl: instr.facultyUrl });
    const [u] = await db.select().from(usersTable).where(eq(usersTable.id, res.body.user.id));
    expect(u).toMatchObject({ firstName: "Ada", lastName: "Example" });
  });
  it("a flag address records check_result flag with the reason (admin-only)", async () => {
    const email = `xyz123-${Date.now()}@example.edu`; emails.push(email);
    const c = await register({ email, ...instr }); const { code } = lastCode();
    const res = await confirm({ email, code }, codeCookie(c));
    created.push(res.body.user.id);
    const [req] = await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.userId, res.body.user.id));
    expect(req).toMatchObject({ checkResult: "flag" });
    expect(req!.flagReason).toBeTruthy();
    expect(JSON.stringify(res.body)).not.toContain(req!.flagReason!);
  });
  it("a student sign-up never runs the check and creates no request", async () => {
    const email = `ipd17-gm-${Date.now()}@gmail.com`; emails.push(email);
    const c = await register({ email }); const { code } = lastCode();
    const res = await confirm({ email, code }, codeCookie(c));
    expect(res.status).toBe(201);
    created.push(res.body.user.id);
    expect((await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.userId, res.body.user.id))).length).toBe(0);
  });
});
