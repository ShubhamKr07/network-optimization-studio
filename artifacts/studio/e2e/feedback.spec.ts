/**
 * COSM-4 — the homepage feedback widget, end to end in a real browser.
 *
 * The POST is INTERCEPTED on purpose. The global teardown purges test users
 * and the data they own by FK, but a feedback row deliberately has no user
 * FK — it is anonymous at rest — so a real submission here would survive
 * teardown and accumulate one undeletable row per run. Intercepting keeps the
 * assertion honest (the request shape is still verified) with no durable
 * write.
 *
 * Target: E2E_BASE_URL env var. Requires a local dev proxy (vite's
 * API_PROXY_TARGET) so the browser sees one origin — see CLAUDE.md and
 * vite.config.ts.
 */
import { test, expect, type Page } from "./fixtures";
import { registerAccount } from "./helpers/registerAccount";

const TIMEOUT = 10_000;

// Same shape as bundle6-ui-tweaks.spec.ts — each spec owns this helper; there
// is no shared e2e/helpers/auth module.
async function registerFreshAccount(page: Page, tag: string): Promise<string> {
  const email = `e2e-${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`;
  const resp = await registerAccount(page.request, {
    data: { email, password: "correcthorse1", acceptTerms: true },
  });
  expect(resp.status()).toBe(201);
  return email;
}

test("homepage feedback widget submits and thanks the user", async ({ page }) => {
  await registerFreshAccount(page, "feedback");

  let posted: unknown = null;
  await page.route("**/api/feedback", async route => {
    posted = route.request().postDataJSON();
    await route.fulfill({ status: 204, body: "" });
  });

  await page.goto("/");
  // SCU-1.7 (spec B1.6) — the launcher sits bottom-right: its right edge
  // within 32 px of the viewport's right edge, and its bottom above the
  // DeveloperCredit block (the footer's "Developed by Shubham" line).
  const launcher = page.getByTestId("feedback-button");
  await expect(launcher).toBeVisible({ timeout: TIMEOUT });
  // DU-2.8 — the hero footer now scrolls with the content; bring it on screen
  // before measuring viewport-relative boxes.
  await page.getByTestId("homepage-credit-footer").scrollIntoViewIfNeeded({ timeout: TIMEOUT });
  const viewport = page.viewportSize();
  const launcherBox = await launcher.boundingBox();
  const creditBox = await page.getByTestId("homepage-credit-footer").getByText("Developed by Shubham").boundingBox();
  expect(viewport).not.toBeNull();
  expect(launcherBox).not.toBeNull();
  expect(creditBox).not.toBeNull();
  expect(viewport!.width - (launcherBox!.x + launcherBox!.width)).toBeLessThanOrEqual(32);
  expect(launcherBox!.y + launcherBox!.height).toBeLessThanOrEqual(creditBox!.y);
  // Every interaction carries an explicit timeout — an unbounded .click() on a
  // never-actionable target inherits the whole remaining test budget and
  // surfaces the failure at an unrelated later line.
  await page.getByTestId("feedback-button").click({ timeout: TIMEOUT });
  await page.getByTestId("feedback-input").fill("e2e feedback");
  await page.getByTestId("feedback-send").click({ timeout: TIMEOUT });

  await expect(page.getByTestId("feedback-thanks")).toBeVisible({ timeout: TIMEOUT });
  expect(posted).toEqual({ body: "e2e feedback" });
});
