/**
 * Browser E2E — the model-page follow-up bundle (MPF): one `describe` per task.
 *
 * MPF-1 (F8/F10): after Keep working, Run shows a VISIBLE reason ("Solving… (started n s ago)")
 * and the scenario chip's Solving button reopens the progress overlay. The job responses are
 * controlled (synthetic enqueue + held poll), as in solve-overlay-contract.spec.ts, so the solve
 * is guaranteed still running when asserted; real CBC timing belongs to pytest.
 *
 * MPF-2 (F7/F14/F16): Results entries are reachable before a run (NoResultsNotice), the scenario menu
 * is a visible tab stop, and the header title is whole (wrapped at most to two lines) for all 8 chapters
 * with a two-run stepper visible. Solved results are seeded from e2e/fixtures/solved, never solved.
 *
 * MPF-3 (F13/F15): the Input Map's markers are ONE tab stop with arrow-key roving (Escape back to the
 * container); Result-map markers are named; the Result-map legend starts collapsed at tablet width
 * and covers no marker. Marker positions are read from the DOM, never clicked on the map.
 *
 * MPF-4 (F11/F19): Summary, Service levels and Compare expose focusable terms whose tooltip opens on keyboard
 * focus, and the Compare picker says why a scenario is not offered (a stale list row is seeded, never solved).
 *
 * MPF-6 (F20/N1): an overflowing DataTable shows a right-edge cue and becomes a focusable region (none once scrolled to the end);
 * ch3 Distances override inputs have 100 distinct accessible names.
 *
 * MPF-7 (F17): the add-override forms open directly under their button with searchable city-name pickers (ids as the
 * quiet second line) and save canonical ids (read back via the session API); Super's add dialog keeps its placement but
 * its id fields are the same pickers, usable by keyboard, with the popover above the dialog.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect, type Page } from "./fixtures";
import { CHAPTERS } from "../src/lib/chapters";
import { SOLVED_MODEL_INPUTS, SUPER_SAMPLE_PATH } from "./helpers/solvedModelInputs";
import { seedSolvedResult } from "./helpers/seedSolvedResult";
import { pickEntity } from "./helpers/entityPicker";
import { autosaved } from "./helpers/autosave";

test.use({ actionTimeout: 10_000 });

const STALL_MS = 60_000;

async function registerAndGoHome(page: Page): Promise<void> {
  const email = `e2e-mpf-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`;
  const resp = await page.request.post("/api/auth/register", {
    data: { email, password: "correcthorse1", acceptTerms: true },
  });
  expect(resp.status()).toBe(201);
  await page.goto("/");
  await expect(page.getByTestId("text-user-email")).toBeVisible({ timeout: 8_000 });
}

async function createScenario(page: Page): Promise<number> {
  const resp = await page.request.post("/api/scenarios", {
    data: {
      name: `E2E MPF ${Date.now()}`,
      modelId: "p-median-us",
      inputs: { p: 1, distanceBands: [250, 500, 750], capacityMode: "none", uniformCapacity: null, warehouseOverrides: [], customerOverrides: [], gap: 0, timeLimitSec: 120 },
    },
  });
  expect(resp.status()).toBe(201);
  return (await resp.json()).id as number;
}

test.describe("MPF-1 — Run status and background solve", () => {
  for (const width of [1440, 1024]) {
    test(`Keep working: Run says why, and the chip reopens the overlay (${width}px)`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width, height: 900 });
      await registerAndGoHome(page);
      const id = await createScenario(page);
      try {
        await page.goto(`/chapter-3?scenario=${id}`);
        await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: 10_000 });
        await page.route("**/scenarios/*/solve", route =>
          route.request().method() === "POST"
            ? route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify({ jobId: 987654 }) })
            : route.fallback());
        await page.route("**/scenarios/*/solve-jobs/*", async route => {
          await new Promise(r => setTimeout(r, STALL_MS));
          await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
        });
        await page.getByTestId("button-run-optimizer").click();
        await expect(page.getByTestId("solve-progress-overlay")).toBeVisible({ timeout: 15_000 });
        await page.getByTestId("solve-progress-keep-working").click();
        await expect(page.getByTestId("solve-progress-overlay")).toHaveCount(0);

        const reason = page.getByTestId("run-optimizer-reason");
        await expect(reason).toBeVisible();
        await expect(reason).toContainText("Solving… (started");
        await expect(page.getByTestId("button-run-optimizer")).toBeDisabled();

        await page.getByTestId("scenario-chip-solving").click();
        await expect(page.getByTestId("solve-progress-overlay")).toBeVisible();
      } finally {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await page.request.delete(`/api/scenarios/${id}`);
      }
    });
  }
});

const here = path.dirname(fileURLToPath(import.meta.url));
const loadFixture = (modelId: string) => JSON.parse(fs.readFileSync(path.join(here, "fixtures/solved", `${modelId}.json`), "utf8"));

async function createModelScenario(page: Page, modelId: string): Promise<string> {
  const create = await page.request.post("/api/scenarios", { data: { name: `E2E MPF-2 ${modelId}`, modelId, inputs: SOLVED_MODEL_INPUTS[modelId] } });
  expect(create.status(), await create.text()).toBe(201);
  const id = String((await create.json()).id);
  if (modelId === "super-model") {
    const imp = await page.request.post(`/api/scenarios/${id}/network/import?mode=replace`, { data: JSON.parse(fs.readFileSync(SUPER_SAMPLE_PATH, "utf8")) });
    expect(imp.status(), await imp.text()).toBe(200);
  }
  return id;
}

test.describe("MPF-2 — sidebar and header", () => {
  test("F7 and F14: a pre-run Results entry opens NoResultsNotice; Tab from the scenario row reaches its visible menu", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await registerAndGoHome(page);
    const id = await createScenario(page);
    try {
      await page.goto(`/chapter-3?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: 10_000 });
      const output = page.getByTestId("sidebar-output-output-map");
      await expect(output).toHaveAttribute("aria-disabled", "true");
      await output.click({ force: true }); // Playwright treats aria-disabled as not-enabled; a student can still click it (F7)
      await expect(page.getByTestId("no-results-notice")).toBeVisible();

      const menu = page.getByTestId(`button-scenario-menu-${id}`);
      await expect(menu).toBeVisible();
      await page.getByTestId(`sidebar-scenario-${id}`).focus();
      await page.keyboard.press("Tab");
      await expect(menu).toBeFocused();
    } finally {
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });

  for (const chapter of CHAPTERS) {
    test(`F16: ${chapter.modelId} title is whole at 1440, 1024 and 768 with a two-run stepper`, async ({ page }) => {
      test.setTimeout(90_000);
      await registerAndGoHome(page);
      const id = await createModelScenario(page, chapter.modelId);
      const state = { n: 0, served0: 0 };
      try {
        await page.route(`**/api/scenarios/${id}/solve`, route =>
          route.request().method() === "POST" ? route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify({ jobId: 987002 }) }) : route.fallback());
        await page.route(`**/api/scenarios/${id}/solve-jobs/*`, route => {
          const now = Date.now();
          return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
            id: 987002, status: "succeeded", error: null, errorCode: null, errorMessage: null, resultSummary: null,
            queuedAt: new Date(now - 2000).toISOString(), startedAt: new Date(now - 1500).toISOString(), finishedAt: new Date(now).toISOString() }) });
        });
        const base = loadFixture(chapter.modelId);
        const seeds = [0, 1].map(i => ({ result: { ...base, objective: (base.objective ?? 0) + i }, solvedAt: new Date(Date.now() + i * 60_000).toISOString() }));
        await page.route(`**/api/scenarios/${id}`, async route => {
          if (route.request().method() !== "GET") return route.fallback();
          const body = await (await route.fetch()).json();
          if (state.n === 0) state.served0++;
          await route.fulfill({ json: { ...body, ...seeds[state.n], stale: false } });
        });
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(`${chapter.path}?scenario=${id}`);
        await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: 15_000 });
        // Flip to the second run only after the first seed was actually served, or a slow page load reads the second as its first.
        await expect.poll(() => state.served0, { timeout: 15_000 }).toBeGreaterThan(0);
        await expect(page.getByTestId("scenario-chip-name")).toBeVisible();
        state.n = 1;
        await page.getByTestId("button-run-optimizer").click();
        await expect(page.getByTestId("text-result-history-position")).toHaveText("Run 2 of 2", { timeout: 30_000 });
        const h1 = page.getByTestId("workspace-chapter-title");
        for (const width of [1440, 1024, 768]) {
          await page.setViewportSize({ width, height: width === 768 ? 1024 : 900 });
          await expect(h1).toBeVisible();
          const whole = await h1.evaluate(el => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1);
          expect(whole, `${chapter.title} at ${width}px`).toBe(true);
        }
      } finally {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await page.request.delete(`/api/scenarios/${id}`);
      }
    });
  }
});

test.describe("MPF-3 — map markers and legend", () => {
  test("F13: Input Map markers are one tab stop; arrows move it; Escape returns to the map", async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await registerAndGoHome(page);
    const id = await createModelScenario(page, "p-median-us");
    try {
      await page.goto(`/chapter-3?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: 10_000 });
      await page.getByTestId("sidebar-input-input-map").click();
      const map = page.locator('[data-testid="input-map-tab"] .leaflet-container');
      await expect(map).toBeVisible({ timeout: 15_000 });
      const icons = map.locator(".leaflet-marker-icon[tabindex]");
      await expect.poll(() => icons.count(), { timeout: 15_000 }).toBeGreaterThan(50);
      await expect(map.locator('.leaflet-marker-icon[tabindex="0"]')).toHaveCount(1);

      // Tab from the map container lands on the one marker stop; a second Tab leaves the markers.
      await map.focus();
      await page.keyboard.press("Tab");
      const stop = map.locator('.leaflet-marker-icon[tabindex="0"]');
      await expect(stop).toBeFocused();
      const before = await stop.getAttribute("title");
      const beforeBox = await stop.boundingBox();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowDown");
      const after = map.locator('.leaflet-marker-icon[tabindex="0"]');
      await expect(after).toHaveCount(1);
      await expect(after).toBeFocused();
      const afterBox = await after.boundingBox();
      expect(afterBox!.x !== beforeBox!.x || afterBox!.y !== beforeBox!.y || before !== (await after.getAttribute("title"))).toBe(true);
      await page.keyboard.press("Escape");
      await expect(map).toBeFocused();
    } finally {
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });

  test("F13/F15: Result-map markers are named, and the legend starts collapsed at 1024 without covering a marker", async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1024, height: 900 });
    await registerAndGoHome(page);
    const id = await createModelScenario(page, "p-median-us");
    try {
      await seedSolvedResult(page, id, loadFixture("p-median-us"));
      await page.goto(`/chapter-3?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: 10_000 });
      await page.getByTestId("sidebar-output-output-map").click();
      const tab = page.getByTestId("output-map-tab");
      await expect(tab).toBeVisible({ timeout: 15_000 });
      await expect(tab.locator('.leaflet-marker-icon[title^="Warehouse "]').first()).toBeAttached({ timeout: 15_000 });
      await expect(tab.locator('.leaflet-marker-icon[tabindex="0"]')).toHaveCount(1);

      await expect(tab.getByTestId("map-legend-toggle")).toHaveAttribute("aria-expanded", "false");
      const lb = (await tab.getByTestId("map-legend").boundingBox())!;
      const covered = await tab.locator(".leaflet-marker-icon").evaluateAll((els, l) => els.filter(el => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.left < l.x + l.width && r.right > l.x && r.top < l.y + l.height && r.bottom > l.y;
      }).map(el => el.getAttribute("title")), lb);
      expect(covered, "markers under the collapsed legend").toEqual([]);
    } finally {
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });
});

test.describe("MPF-4 — Compare picker and term tooltips", () => {
  test("F19/F11: terms open their definition on focus; the picker says why a scenario is ineligible", async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await registerAndGoHome(page);
    const id = await createModelScenario(page, "p-median-us");
    const id2 = await createModelScenario(page, "p-median-us");
    const solved = loadFixture("p-median-us");
    try {
      await seedSolvedResult(page, id, solved);
      // The list row of the second scenario reads as solved-then-edited (stale); only the list is rewritten.
      await page.route(url => url.pathname === "/api/scenarios", async route => {
        if (route.request().method() !== "GET") return route.fallback();
        const response = await route.fetch();
        const rows = await response.json();
        await route.fulfill({ response, json: rows.map((r: { id: number }) => (String(r.id) === id ? { ...r, result: solved, stale: false } : String(r.id) === id2 ? { ...r, result: solved, stale: true } : r)) });
      });
      await page.goto(`/chapter-3?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: 10_000 });

      const expectTermTooltip = async (testId: string, text: RegExp) => {
        const term = page.getByTestId(testId).first();
        await expect(term).toBeVisible({ timeout: 15_000 });
        await term.focus();
        await expect(page.getByRole("tooltip").filter({ hasText: text }).first()).toBeVisible();
        await page.keyboard.press("Escape");
      };

      await page.getByTestId("sidebar-output-cost-summary").click();
      await expectTermTooltip("term-quality", /proved this plan is the best possible/);
      await page.getByTestId("sidebar-output-service-stats").click();
      await expectTermTooltip("term-distance-band", /range of distances from a site/);
      await page.getByTestId("sidebar-output-compare").click();
      await expect(page.getByTestId(`compare-hint-${id2}`)).toHaveText("(inputs changed, run again)");
      await expect(page.locator(`[data-testid="compare-toggle-${id2}"] input`)).toBeDisabled();
      await expectTermTooltip("term-quality", /proved this plan is the best possible/);
    } finally {
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await page.request.delete(`/api/scenarios/${id}`);
      await page.request.delete(`/api/scenarios/${id2}`);
    }
  });
});

test.describe("MPF-5 — WatBot starters lead with the open view", () => {
  test("F18/D-2: view-first starters; a generic starter sends the marker, an authored one does not", async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await registerAndGoHome(page);
    const id = await createModelScenario(page, "p-median-us");
    await seedSolvedResult(page, id, loadFixture("p-median-us")); // the Result map needs a result to open
    // The ask endpoint is stubbed: no real model call, no spend. The request body is what we observe.
    const sse = (e: string, d: unknown) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`;
    await page.route("**/api/watbot/status", r => r.fulfill({ json: { available: true, studentRemaining: 50, studentResetAt: null, projectCapReached: false } }));
    await page.route(/\/api\/watbot\/conversations(\?.*)?$/, r => r.request().method() === "POST"
      ? r.fulfill({ status: 201, json: { id: 78, modelId: "p-median-us", title: "New conversation", updatedAt: new Date().toISOString() } })
      : r.fulfill({ json: [] }));
    const asks: Record<string, unknown>[] = [];
    await page.route("**/api/watbot/conversations/78/messages", r => {
      asks.push(r.request().postDataJSON());
      return r.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: sse("block", { text: "Stubbed.", citations: [] }) + sse("done", { messageId: 902 }) });
    });
    try {
      await page.goto(`/chapter-3?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: 10_000 });
      await page.getByTestId("button-watbot").click();
      const panel = page.getByTestId("watbot-panel");
      const first = () => panel.getByRole("button", { name: /^Q1/ });

      await page.getByTestId("sidebar-input-distances").click();
      await expect(first()).toContainText("Explain what Distances shows and how I should read it.");
      await expect(first()).toContainText("For this view");
      await page.getByTestId("sidebar-output-output-map").click();
      await expect(first()).toContainText("For this view");
      await expect(first()).not.toContainText("Explain what");
      await page.getByTestId("sidebar-input-optimization-parameters").click();
      await expect(first()).toContainText("For this view");

      // Generic starter on Distances: the ask carries the marker.
      await page.getByTestId("sidebar-input-distances").click();
      await first().click();
      await expect(panel.getByTestId("watbot-messages")).toContainText("Stubbed.");
      expect(asks).toHaveLength(1);
      expect(asks[0]).toMatchObject({ question: "Explain what Distances shows and how I should read it.", starter: "view-generic" });
    } finally {
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });
});

test.describe("MPF-6 — table scroll cue and row-aware names", () => {
  test("F20: a table wider than its panel shows a right cue and is a focusable region until scrolled to the end", async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1024, height: 768 });
    await registerAndGoHome(page);
    const id = await createModelScenario(page, "super-model");
    try {
      await page.goto(`/super-model?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: 10_000 });
      await page.getByTestId("sidebar-input-plantProducts").click();
      const tab = page.getByTestId("workspace-page");
      const wrap = tab.locator('[data-scroll-more="right"]');
      await expect(wrap).toBeVisible();
      const body = tab.getByRole("region", { name: "Table, scrolls sideways" }); // stable across the wrapper's data-scroll-more changes
      await expect(body).toHaveAttribute("tabindex", "0");
      await expect(wrap.getByTestId("data-table-scroll-cue")).toBeVisible();
      await body.evaluate(el => { el.scrollLeft = el.scrollWidth; });
      await expect(tab.locator('[data-scroll-more="right"]')).toHaveCount(0);
      const last = body.locator("thead th").last();
      const [lb, bb] = await Promise.all([last.boundingBox(), body.boundingBox()]);
      expect(lb!.x + lb!.width).toBeLessThanOrEqual(bb!.x + bb!.width + 1);
    } finally {
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });

  test("N1: ch3 Distances override inputs each have a distinct accessible name", async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await registerAndGoHome(page);
    const id = await createModelScenario(page, "p-median-us");
    try {
      await page.goto(`/chapter-3?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: 10_000 });
      await page.getByTestId("sidebar-input-distances").click();
      const inputs = page.locator('[data-testid^="input-distance-"]');
      await expect(inputs).toHaveCount(100, { timeout: 15_000 });
      const names = await inputs.evaluateAll(els => els.map(e => e.getAttribute("aria-label") ?? ""));
      expect(names.every(n => n.length > 0)).toBe(true);
      expect(new Set(names).size).toBe(100);
    } finally {
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });
});

async function savedInputs(page: Page, id: string | number): Promise<Record<string, any>> {
  const r = await page.request.get(`/api/scenarios/${id}`);
  expect(r.ok()).toBe(true);
  return (await r.json()).inputs;
}

/** Opens `addBtn`'s form and asserts it sits within 80 px under the button, not under the table's last row. */
async function openFormUnderButton(page: Page, btn: string, form: string): Promise<void> {
  const b = (await page.getByTestId(btn).boundingBox())!;
  await page.getByTestId(btn).click();
  const f = (await page.getByTestId(form).boundingBox())!;
  expect(f.y).toBeGreaterThanOrEqual(b.y + b.height - 1);
  expect(f.y - (b.y + b.height)).toBeLessThanOrEqual(80);
}

test.describe("MPF-7 — add-override forms use named pickers", () => {
  const cases = [
    { name: "ch3 Distances", model: "p-median-us", path: "/chapter-3", sidebar: "sidebar-input-distances", key: "distanceOverrides", prefix: "distance", fromSearch: "Alle", toSearch: "Dal", value: "321" },
    { name: "ch9 JADE Distances", model: "two-echelon-jade-us", path: "/chapter-9/jade", sidebar: "sidebar-input-distances", key: "distanceOverrides", prefix: "jadedistance", fromSearch: "Ashland", toSearch: "Los Angeles", value: "321" },
    { name: "ch5 transport Lane costs", model: "transport-coal", path: "/chapter-5/transport", sidebar: "sidebar-input-laneCosts", key: "laneCostOverrides", prefix: "lanecost", fromSearch: "Pikeville", toSearch: "Los Angeles", value: "7" },
  ];
  for (const c of cases) {
    test(`F17: ${c.name} form opens under its button, shows city names with the id below, and saves canonical ids`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width: 1440, height: 900 });
      await registerAndGoHome(page);
      const id = await createModelScenario(page, c.model);
      try {
        await page.goto(`${c.path}?scenario=${id}`);
        await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: 10_000 });
        await page.getByTestId(c.sidebar).click();
        await openFormUnderButton(page, `button-add-${c.prefix}-row`, `add-${c.prefix}-row-form`);
        // Search lists the city with its id as the quiet mono line.
        await page.getByTestId(`input-new-${c.prefix}-from`).click();
        await page.locator("[data-radix-popper-content-wrapper] [cmdk-input]").fill(c.fromSearch);
        const first = page.locator("[data-radix-popper-content-wrapper] [cmdk-item]").first();
        await expect(first).toContainText(c.fromSearch);
        await expect(first.locator(".font-mono")).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(page.locator("[data-radix-popper-content-wrapper]")).toHaveCount(0);
        const from = await pickEntity(page, `input-new-${c.prefix}-from`, c.fromSearch);
        const to = await pickEntity(page, `input-new-${c.prefix}-to`, c.toSearch);
        await page.getByTestId(`input-new-${c.prefix}-value`).fill(c.value);
        await autosaved(page, () => page.getByTestId(`button-add-${c.prefix}-confirm`).click());
        const fromId = from.split("\n").pop()!.trim();
        const toId = to.split("\n").pop()!.trim();
        const rows = (await savedInputs(page, id))[c.key] as { fromId: string; toId: string }[];
        expect(rows.some(r => r.fromId === fromId && r.toId === toId), JSON.stringify({ rows, fromId, toId })).toBe(true);
      } finally {
        await page.request.delete(`/api/scenarios/${id}`);
      }
    });
  }

  test("F17: Super's add dialog uses searchable pickers (keyboard-only works, popover stacks above the dialog)", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await registerAndGoHome(page);
    const id = await createModelScenario(page, "super-model");
    // Free one pair so the add is not a duplicate: drop wh-2 -> customer-3 (Chicago) from the draft.
    const sample = JSON.parse(fs.readFileSync(SUPER_SAMPLE_PATH, "utf8"));
    sample.distanceOverrides = sample.distanceOverrides.filter((o: { fromId: string; toId: string }) => !(o.fromId === "wh-2" && o.toId === "customer-3"));
    const imp = await page.request.post(`/api/scenarios/${id}/network/import?mode=replace`, { data: sample });
    expect(imp.status(), await imp.text()).toBe(200);
    try {
      await page.goto(`/super-model?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: 10_000 });
      await page.getByTestId("sidebar-input-distances").click();
      await page.getByTestId("super-distanceOverrides-add").click();
      const dialog = page.getByTestId("super-add-dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog.locator("select#super-add-fromId")).toHaveCount(0);
      // Pointer: the list shows a city with its id below, typing narrows it.
      await page.getByTestId("super-add-fromId").click();
      await page.locator("[data-radix-popper-content-wrapper] [cmdk-input]").fill("New York");
      const opt = page.locator("[data-radix-popper-content-wrapper] [cmdk-item]").first();
      await expect(opt).toContainText("New York City");
      await expect(opt.locator(".font-mono")).toHaveText("wh-2");
      // The popover renders above the dialog: the element at its centre belongs to the popover.
      const box = (await page.locator("[data-radix-popper-content-wrapper] [cmdk-root]").boundingBox())!;
      const topmostInPopover = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest("[cmdk-root]"), { x: box.x + box.width / 2, y: box.y + box.height / 2 });
      expect(topmostInPopover).toBe(true);
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-radix-popper-content-wrapper]")).toHaveCount(0);
      await expect(dialog).toBeVisible(); // Escape closes the popover first, not the dialog
      // Keyboard only: Enter on the trigger, type, ArrowDown, Enter.
      const fromTrigger = page.getByTestId("super-add-fromId");
      await fromTrigger.focus();
      await page.keyboard.press("Enter");
      await page.keyboard.type("New York");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await expect(fromTrigger).toHaveText(/New York City/);
      await expect(page.locator("[data-radix-popper-content-wrapper]")).toHaveCount(0);
      const toTrigger = page.getByTestId("super-add-toId");
      await toTrigger.focus();
      await page.keyboard.press("Enter");
      await page.keyboard.type("Chicago");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await expect(toTrigger).toHaveText(/Chicago/);
      await dialog.getByTestId("super-add-miles").fill("654");
      await autosaved(page, () => dialog.getByTestId("super-add-confirm").click());
      const rows = (await savedInputs(page, id)).distanceOverrides as { fromId: string; toId: string; miles: number }[];
      expect(rows.find(r => r.fromId === "wh-2" && r.toId === "customer-3")?.miles).toBe(654);
      // A 100-customer list scrolls with the mouse wheel inside the modal dialog (the dialog's scroll lock must not eat it).
      await page.getByTestId("sidebar-input-demand").click();
      await page.getByTestId("super-demand-add").click();
      await page.getByTestId("super-add-customerId").click();
      const list = page.locator("[data-radix-popper-content-wrapper] [cmdk-list]");
      await expect(list).toBeVisible();
      await list.hover();
      await page.mouse.wheel(0, 300);
      await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    } finally {
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });
});

/**
 * MPF-9 (re-critique): N1 compact autosave error, F10 solve-stop note, F13 map tab stops, F20 scroll cue,
 * N2 empty Super run reason, N3 no-plan card on every result tab, N13 stale-tag contrast.
 */
test.describe("MPF-9", () => {
  for (const width of [1440, 1024]) {
    test(`N1: a failed autosave is a compact chip; header height and scenario name are unchanged; sentence shown once (${width}px)`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width, height: 900 });
      await registerAndGoHome(page);
      const id = await createScenario(page);
      try {
        await page.goto(`/chapter-3?scenario=${id}`);
        await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: 10_000 });
        const header = page.locator("header.scnd-band");
        const name = page.getByTestId("scenario-chip-name");
        const measure = async () => ({
          h: (await header.boundingBox())!.height,
          nameW: (await name.boundingBox())!.width,
          whole: await name.evaluate(el => el.scrollWidth <= el.clientWidth + 1),
        });
        const before = await measure();
        const sentence = "Server rejected this change for testing.";
        await page.route(`**/api/scenarios/${id}`, route =>
          route.request().method() === "PATCH"
            ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: sentence }) })
            : route.fallback());
        await page.getByTestId("sidebar-input-optimization-parameters").click();
        const thumb = page.getByTestId("slider-p-value").getByRole("slider");
        await thumb.focus();
        await thumb.press("ArrowRight");
        await expect(page.getByTestId("autosave-status")).toHaveAttribute("data-status", "error", { timeout: 15_000 });
        await expect(page.getByTestId("button-autosave-retry")).toBeVisible();
        const after = await measure();
        expect(after.h).toBe(before.h);
        expect(after.nameW).toBeGreaterThanOrEqual(before.nameW);
        expect(after.whole).toBe(before.whole);
        await expect(page.getByText(sentence)).toHaveCount(1);
        await expect(page.getByTestId("run-optimizer-reason")).toContainText(sentence);
      } finally {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await page.request.delete(`/api/scenarios/${id}`);
      }
    });
  }
  test("F13: the Result map costs at most 3 Tab presses to pass, and no customer/lane path is a tab stop", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await registerAndGoHome(page);
    const id = await createModelScenario(page, "p-median-us");
    try {
      await seedSolvedResult(page, id, loadFixture("p-median-us"));
      await page.goto(`/chapter-3?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: 10_000 });
      await page.getByTestId("sidebar-output-output-map").click();
      const tab = page.getByTestId("output-map-tab");
      await expect(tab.locator('.leaflet-marker-icon[title^="Warehouse "]').first()).toBeAttached({ timeout: 15_000 });
      await expect.poll(() => tab.locator("path.leaflet-interactive").count(), { timeout: 15_000 }).toBeGreaterThan(50);
      await tab.locator(".leaflet-container").focus();
      let presses = 0;
      for (; presses < 10; presses++) {
        await page.keyboard.press("Tab");
        if (await page.evaluate(() => !document.querySelector('[data-testid="output-map-tab"] .leaflet-container')!.contains(document.activeElement))) { presses++; break; }
      }
      expect(presses).toBeLessThanOrEqual(3);
    } finally {
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });
  test("F10: while a solve runs in the background the visible line says it cannot be stopped and ends by itself", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await registerAndGoHome(page);
    const id = await createScenario(page);
    try {
      await page.goto(`/chapter-3?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: 10_000 });
      await page.route("**/scenarios/*/solve", route =>
        route.request().method() === "POST"
          ? route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify({ jobId: 987655 }) })
          : route.fallback());
      await page.route("**/scenarios/*/solve-jobs/*", async route => {
        await new Promise(r => setTimeout(r, STALL_MS));
        await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
      });
      await page.getByTestId("button-run-optimizer").click();
      await expect(page.getByTestId("solve-progress-overlay")).toBeVisible({ timeout: 15_000 });
      await page.getByTestId("solve-progress-keep-working").click();
      await expect(page.getByTestId("run-optimizer-reason")).toContainText("can't be stopped; ends by itself within Max time");
      await expect(page.getByTestId("run-optimizer-reason")).toContainText("Solving… (started");
    } finally {
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });

  test("F20: Super Plant Capability at 1024 shows a visible 'Scroll →' hint that goes away at the far edge", async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1024, height: 768 });
    await registerAndGoHome(page);
    const id = await createModelScenario(page, "super-model");
    try {
      await page.goto(`/super-model?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: 10_000 });
      await page.getByTestId("sidebar-input-plantProducts").click();
      const body = page.getByRole("region", { name: "Table, scrolls sideways" });
      const hint = page.getByTestId("data-table-scroll-hint");
      await expect(hint).toBeVisible();
      await expect(hint).toHaveText("Scroll →");
      const [hb, bb] = await Promise.all([hint.boundingBox(), body.boundingBox()]);
      expect(hb!.x + hb!.width).toBeLessThanOrEqual(bb!.x + bb!.width);
      expect(hb!.x).toBeGreaterThanOrEqual(bb!.x);
      await page.screenshot({ path: process.env.MPF9_SHOT ?? "test-results/mpf9-f20.png" });
      await body.evaluate(el => { el.scrollLeft = el.scrollWidth; });
      await expect(hint).toHaveCount(0);
    } finally {
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });

  test("N2: an empty Super scenario says to import a network, and the action opens the import", async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await registerAndGoHome(page);
    const create = await page.request.post("/api/scenarios", { data: { name: "E2E MPF-9 empty super", modelId: "super-model", inputs: SOLVED_MODEL_INPUTS["super-model"] } });
    expect(create.status(), await create.text()).toBe(201);
    const id = String((await create.json()).id);
    try {
      await page.goto(`/super-model?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: 10_000 });
      await page.getByTestId("sidebar-input-optimization-parameters").click();
      const reason = page.getByTestId("run-optimizer-reason");
      await expect(reason).toContainText("Import a network to run the optimizer");
      await expect(reason).not.toContainText("can't exceed");
      await page.getByTestId("run-reason-import").click();
      await expect(page.getByTestId("super-import-file")).toBeAttached();
    } finally {
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });

  test("N3: every ch3 result tab shows the same no-plan card with the cause and Change settings", async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await registerAndGoHome(page);
    const id = await createModelScenario(page, "p-median-us");
    try {
      const noPlan = { ...loadFixture("p-median-us"), status: "infeasible", solutionStatus: "infeasible", terminationReason: "infeasible", objective: 0, edges: [], metrics: {}, details: { openWarehouseIds: [] }, infeasibilityReason: "Model is infeasible" };
      await seedSolvedResult(page, id, noPlan);
      await page.goto(`/chapter-3?scenario=${id}`);
      await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: 10_000 });
      const entries = ["cost-summary", "service-stats", "open-warehouses", "customer-assignments", "compare"];
      for (const e of entries) {
        await page.getByTestId(`sidebar-output-${e}`).click();
        const card = page.getByTestId("no-plan-card");
        await expect(card, e).toBeVisible();
        await expect(card).toContainText("No plan meets these settings");
        await expect(page.getByTestId("no-plan-card-cause")).not.toBeEmpty();
        await expect(page.getByTestId("button-change-settings")).toBeVisible();
      }
    } finally {
      await page.request.delete(`/api/scenarios/${id}`);
    }
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`N13: the 'inputs changed' tag has at least 4.5:1 contrast (${scheme})`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.addInitScript(t => localStorage.setItem("nos:theme-pref", t), scheme);
      await registerAndGoHome(page);
      const id = await createModelScenario(page, "p-median-us");
      try {
        await page.route(`**/api/scenarios/${id}`, async route => {
          if (route.request().method() !== "GET") return route.fallback();
          const response = await route.fetch();
          await route.fulfill({ response, json: { ...(await response.json()), result: loadFixture("p-median-us"), stale: true, solvedAt: new Date().toISOString() } });
        });
        await page.goto(`/chapter-3?scenario=${id}`);
        const tag = page.getByTestId("sidebar-results-stale-tag");
        await expect(tag).toBeVisible({ timeout: 15_000 });
        const ratio = await tag.evaluate(el => {
          const parse = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
          const over = (fg: number[], bg: number[]) => { const a = fg[3] ?? 1; return [0, 1, 2].map(i => fg[i] * a + bg[i] * (1 - a)); };
          let bg = [255, 255, 255];
          const chain: Element[] = []; for (let n: Element | null = el; n; n = n.parentElement) chain.unshift(n);
          for (const n of chain) { const c = parse(getComputedStyle(n).backgroundColor); if (c.length >= 3 && (c[3] ?? 1) > 0) bg = over(c, bg); }
          const fg = over(parse(getComputedStyle(el).color), bg);
          const lum = (c: number[]) => { const [r, g, b] = c.map(v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
          const [l1, l2] = [lum(fg), lum(bg)].sort((a, b) => b - a);
          return (l1 + 0.05) / (l2 + 0.05);
        });
        console.log(`N13 ${scheme} contrast`, ratio.toFixed(2));
        expect(ratio).toBeGreaterThanOrEqual(4.5);
      } finally {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await page.request.delete(`/api/scenarios/${id}`);
      }
    });
  }
  // MPF-9 tests end
});
