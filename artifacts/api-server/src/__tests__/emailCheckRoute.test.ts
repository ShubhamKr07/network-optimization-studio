import { describe, it, expect, beforeEach, beforeAll, afterAll } from "vitest";
import { snapshotSettings } from "./fixtures/settingsSnapshot.js";
import request from "supertest";
import app from "../app.js";
import { resetEmailCheckLimiterForTests } from "../routes/emailCodes.js";
import { putSetting, resetSetting, UNIVERSITY_DOMAINS } from "../services/settings.js";

let restoreSettings: () => Promise<void>;
beforeAll(async () => { restoreSettings = await snapshotSettings(["emailCheck.universityDomains"]); });
beforeEach(() => resetEmailCheckLimiterForTests());
afterAll(() => restoreSettings());
const check = (email: unknown) => request(app).post("/api/auth/email-check").send({ email });

describe("POST /api/auth/email-check", () => {
  it("needs no session, answers pass with no message", async () => {
    const res = await check("sample.person@example.edu");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ result: "pass" });
  });
  it("stop carries the user-facing message; flag carries NOTHING about why", async () => {
    expect((await check("sample.person@gmail.com")).body).toEqual({ result: "stop", message: "This is a personal address. Use the one your university gave you." });
    const flag = await check("xyz123@example.edu");
    expect(flag.body).toEqual({ result: "flag" });
    expect(JSON.stringify(flag.body)).not.toMatch(/letters|digits|reason|rule/i);
  });
  it("invalid is `invalid` with no message; a missing email is a 400", async () => {
    expect((await check("not an address")).body).toEqual({ result: "invalid" });
    expect((await request(app).post("/api/auth/email-check").send({})).status).toBe(400);
  });
  it("normalises case and whitespace like every other email entry point", async () => {
    expect((await check("  SAMPLE.PERSON@EXAMPLE.EDU ")).body).toEqual({ result: "pass" });
  });
  it("reads the admin-editable lists (cache invalidated by the write)", async () => {
    expect((await check("a.b@newschool.test")).body.result).toBe("stop");
    await putSetting("emailCheck.universityDomains", [...UNIVERSITY_DOMAINS, "newschool.test"], "x");
    expect((await check("a.b@newschool.test")).body).toEqual({ result: "pass" });
    await resetSetting("emailCheck.universityDomains");
    expect((await check("a.b@newschool.test")).body.result).toBe("stop");
  });
  it("is limited to 30 a minute per client", async () => {
    for (let i = 0; i < 30; i++) expect((await check("sample.person@example.edu")).status).toBe(200);
    expect((await check("sample.person@example.edu")).status).toBe(429);
  });
});
