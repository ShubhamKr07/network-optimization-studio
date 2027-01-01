/**
 * MUX-2…MUX-12 — real-browser coverage for the map-and-tables UX bundle (each task appends its own
 * `test.describe`). Results are SEEDED (helpers/seedSolvedResult.ts); the solver never runs here.
 * Target: E2E_BASE_URL (never without it — e2e/CLAUDE.md).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect, type Page } from "./fixtures";
import { registerAccount } from "./helpers/registerAccount";
import { seedSolvedResult } from "./helpers/seedSolvedResult";
import { SOLVED_MODEL_INPUTS } from "./helpers/solvedModelInputs";
import { countSolveJobs, deleteRoadKeys, roadKey, seedRoad, seedStoredResult, type Coord } from "./helpers/roadCache";

const T = 15_000;
const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(fs.readFileSync(path.join(here, "fixtures/solved", "p-median-us.json"), "utf8"));

async function register(page: Page, tag: string): Promise<void> {
  const email = `e2e-${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`;
  const reg = await registerAccount(page.request, { data: { email, password: "correcthorse1", acceptTerms: true } });
  expect(reg.status()).toBe(201);
}

async function createScenario(page: Page, name: string, modelId: keyof typeof SOLVED_MODEL_INPUTS = "p-median-us"): Promise<string> {
  const res = await page.request.post("/api/scenarios", { data: { name, modelId, inputs: SOLVED_MODEL_INPUTS[modelId] } });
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

test.describe("MUX-3 WatBot launcher", () => {
  test("sits top-right inside the map at 1440 and 1024, is absent off the maps, and the Ask chip still opens the docked panel", async ({ page }) => {
    test.setTimeout(90_000);
    await register(page, "mux3");
    const id = await createScenario(page, "E2E mux3");
    await seedSolvedResult(page, id, fixture, { inList: true });
    // The ask endpoint is stubbed: no model call, no spend.
    await page.route("**/api/watbot/status", (r) => r.fulfill({ json: { available: true, studentRemaining: 50, studentResetAt: null, projectCapReached: false } }));
    await page.route(/\/api\/watbot\/conversations(\?.*)?$/, (r) => r.fulfill(r.request().method() === "POST"
      ? { status: 201, json: { id: 79, modelId: "p-median-us", title: "New conversation", updatedAt: new Date().toISOString() } } : { json: [] }));
    await page.route("**/api/watbot/conversations/79/messages", (r) => r.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: 'event: block\ndata: {"text":"Stubbed.","citations":[]}\n\nevent: done\ndata: {"messageId":903}\n\n' }));
    for (const width of [1440, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/chapter-3?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
      for (const [view, tab] of [["sidebar-input-input-map", "input-map-tab"], ["sidebar-output-output-map", "output-map-tab"]] as const) {
        await page.getByTestId(view).click();
        const pane = (await page.getByTestId(tab).boundingBox())!;
        const btn = page.getByTestId("button-watbot");
        await expect(btn).toBeVisible({ timeout: T });
        const b = (await btn.boundingBox())!;
        expect(b.x + b.width, `${tab}@${width} right edge`).toBeLessThanOrEqual(pane.x + pane.width);
        expect(b.y, `${tab}@${width} top`).toBeGreaterThanOrEqual(pane.y);
        expect(b.x + b.width / 2, `${tab}@${width} right half`).toBeGreaterThan(pane.x + pane.width / 2);
        expect(b.y + b.height / 2, `${tab}@${width} top half`).toBeLessThan(pane.y + pane.height / 2);
      }
      await page.getByTestId("sidebar-input-distances").click();
      await expect(page.getByTestId("button-watbot")).toHaveCount(0);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/chapter-3?scenario=${id}`);
    await page.getByTestId("sidebar-output-output-map").click();
    const mapBefore = (await page.getByTestId("output-map-tab").boundingBox())!.width;
    await page.getByTestId("button-ask-result").click({ timeout: T });
    const panel = page.getByTestId("watbot-panel");
    await expect(panel).toHaveAttribute("data-layout", "dock", { timeout: T });
    await expect(page.getByTestId("button-watbot")).toHaveAttribute("aria-pressed", "true");
    expect((await page.getByTestId("output-map-tab").boundingBox())!.width).toBeLessThan(mapBefore); // the page narrows
  });
});

test.describe("MUX-7 Add Entities", () => {
  test("adds a warehouse by ZIP on p-median-us, a station by Pick on map on transport-coal, and delivery shows no menu", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await register(page, "mux7");
    const pm = await createScenario(page, "E2E mux7 pm");
    const tc = await createScenario(page, "E2E mux7 tc", "transport-coal");
    const dl = await createScenario(page, "E2E mux7 dl", "delivery-teaching-us");
    const added = async (id: string, key: string) =>
      ((await (await page.request.get(`/api/scenarios/${id}`)).json()).inputs?.[key] ?? []).length;

    // p-median-us: search by ZIP (the ZIP file loads on first focus), pick the result, create.
    await page.goto(`/chapter-3?scenario=${pm}`);
    await expect(page.getByTestId("input-map-tab")).toBeVisible({ timeout: T });
    await page.getByTestId("button-add-entities").click();
    await expect(page.getByRole("menuitem")).toHaveText(["Warehouse", "Customer"]);
    await page.getByTestId("button-input-map-place-wh").click();
    await page.getByTestId("location-search-input").fill("75201");
    await page.getByRole("option", { name: /75201/ }).click({ timeout: T });
    await expect(page.getByTestId("create-entity-city")).toHaveValue("Dallas");
    await page.getByTestId("create-entity-submit").click();
    await expect(page.getByTestId("create-entity-dialog")).toHaveCount(0);
    await expect.poll(() => added(pm, "addedWarehouses"), { timeout: T }).toBe(1);

    // transport-coal: Station by Pick on map.
    await page.goto(`/chapter-5/transport?scenario=${tc}`);
    await expect(page.getByTestId("input-map-tab")).toBeVisible({ timeout: T });
    await page.getByTestId("button-add-entities").click();
    await expect(page.getByRole("menuitem")).toHaveText(["Mine", "Station"]);
    await page.getByTestId("button-input-map-place-cs").click();
    await page.getByTestId("create-entity-pick-on-map").click();
    await expect(page.getByTestId("armed-status-bar")).toBeVisible();
    await page.locator('[data-testid="input-map-tab"] .leaflet-container').click({ position: { x: 40, y: 200 } });
    await expect(page.getByTestId("create-entity-lat")).not.toHaveValue("");
    await page.getByTestId("create-entity-submit").click();
    await expect.poll(() => added(tc, "addedStations"), { timeout: T }).toBe(1);

    // delivery: geometry fixed, no menu.
    await page.goto(`/chapter-5/delivery?scenario=${dl}`);
    await expect(page.getByTestId("input-map-tab")).toBeVisible({ timeout: T });
    await expect(page.getByTestId("button-add-entities")).toHaveCount(0);
  });
});

test.describe("MUX-8 read-only distance tables", () => {
  test("a saved override is shown (Source: Imported override) with no editor; Clear Overrides counts, cancels, then clears and survives a reload", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await register(page, "mux8");
    const ds = await (await page.request.get("/api/dataset?modelId=p-median-us")).json();
    const wh = ds.warehouses[0].id as string;
    const cust = ds.customers[0].id as string;
    const res = await page.request.post("/api/scenarios", {
      data: { name: "E2E mux8", modelId: "p-median-us", inputs: { ...SOLVED_MODEL_INPUTS["p-median-us"], distanceOverrides: [{ fromId: wh, toId: cust, distance: 321 }] } },
    });
    expect(res.status(), await res.text()).toBe(201);
    const id = String((await res.json()).id);
    try {
      await page.goto(`/chapter-3?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
      await page.getByTestId("sidebar-input-distances").click();
      await expect(page.getByTestId("distances-tab")).toBeVisible({ timeout: T });
      await expect(page.getByTestId("button-add-distance-row")).toHaveCount(0);
      await expect(page.locator('[data-testid^="input-distance-"]')).toHaveCount(0);
      const row = page.getByTestId(`row-distance-${wh}-${cust}`);
      await page.getByRole("searchbox", { name: /Search/ }).fill(cust);
      await expect(row).toContainText("Imported override", { timeout: T });

      // Cancel changes nothing.
      await page.getByTestId("button-import-distances").click();
      await page.getByTestId("button-clear-overrides-distances").click();
      await expect(page.getByTestId("clear-overrides-count")).toHaveText("Clear 1 distance override from this scenario?");
      await page.getByTestId("clear-overrides-cancel").click();
      expect((await (await page.request.get(`/api/scenarios/${id}`)).json()).inputs.distanceOverrides).toHaveLength(1);

      // Confirm clears, saved through the normal scenario update, and the row falls back to Textbook.
      await page.getByTestId("button-import-distances").click();
      await page.getByTestId("button-clear-overrides-distances").click();
      await page.getByTestId("clear-overrides-confirm-button").click();
      await expect
        .poll(async () => (await (await page.request.get(`/api/scenarios/${id}`)).json()).inputs.distanceOverrides, { timeout: T })
        .toEqual([]);
      await page.reload();
      await page.getByTestId("sidebar-input-distances").click();
      await page.getByTestId("button-import-distances").click();
      await expect(page.getByTestId("button-clear-overrides-distances")).toBeDisabled();
      await expect(page.getByTestId("button-clear-overrides-distances")).toHaveAttribute("title", "No overrides to clear");
    } finally {
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });
});

test.describe("MUX-10 distance method", () => {
  test("Haversine on p-median-us switches the read-only table's Source, autosaves the input, survives a reload, and Textbook restores it", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await register(page, "mux10");
    const id = await createScenario(page, "E2E mux10");
    try {
      await page.goto(`/chapter-3?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
      await page.getByTestId("sidebar-input-distances").click();
      const group = page.getByRole("radiogroup", { name: "Distance method" });
      await expect(group.getByRole("radio")).toHaveCount(3); // Textbook, Haversine and Road (ROAD-4: the API advertises supportsRoadDistances)
      await expect(group.getByRole("radio", { name: "Textbook" })).toHaveAttribute("aria-checked", "true");
      const firstRow = page.locator('[data-testid^="row-distance-"]').first();
      await expect(firstRow).toContainText("Textbook", { timeout: T });

      await group.getByRole("radio", { name: /Haversine/ }).click();
      await expect(firstRow).toContainText("Haversine", { timeout: T });
      await expect
        .poll(async () => (await (await page.request.get(`/api/scenarios/${id}`)).json()).inputs.distanceMethod, { timeout: T })
        .toBe("haversine");

      await page.reload();
      await page.getByTestId("sidebar-input-distances").click();
      await expect(page.getByRole("radiogroup", { name: "Distance method" }).getByRole("radio", { name: /Haversine/ })).toHaveAttribute("aria-checked", "true", { timeout: T });

      // Keyboard: ArrowLeft selects Textbook.
      await page.getByRole("radiogroup", { name: "Distance method" }).getByRole("radio", { name: /Haversine/ }).focus();
      await page.keyboard.press("ArrowLeft");
      await expect(page.locator('[data-testid^="row-distance-"]').first()).toContainText("Textbook", { timeout: T });
    } finally {
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });
});

test.describe("MUX-14 unique scenario names", () => {
  test("creating a scenario with a taken name saves it as 'Name (2)' and says so", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await register(page, "mux14");
    const a = await createScenario(page, "Base");
    await page.goto(`/chapter-3?scenario=${a}`);
    await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
    await page.getByTestId("button-create-scenario").click();
    await page.getByTestId("input-new-scenario-name").fill("Base");
    await page.getByTestId("button-create-confirm").click();
    await expect(page.getByTestId("name-adjusted-note")).toHaveText('"Base" was already used, so this scenario is named "Base (2)".', { timeout: T });
  });
});

test.describe("MUX-16 rail names, scroll cue and next-step cue", () => {
  test("the 768 px rail names its icons with a tooltip and shows a scroll cue until the end", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 768, height: 420 });
    await register(page, "mux16rail");
    const a = await createScenario(page, "E2E mux16 Alpha");
    await page.goto(`/chapter-3?scenario=${a}`);
    await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
    if ((await page.getByTestId("sidebar-tree").getAttribute("data-collapsed")) !== "true") {
      await page.getByTestId("button-toggle-sidebar").click();
    }
    const rail = page.getByTestId(`sidebar-rail-scenario-${a}`);
    await expect(rail).toHaveAccessibleName("E2E mux16 Alpha");
    await rail.hover();
    await expect(rail.locator("xpath=..").getByRole("tooltip")).toHaveText("E2E mux16 Alpha");
    await expect(rail.locator("xpath=..").getByRole("tooltip")).toHaveCSS("opacity", "1");

    const cue = page.getByTestId("sidebar-rail-more-below");
    await expect(cue).toBeVisible({ timeout: T });
    await page.getByTestId("sidebar-entries-scroll").evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(cue).toHaveCount(0);
  });

  test("creating a scenario shows a dismissible next-step strip that stays dismissed", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await register(page, "mux16strip");
    const a = await createScenario(page, "E2E mux16 Base");
    await page.goto(`/chapter-3?scenario=${a}`);
    await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
    await expect(page.getByTestId("next-step-strip")).toHaveCount(0);
    await page.getByTestId("button-create-scenario").click();
    await page.getByTestId("input-new-scenario-name").fill("E2E mux16 Next");
    await page.getByTestId("button-create-confirm").click();
    const strip = page.getByTestId("next-step-strip");
    await expect(strip).toHaveText(/Next: set P on Optimization Parameters, then Run Optimizer\./, { timeout: T });
    await strip.getByRole("button", { name: "Dismiss" }).click();
    await expect(strip).toHaveCount(0);
  });
});

test.describe("MMO-1 selected-customer marker focus (Sentry SCND_STUDIO-6)", () => {
  test("select a customer, click it again, arrow-key back onto it: no page error, no '_source' console error", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error" && m.text().includes("_source")) errors.push(`console: ${m.text()}`); });
    await register(page, "mmo1");
    const id = await createScenario(page, "E2E mmo1");
    await seedSolvedResult(page, id, fixture, { inList: true });
    await page.goto(`/chapter-3?scenario=${id}`);
    await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
    await page.getByTestId("sidebar-output-output-map").click();
    const customers = page.getByTestId("output-map-tab").locator(".leaflet-marker-icon.cs-marker");
    await expect(customers.first()).toBeVisible({ timeout: T });
    const first = customers.first();
    await first.click({ force: true }); // select (its label used to be unmounted here)
    await first.click({ force: true }); // click again: focus on the selected marker
    await first.focus();
    await page.keyboard.press("ArrowRight"); // roving focus moves away...
    await page.keyboard.press("ArrowLeft"); // ...and back onto it
    await page.waitForTimeout(300);
    expect(errors).toEqual([]);
  });
});

test.describe("MMO-2 floating layer bar (M-1)", () => {
  test("the layer bar sits top-left inside each map and overlaps no other overlay at 1440, 1024 and 768", async ({ page }) => {
    test.setTimeout(120_000);
    await register(page, "mmo2");
    const id = await createScenario(page, "E2E mmo2");
    await seedSolvedResult(page, id, fixture, { inList: true });
    for (const width of [1440, 1024, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/chapter-3?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
      for (const [view, tab, bar] of [["sidebar-input-input-map", "input-map-tab", "pmedian-map-toolbar"], ["sidebar-output-output-map", "output-map-tab", "output-map-toggles"]] as const) {
        await page.getByTestId(view).click();
        const pane = page.getByTestId(tab);
        const barBox = (await page.getByTestId(bar).boundingBox())!;
        const map = (await pane.locator(".leaflet-container").first().boundingBox())!;
        expect(barBox.x - map.x, `${tab}@${width} left inset`).toBeLessThan(16);
        expect(barBox.y - map.y, `${tab}@${width} top inset`).toBeLessThan(16);
        const others = [".leaflet-control-zoom", '[data-testid="map-legend"]', '[data-testid="button-watbot"]', '[data-testid="button-download-map-png"]', '[data-testid="distance-band-bar"]'];
        for (const sel of others) {
          const loc = page.locator(sel).first();
          if (!(await loc.count()) || !(await loc.isVisible())) continue;
          const o = (await loc.boundingBox())!;
          const apart = o.x >= barBox.x + barBox.width || o.x + o.width <= barBox.x || o.y >= barBox.y + barBox.height || o.y + o.height <= barBox.y;
          expect(apart, `${tab}@${width}: bar overlaps ${sel}`).toBe(true);
        }
      }
    }
  });
});

test.describe("MMO-3 result map overlays (M-2, M-3, M-4)", () => {
  test("objective box, layer bar, legend, WatBot, copy/export, band bar and summary box overlap nowhere at 1440, 1024 and 768", async ({ page }) => {
    test.setTimeout(120_000);
    await register(page, "mmo3");
    const id = await createScenario(page, "E2E mmo3");
    await seedSolvedResult(page, id, fixture, { inList: true });
    for (const width of [1440, 1024, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/chapter-3?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
      await page.getByTestId("sidebar-output-output-map").click();
      const sel = ["output-map-toggles", "objective-box", "map-legend", "button-watbot", "button-download-map-png", "distance-band-bar", "result-summary-box"];
      for (const expanded of [false, true]) {
        const toggle = page.getByTestId("solver-details-toggle");
        if (expanded) await toggle.click();
        await expect(toggle).toHaveAttribute("aria-expanded", String(expanded));
        const boxes: Array<[string, { x: number; y: number; width: number; height: number }]> = [];
        for (const tid of sel) {
          const loc = page.getByTestId(tid).first();
          if (!(await loc.count()) || !(await loc.isVisible())) continue;
          boxes.push([tid, (await loc.boundingBox())!]);
        }
        for (const z of [".leaflet-control-attribution"]) {
          const loc = page.locator(z).first();
          if (await loc.count() && await loc.isVisible()) boxes.push([z, (await loc.boundingBox())!]);
        }
        const names = boxes.map(([n]) => n);
        expect(names, `${width}: objective box, band bar and summary box are all present`).toEqual(expect.arrayContaining(["objective-box", "distance-band-bar", "result-summary-box"]));
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
          const [an, a] = boxes[i], [bn, b] = boxes[j];
          const apart = a.x >= b.x + b.width || a.x + a.width <= b.x || a.y >= b.y + b.height || a.y + a.height <= b.y;
          expect(apart, `@${width} expanded=${expanded}: ${an} overlaps ${bn}`).toBe(true);
        }
        const o = boxes.find(([n]) => n === "objective-box")![1], l = boxes.find(([n]) => n === "output-map-toggles")![1];
        const bar = boxes.find(([n]) => n === "distance-band-bar")![1], sum = boxes.find(([n]) => n === "result-summary-box")![1];
        expect(o.y, `@${width}: objective box under the layer bar`).toBeGreaterThanOrEqual(l.y + l.height);
        expect(sum.y, `@${width}: summary box below the band bar`).toBeGreaterThanOrEqual(bar.y + bar.height);
        if (!expanded && width === 1440) expect(bar.height, `@${width}: band bar is one tight row`).toBeLessThanOrEqual(34);
      }
    }
  });
});

// ROAD-4 — Road option, panel, unroutable form and fetch on Run. Results and the cache are SEEDED (helpers/roadCache.ts);
// hosted ORS is never called (the local api-server runs WITHOUT ORS_API_KEY, so any real fetch is a typed 503).
test.describe("ROAD", () => {
  type Pt = Coord & { id: string };
  const brazil = async (page: Page) => {
    const ds = await (await page.request.get("/api/dataset?modelId=p-median-brazil")).json();
    return { warehouses: ds.warehouses as Pt[], customers: ds.customers as Pt[] };
  };
  // A customer no other run uses, so its pairs are uncached until a test seeds them.
  const freshCustomer = () => {
    const n = Math.random();
    return { id: `e2e-road-${Date.now()}`, city: "Roadville", state: "RV", lat: -10 - n, lng: -50 - n, demand: 1000, displayCode: "RC1" };
  };
  const roadInputs = (extra: Record<string, unknown> = {}) => ({ ...SOLVED_MODEL_INPUTS["p-median-brazil"], distanceMethod: "road", ...extra });
  const create = async (page: Page, name: string, inputs: Record<string, unknown>) => {
    const res = await page.request.post("/api/scenarios", { data: { name, modelId: "p-median-brazil", inputs } });
    expect(res.status(), await res.text()).toBe(201);
    return String((await res.json()).id);
  };
  const seedBase = async (page: Page, miles = 321.5) => {
    const { warehouses, customers } = await brazil(page);
    return seedRoad(warehouses.flatMap(w => customers.map(c => ({ key: roadKey(w, c), miles }))));
  };
  const openDistances = async (page: Page, id: string) => {
    await page.goto(`/chapter-5/brazil?scenario=${id}`);
    await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
    await page.getByTestId("sidebar-input-distances").click();
    await expect(page.getByTestId("distances-tab")).toBeVisible({ timeout: T });
  };

  test("Road is offered on p-median-brazil and not on delivery; with no server key the panel says so and Textbook and Haversine still work", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await register(page, "road-a");
    const c = freshCustomer();
    const id = await create(page, "E2E road a", { ...SOLVED_MODEL_INPUTS["p-median-brazil"], addedCustomers: [c] });
    await openDistances(page, id);
    const group = page.getByRole("radiogroup", { name: "Distance method" });
    await expect(group.getByRole("radio")).toHaveCount(3);
    await group.getByRole("radio", { name: /Road/ }).click();
    await expect.poll(async () => (await (await page.request.get(`/api/scenarios/${id}`)).json()).inputs.distanceMethod, { timeout: T }).toBe("road");
    await expect(page.getByTestId("road-missing")).toContainText("need road distances", { timeout: T });
    await page.getByTestId("road-fetch").click();
    await expect(page.getByTestId("road-privacy")).toContainText("OpenRouteService");
    await page.getByTestId("road-send").click();
    await expect(page.getByTestId("road-error")).toHaveText("Road distances are not set up on this server yet.", { timeout: T });
    await group.getByRole("radio", { name: /Haversine/ }).click();
    await expect(page.locator('[data-testid^="row-distance-"]').first()).toContainText("Haversine", { timeout: T });
    await group.getByRole("radio", { name: "Textbook" }).click();
    await expect(page.locator('[data-testid^="row-distance-"]').first()).toContainText("Textbook", { timeout: T });

    const dl = await page.request.post("/api/scenarios", { data: { name: "E2E road a delivery", modelId: "delivery-teaching-us", inputs: SOLVED_MODEL_INPUTS["delivery-teaching-us"] } });
    await page.goto(`/chapter-5/delivery?scenario=${(await dl.json()).id}`);
    await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
    await expect(page.getByRole("radiogroup", { name: "Distance method" })).toHaveCount(0);
  });

  test("with the base cache seeded: choosing Road reads Source Road, stales a stored result, Compare labels differ, and Run solves with no fetch work", async ({ page }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await register(page, "road-b");
    const inserted = await seedBase(page);
    try {
      const id = await create(page, "E2E road b", { ...SOLVED_MODEL_INPUTS["p-median-brazil"] });
      const brazilFixture = JSON.parse(fs.readFileSync(path.join(here, "fixtures/solved", "p-median-brazil.json"), "utf8"));
      seedStoredResult(id, brazilFixture);
      await openDistances(page, id);
      await expect(page.getByTestId("sidebar-results-stale-tag")).toHaveCount(0);
      await page.getByRole("radiogroup", { name: "Distance method" }).getByRole("radio", { name: /Road/ }).click();
      await expect(page.locator('[data-testid^="row-distance-"]').first()).toContainText("Road", { timeout: T });
      await expect(page.getByTestId("road-missing")).toHaveCount(0);
      await expect(page.getByTestId("sidebar-results-stale-tag")).toBeVisible({ timeout: T });
      await expect(page.getByTestId("distances-tab").getByRole("textbox")).toHaveCount(0);   // the grid stays read only

      // Everything cached: Run makes one fetch call that does no work, then enqueues the solve.
      const fetched = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith(`/api/scenarios/${id}/road-distances`), { timeout: T });
      await page.getByTestId("button-run-optimizer").click();
      expect(await (await fetched).json()).toMatchObject({ fetched: 0, remaining: 0, unroutablePairs: [] });
      await expect.poll(() => countSolveJobs(id), { timeout: T }).toBe(1);

      // Compare: a second scenario stamped Textbook against a Road-stamped one reads two labels and the note.
      const other = await create(page, "E2E road b textbook", { ...SOLVED_MODEL_INPUTS["p-median-brazil"] });
      await seedSolvedResult(page, id, { ...brazilFixture, details: { ...(brazilFixture.details ?? {}), distanceMethod: "road", roadFetchedAt: new Date().toISOString() } }, { inList: true });
      await seedSolvedResult(page, other, brazilFixture, { inList: true });
      await page.goto(`/chapter-5/brazil?scenario=${id}`);
      await page.getByTestId("sidebar-output-compare").click();
      await page.getByTestId(`compare-toggle-${other}`).locator("input").check({ timeout: T });
      await expect(page.getByTestId(`cost-summary-compare-distance-method-${id}`)).toContainText("Road (truck routes)", { timeout: T });
      await expect(page.getByTestId(`cost-summary-compare-distance-method-${other}`)).toContainText("Textbook");
      await expect(page.getByTestId("cost-summary-compare-methods-note")).toBeVisible();
    } finally {
      deleteRoadKeys(inserted);
    }
  });

  test("R-11: an unroutable required pair blocks Run, the inline form lists only that pair, a zero is refused, a positive value unblocks the solve", async ({ page }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await register(page, "road-c");
    const { warehouses } = await brazil(page);
    const c = freshCustomer();
    const nullWh = warehouses[0];
    // Every required pair is cached (base network, plus the added customer against each warehouse); one of them is "no route".
    const inserted = [
      ...await seedBase(page),
      ...seedRoad(warehouses.map(w => ({ key: roadKey(w, c), miles: w.id === nullWh.id ? null : 250 }))),
    ];
    try {
      const id = await create(page, "E2E road c", roadInputs({ addedCustomers: [c] }));
      await page.goto(`/chapter-5/brazil?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
      await page.getByTestId("button-run-optimizer").click();
      await expect(page.getByTestId("distances-tab")).toBeVisible({ timeout: T });
      const rows = page.locator('[data-testid^="unroutable-row-"]');
      await expect(rows).toHaveCount(1, { timeout: T });
      await expect(page.getByTestId("road-unroutable")).toContainText("No road route exists for 1 pair.");
      expect(countSolveJobs(id)).toBe(0);                                           // nothing was enqueued

      const input = page.getByTestId(`unroutable-input-${nullWh.id}-${c.id}`);
      await input.fill("0");
      await expect(page.getByTestId(`unroutable-error-${nullWh.id}-${c.id}`)).toBeVisible();
      await expect(page.getByTestId("unroutable-save")).toBeDisabled();
      await input.fill("123");
      await page.getByTestId("unroutable-save").click();
      await expect(page.getByTestId("unroutable-pairs-form")).toHaveCount(0, { timeout: T });
      await expect.poll(async () => {
        const o = ((await (await page.request.get(`/api/scenarios/${id}`)).json()).inputs.distanceOverrides ?? []) as Array<{ fromId: string; toId: string; distance: number; estimated?: boolean }>;
        const mine = o.filter(r => r.fromId === nullWh.id && r.toId === c.id);
        return mine.length === 1 && !mine[0].estimated && mine[0].distance === 123;   // exactly one row for the pair (a duplicate is a 422)
      }, { timeout: T }).toBe(true);
      await expect(page.getByTestId("distances-tab").getByRole("textbox")).toHaveCount(0);   // read only again

      await page.getByTestId("button-run-optimizer").click();
      await expect.poll(() => countSolveJobs(id), { timeout: T }).toBe(1);          // now it solves
    } finally {
      deleteRoadKeys(inserted);
    }
  });

  test("R-11: an uncached required pair with no server key blocks Run with the not-set-up sentence and enqueues nothing", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await register(page, "road-d");
    const inserted = await seedBase(page);
    try {
      const id = await create(page, "E2E road d", roadInputs({ addedCustomers: [freshCustomer()] }));
      await page.goto(`/chapter-5/brazil?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
      await page.getByTestId("button-run-optimizer").click();
      await expect(page.getByText("Road distances are not set up on this server yet.").first()).toBeVisible({ timeout: T });
      expect(countSolveJobs(id)).toBe(0);
      await expect(page.getByTestId("button-run-optimizer")).toBeEnabled();         // the in-flight lock was released
    } finally {
      deleteRoadKeys(inserted);
    }
  });
});
