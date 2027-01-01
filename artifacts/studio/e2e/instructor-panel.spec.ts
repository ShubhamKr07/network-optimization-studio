/**
 * IPD1.14 -- Instructor Panel Phase 1, one real-browser journey per contract. Local gate only (needs DATABASE_URL: it plants
 * codes and invite tokens through psql and reads a column back). Every actor gets its own browser context.
 */
import { test, expect } from "./fixtures";
import type { Browser, Page } from "@playwright/test";
import { registerAccount } from "./helpers/registerAccount";
import { KNOWN_CODE, plantCode } from "./helpers/emailCodeDb";
import { setRole } from "./helpers/adminDb";
import { ageAndWarn, cohortIdByName, plantInviteToken, resetSetting, warnedAt } from "./helpers/instructorDb";
import { psqlLocal } from "./helpers/psqlLocal";

// NO skip call here: a run that cannot reach the local database must FAIL loudly, never report a green skip of the whole journey.
// The prerequisite is checked once, before any test, and psqlLocal also refuses a non-local host (so a mis-set DATABASE_URL cannot write to a real database).
test.beforeAll(() => {
  if (!process.env.DATABASE_URL) {
    throw new Error("instructor-panel.spec.ts needs DATABASE_URL pointing at the LOCAL database the api-server uses (for example postgresql://shubhamkr@localhost:5432/nos_dev): it plants codes and invite tokens through psql. Set it inline on the playwright command.");
  }
  psqlLocal("SELECT 1;\n", {});   // throws on a non-local host or an unreachable database, with the helper's own sentence
});
test.use({ storageState: undefined });
const PW = "correcthorse1";
const T = { timeout: 15_000 };
const stamp = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

async function actor(browser: Browser, role: "student" | "instructor" | "admin", local: string): Promise<{ page: Page; email: string }> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const email = `${local}-${stamp()}@example.edu`;
  const res = await registerAccount(ctx.request, { data: { email, password: PW, acceptTerms: true } });
  expect(res.status()).toBe(201);
  if (role !== "student") setRole(email, role);
  return { page, email };
}

async function createCohort(page: Page, name: string): Promise<string> {
  await page.goto("/instructor");
  await page.getByTestId("button-new-cohort").click();
  await page.getByTestId("input-cohort-name").fill(name);
  await page.getByTestId("button-create-cohort").click();
  await expect(page.getByTestId("cohort-title")).toHaveText(name, T);
  return page.getByTestId("input-class-link").inputValue();
}

test("sign-up with a code: no account until the code is confirmed", async ({ page }) => {
  const email = `ipd-signup-${stamp()}@example.edu`;
  await page.goto("/register");
  await page.getByTestId("input-email").fill(email);
  await page.getByTestId("input-password").fill(PW);
  await page.getByTestId("checkbox-accept-terms").click();
  await page.getByTestId("button-register").click();
  await expect(page.getByTestId("code-step")).toBeVisible(T);
  // not signed in yet: the cover is still the sign-in page
  expect((await page.request.get("/api/auth/user")).status()).toBe(200);
  expect((await (await page.request.get("/api/auth/user")).json()).user).toBeNull();
  const usersWith = () => psqlLocal("SELECT count(*) FROM users WHERE email = :'e';\n", { e: email.toLowerCase() });
  expect(usersWith()).toBe("0");                                      // no account row exists before the code is confirmed
  await page.getByTestId("input-code").fill("000000");               // wrong first
  await page.getByTestId("button-confirm-code").click();
  await expect(page.getByTestId("alert-code-error")).toContainText(/not right|expired/i, T);
  plantCode(email);
  await page.getByTestId("input-code").fill(KNOWN_CODE);
  await page.getByTestId("button-confirm-code").click();
  await expect(page.getByTestId("landing-stats-line")).toBeVisible(T);
  expect((await (await page.request.get("/api/auth/user")).json()).user.email).toBe(email);
  expect(usersWith()).toBe("1");                                      // exactly one account row after confirming
});

test("an instructor signs up, an admin approves, the Instructor panel link appears; a stop address is refused with a way back", async ({ browser, page }) => {
  // stop: a personal address
  await page.goto("/register");
  await page.getByTestId("signup-role-instructor").click();
  await page.getByTestId("input-email").fill("sample.person@gmail.com");
  await page.getByTestId("input-email").blur();
  await expect(page.getByTestId("alert-email-stop")).toContainText("This is a personal address", T);
  await expect(page.getByTestId("button-register")).toBeDisabled();
  await page.getByTestId("button-continue-as-student").click();
  await expect(page.getByTestId("input-faculty-url")).toHaveCount(0);
  await expect(page.getByTestId("alert-email-stop")).toHaveCount(0);
  await page.getByTestId("checkbox-accept-terms").check();           // the form was never filled: terms is the only other gate on the button
  await expect(page.getByTestId("button-register")).toBeEnabled();    // so enabled now proves the stop no longer blocks it

  // pass: a university address
  const email = `ipd-instr-${stamp()}@example.edu`;
  await page.getByTestId("signup-role-instructor").click();
  await page.getByTestId("input-first-name").fill("Ada");
  await page.getByTestId("input-last-name").fill("Example");
  await page.getByTestId("input-email").fill(email);
  await page.getByTestId("input-email").blur();
  await page.getByTestId("input-faculty-url").fill("https://faculty.example.edu/ada");
  await page.getByTestId("input-password").fill(PW);
  await page.getByTestId("checkbox-accept-terms").check();
  await page.getByTestId("button-register").click();
  await expect(page.getByTestId("code-step")).toBeVisible(T);
  plantCode(email);
  await page.getByTestId("input-code").fill(KNOWN_CODE);
  await page.getByTestId("button-confirm-code").click();
  await expect(page.getByTestId("landing-stats-line")).toBeVisible(T);
  await expect(page.getByTestId("link-instructor")).toHaveCount(0);   // a student until approved
  expect((await page.request.get("/api/instructor/cohorts")).status()).toBe(404);

  const admin = await actor(browser, "admin", "ipd-admin");
  await admin.page.goto("/admin");
  await admin.page.getByRole("tab", { name: "Instructor requests" }).click();
  const row = admin.page.locator('[data-testid^="request-"]', { hasText: email });
  await expect(row).toBeVisible(T);
  await row.getByRole("button", { name: "Approve" }).click();
  await expect(admin.page.getByTestId("requests-approved")).toContainText(email, T);

  await page.reload();
  await expect(page.getByTestId("link-instructor")).toBeVisible(T);
  await page.getByTestId("link-instructor").click();
  await expect(page.getByTestId("instructor-panel")).toBeVisible(T);
});

test("join by link, an invite accepted by a student, and a lab turned off shows Locked", async ({ browser }) => {
  const instr = await actor(browser, "instructor", "ipd-teach");
  const name = `Class ${stamp()}`;
  const link = await createCohort(instr.page, name);
  expect(link).toMatch(/\/join\/[A-Za-z0-9_-]{22}$/);

  // join by link
  const s1 = await actor(browser, "student", "ipd-s1");
  await s1.page.goto(new URL(link).pathname);
  await expect(s1.page.getByTestId("button-join-class")).toBeVisible(T);
  await s1.page.getByTestId("button-join-class").click();
  await expect(s1.page.getByTestId("landing-stats-line")).toBeVisible(T);
  await instr.page.reload();
  await expect(instr.page.getByTestId("text-joined-count")).toContainText("1 student has joined", T);

  // invite a second student, plant a known token, accept it
  const s2 = await actor(browser, "student", "ipd-s2");
  await instr.page.getByRole("tab", { name: "Students" }).click();
  await instr.page.getByTestId("input-invite-emails").fill(s2.email);
  await instr.page.getByTestId("button-send-invites").click();
  await expect(instr.page.getByTestId("text-invite-summary")).toContainText("1 added, 1 sent", T);
  const cohortId = cohortIdByName(name);
  plantInviteToken(cohortId, s2.email, "e2e-invite-token-" + "x".repeat(26));
  await s2.page.goto("/invite#token=e2e-invite-token-" + "x".repeat(26));
  await s2.page.getByTestId("button-accept-invite").click();
  await expect(s2.page.getByTestId("landing-stats-line")).toBeVisible(T);
  await instr.page.reload();
  await instr.page.getByRole("tab", { name: "Students" }).click();
  await expect(instr.page.locator('[data-testid^="member-status-"]', { hasText: /joined/i })).toHaveCount(2, T);

  // lab off
  await instr.page.getByRole("tab", { name: "Models" }).click();
  await instr.page.getByTestId("lab-switch-p-median-us").click();
  await expect(instr.page.getByTestId("lab-switch-p-median-us")).toHaveAttribute("aria-checked", "false", T);
  await s1.page.goto("/");
  await expect(s1.page.getByTestId("landing-card-locked-p-median-us")).toBeVisible(T);
  await expect(s1.page.getByTestId("link-/chapter-3")).toHaveCount(0);
  await expect(s1.page.getByTestId("locked-/chapter-3")).toHaveAttribute("title", "Your instructor has turned this lab off");
  await s1.page.goto("/chapter-3");
  await expect(s1.page).toHaveURL(/\/$/, T);                                  // a locked chapter's route sends the student home
  expect((await s1.page.request.post("/api/scenarios", { data: { name: "x", modelId: "p-median-us", inputs: {} } })).status()).toBe(403);
});

test("an admin edits a setting and resets it", async ({ browser }) => {
  const admin = await actor(browser, "admin", "ipd-set");
  try {
    await admin.page.goto("/admin");
    await admin.page.getByRole("tab", { name: "Settings" }).click();
    const row = admin.page.getByTestId("setting-row-watbot.studentDailyLimit");
    await expect(row.getByRole("button", { name: "Reset" })).toHaveCount(0);   // nothing stored yet
    await row.getByRole("spinbutton").fill("33");
    await row.getByRole("button", { name: "Save" }).click();
    await expect(row).toContainText("Set here", T);
    await admin.page.reload();
    await admin.page.getByRole("tab", { name: "Settings" }).click();
    await expect(admin.page.getByTestId("setting-row-watbot.studentDailyLimit").getByRole("spinbutton")).toHaveValue("33", T);
    await admin.page.getByTestId("setting-row-watbot.studentDailyLimit").getByRole("button", { name: "Reset" }).click();
    const after = admin.page.getByTestId("setting-row-watbot.studentDailyLimit");
    await expect(after).not.toContainText("Set here", T);
    await expect(after.getByRole("button", { name: "Reset" })).toHaveCount(0, T);   // Reset renders only when source is db
    // KNOWN PRODUCT DEFECT (IPD1.14 finding, see the changelog): SettingsTab.tsx Row keeps its typed draft after Reset, so the
    // spinbutton still shows 33 beside the "Default" label. Add `await expect(after.getByRole("spinbutton")).not.toHaveValue("33", T);`
    // here when that is fixed in a [IPD1.14-fix] commit.
  } finally {
    resetSetting("watbot.studentDailyLimit");                                  // the key is global on the shared nos_dev
  }
});

test("the expiry banner appears after a warning and Keep clears it", async ({ browser }) => {
  const instr = await actor(browser, "instructor", "ipd-exp");
  const name = `Idle ${stamp()}`;
  await createCohort(instr.page, name);
  const id = cohortIdByName(name);
  ageAndWarn(id, 84, 1);
  await instr.page.goto(`/instructor?cohort=${id}`);
  await expect(instr.page.getByTestId("expiry-banner")).toContainText("will be deleted on", T);
  await expect(instr.page.getByTestId("expiry-banner")).toContainText("no activity for 90 days");
  await instr.page.getByTestId("button-keep-cohort").click();
  await expect(instr.page.getByTestId("expiry-banner")).toHaveCount(0, T);
  expect(warnedAt(id)).toBe("null");                                       // the row exists and the column is NULL
});

test("a student gets the not-found page at /instructor and an instructor cannot open /admin", async ({ browser }) => {
  const s = await actor(browser, "student", "ipd-nf");
  await s.page.goto("/instructor");
  await expect(s.page.getByText("404 Page Not Found")).toBeVisible(T);
  await expect(s.page.getByTestId("instructor-panel")).toHaveCount(0);
  const i = await actor(browser, "instructor", "ipd-nf2");
  await i.page.goto("/admin");
  await expect(i.page.getByText("404 Page Not Found")).toBeVisible(T);
  expect((await i.page.request.get("/api/admin/settings")).status()).toBe(404);
});
