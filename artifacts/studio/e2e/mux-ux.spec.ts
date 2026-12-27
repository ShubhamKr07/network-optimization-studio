/**
 * MUX-2…MUX-12 — real-browser coverage for the map-and-tables UX bundle (each task appends its own
 * `test.describe`). Results are SEEDED (helpers/seedSolvedResult.ts); the solver never runs here.
 * Target: E2E_BASE_URL (never without it — e2e/CLAUDE.md).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect, type Page } from "./fixtures";
import { seedSolvedResult } from "./helpers/seedSolvedResult";
import { SOLVED_MODEL_INPUTS } from "./helpers/solvedModelInputs";

const T = 15_000;
const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(fs.readFileSync(path.join(here, "fixtures/solved", "p-median-us.json"), "utf8"));

async function register(page: Page, tag: string): Promise<void> {
  const email = `e2e-${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`;
  const reg = await page.request.post("/api/auth/register", { data: { email, password: "correcthorse1", acceptTerms: true } });
  expect(reg.status()).toBe(201);
}

async function createScenario(page: Page, name: string): Promise<string> {
  const res = await page.request.post("/api/scenarios", { data: { name, modelId: "p-median-us", inputs: SOLVED_MODEL_INPUTS["p-median-us"] } });
  expect(res.status(), await res.text()).toBe(201);
  return String((await res.json()).id);
}

test.describe("MUX-2 Compare scenarios", () => {
  test("the entry is muted and keyboard-reachable with one solved scenario, unlocked with two, and has no search box", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await register(page, "mux2");
    const a = await createScenario(page, "E2E mux2 A");
    const b = await createScenario(page, "E2E mux2 B");
    await seedSolvedResult(page, a, fixture, { inList: true });
    await page.goto(`/chapter-3?scenario=${a}`);
    await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });

    // One solved scenario: present, described by the reason, NOT aria-disabled, reachable by Tab/arrows.
    const entry = page.getByTestId("sidebar-output-compare");
    await expect(entry).toHaveAttribute("title", /Compare needs two scenarios/, { timeout: T });
    await expect(entry).not.toHaveAttribute("aria-disabled", /.*/);
    await entry.focus();
    await expect(entry).toBeFocused();
    await page.keyboard.press("Enter");
    const notice = page.getByTestId("compare-locked-notice");
    await expect(notice).toBeVisible({ timeout: T });
    await expect(notice).toBeFocused();

    // Two solved scenarios: the reason is gone and the table renders without a search box.
    await seedSolvedResult(page, b, fixture, { inList: true });
    await page.reload();
    await expect(entry).not.toHaveAttribute("title", /Compare needs two/, { timeout: T });
    await entry.click();
    await page.getByTestId(`compare-toggle-${b}`).locator("input").check({ timeout: T });
    await expect(page.getByTestId("cost-summary-compare-table")).toBeVisible({ timeout: T });
    await expect(page.getByRole("searchbox")).toHaveCount(0);
  });
});
