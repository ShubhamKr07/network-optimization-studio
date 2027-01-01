import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool, usersTable, emailCodesTable, instructorRequestsTable } from "@workspace/db";

const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("../lib/email.js", () => ({ sendEmail }));

import app from "../app.js";
import { registerAccount } from "./fixtures/registerAccount.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { resetCodeLimitersForTests } from "../services/emailCodes.js";
import { resetEmailCheckLimiterForTests } from "../routes/emailCodes.js";

const ids: string[] = [];
type Acct = { id: string; email: string; cookie: string };
async function acct(role: "student" | "instructor" | "admin" = "student", domain = "example.edu", local = "ada"): Promise<Acct> {
  const email = `${local}-${Date.now()}-${Math.random().toString(36).slice(2)}@${domain}`;
  const res = await registerAccount({ email, password: "correct horse battery", acceptTerms: true });
  expect(res.status).toBe(201);
  ids.push(res.body.user.id);
  if (role !== "student") await db.update(usersTable).set({ role }).where(eq(usersTable.id, res.body.user.id));
  return { id: res.body.user.id, email, cookie: (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("nos_session="))!.split(";")[0]! };
}
beforeEach(() => { sendEmail.mockReset(); sendEmail.mockResolvedValue(undefined); resetCodeLimitersForTests(); resetLoginRateLimiterForTests(); resetEmailCheckLimiterForTests(); });
afterAll(async () => {
  if (ids.length) {
    await pool.query("delete from cohorts where instructor_id = any($1)", [ids]);
    await db.delete(emailCodesTable).where(inArray(emailCodesTable.userId, ids));
    await db.delete(usersTable).where(inArray(usersTable.id, ids));
  }
});

const URL1 = "https://faculty.example.edu/ada";
const codeCookie = (res: request.Response) => ((res.headers["set-cookie"] as unknown as string[]) ?? []).find((c) => c.startsWith("nos_code="))?.split(";")[0];
const lastCode = () => /\b(\d{6})\b/.exec(sendEmail.mock.calls.at(-1)![2] as string)![1]!;
async function startAndConfirm(a: Acct, url = URL1) {
  const s = await request(app).post("/api/instructor-requests/start").set("Cookie", a.cookie).send({ facultyUrl: url });
  expect(s.status).toBe(202);
  return request(app).post("/api/instructor-requests/confirm").set("Cookie", `${a.cookie}; ${codeCookie(s)}`).send({ code: lastCode() });
}

describe("an existing student asks for instructor access (E3)", () => {
  it("start runs the check on the ACCOUNT's own email and mails the code there; confirm inserts a waiting request", async () => {
    const a = await acct();
    const done = await startAndConfirm(a);
    expect(done.status).toBe(201);
    expect(done.body).toEqual({ status: "waiting" });
    expect(sendEmail.mock.calls.at(-1)![0]).toBe(a.email);
    const [r] = await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.userId, a.id));
    expect(r).toMatchObject({ status: "waiting", checkResult: "pass", facultyUrl: URL1, flagReason: null });
    expect((await db.select().from(emailCodesTable).where(eq(emailCodesTable.userId, a.id))).length).toBe(0);
  });

  it("a failed send answers 503 email_unavailable: no cookie, no pending row, and the retry works (never a 202 without a send)", async () => {
    const a = await acct();
    sendEmail.mockRejectedValueOnce(new Error("RESEND_API_KEY is not set"));
    const res = await request(app).post("/api/instructor-requests/start").set("Cookie", a.cookie).send({ facultyUrl: URL1 });
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "email_unavailable" });
    expect(codeCookie(res)).toBeUndefined();
    expect((await db.select().from(emailCodesTable).where(eq(emailCodesTable.userId, a.id))).length).toBe(0);
    const retry = await request(app).post("/api/instructor-requests/start").set("Cookie", a.cookie).send({ facultyUrl: URL1 });
    expect(retry.status).toBe(202);
    expect((await db.select().from(emailCodesTable).where(eq(emailCodesTable.userId, a.id)))[0]!.sends).toBe(1);
  });

  it("a stop address answers 422 with the message and sends no code", async () => {
    const a = await acct("student", "gmail.com", "ipd18stop");
    sendEmail.mockClear(); // registering the account mailed its own sign-up code
    const res = await request(app).post("/api/instructor-requests/start").set("Cookie", a.cookie).send({ facultyUrl: URL1 });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: "This is a personal address. Use the one your university gave you." });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("a flag address is accepted for review, the reason never reaches the requester", async () => {
    const a = await acct();
    // acct() suffixes the local part, which defeats the "short letters plus digits" rule, so give the account a flag-shaped address.
    const flagEmail = `ab${Math.floor(100000 + Math.random() * 900000)}@example.edu`;
    await db.update(usersTable).set({ email: flagEmail }).where(eq(usersTable.id, a.id));
    const done = await startAndConfirm(a);
    expect(done.status).toBe(201);
    const [r] = await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.userId, a.id));
    expect(r!.checkResult).toBe("flag");
    expect(r!.flagReason).toBeTruthy();
    expect(JSON.stringify(done.body)).not.toContain(r!.flagReason!);
  });

  it("needs a session, an http(s) URL, and a student account", async () => {
    expect((await request(app).post("/api/instructor-requests/start").send({ facultyUrl: URL1 })).status).toBe(401);
    const a = await acct();
    expect((await request(app).post("/api/instructor-requests/start").set("Cookie", a.cookie).send({ facultyUrl: "ftp://x.example.edu" })).status).toBe(400);
    const instr = await acct("instructor");
    const res = await request(app).post("/api/instructor-requests/start").set("Cookie", instr.cookie).send({ facultyUrl: URL1 });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already/i);
  });

  it("a second request while one is waiting answers 409", async () => {
    const a = await acct();
    await startAndConfirm(a);
    const again = await request(app).post("/api/instructor-requests/start").set("Cookie", a.cookie).send({ facultyUrl: URL1 });
    expect(again.status).toBe(409);
  });

  it("confirm refuses a wrong code, the wrong browser and another account's code with the same 400", async () => {
    const a = await acct(); const b = await acct();
    const s = await request(app).post("/api/instructor-requests/start").set("Cookie", a.cookie).send({ facultyUrl: URL1 });
    const code = lastCode();
    const wrong = code === "000000" ? "000001" : "000000";
    for (const [cookie, c] of [[`${a.cookie}; ${codeCookie(s)}`, wrong], [a.cookie, code], [`${b.cookie}; ${codeCookie(s)}`, code]] as const) {
      const res = await request(app).post("/api/instructor-requests/confirm").set("Cookie", cookie).send({ code: c });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: "code_invalid" });
    }
    expect((await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.userId, a.id))).length).toBe(0);
  });
});

describe("the admin decides (spec §3.3)", () => {
  async function waitingRequest() {
    const a = await acct();
    await startAndConfirm(a);
    const admin = await acct("admin");
    const [r] = await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.userId, a.id));
    return { a, admin, id: r!.id };
  }
  const decide = (admin: Acct, id: number, decision: string) => request(app).post(`/api/admin/instructor-requests/${id}/decision`).set("Cookie", admin.cookie).send({ decision });
  const role = async (id: string) => (await db.select({ r: usersTable.role }).from(usersTable).where(eq(usersTable.id, id)))[0]!.r;

  it("the list has three groups; a waiting row shows the check result and the flag reason to the admin", async () => {
    const { admin, id } = await waitingRequest();
    const res = await request(app).get("/api/admin/instructor-requests").set("Cookie", admin.cookie);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(["approved", "declined", "waiting"]);
    expect(res.body.waiting.find((r: { id: number }) => r.id === id)).toMatchObject({ checkResult: "pass", facultyUrl: URL1, status: "waiting" });
  });

  it("approve makes the requester an instructor; undo returns them to student and the request to waiting", async () => {
    const { a, admin, id } = await waitingRequest();
    expect((await decide(admin, id, "approve")).status).toBe(200);
    expect(await role(a.id)).toBe("instructor");
    const [r] = await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.id, id));
    expect(r).toMatchObject({ status: "approved", decidedBy: admin.id });
    expect(r!.decidedAt).toBeInstanceOf(Date);
    expect((await decide(admin, id, "undo")).status).toBe(200);
    expect(await role(a.id)).toBe("student");
    expect((await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.id, id)))[0]).toMatchObject({ status: "waiting", decidedBy: null, decidedAt: null });
  });

  it("undoing an approval is refused 409 has_cohorts while the instructor owns a cohort, and nothing changes", async () => {
    const { a, admin, id } = await waitingRequest();
    await decide(admin, id, "approve");
    await pool.query("insert into cohorts (instructor_id, name, link_code) values ($1, 'Keep me', $2)", [a.id, `lc-${Date.now()}-${Math.random()}`]);
    const res = await decide(admin, id, "undo");
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "has_cohorts" });
    expect(await role(a.id)).toBe("instructor");
    expect((await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.id, id)))[0]!.status).toBe("approved");
  });

  it("undo and a cohort being created serialise on the user row (two real connections): undo WAITS for the creator, then sees the cohort and refuses", async () => {
    const { a, admin, id } = await waitingRequest();
    await decide(admin, id, "approve");
    const creator = await pool.connect();      // a cohort creator mid-flight: it has read the role FOR SHARE and not yet inserted
    try {
      await creator.query("BEGIN");
      await creator.query("SELECT role FROM users WHERE id = $1 FOR SHARE", [a.id]);
      let settled = false;
      const undo = decide(admin, id, "undo").then((r) => { settled = true; return r; });
      await new Promise((r) => setTimeout(r, 500));
      expect(settled, "undo must block on the user row, not race past the creator").toBe(false);
      await creator.query("INSERT INTO cohorts (instructor_id, name, link_code) VALUES ($1, 'Race', $2)", [a.id, `ipd18-race-${Date.now()}-${Math.random()}`]);
      await creator.query("COMMIT");
      const res = await undo;
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: "has_cohorts" });
    } finally {
      await creator.query("ROLLBACK").catch(() => undefined);
      creator.release();
    }
    expect(await role(a.id)).toBe("instructor");   // never a student who owns a cohort
    expect((await pool.query("select count(*)::int as n from cohorts where instructor_id = $1", [a.id])).rows[0].n).toBe(1);
  });

  it("approve never demotes an admin, and decline then undo returns a request to waiting", async () => {
    const { a, admin, id } = await waitingRequest();
    await db.update(usersTable).set({ role: "admin" }).where(eq(usersTable.id, a.id));
    await decide(admin, id, "approve");
    expect(await role(a.id)).toBe("admin");
    await decide(admin, id, "undo");
    expect(await role(a.id)).toBe("admin");
    expect((await decide(admin, id, "decline")).status).toBe(200);
    expect((await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.id, id)))[0]!.status).toBe("declined");
    expect((await decide(admin, id, "undo")).status).toBe(200);
    expect((await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.id, id)))[0]!.status).toBe("waiting");
  });

  it("deciding a decided request, or an unknown id, or a bad decision is refused", async () => {
    const { admin, id } = await waitingRequest();
    await decide(admin, id, "decline");
    expect((await decide(admin, id, "approve")).status).toBe(409);
    expect((await decide(admin, 2_000_000_000, "approve")).status).toBe(404);
    expect((await decide(admin, id, "maybe")).status).toBe(422);
  });

  it("undoing a decline is refused 409 while another request from the same person is waiting", async () => {
    const { a, admin, id } = await waitingRequest();
    await decide(admin, id, "decline");
    await pool.query("insert into instructor_requests (user_id, faculty_url, check_result) values ($1, $2, 'pass')", [a.id, URL1]);
    const res = await decide(admin, id, "undo");
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("Another request from this person is already waiting.");
  });

  it("no email is sent on a decision", async () => {
    const { admin, id } = await waitingRequest();
    sendEmail.mockClear();
    await decide(admin, id, "approve");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("students and instructors get the admin 404 on both routes", async () => {
    const s = await acct(); const i = await acct("instructor");
    for (const who of [s, i]) {
      expect((await request(app).get("/api/admin/instructor-requests").set("Cookie", who.cookie)).status).toBe(404);
      expect((await request(app).post("/api/admin/instructor-requests/1/decision").set("Cookie", who.cookie).send({ decision: "approve" })).status).toBe(404);
    }
  });
});
