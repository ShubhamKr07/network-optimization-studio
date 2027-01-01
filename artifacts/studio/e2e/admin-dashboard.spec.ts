/**
 * ADM-T6 — admin dashboard in a real browser. Target: E2E_BASE_URL (local
 * two-server recipe, e2e/CLAUDE.md); needs DATABASE_URL for role + fixtures.
 * Seeds one flagged exchange per fresh user, dated now() (inside the default
 * 30-day Chicago-time preset), and removes users + fixtures in afterAll.
 */
import type { Browser } from "@playwright/test";
import { test, expect, type Page } from "./fixtures";
import { registerAccount } from "./helpers/registerAccount";
import { clearAdminFixture, deleteUser, seedAdminFixture, setRole } from "./helpers/adminDb";

const T = 15_000;
const PASSWORD = "correcthorse1";
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const adminEmail = `e2e-adm-admin-${RUN}@test.com`;
const studentEmail = `e2e-adm-student-${RUN}@test.com`;
const TAG_MAIN = `ADMT6-${RUN}-main`; // p-median-us
const TAG_DEL = `ADMT6-${RUN}-del`; // delivery-teaching-us: no other data in the dev DB
const DEL_MODEL = "delivery-teaching-us";
const DEL_NAME = "Delivery Company Teaching Example";

test.skip(!process.env.DATABASE_URL, "needs DATABASE_URL (local e2e gate only)");
test.use({ storageState: undefined });

async function register(page: Page, email: string) {
  const res = await registerAccount(page.request, { data: { email, password: PASSWORD, acceptTerms: true } });
  expect(res.status()).toBe(201);
}
async function login(page: Page, email: string) {
  const res = await page.request.post("/api/auth/login", { data: { email, password: PASSWORD, acceptTerms: true } });
  expect(res.status()).toBeLessThan(300);
}
const chicagoDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());
const shiftDay = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
// Admin-visible baseline for one chapter over the default 30-day Chicago preset, read BEFORE seeding.
let baseline = { answered: 0, students: 0, flagged: 0 };
const tile = (page: Page, label: string) => page.getByText(label, { exact: true }).locator("xpath=following-sibling::div[1]");

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await register(page, adminEmail);
  await register(page, studentEmail);
  setRole(adminEmail, "admin");
  await login(page, adminEmail);
  const q = `from=${shiftDay(chicagoDay(), -29)}&to=${chicagoDay()}&modelId=${DEL_MODEL}`;
  const m = await page.request.get(`/api/admin/watbot/metrics?${q}`);
  const f = await page.request.get(`/api/admin/watbot/flagged?${q}`);
  expect(m.status()).toBe(200);
  expect(f.status()).toBe(200);
  const md = await m.json();
  baseline = { answered: md.period.answered, students: md.period.activeStudents, flagged: (await f.json()).items.length };
  await page.close();
  seedAdminFixture(studentEmail, TAG_MAIN, "p-median-us");
  seedAdminFixture(studentEmail, TAG_DEL, DEL_MODEL);
});

test.afterAll(() => {
  clearAdminFixture(TAG_MAIN);
  clearAdminFixture(TAG_DEL);
  deleteUser(adminEmail);
  deleteUser(studentEmail);
});

test("an admin sees the dashboard and the seeded flagged question expands to its answer", async ({ page }) => {
  await login(page, adminEmail);
  await page.goto("/admin");
  await expect(page.getByTestId("admin-dashboard")).toBeVisible({ timeout: T });
  await expect(page.getByText("Questions answered", { exact: true })).toBeVisible({ timeout: T });
  for (const name of ["Usage", "Quality", "Cost", "Reliability"]) await expect(page.getByRole("tab", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "What students said" })).toBeVisible();
  const item = page.locator("details").filter({ hasText: `${TAG_MAIN} why is the far warehouse open?` });
  await expect(item).toHaveCount(1, { timeout: T });
  await expect(item.getByText("WatBot answered")).toBeHidden(); // collapsed
  await item.locator("summary").click({ timeout: T });
  await expect(item.getByText("WatBot answered")).toBeVisible();
  await expect(item.getByText("Capacity limits can fill the nearest site.").last()).toBeVisible();
  await expect(item.getByText("Ch 3 · p.71")).toBeVisible();
});

test("a student at /admin gets not-found and no Admin link in the header", async ({ page }) => {
  await login(page, studentEmail);
  await page.goto("/admin");
  await expect(page.getByText("404 Page Not Found")).toBeVisible({ timeout: T });
  await expect(page.getByTestId("admin-dashboard")).toHaveCount(0);
  await expect(page.getByTestId("text-user-email")).toBeVisible({ timeout: T }); // non-vacuity: signed in
  await expect(page.getByTestId("link-admin")).toHaveCount(0);
  await expect(page.getByTestId("link-back-to-labs")).toHaveCount(0);
});

test("QFB-2: /admin header swaps Admin for Back to Labs, keeps its base height, and the title is 20% larger", async ({ page }) => {
  await login(page, adminEmail);
  await page.goto("/admin");
  const back = page.getByTestId("link-back-to-labs");
  await expect(back).toHaveAttribute("href", "/", { timeout: T });
  await expect(page.getByTestId("link-admin")).toHaveCount(0);
  await expect(back).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(page.getByTestId("button-logout")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  const title = page.locator("header .scnd-display").first();
  await expect(title).toHaveCSS("font-size", "16.8px");
  // base (aee1dc02) measured 62.5px at 1440 and 390. MUX-15 (N11, owner decision: 12 px text floor) raised .scnd-kicker
  // from 11 px to 12 px, which adds 1.5 px to this header; the intended ceiling is now 64 px. Anything above that is a real growth.
  const h = (await page.locator("header").first().boundingBox())!.height;
  expect(h).toBeLessThanOrEqual(64);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => (await page.locator("header").first().boundingBox())!.height).toBeLessThanOrEqual(64);
});

test("choosing the seeded chapter re-scopes the tiles and the voice column together", async ({ page }) => {
  await login(page, adminEmail);
  await page.goto("/admin");
  await expect(page.getByTestId("admin-dashboard")).toBeVisible({ timeout: T });
  const flaggedTab = page.getByRole("tab", { name: /^Flagged answers/ });
  await expect(page.getByText("Questions answered", { exact: true })).toBeVisible({ timeout: T });
  const heat = page.getByRole("group", { name: /Questions by chapter and message type/ }).locator("xpath=ancestor::section[1]");
  await expect(heat).toContainText(DEL_NAME, { timeout: T });
  const heatBefore = await heat.innerText();
  expect(heatBefore).toContain("P-Median"); // all-chapter view shows the other seeded chapter too
  await expect.poll(async () => Number((await flaggedTab.innerText()).replace(/\D/g, "")), { timeout: T }).toBeGreaterThanOrEqual(baseline.flagged + 2); // both seeds in scope

  await page.getByRole("region", { name: "Filters" }).locator("select").selectOption({ label: DEL_NAME });
  await expect(flaggedTab).toHaveText(new RegExp(`Flagged answers\\s*${baseline.flagged + 1}$`), { timeout: T });
  await expect(tile(page, "Questions answered")).toHaveText(String(baseline.answered + 1), { timeout: T });
  await expect(tile(page, "Active students")).toHaveText(String(baseline.students + 1));
  await expect(heat).not.toContainText("P-Median", { timeout: T }); // a chart card's content changed with the scope
  expect(await heat.innerText()).not.toBe(heatBefore);
  await expect(page.locator("details").filter({ hasText: `${TAG_DEL} why` })).toHaveCount(1);
  await expect(page.locator("details").filter({ hasText: `${TAG_MAIN} why` })).toHaveCount(0);
  await expect(page.locator("#voice")).toContainText(DEL_NAME);
});

async function openDark390(browser: Browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: "dark" });
  const page = await ctx.newPage();
  await login(page, adminEmail);
  await page.addInitScript(() => localStorage.setItem("nos:theme-pref", "dark"));
  await page.goto("/admin");
  await expect(page.getByTestId("admin-dashboard")).toBeVisible({ timeout: T });
  await expect(page.locator("html")).toHaveClass(/dark/); // non-vacuity: really dark
  return { ctx, page };
}

test("dark mode at 390x844 shows the jump link", async ({ browser }) => {
  const { ctx, page } = await openDark390(browser);
  try {
    await expect(page.getByRole("link", { name: /Read what students said/ })).toBeVisible({ timeout: T });
    await expect(page.getByRole("tab", { name: "Usage", exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

// AppShell scrolls inside <main class="absolute inset-0 overflow-y-auto">, so the document itself can never
// exceed the viewport; measure the dashboard root and the scroll container instead.
// Measured 398 before ADM-T5b (the heatmap); T5b scrolls the grid inside its card.
test("dark mode at 390x844 does not overflow horizontally", async ({ browser }) => {
  const { ctx, page } = await openDark390(browser);
  try {
    await expect(page.getByRole("link", { name: /Read what students said/ })).toBeVisible({ timeout: T }); // data rendered
    const w = await page.getByTestId("admin-dashboard").evaluate((el) => ({
      root: el.scrollWidth,
      main: (el.closest("main") ?? el).scrollWidth,
      mainClient: (el.closest("main") ?? el).clientWidth,
    }));
    expect(w.root).toBeLessThanOrEqual(390);
    expect(w.main).toBeLessThanOrEqual(w.mainClient);
  } finally {
    await ctx.close();
  }
});

test("the admin feedback API answers 404 to a student session", async ({ page }) => {
  await login(page, studentEmail);
  const day = chicagoDay(); // the API's "not in the future" rule is Chicago time
  const res = await page.request.get(`/api/admin/feedback?from=${day}&to=${day}`);
  expect(res.status()).toBe(404);
  // non-vacuity: the same call as the admin is not a 404
  await login(page, adminEmail);
  const ok = await page.request.get(`/api/admin/feedback?from=${day}&to=${day}`);
  expect(ok.status()).toBe(200);
});
