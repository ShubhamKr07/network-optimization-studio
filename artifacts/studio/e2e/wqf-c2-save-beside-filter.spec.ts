/**
 * WQF-C2 / DU-6.2 (OQ7) — where the Workspace's toolbar actions sit. The Save button this spec used to place beside
 * Filter is gone (Workspace autosaves); what remains of that cluster is the Super Model's Import network + Export,
 * which stay beside Filter on its table tabs and in the toolbar row elsewhere. No other model renders either.
 * Layout lives in CSS, so this is a real-browser test (jsdom has no Tailwind). Target: E2E_BASE_URL (never without
 * it — e2e/CLAUDE.md).
 */
import fs from "node:fs";
import { test, expect, type Page, type Locator } from "./fixtures";
import { SOLVED_MODEL_INPUTS, SUPER_SAMPLE_PATH } from "./helpers/solvedModelInputs";
import { CHAPTERS } from "../src/lib/chapters";

const T = 10_000;
const chapterPath = (modelId: string) => CHAPTERS.find(c => c.modelId === modelId)!.path;
const box = async (l: Locator) => (await l.boundingBox())!;

async function register(page: Page): Promise<void> {
  const email = `e2e-wqfc2-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`;
  const resp = await page.request.post("/api/auth/register", { data: { email, password: "correcthorse1", acceptTerms: true } });
  expect(resp.status()).toBe(201);
  await page.goto("/");
  await expect(page.getByTestId("text-user-email")).toBeVisible({ timeout: T });
}

async function openTab(page: Page, modelId: string, tab: string): Promise<string> {
  // The Super Model starts empty (an empty network shows the readiness panel, not a table): seed the sample network.
  const inputs = modelId === "super-model"
    ? { ...SOLVED_MODEL_INPUTS[modelId], ...JSON.parse(fs.readFileSync(SUPER_SAMPLE_PATH, "utf8")) }
    : SOLVED_MODEL_INPUTS[modelId];
  const create = await page.request.post("/api/scenarios", { data: { name: `E2E WQF-C2 ${modelId}`, modelId, inputs } });
  expect(create.status(), await create.text()).toBe(201);
  const id = String((await create.json()).id);
  await page.goto(`${chapterPath(modelId)}?scenario=${id}`);
  await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
  await page.getByTestId(`sidebar-input-${tab}`).click({ timeout: T });
  return id;
}

test("OQ7: on the Super Model Customers table, Import network + Export sit in the toolbar's right-hand group above the table", async ({ page }) => {
  await register(page);
  const id = await openTab(page, "super-model", "customers");
  try {
    const tab = page.getByTestId("super-tab-customers");
    const filter = tab.getByTestId("button-filter-menu-trigger");
    const slot = tab.getByTestId("data-table-action-slot");
    const actions = slot.getByTestId("super-toolbar-actions");
    await expect(filter).toBeVisible({ timeout: 15_000 });
    await expect(actions).toBeVisible({ timeout: T });
    await expect(actions.getByTestId("super-toolbar-import")).toBeVisible();
    await expect(actions.getByTestId("super-toolbar-export")).toBeVisible();
    await expect(page.getByTestId("button-save")).toHaveCount(0);
    await expect(page.getByTestId("workspace-toolbar-row")).toHaveCount(0);
    // Super has the most toolbar controls, so at 1280 px the right-hand group may wrap under Filter's line: assert
    // what is stable instead of "same line" — the actions sit above the table, at the toolbar's right edge.
    const a = await box(actions);
    const head = await box(tab.locator("thead"));
    expect(a.y + a.height, "the actions sit above the table").toBeLessThanOrEqual(head.y);
    const rightGroup = await slot.evaluate(el => el.parentElement!.className);
    expect(rightGroup, "the actions live in the right-aligned group").toContain("ml-auto");
  } finally {
    await page.request.delete(`/api/scenarios/${id}`).catch(() => {});
  }
});

test("OQ7: on the Super Model Optimization Parameters (no table), Import network + Export sit in the toolbar row instead", async ({ page }) => {
  await register(page);
  const id = await openTab(page, "super-model", "optimization-parameters");
  try {
    const row = page.getByTestId("workspace-toolbar-row");
    await expect(row).toBeVisible({ timeout: 15_000 });
    await expect(row.getByTestId("super-toolbar-actions")).toBeVisible();
    await expect(page.getByTestId("data-table-action-slot")).toHaveCount(0);
    await expect(page.getByTestId("button-save")).toHaveCount(0);
  } finally {
    await page.request.delete(`/api/scenarios/${id}`).catch(() => {});
  }
});

test("DU-6.2: on Chapter 5 Customers (313 rows) there is no Save, no action slot and no toolbar row", async ({ page }) => {
  await register(page);
  const id = await openTab(page, "delivery-teaching-us", "customers");
  try {
    await expect(page.getByTestId("customers-tab-toolbar").getByTestId("button-filter-menu-trigger")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("button-save")).toHaveCount(0);
    await expect(page.getByTestId("data-table-action-slot")).toHaveCount(0);
    await expect(page.getByTestId("workspace-toolbar-row")).toHaveCount(0);
  } finally {
    await page.request.delete(`/api/scenarios/${id}`).catch(() => {});
  }
});
