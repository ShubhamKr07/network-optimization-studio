/**
 * MPR-10b — real-browser coverage for the re-critique P2 fixes whose behaviour lives in CSS or layout
 * (jsdom has no stylesheet): F21 the collapsed result header with the layer toggles on the map, F11 the visible
 * sort and default order, F12 the Compare empty state, and the scrolling icon rail. Results are SEEDED
 * (helpers/seedSolvedResult.ts); the solver never runs here. Target: E2E_BASE_URL (never without it — e2e/CLAUDE.md).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect, type Page } from "./fixtures";
import { registerAccount } from "./helpers/registerAccount";
import { seedSolvedResult } from "./helpers/seedSolvedResult";
import { SOLVED_MODEL_INPUTS } from "./helpers/solvedModelInputs";

const T = 10_000;
const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (modelId: string) => JSON.parse(fs.readFileSync(path.join(here, "fixtures/solved", `${modelId}.json`), "utf8"));

async function setup(page: Page, tag: string, modelId = "p-median-us", seeded = true): Promise<string> {
  const email = `e2e-${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`;
  const reg = await registerAccount(page.request, { data: { email, password: "correcthorse1", acceptTerms: true } });
  expect(reg.status()).toBe(201);
  const create = await page.request.post("/api/scenarios", { data: { name: `E2E ${tag}`, modelId, inputs: SOLVED_MODEL_INPUTS[modelId] } });
  expect(create.status(), await create.text()).toBe(201);
  const id = String((await create.json()).id);
  if (seeded) await seedSolvedResult(page, id, fixture(modelId));
  return id;
}

async function open(page: Page, id: string, entry: string): Promise<void> {
  await page.goto(`/chapter-3?scenario=${id}`);
  await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
  await page.getByTestId(entry).click({ timeout: T });
}

for (const [width, height] of [[1440, 900], [1024, 768]] as const) {
  test(`F21: at ${width}px the objective box is compact under the layer toggles, both on the map`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height });
    const id = await setup(page, `f21-${width}`);
    await open(page, id, "sidebar-output-output-map");
    const card = page.getByTestId("objective-box");
    await expect(card).toBeVisible({ timeout: T });
    const map = page.locator(".leaflet-container").first();
    await expect(map).toBeVisible({ timeout: T });
    const mapBox = (await map.boundingBox())!;
    const cardBox = (await card.boundingBox())!;
    expect(cardBox.y, "objective box inside the map").toBeGreaterThanOrEqual(mapBox.y);
    expect(cardBox.height, "collapsed objective bar stays compact").toBeLessThanOrEqual(80);

    // the layer toggles are an overlay inside the map's box, not a row above it
    const toggles = page.getByTestId("output-map-toggles");
    const tb = (await toggles.boundingBox())!;
    expect(tb.y).toBeGreaterThanOrEqual(mapBox.y);
    expect(tb.y + tb.height).toBeLessThanOrEqual(mapBox.y + mapBox.height);
    expect(tb.x).toBeGreaterThanOrEqual(mapBox.x);
    expect(cardBox.y, "objective box directly under the layer bar").toBeGreaterThanOrEqual(tb.y + tb.height);
    await expect(toggles.getByTestId("checkbox-toggle-warehouses")).toBeVisible();
    // and the overlay (MMO-3: the floating stack that holds the bar) is painted over the map (z-index + position), not under it
    const stacking = await toggles.locator("xpath=..").evaluate(el => ({ pos: getComputedStyle(el).position, z: Number(getComputedStyle(el).zIndex) }));
    expect(stacking.pos).toBe("absolute");
    expect(stacking.z).toBeGreaterThan(0);
    // toggling a layer still works from the overlay
    await toggles.getByTestId("checkbox-toggle-lanes").click();
    await expect.poll(() => page.locator(".leaflet-route-pane path").count(), { timeout: T }).toBe(0);

    // MPR-6's contract stays reachable: lead sentence, facts, Ask chip, Solver details
    await expect(page.getByTestId("output-map-narrative-summary")).toBeVisible();
    await expect(page.getByTestId("objective-box-header")).toBeVisible();
    await expect(page.getByTestId("button-ask-result")).toBeVisible();
    await page.getByTestId("solver-details-toggle").click();
    await expect(page.getByTestId("output-map-bounds")).toBeVisible();
  });
}

test("MUX-4: one chevron collapses and expands the 13 px lead sentence", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1024, height: 768 });
  const id = await setup(page, "mux4-toggle");
  await open(page, id, "sidebar-output-output-map");
  const lead = page.getByTestId("output-map-narrative-summary");
  await expect(lead).toBeVisible({ timeout: T });
  expect(await lead.evaluate(el => getComputedStyle(el).fontSize)).toBe("13px");
  const toggle = page.getByTestId("result-card-summary-toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(lead).toHaveCount(0);
  await expect(page.getByTestId("result-card-objective")).toBeVisible();
  await toggle.click();
  await expect(lead).toBeVisible();
});

test("F11: sortable headers show a sort glyph; Open Warehouses opens by demand served, largest first", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const id = await setup(page, "f11");
  await open(page, id, "sidebar-output-open-warehouses");
  const heads = page.locator("thead th");
  await expect(heads.first()).toBeVisible({ timeout: T });
  const served = page.getByRole("columnheader", { name: /Demand served/ });
  await expect(served).toHaveAttribute("aria-sort", "descending");
  const flows = async () => (await page.locator("tbody tr td:nth-child(2)").allTextContents()).map(t => Number(t.replace(/[^0-9.]/g, "")));
  const desc = await flows();
  expect(desc.length).toBeGreaterThan(1);
  expect(desc, "largest first").toEqual([...desc].sort((a, b) => b - a));
  // an unsorted header advertises that it sorts
  const warehouse = page.getByRole("columnheader", { name: "Warehouse" });
  await expect(warehouse).toHaveAttribute("aria-sort", "none");
  await expect(warehouse.locator("svg")).toHaveCount(1);
  await warehouse.getByRole("button").click();
  await expect(warehouse).toHaveAttribute("aria-sort", "ascending");
  await expect(served).toHaveAttribute("aria-sort", "none");
  // the numeric header sorts numerically, ascending first from idle
  await served.getByRole("button", { name: /^Demand served/ }).click();
  await expect(served).toHaveAttribute("aria-sort", "ascending");
  const asc = await flows();
  expect(asc).toEqual([...asc].sort((a, b) => a - b));
});

test("F11: Distances' 52 pages are reachable by sorting and the search box", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const id = await setup(page, "f11-dist", "p-median-us", false);
  await open(page, id, "sidebar-input-distances");
  const search = page.getByRole("searchbox", { name: /Search/ });
  await expect(search).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Page 1 of \d+/)).toBeVisible({ timeout: T });
  const first = async () => (await page.locator("tbody tr").first().textContent()) ?? "";
  const before = await first();
  // a header click re-sorts the whole table (page 1 now shows a different first row)
  await page.getByRole("columnheader").nth(0).getByRole("button").click();
  await page.getByRole("columnheader").nth(0).getByRole("button").click();
  await expect.poll(first, { timeout: T }).not.toBe(before);
  // search narrows to the target from any page
  await search.fill("Allentown");
  await expect(page.locator("tbody tr").first()).toContainText("Allentown", { timeout: T });
});

test("F12: Compare with a single scenario says how to add another", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const id = await setup(page, "f12");
  await open(page, id, "sidebar-output-compare");
  const empty = page.getByTestId("compare-locked-notice");
  await expect(empty).toBeVisible({ timeout: T });
  await expect(empty).toContainText("Duplicate");
  await expect(page.getByTestId("cost-summary-compare-bands-note")).toHaveCount(0);
  // a second scenario that is SOLVED replaces the notice with the picker (an unsolved one would not: MUX-2)
  const second = await page.request.post("/api/scenarios", { data: { name: "E2E f12 second", modelId: "p-median-us", inputs: SOLVED_MODEL_INPUTS["p-median-us"] } });
  expect(second.status()).toBe(201);
  const secondId = String((await second.json()).id);
  await seedSolvedResult(page, id, fixture("p-median-us"), { inList: true });
  await seedSolvedResult(page, secondId, fixture("p-median-us"), { inList: true });
  await page.reload();
  await page.getByTestId("sidebar-output-compare").click({ timeout: T });
  await expect(page.getByTestId("compare-picker")).toBeVisible({ timeout: T });
  await expect(empty).toHaveCount(0);
});

test("rail: a short window scrolls the icon rail and the focused entry stays in view", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 900, height: 420 });
  const id = await setup(page, "rail", "two-echelon-jade-us");
  await page.goto(`/chapter-9/jade?scenario=${id}`);
  await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
  const nav = page.getByTestId("sidebar-tree");
  await expect(nav).toHaveAttribute("data-collapsed", "true", { timeout: T });
  const scroller = page.getByTestId("sidebar-entries-scroll");
  const dims = await scroller.evaluate(el => ({ sh: el.scrollHeight, ch: el.clientHeight, oy: getComputedStyle(el).overflowY }));
  expect(dims.oy).toBe("auto");
  expect(dims.sh, "the rail list is taller than the window: it scrolls instead of clipping").toBeGreaterThan(dims.ch);
  // tabbing/arrowing to the last entry scrolls it into the viewport with its focus ring unclipped
  const entries = scroller.locator("[data-roving]");
  await entries.first().focus();
  const n = await entries.count();
  // the seeded result has arrived: Cost summary loses its pre-run reason (toBeEnabled would be vacuous, and Compare keeps its own reason with one scenario)
  await expect(page.getByTestId("sidebar-output-cost-summary")).not.toHaveAttribute("aria-describedby", /sidebar-reason-/, { timeout: T });
  for (let i = 0; i < n; i++) await page.keyboard.press("ArrowDown");
  const last = entries.nth(n - 1);
  await expect(last).toBeFocused();
  const sb = (await scroller.boundingBox())!;
  const lb = (await last.boundingBox())!;
  expect(lb.y).toBeGreaterThanOrEqual(sb.y - 1);
  expect(lb.y + lb.height).toBeLessThanOrEqual(sb.y + sb.height + 1);
  // its label pill still appears beside the rail (fixed, not clipped by the scroller)
  const pill = last.locator("span").last();
  await expect(pill).toHaveCSS("opacity", "1", { timeout: T });
  const pb = (await pill.boundingBox())!;
  expect(pb.x).toBeGreaterThanOrEqual(48);
});
