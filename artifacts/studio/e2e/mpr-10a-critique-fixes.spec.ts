/**
 * MPR-10a — real-browser coverage for the re-critique fixes whose behaviour lives in CSS, focus or layout
 * (jsdom has no stylesheet and no layout): O14 sidebar default by width + 44px targets, F22 roving focus,
 * F1 input/header alignment, F2 Escape closes WatBot, F29 landmarks.
 */
import { test, expect, type Page } from "./fixtures";
import { registerAccount } from "./helpers/registerAccount";

const T = 10_000;

async function registerFreshAccount(page: Page, tag: string): Promise<void> {
  const email = `e2e-${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`;
  const resp = await registerAccount(page.request, { data: { email, password: "correcthorse1", acceptTerms: true } });
  expect(resp.status()).toBe(201);
}

async function createScenario(page: Page, name: string): Promise<number> {
  const resp = await page.request.post("/api/scenarios", {
    data: {
      name, modelId: "p-median-us",
      inputs: { p: 3, distanceBands: [200, 400, 800, 1600], capacityMode: "none", uniformCapacity: null, warehouseOverrides: [], customerOverrides: [], gap: 0, timeLimitSec: 120 },
    },
  });
  expect(resp.status()).toBe(201);
  return (await resp.json()).id as number;
}

const navBox = (page: Page) => page.getByTestId("sidebar-tree").evaluate(el => el.getBoundingClientRect().width);

test.describe("MPR-10a sidebar by width (O14)", () => {
  for (const [width, collapsed] of [[1180, "false"], [1024, "false"], [900, "true"], [768, "true"]] as const) {
    test(`at ${width}px the sidebar is ${collapsed === "true" ? "the icon rail" : "labeled and open"}, with 44px targets`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width, height: 1000 });
      await registerFreshAccount(page, "o14");
      const id = await createScenario(page, `E2E O14 ${Date.now()}`);
      await page.goto(`/chapter-3?scenario=${id}`);
      const nav = page.getByTestId("sidebar-tree");
      await expect(nav).toHaveAttribute("data-collapsed", collapsed, { timeout: T });
      if (collapsed === "false") {
        expect(await navBox(page)).toBeGreaterThanOrEqual(220);
        await expect(page.getByTestId("button-create-scenario")).toHaveText(/New scenario/);
      } else {
        expect(await navBox(page)).toBeLessThanOrEqual(48);
        // exactly one expand control
        await expect(nav.getByRole("button", { name: /expand sidebar/i })).toHaveCount(1);
      }
      for (const tid of ["button-toggle-sidebar", "button-create-scenario", "sidebar-input-customers"]) {
        const b = (await page.getByTestId(tid).boundingBox())!;
        expect(b.height, `${tid} height`).toBeGreaterThanOrEqual(43.5);
        expect(b.width, `${tid} width`).toBeGreaterThanOrEqual(43.5);
      }
    });
  }
});

test("MPR-10a: the sidebar is one tab stop and arrows walk its entries; <main> and one <h1> exist (F22, F29)", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await registerFreshAccount(page, "f22");
  const id = await createScenario(page, `E2E F22 ${Date.now()}`);
  await page.goto(`/chapter-3?scenario=${id}`);
  await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
  await expect(page.getByRole("main")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);

  // Tab from the top until focus leaves the sidebar: skip link, header controls, then the sidebar's stops.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  let inSidebar = 0;
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press("Tab");
    if (await page.evaluate(() => !!document.activeElement?.closest('[data-testid="sidebar-tree"]'))) inSidebar++;
    else if (inSidebar > 0) break;
  }
  expect(inSidebar, "tab stops inside the sidebar").toBeLessThanOrEqual(3);

  // Arrow keys move through scenarios then Inputs.
  await page.getByTestId(`sidebar-scenario-${id}`).focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator('[data-testid^="sidebar-input-"]').first()).toBeFocused();
});

test("MPR-10a: Customers 'Demand' header sits over its input column (F1)", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await registerFreshAccount(page, "f1");
  const id = await createScenario(page, `E2E F1 ${Date.now()}`);
  await page.goto(`/chapter-3?scenario=${id}`);
  await page.getByTestId("sidebar-input-customers").click({ timeout: T });
  const input = page.locator('[data-testid^="input-customer-demand-"]').first();
  await expect(input).toBeVisible({ timeout: T });
  const th = page.getByRole("columnheader", { name: /Demand/ }).first();
  const hb = (await th.locator("button, :scope").first().boundingBox())!;
  const thBox = (await th.boundingBox())!;
  const ib = (await input.boundingBox())!;
  // The input's right edge lines up with the right-aligned header text (cell padding only), not ~235px away.
  expect(Math.abs((thBox.x + thBox.width) - (ib.x + ib.width)), "header vs input right edge").toBeLessThanOrEqual(16);
  expect(hb.x + hb.width).toBeGreaterThan(ib.x);
});

test("MPR-10a: Escape closes WatBot and returns focus to its opener (F2)", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await registerFreshAccount(page, "f2");
  await page.route("**/api/watbot/status", r => r.fulfill({ json: { available: true, studentRemaining: 50, studentResetAt: null, projectCapReached: false } }));
  await page.route("**/api/watbot/conversations**", r => r.fulfill({ json: [] }));
  const id = await createScenario(page, `E2E F2 ${Date.now()}`);
  await page.goto(`/chapter-3?scenario=${id}`);
  await page.getByTestId("button-watbot").click({ timeout: T });
  const panel = page.getByTestId("watbot-panel");
  await expect(panel).toBeVisible({ timeout: T });
  await expect(panel.getByRole("textbox", { name: "Ask WatBot" })).toBeFocused({ timeout: T });
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0, { timeout: T });
  await expect(page.getByTestId("button-watbot")).toBeFocused();
});
