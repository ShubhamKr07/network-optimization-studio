/**
 * WQF-C2 / DU-6.2 (OQ7) — where the Workspace's toolbar actions sit. The Save button this spec used to place beside
 * Filter is gone (Workspace autosaves); what remains of that cluster is the Super Model's whole-network actions, which
 * since MPR-10b (F10) live in ONE "Data" menu: in the table toolbar (with that table's own Upload/Download) on its
 * table tabs and in the toolbar row elsewhere. No other model renders it.
 * Layout lives in CSS, so this is a real-browser test (jsdom has no Tailwind). Target: E2E_BASE_URL (never without
 * it — e2e/CLAUDE.md).
 */
import fs from "node:fs";
import { test, expect, type Page, type Locator } from "./fixtures";
import { registerAccount } from "./helpers/registerAccount";
import { SOLVED_MODEL_INPUTS, SUPER_SAMPLE_PATH } from "./helpers/solvedModelInputs";
import { CHAPTERS } from "../src/lib/chapters";

const T = 10_000;
const chapterPath = (modelId: string) => CHAPTERS.find(c => c.modelId === modelId)!.path;
const box = async (l: Locator) => (await l.boundingBox())!;

async function register(page: Page): Promise<void> {
  const email = `e2e-wqfc2-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`;
  const resp = await registerAccount(page.request, { data: { email, password: "correcthorse1", acceptTerms: true } });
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

test("MPR-10b F10: on the Super Model Customers table the one Data menu sits in the toolbar's right-hand group, before the primary Add", async ({ page }) => {
  await register(page);
  const id = await openTab(page, "super-model", "customers");
  try {
    const tab = page.getByTestId("super-tab-customers");
    await expect(tab.getByTestId("button-filter-menu-trigger")).toBeVisible({ timeout: 15_000 });
    const data = tab.getByTestId("super-data-menu");
    await expect(data).toBeVisible({ timeout: T });
    // the old loose buttons are gone
    for (const gone of ["super-customers-upload", "super-customers-download", "super-toolbar-export"]) await expect(page.getByTestId(gone)).toHaveCount(0);
    await expect(page.getByTestId("button-save")).toHaveCount(0);
    await expect(page.getByTestId("workspace-toolbar-row")).toHaveCount(0);
    await expect(page.getByTestId("data-table-action-slot")).toHaveCount(0);
    const d = await box(data);
    const add = await box(tab.getByTestId("super-customers-add"));
    const head = await box(tab.locator("thead"));
    expect(d.y + d.height, "the menu sits above the table").toBeLessThanOrEqual(head.y);
    expect(d.x, "Data comes before the primary Add").toBeLessThan(add.x);
    const rightGroup = await data.evaluate(el => el.closest(".ml-auto")?.className ?? "");
    expect(rightGroup, "the menu lives in the right-aligned group").toContain("ml-auto");
    // one menu carries this table's files AND the whole network
    await data.click();
    for (const tid of ["super-customers-upload-csv", "super-customers-download-xlsx", "super-toolbar-import", "super-toolbar-export-json"]) {
      await expect(page.getByTestId(tid)).toBeVisible();
    }
  } finally {
    await page.request.delete(`/api/scenarios/${id}`).catch(() => {});
  }
});

test("MPR-10b F10: the Data menu holds its place across tabs (same right edge on Customers and Plants)", async ({ page }) => {
  await register(page);
  const id = await openTab(page, "super-model", "customers");
  try {
    const x1 = (await box(page.getByTestId("super-tab-customers").getByTestId("super-data-menu"))).x;
    await page.getByTestId("sidebar-input-plants").click({ timeout: T });
    const x2 = (await box(page.getByTestId("super-tab-plants").getByTestId("super-data-menu"))).x;
    // the Add label differs per table, so only the right-group alignment (not an exact x) is stable: within one Add-button width.
    expect(Math.abs(x1 - x2)).toBeLessThan(80);
  } finally {
    await page.request.delete(`/api/scenarios/${id}`).catch(() => {});
  }
});

test("OQ7 / MPR-10b: on the Super Model Optimization Parameters (no table), the Data menu sits in the toolbar row instead", async ({ page }) => {
  await register(page);
  const id = await openTab(page, "super-model", "optimization-parameters");
  try {
    const row = page.getByTestId("workspace-toolbar-row");
    await expect(row).toBeVisible({ timeout: 15_000 });
    await expect(row.getByTestId("super-data-menu")).toBeVisible();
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
