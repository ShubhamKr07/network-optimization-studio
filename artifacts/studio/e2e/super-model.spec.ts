/**
 * Browser E2E — Super Model (SM-10).
 *
 * Test A: home -> Super Model card -> create a scenario through the UI -> empty
 *   state (sample download link) -> import the shipped sample through the real
 *   import dialog (Replace) -> 100 customer rows -> readiness "ready".
 * Test B: solve the imported sample with real CBC (accepted by plan constraint
 *   C4: the only real-browser proof of the solver path). The sample has p=2 and
 *   FORCES wh-11 + wh-14 open (both status "forced_open"), so the open-set
 *   assertion proves forced-status plumbing + rendering ("Phoenix, AZ" /
 *   "Nassau-Suffolk, NY", from wh-14's city field), NOT optimality. The objective 254,060,828 (Chapter 9 ground
 *   truth) is the optimality proof.
 * Test C: delete a product -> confirmation states the referencing-row count ->
 *   confirm -> save -> reload -> the deletion (and its cascade) persisted.
 *
 * Tests D-F (SM2-11): CSV set / XLSX workbook import -> Input Map pins -> edit on the
 *   map -> Save -> persisted; CSV error mapping. Test G: the Road method's privacy
 *   notice and the shared-cache fetch (no real ORS fetch - the 503 road_distances_unavailable path only).
 *
 * Target: E2E_BASE_URL (NEVER run without it — see e2e/CLAUDE.md).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import { test, expect, type Page } from "./fixtures";
import { registerAccount } from "./helpers/registerAccount";
import { readSolvedAt } from "./helpers/solvedAt";
import { waitForAutosave } from "./helpers/autosave";

test.use({ actionTimeout: 15_000 });

const HEADER_TIMEOUT = 10_000;
const SOLVE_TIMEOUT = 90_000;
const SAMPLE_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public/samples/super-model-sample.json");
const sample = JSON.parse(fs.readFileSync(SAMPLE_PATH, "utf8"));

async function registerAndGoHome(page: Page): Promise<void> {
  const email = `e2e-super-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`;
  const resp = await registerAccount(page.request, {
    data: { email, password: "correcthorse1", acceptTerms: true },
  });
  expect(resp.status()).toBe(201);
  await page.goto("/");
  await expect(page.getByTestId("text-user-email")).toBeVisible({ timeout: 8_000 });
}

/** Creates an EMPTY super-model scenario through the real "+ create" dialog. */
async function createScenarioViaUi(page: Page): Promise<string> {
  await page.getByTestId("button-create-scenario").click({ timeout: HEADER_TIMEOUT });
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible({ timeout: HEADER_TIMEOUT });
  await dialog.getByRole("button", { name: /create/i }).click();
  // SM-13: a new super-model scenario opens on the Products tab, so the empty state shows immediately.
  await expect(page.getByTestId("super-empty-state")).toBeVisible({ timeout: HEADER_TIMEOUT });
  const id = new URL(page.url()).searchParams.get("scenario");
  expect(id, "created scenario id must be in the URL").toBeTruthy();
  return id as string;
}

/** Imports the shipped sample through the real dialog (Replace). */
async function importSampleViaUi(page: Page): Promise<void> {
  await page.getByTestId("super-open-import").click({ timeout: HEADER_TIMEOUT });
  await page.getByTestId("super-import-mode-replace").click({ timeout: HEADER_TIMEOUT });
  await page.setInputFiles("[data-testid=super-import-file]", SAMPLE_PATH);
  await expect(page.getByTestId("super-import-confirm")).toBeEnabled({ timeout: HEADER_TIMEOUT });
  await page.getByTestId("super-import-confirm").click({ timeout: HEADER_TIMEOUT });
  // Empty scenario: Replace needs no overwrite confirmation, and the empty state goes away.
  await expect(page.getByTestId("super-empty-state")).toHaveCount(0, { timeout: HEADER_TIMEOUT });
  // SM2-1 (§6.1): a successful import switches to the Input Map.
  await expect(page.getByTestId("super-map-toolbar")).toBeVisible({ timeout: HEADER_TIMEOUT });
}

const MIME_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Opens the import dialog (Replace) and feeds it the given in-memory files, then confirms. */
async function importBuffersViaUi(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]): Promise<void> {
  await page.getByTestId("super-open-import").click({ timeout: HEADER_TIMEOUT });
  await page.getByTestId("super-import-mode-replace").click({ timeout: HEADER_TIMEOUT });
  await page.setInputFiles("[data-testid=super-import-file]", files);
  await expect(page.getByTestId("super-import-confirm")).toBeEnabled({ timeout: HEADER_TIMEOUT });
  await page.getByTestId("super-import-confirm").click({ timeout: HEADER_TIMEOUT });
  await expect(page.getByTestId("super-map-toolbar")).toBeVisible({ timeout: HEADER_TIMEOUT });
}

/** Clicks a download button and returns the downloaded bytes. */
async function downloadBytes(page: Page, testId: string): Promise<Buffer> {
  const wait = page.waitForEvent("download", { timeout: HEADER_TIMEOUT });
  await page.getByTestId(testId).click({ timeout: HEADER_TIMEOUT });
  const dl = await wait;
  return fs.readFileSync(await dl.path());
}

async function expectPins(page: Page): Promise<void> {
  const map = page.getByTestId("input-map-tab");
  await expect(map.locator(".leaflet-marker-icon.pl-marker")).toHaveCount(sample.plants.length, { timeout: HEADER_TIMEOUT });
  await expect(map.locator(".leaflet-marker-icon.wh-marker")).toHaveCount(sample.warehouses.length, { timeout: HEADER_TIMEOUT });
  await expect(map.locator(".leaflet-marker-icon.cs-marker")).toHaveCount(sample.customers.length, { timeout: HEADER_TIMEOUT });
}

/**
 * Resolves once the Input Map is at rest: no Leaflet zoom animation in flight and the marker pane's rect identical
 * across two consecutive animation frames. A right-click that lands mid-animation hits a stale position, or is closed
 * by the map's own zoomstart/movestart handler (SuperInputMap closes the action menu on any move/zoom start).
 */
async function waitForMapSettled(page: Page): Promise<void> {
  await page.waitForFunction(() => new Promise<boolean>(resolve => {
    const root = document.querySelector('[data-testid="input-map-tab"]');
    const pane = root?.querySelector(".leaflet-marker-pane");
    if (!root || !pane) return resolve(false);
    const key = () => `${pane.getBoundingClientRect().x},${pane.getBoundingClientRect().y}`;
    let prev = key(), stable = 0, frames = 0;
    const tick = () => {
      const cur = key();
      stable = cur === prev && !root.querySelector(".leaflet-zoom-anim") ? stable + 1 : 0;
      prev = cur;
      if (stable >= 2) return resolve(true);
      if (++frames > 600) return resolve(false);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }), null, { timeout: HEADER_TIMEOUT });
}

/**
 * Right-clicks a pin the way a user must: a real pointer right-click on a pin that is
 * actually on top at its centre. Warehouses/plants carry zIndexOffset 1000, so a customer
 * coincident with a warehouse is only reachable after zooming; this picks the first pin of
 * the kind that is already topmost, and zooms in over the first one if none is.
 * Returns the index (within the selector's matches) of the pin it clicked.
 */
async function rightClickPin(page: Page, selector: string): Promise<number> {
  const pins = page.locator(`[data-testid="input-map-tab"] .leaflet-marker-icon${selector}`);
  const topmost = () => pins.evaluateAll(els => els.findIndex(el => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !!hit && el.contains(hit);
  }));
  // The import's "Network imported" toast (bottom-right) can sit over the pin or the action menu this opens and
  // intercept the click (found in the failure screenshots: it covered the menu's Copy button / a customer pin). Radix
  // pauses a toast's 5s timer while the pointer is over its viewport or the window is blurred, so it can stay up
  // indefinitely: dismiss it through its own close button, then assert it is gone, instead of racing its timer.
  await page.locator("[toast-close]").first().click({ timeout: 2_000 }).catch(() => { /* already auto-dismissed */ });
  await expect(page.getByText("Network imported")).toHaveCount(0, { timeout: HEADER_TIMEOUT });
  await waitForMapSettled(page);
  let idx = await topmost();
  if (idx < 0) {
    const box = (await pins.first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -400); await page.waitForTimeout(150); }
    await waitForMapSettled(page);
    idx = Math.max(await topmost(), 0);
  }
  await pins.nth(idx).click({ button: "right", timeout: HEADER_TIMEOUT });
  return idx;
}

async function serverInputs(page: Page, id: string): Promise<any> {
  return (await (await page.request.get(`/api/scenarios/${id}`)).json()).inputs;
}

const TABLES = ["products", "plants", "warehouses", "customers", "plantProducts", "demand", "distanceOverrides"] as const;

test.describe("Super Model", () => {
  test("A: home -> Super Model card -> create -> empty state -> import sample (replace) -> 100 customers, ready", async ({ page }) => {
    test.setTimeout(90_000);
    await registerAndGoHome(page);

    const card = page.getByTestId("landing-card-super-model");
    await expect(card).toBeVisible({ timeout: HEADER_TIMEOUT });
    // HCV H5 — the Super Model shows a drawn network glyph where the others show a numeral.
    await expect(card.locator(".num svg")).toBeVisible();
    await expect(card).toContainText("Super Model:");
    await card.click();
    await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: HEADER_TIMEOUT });

    const id = await createScenarioViaUi(page);
    try {
      await expect(page.getByTestId("super-download-sample")).toHaveAttribute("href", /super-model-sample\.json$/);
      await expect(page.getByTestId("super-download-template")).toHaveAttribute("href", /super-model-template\.json$/);
      await expect(page.getByTestId("super-download-sample-csv")).toBeVisible();
      await expect(page.getByTestId("super-download-sample-xlsx")).toBeVisible();

      await importSampleViaUi(page);
      // QFX-1: Import network + Export ▾ moved from the header to the toolbar row (DU-6.2: the Save beside them is gone).
      await expect(page.getByTestId("super-header-export")).toHaveCount(0);
      // MPR-10b (F10): Import network and Export are items in the one Data menu.
      await expect(page.getByTestId("super-data-menu")).toHaveText("Data");
      await page.getByTestId("super-data-menu").click({ timeout: HEADER_TIMEOUT });
      await expect(page.getByTestId("super-toolbar-import")).toHaveText("Import Network");
      await expect(page.getByTestId("super-toolbar-export-csv")).toBeVisible();
      await page.keyboard.press("Escape");

      await page.getByTestId("sidebar-input-customers").click({ timeout: HEADER_TIMEOUT });
      await expect(page.getByTestId("super-tab-customers")).toBeVisible({ timeout: HEADER_TIMEOUT });
      // The persisted scenario is the source of truth for "100 customers"; the table is paged,
      // so assert the server row count AND that the first customer renders.
      const saved = await (await page.request.get(`/api/scenarios/${id}`)).json();
      expect(saved.inputs.customers).toHaveLength(100);
      await expect(page.getByTestId(`super-row-customers-${sample.customers[0].id}`)).toBeVisible({ timeout: HEADER_TIMEOUT });
      // MPR-1: the shared DataTable pages at 100 rows, so exactly 100 customers fit one page — no pager, last row rendered.
      await expect(page.getByTestId(`super-row-customers-${sample.customers[99].id}`)).toBeVisible({ timeout: HEADER_TIMEOUT });
      await expect(page.getByText(/Page \d+ of \d+/)).toHaveCount(0);

      await page.getByTestId("sidebar-input-optimization-parameters").click({ timeout: HEADER_TIMEOUT });
      await expect(page.getByTestId("super-readiness-ok")).toBeVisible({ timeout: HEADER_TIMEOUT });
    } finally {
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });

  test("B: solve the sample (forces wh-11 + wh-14 open, p=2) -> objective 254,060,828 proves optimality; forced open set renders", async ({ page }) => {
    test.setTimeout(180_000);
    await registerAndGoHome(page);
    await page.goto("/super-model");
    await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: HEADER_TIMEOUT });
    const id = await createScenarioViaUi(page);
    try {
      await importSampleViaUi(page);

      const before = await readSolvedAt(page, id);
      await page.getByTestId("button-run-optimizer").click({ timeout: HEADER_TIMEOUT });
      await expect
        .poll(() => readSolvedAt(page, id), { timeout: SOLVE_TIMEOUT, intervals: [500, 1000, 2000] })
        .not.toBe(before);
      await expect(page.getByTestId("solve-progress-overlay")).toHaveCount(0, { timeout: HEADER_TIMEOUT });

      await page.getByTestId("sidebar-output-cost-summary").click({ timeout: HEADER_TIMEOUT });
      // DU-2.1: money renders at 0 dp (formatMoney), so the solver's 254,060,828.6157 reads "$254,060,829".
      await expect(page.getByTestId("cost-summary-value-objective")).toContainText("$254,060,829", { timeout: HEADER_TIMEOUT });

      await page.getByTestId("sidebar-output-open-warehouses").click({ timeout: HEADER_TIMEOUT });
      const rows = page.locator('[data-testid^="open-warehouse-row-"]');
      await expect(rows.first()).toBeVisible({ timeout: HEADER_TIMEOUT });
      await expect(rows).toHaveCount(2);
      const wh11 = page.getByTestId("open-warehouse-row-wh-11");
      const wh14 = page.getByTestId("open-warehouse-row-wh-14");
      // The grid shows the sample's "city, state" label plus the id. wh-14's NAME in the
      // sample is "New York" but its city field is the Ch9 dataset's "Nassau-Suffolk", NY.
      await expect(wh11).toContainText("wh-11");
      await expect(wh11).toContainText("Phoenix, AZ");
      await expect(wh14).toContainText("wh-14");
      await expect(wh14).toContainText("Nassau-Suffolk, NY");

      // MPR-8b: the manifest now lists the three grids, so their tabs render and each Download returns rows.
      const downloadCsv = async (menuTestId: string, csvTestId: string): Promise<string[]> => {
        await page.getByTestId(menuTestId).click({ timeout: HEADER_TIMEOUT });
        const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), page.getByTestId(csvTestId).click({ timeout: HEADER_TIMEOUT })]);
        const text = fs.readFileSync((await dl.path())!, "utf8");
        return text.trim().split("\n");
      };
      await page.getByTestId("sidebar-output-flows").click({ timeout: HEADER_TIMEOUT });
      await expect(page.locator('[data-testid^="flow-row-"]').first()).toBeVisible({ timeout: HEADER_TIMEOUT });
      expect((await downloadCsv("button-download-flows", "button-download-flows-csv")).length).toBeGreaterThan(1);
      await page.getByTestId("sidebar-output-customer-assignments").click({ timeout: HEADER_TIMEOUT });
      await expect(page.locator('[data-testid^="row-assignment-"]').first()).toBeVisible({ timeout: HEADER_TIMEOUT });
      expect((await downloadCsv("button-download-assignments", "button-download-assignments-csv")).length).toBeGreaterThan(1);
      await page.getByTestId("sidebar-output-service-stats").click({ timeout: HEADER_TIMEOUT });
      await expect(page.getByTestId("service-levels-band-400")).toBeVisible({ timeout: HEADER_TIMEOUT });
      expect((await downloadCsv("button-download-service-stats", "button-download-service-stats-csv")).length).toBeGreaterThan(1);
    } finally {
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });

  test("C: delete a product -> confirmation states referencing rows -> save -> reload -> deletion persisted", async ({ page }) => {
    test.setTimeout(90_000);
    await registerAndGoHome(page);
    await page.goto("/super-model");
    await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: HEADER_TIMEOUT });
    const id = await createScenarioViaUi(page);
    try {
      await importSampleViaUi(page);

      const refs =
        sample.plantProducts.filter((r: { productId: string }) => r.productId === "product-1").length +
        sample.demand.filter((r: { productId: string }) => r.productId === "product-1").length;
      expect(refs).toBeGreaterThan(0);

      await page.getByTestId("sidebar-input-products").click({ timeout: HEADER_TIMEOUT });
      await page.getByTestId("super-products-product-1-delete").click({ timeout: HEADER_TIMEOUT });
      await expect(page.getByTestId("super-delete-count")).toHaveText(`This also deletes ${refs} referencing row(s).`, { timeout: HEADER_TIMEOUT });
      await page.getByTestId("super-delete-confirm-button").click({ timeout: HEADER_TIMEOUT });
      await expect(page.getByTestId("super-row-products-product-1")).toHaveCount(0, { timeout: HEADER_TIMEOUT });

      await waitForAutosave(page);
      await expect
        .poll(async () => (await (await page.request.get(`/api/scenarios/${id}`)).json()).inputs.products.length, { timeout: HEADER_TIMEOUT })
        .toBe(3);

      await page.reload();
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: HEADER_TIMEOUT });
      // SM2-1: a non-empty scenario opens on the Input Map.
      await expect(page.getByTestId("super-map-toolbar")).toBeVisible({ timeout: HEADER_TIMEOUT });
      await page.getByTestId("sidebar-input-products").click({ timeout: HEADER_TIMEOUT });
      await expect(page.getByTestId("super-row-products-product-2")).toBeVisible({ timeout: HEADER_TIMEOUT });
      await expect(page.getByTestId("super-row-products-product-1")).toHaveCount(0);

      const persisted = (await (await page.request.get(`/api/scenarios/${id}`)).json()).inputs;
      expect(persisted.products.map((p: { id: string }) => p.id)).not.toContain("product-1");
      expect(persisted.plantProducts.some((r: { productId: string }) => r.productId === "product-1")).toBe(false);
      expect(persisted.demand.some((r: { productId: string }) => r.productId === "product-1")).toBe(false);
    } finally {
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });
  test("D: CSV set (zip from the sample button) -> Input Map pins -> edit a plant on the map -> save -> persisted", async ({ page }) => {
    test.setTimeout(120_000);
    await registerAndGoHome(page);
    await page.goto("/super-model");
    await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: HEADER_TIMEOUT });
    const id = await createScenarioViaUi(page);
    try {
      const files = unzipSync(await downloadBytes(page, "super-download-sample-csv"));
      expect(Object.keys(files)).toHaveLength(8);
      await importBuffersViaUi(page, Object.entries(files).map(([name, u]) => ({ name, mimeType: "text/csv", buffer: Buffer.from(u) })));
      await expectPins(page);

      const saved = await serverInputs(page, id);
      for (const t of TABLES) expect(saved[t], t).toMatchObject(sample[t]);

      const plIdx = await rightClickPin(page, ".pl-marker");
      await page.getByTestId("map-action-edit").click({ timeout: HEADER_TIMEOUT });
      await expect(page.getByTestId("super-entity-id")).toHaveValue(sample.plants[plIdx].id, { timeout: HEADER_TIMEOUT });
      await page.getByTestId("super-entity-city").fill("Edited on map");
      await page.getByTestId("super-entity-submit").click({ timeout: HEADER_TIMEOUT });
      await waitForAutosave(page);
      await expect
        .poll(async () => (await serverInputs(page, id)).plants[plIdx].city, { timeout: HEADER_TIMEOUT })
        .toBe("Edited on map");

      await page.reload();
      await expect(page.getByTestId("super-map-toolbar")).toBeVisible({ timeout: HEADER_TIMEOUT });
      await page.getByTestId("sidebar-input-plants").click({ timeout: HEADER_TIMEOUT });
      // MPR-2: city is a plain text cell now (edits go through the row dialog).
      await expect(page.getByTestId(`cell-super-plants-${sample.plants[plIdx].id}-city`)).toHaveText("Edited on map", { timeout: HEADER_TIMEOUT });
    } finally {
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });

  test("E: XLSX workbook -> Input Map pins -> copy a customer on the map -> save -> 101 customers", async ({ page }) => {
    test.setTimeout(120_000);
    await registerAndGoHome(page);
    await page.goto("/super-model");
    await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: HEADER_TIMEOUT });
    const id = await createScenarioViaUi(page);
    try {
      const buffer = await downloadBytes(page, "super-download-sample-xlsx");
      await importBuffersViaUi(page, [{ name: "super-model-sample.xlsx", mimeType: MIME_XLSX, buffer }]);
      await expectPins(page);

      const saved = await serverInputs(page, id);
      for (const t of TABLES) expect(saved[t], t).toMatchObject(sample[t]);

      const csIdx = await rightClickPin(page, ".cs-marker");
      await page.getByTestId("map-action-copy").click({ timeout: HEADER_TIMEOUT });
      await waitForAutosave(page);
      await expect
        .poll(async () => (await serverInputs(page, id)).customers.length, { timeout: HEADER_TIMEOUT })
        .toBe(sample.customers.length + 1);
      const customers = (await serverInputs(page, id)).customers as Record<string, unknown>[];
      const copy = customers.find(c => !sample.customers.some((s: { id: string }) => s.id === c.id))!;
      expect(copy).toMatchObject({ city: sample.customers[csIdx].city, state: sample.customers[csIdx].state, status: sample.customers[csIdx].status });
      expect(copy).not.toHaveProperty("name");
      expect(new Set(customers.map(c => c.id)).size).toBe(sample.customers.length + 1);
    } finally {
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });

  test("F: a malformed CSV maps to file, row and column and posts nothing", async ({ page }) => {
    test.setTimeout(90_000);
    await registerAndGoHome(page);
    await page.goto("/super-model");
    await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: HEADER_TIMEOUT });
    const id = await createScenarioViaUi(page);
    try {
      const before = await serverInputs(page, id);
      const imports: string[] = [];
      page.on("request", r => { if (r.method() === "POST" && /\/network\/import/.test(r.url())) imports.push(r.url()); });
      await page.getByTestId("super-open-import").click({ timeout: HEADER_TIMEOUT });
      await page.setInputFiles("[data-testid=super-import-file]", [
        { name: "plants.csv", mimeType: "text/csv", buffer: Buffer.from("id,lat,lng\nA,north,2\n") },
      ]);
      await expect(page.getByTestId("super-import-file-error")).toContainText("plants.csv row 2 column lat: is not a number", { timeout: HEADER_TIMEOUT });
      await expect(page.getByTestId("super-import-confirm")).toBeDisabled();
      expect(imports, "no POST .../network/import may fire for an unparseable file").toEqual([]);
      expect(await serverInputs(page, id)).toEqual(before);
    } finally {
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });

  // Assumes ORS_API_KEY is UNSET in the api-server's environment: the generic POST /scenarios/:id/road-distances answers
  // 503 road_distances_unavailable only when a REQUIRED pair is missing from the shared cache (RS-4: nothing missing is
  // answered without a key). With a key set, the second confirm click below would start a real ORS fetch.
  test("G: the Road method shows the privacy notice; nothing missing closes quietly; with no ORS key a missing pair surfaces road_distances_unavailable", async ({ page }) => {
    test.setTimeout(120_000);
    await registerAndGoHome(page);
    await page.goto("/super-model");
    await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: HEADER_TIMEOUT });
    const id = await createScenarioViaUi(page);
    try {
      await importSampleViaUi(page);
      await page.getByTestId("sidebar-input-distances").click({ timeout: HEADER_TIMEOUT });
      await page.getByTestId("super-distance-method-road").click({ timeout: HEADER_TIMEOUT });
      // DU-6.2 — the fetch is no longer disabled while unsaved: it waits for the autosave flush, then opens.
      await waitForAutosave(page);
      await expect
        .poll(async () => (await serverInputs(page, id)).distanceMethod, { timeout: HEADER_TIMEOUT })
        .toBe("road");
      await expect(page.getByTestId("super-road-fetch")).toBeEnabled({ timeout: HEADER_TIMEOUT });
      await page.getByTestId("super-road-fetch").click({ timeout: HEADER_TIMEOUT });

      await expect(page.getByTestId("super-road-dialog")).toBeVisible({ timeout: HEADER_TIMEOUT });
      await expect(page.getByTestId("super-road-privacy")).toContainText("OpenRouteService");
      await expect(page.getByTestId("super-road-privacy")).toContainText("Names and demand are not sent");
      // The sample overrides every required pair, so nothing is missing: the server answers zero counts (no key needed) and the dialog closes.
      await page.getByTestId("super-road-confirm").click({ timeout: HEADER_TIMEOUT });
      await expect(page.getByTestId("super-road-dialog")).toBeHidden({ timeout: HEADER_TIMEOUT });

      // Drop the overrides through the API (a real PATCH), reload, and the required pairs are missing: with no key the dialog shows the 503 sentence.
      const current = await serverInputs(page, id);
      const patch = await page.request.patch(`/api/scenarios/${id}`, { data: { inputs: { ...current, distanceOverrides: [] } } });
      expect(patch.status()).toBe(200);
      await page.reload();
      await page.getByTestId("sidebar-input-distances").click({ timeout: HEADER_TIMEOUT });
      await expect(page.getByTestId("super-road-fetch")).toBeEnabled({ timeout: HEADER_TIMEOUT });
      await page.getByTestId("super-road-fetch").click({ timeout: HEADER_TIMEOUT });
      await page.getByTestId("super-road-confirm").click({ timeout: HEADER_TIMEOUT });
      await expect(page.getByTestId("super-road-error")).toContainText("Road distances are not set up on this server yet", { timeout: HEADER_TIMEOUT });
      expect((await serverInputs(page, id)).roadDistances ?? null).toBeNull();
    } finally {
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });
});
