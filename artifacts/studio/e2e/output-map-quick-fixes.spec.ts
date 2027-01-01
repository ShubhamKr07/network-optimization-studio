/**
 * OMQ-4 — real-browser QA for the Output Map quick fixes (OMQ-1 bounds, OMQ-2 lane tooltip
 * pane, OMQ-3 icon buttons / no open-sites caption), in LIGHT and DARK.
 *
 * MPR-6: the bounds, gap, solver and timing now live in the result card's collapsed "Solver
 * details" (above the map), and the narrative is the card's lead sentence (no info popover), so
 * `openOutputMap` expands the details and the map-overlay / popover checks were rewritten.
 *
 * Results are SEEDED (helpers/seedSolvedResult.ts + fixtures/solved/*.json, with the bound fields
 * overridden per case): the real solver never runs. Screenshots go to E2E_SHOTS_DIR when set.
 * Target: E2E_BASE_URL (NEVER run without it — see e2e/CLAUDE.md).
 *
 * Every check can fail: the optimal case compares the bounds box against the metric box's own text,
 * the PNG case asserts the bounds sit OUTSIDE the captured map node, and the tooltip case asserts
 * it really found a lane (not a marker) before reading the pane.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect, type Locator, type Page } from "./fixtures";
import { registerAccount } from "./helpers/registerAccount";
import { seedSolvedResult } from "./helpers/seedSolvedResult";
import { SOLVED_MODEL_INPUTS } from "./helpers/solvedModelInputs";
import { CHAPTERS } from "../src/lib/chapters";

const T = 10_000;
const here = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = process.env.E2E_SHOTS_DIR ?? "";
const loadFixture = (modelId: string) => JSON.parse(fs.readFileSync(path.join(here, "fixtures/solved", `${modelId}.json`), "utf8"));
const chapterPath = (modelId: string) => CHAPTERS.find(c => c.modelId === modelId)!.path;
const OUT = '[data-testid="output-map-tab"]';

async function setTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await page.addInitScript(t => localStorage.setItem("nos:theme-pref", t), theme);
}

async function register(page: Page): Promise<void> {
  const email = `e2e-omq4-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`;
  const resp = await registerAccount(page.request, { data: { email, password: "correcthorse1", acceptTerms: true } });
  expect(resp.status()).toBe(201);
  await page.goto("/");
  await expect(page.getByTestId("text-user-email")).toBeVisible({ timeout: 8_000 });
}

/** Creates a scenario, seeds `result` and opens its Output Map. Returns the scenario id for cleanup. */
async function openOutputMap(page: Page, modelId: string, result: Record<string, unknown>, opts: { lanes?: boolean } = {}): Promise<string> {
  const create = await page.request.post("/api/scenarios", { data: { name: `E2E OMQ-4 ${modelId}`, modelId, inputs: SOLVED_MODEL_INPUTS[modelId] } });
  expect(create.status(), await create.text()).toBe(201);
  const id = String((await create.json()).id);
  await seedSolvedResult(page, id, result);
  await page.goto(`${chapterPath(modelId)}?scenario=${id}`);
  await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
  await page.getByTestId("sidebar-output-output-map").click({ timeout: T });
  await expect(page.getByTestId("output-map-tab")).toBeVisible({ timeout: 15_000 });
  // MPR-6: "Solver details" is collapsed by default; the bounds/metric checks below read inside it.
  await expect(page.getByTestId("solver-details-toggle")).toHaveAttribute("aria-expanded", "false", { timeout: T });
  await page.getByTestId("solver-details-toggle").click({ timeout: T });
  await expect(page.getByTestId("solver-details")).toBeVisible({ timeout: T });
  // Control: the page really is in the theme under test (a stored pref beats the OS scheme).
  const dark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
  expect(dark, "html.dark matches the theme under test").toBe(await page.evaluate(() => localStorage.getItem("nos:theme-pref")) === "dark");
  if (opts.lanes !== false) await expect.poll(() => page.locator(".leaflet-route-pane path").count(), { timeout: 15_000 }).toBeGreaterThan(0);
  return id;
}

const cleanup = (page: Page, id: string | null) => (id ? page.request.delete(`/api/scenarios/${id}`).catch(() => {}) : Promise.resolve());

/** The exact Objective value (Solver details, same formatter as the bounds), verbatim. */
const metricObjective = (page: Page): Locator =>
  page.getByTestId("output-map-objective-exact").locator("span.font-mono");

/** First number in a formatted objective ("29.87B", "70.42%", "1,234") as a plain float. */
const firstNumber = (s: string): number => parseFloat((s.match(/[\d,]*\.?\d+/)?.[0] ?? "NaN").replace(/,/g, ""));

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, name) });
}

for (const theme of ["light", "dark"] as const) {
  test.describe(`OMQ-4 Output Map quick fixes — ${theme}`, () => {
    test.use({ actionTimeout: 15_000 });

    test.beforeEach(async ({ page }) => {
      test.setTimeout(90_000);
      await setTheme(page, theme);
      await register(page);
    });

    test("bounds box on an optimal solve: Upper == Lower == the metric box Objective, gap 0.00% (proven optimal)", async ({ page }) => {
      let id: string | null = null;
      try {
        id = await openOutputMap(page, "p-median-us", loadFixture("p-median-us"));
        const objective = (await metricObjective(page).textContent())!.trim();
        expect(objective.length, "metric box shows an Objective").toBeGreaterThan(0);
        // Independent anchor: the fixture objective 29873735731 (demand-miles), formatted by hand.
        expect(objective, "metric box Objective is the fixture value, formatted by hand").toBe("29,873,735,731 demand-mi");
        await expect(page.getByTestId("output-map-bound-upper")).toHaveText("29,873,735,731 demand-mi");
        await expect(page.getByTestId("output-map-bound-upper")).toHaveText(objective);
        await expect(page.getByTestId("output-map-bound-lower")).toHaveText(objective);
        await expect(page.getByTestId("output-map-bound-gap")).toHaveText("0.00% (proven optimal)");
        await shot(page, `bounds-optimal-${theme}.png`);
      } finally { await cleanup(page, id); }
    });

    test("seeded feasible + achievedGap, minimise (p-median-us): Upper = objective, Lower = objective x (1 - gap), no 'proven optimal'", async ({ page }) => {
      let id: string | null = null;
      try {
        const base = loadFixture("p-median-us");
        id = await openOutputMap(page, "p-median-us", { ...base, status: "feasible", solutionStatus: "feasible", terminationReason: "time_limit", achievedGap: 0.05 });
        const objective = (await metricObjective(page).textContent())!.trim();
        const upper = (await page.getByTestId("output-map-bound-upper").textContent())!.trim();
        const lower = (await page.getByTestId("output-map-bound-lower").textContent())!.trim();
        expect(upper, "Upper = the metric box Objective").toBe(objective);
        expect(lower, "Lower differs from Upper (gap 5%)").not.toBe(upper);
        // Same formatter, same unit suffix: compare the leading numbers (the lower bound is 95% of the objective).
        const ratio = firstNumber(lower) / firstNumber(upper);
        expect(ratio, `Lower/Upper ${lower}/${upper}`).toBeGreaterThan(0.949);
        expect(ratio).toBeLessThan(0.951);
        const gap = page.getByTestId("output-map-bound-gap");
        await expect(gap).toHaveText("5.00%");
        await expect(gap).not.toContainText("proven optimal");
        await shot(page, `bounds-feasible-min-${theme}.png`);
      } finally { await cleanup(page, id); }
    });

    test("seeded feasible with NO achievedGap, minimise (p-median-us): Upper = objective, Lower and Gap are \"—\"", async ({ page }) => {
      let id: string | null = null;
      try {
        const base = loadFixture("p-median-us");
        id = await openOutputMap(page, "p-median-us", { ...base, status: "feasible", solutionStatus: "feasible", terminationReason: "time_limit", achievedGap: null });
        const objective = (await metricObjective(page).textContent())!.trim();
        await expect(page.getByTestId("output-map-bounds")).toBeVisible({ timeout: T });
        await expect(page.getByTestId("output-map-bound-upper")).toHaveText(objective);
        await expect(page.getByTestId("output-map-bound-lower")).toHaveText("—");
        await expect(page.getByTestId("output-map-bound-gap")).toHaveText("—");
        await expect(page.getByTestId("output-map-bound-gap")).not.toContainText("proven optimal");
      } finally { await cleanup(page, id); }
    });

    test("seeded feasible + achievedGap, maximise (max-coverage-us coverage): Lower = objective, Upper = objective x (1 + gap), never a covered-demand number", async ({ page }) => {
      let id: string | null = null;
      try {
        const base = loadFixture("max-coverage-us"); // objective 70.42 (%), solverIncumbentObjective 54,946,145 (covered demand)
        id = await openOutputMap(page, "max-coverage-us", { ...base, status: "feasible", solutionStatus: "feasible", terminationReason: "time_limit", achievedGap: 0.01 });
        const objective = (await metricObjective(page).textContent())!.trim();
        const lower = (await page.getByTestId("output-map-bound-lower").textContent())!.trim();
        const upper = (await page.getByTestId("output-map-bound-upper").textContent())!.trim();
        expect(lower, "maximise: Lower = the metric box Objective").toBe(objective);
        expect(firstNumber(lower)).toBeCloseTo(70.42, 2);
        expect(firstNumber(upper), `Upper ${upper} = 70.42 x 1.01`).toBeCloseTo(71.12, 2);
        for (const text of [lower, upper]) expect(text, "never a raw covered-demand number").not.toMatch(/54,?946,?145|\d{3},\d{3}/);
        const gap = page.getByTestId("output-map-bound-gap");
        await expect(gap).toHaveText("1.00%");
        await shot(page, `bounds-feasible-max-${theme}.png`);
      } finally { await cleanup(page, id); }
    });

    test("bounds box is absent on an infeasible result", async ({ page }) => {
      let id: string | null = null;
      try {
        // Control: the optimal result renders the box (so "absent" below is a real change, not a broken selector).
        id = await openOutputMap(page, "p-median-us", loadFixture("p-median-us"));
        await expect(page.getByTestId("output-map-bounds")).toBeVisible({ timeout: T });
        await cleanup(page, id); id = null;

        const base = loadFixture("p-median-us");
        id = await openOutputMap(page, "p-median-us", { ...base, status: "infeasible", solutionStatus: "infeasible", terminationReason: "infeasible", objective: 0, solverIncumbentObjective: null, edges: [], details: {}, metrics: {} }, { lanes: false });
        await expect(page.getByTestId("output-map-no-incumbent")).toBeVisible({ timeout: T });
        await expect(page.getByTestId("output-map-bounds")).toHaveCount(0);
      } finally { await cleanup(page, id); }
    });

    test("Export PNG captures the map and the Objective box (as on screen), not the layer bar or buttons, and a PNG still downloads", async ({ page }) => {
      let id: string | null = null;
      try {
        id = await openOutputMap(page, "p-median-us", loadFixture("p-median-us"));
        const box = page.getByTestId("output-map-bounds");
        await expect(box).toBeVisible({ timeout: T });
        // MQF-1: the captured node is the map's container; it holds the map AND the Objective box, never the controls.
        const node = page.locator(`${OUT} > .relative`);
        await expect(node.locator(".leaflet-container")).toHaveCount(1);
        await expect(node.getByTestId("objective-box")).toHaveCount(1);
        for (const tid of ["output-map-toggles", "button-download-map-png", "button-copy-map-clipboard", "button-watbot"]) {
          await expect(node.getByTestId(tid).locator("xpath=ancestor-or-self::*[@data-export-exclude]"), `${tid} opts out of the PNG`).toHaveCount(1);
        }
        await expect(node.getByTestId("result-summary-box"), "MMO-3: the summary box is in the captured node").toHaveCount(1);
        const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), page.getByTestId("button-download-map-png").click({ timeout: T })]);
        const buf = fs.readFileSync((await dl.path())!);
        expect(buf.length, "downloaded PNG is non-empty").toBeGreaterThan(1000);
        expect(buf.subarray(0, 8).toString("hex"), "PNG signature").toBe("89504e470d0a1a0a");
      } finally { await cleanup(page, id); }
    });

    test("lane hover tooltip lives in the tooltip pane (z 650), fully opaque", async ({ page }) => {
      let id: string | null = null;
      try {
        id = await openOutputMap(page, "p-median-us", loadFixture("p-median-us"));
        await page.mouse.move(2, 2);
        // MPF-8 (root cause of the registered flake): the map settles with a one-time pan (map pane
        // translate3d(0,-27px) ~150 ms after the result mounts), so a lane point measured before it lands is
        // 27 px off the lane by the time the hover is read: the pointer sits on empty map, Leaflet closes the
        // sticky tooltip ~100 ms after opening it, and the opacity read lands mid fade-out ("0"). Measure only
        // once the map pane transform AND the first lane's box have been identical for 600 ms.
        const geometry = () => page.evaluate(() => {
          const p = document.querySelector('[data-testid="output-map-tab"] .leaflet-route-pane path') as SVGPathElement | null;
          const r = p?.getBoundingClientRect();
          return `${(document.querySelector('[data-testid="output-map-tab"] .leaflet-map-pane') as HTMLElement | null)?.style.transform}|${r ? [r.x, r.y, r.width, r.height].map(Math.round).join(",") : "none"}`;
        });
        let last = "", since = Date.now();
        await expect.poll(async () => {
          const g = await geometry();
          if (g !== last) { last = g; since = Date.now(); }
          return !g.endsWith("none") && Date.now() - since >= 600;
        }, { timeout: T, intervals: [100] }).toBe(true);
        // Find a point on a lane that nothing else (marker, box) covers.
        const spot = await page.locator(`${OUT} .leaflet-route-pane path`).evaluateAll(paths => {
          const k = document.querySelector('[data-testid="output-map-tab"] .leaflet-container')!.getBoundingClientRect();
          for (const p of paths as unknown as SVGPathElement[]) {
            const len = p.getTotalLength();
            const m = p.getScreenCTM();
            if (!m) continue;
            for (const f of [0.5, 0.4, 0.6, 0.3, 0.7]) {
              const pt = p.getPointAtLength(len * f);
              const x = pt.x * m.a + pt.y * m.c + m.e, y = pt.x * m.b + pt.y * m.d + m.f;
              if (x < k.x + 60 || x > k.x + k.width - 60 || y < k.y + 130 || y > k.y + k.height - 60) continue;
              if (document.elementFromPoint(x, y) === p) return { x, y };
            }
          }
          return null;
        });
        expect(spot, "a reachable point on a lane").not.toBeNull();
        await page.mouse.move(spot!.x - 3, spot!.y - 3);
        await page.mouse.move(spot!.x, spot!.y, { steps: 4 });
        // MPR-10b: the pointer's path can brush a customer dot, so select the LANE tooltip ("From → To") itself,
        // and let its fade-in finish before reading opacity (the registered flake read it at 0 mid-animation).
        const tip = page.locator(`${OUT} .leaflet-tooltip`).filter({ hasText: "→" }).last();
        await expect(tip).toBeVisible({ timeout: T });
        await expect(tip).toHaveCSS("opacity", "1", { timeout: T });
        const info = await tip.evaluate(el => {
          const pane = el.parentElement!;
          const chain: Array<{ opacity: string; filter: string }> = [];
          for (let n: Element | null = el; n && n !== document.documentElement; n = n.parentElement) {
            const cs = getComputedStyle(n);
            chain.push({ opacity: cs.opacity, filter: cs.filter });
          }
          const cs = getComputedStyle(el);
          const card = (() => { const s = document.createElement("span"); s.style.backgroundColor = "hsl(var(--card))"; document.body.appendChild(s); const v = getComputedStyle(s).backgroundColor; s.remove(); return v; })();
          return { paneClass: pane.className, paneZ: getComputedStyle(pane).zIndex, bg: cs.backgroundColor, card, opacity: cs.opacity, chain, text: (el.textContent ?? "").trim() };
        });
        expect(info.text.length, "the tooltip has content").toBeGreaterThan(0);
        // It is the LANE tooltip, not a marker's (markers share class/bg/pane): "From → To" plus a distance with a unit.
        await expect(tip).toHaveClass(/nos-map-tooltip/);
        expect(info.text, "lane tooltip names both ends").toContain("→");
        expect(info.text, "lane tooltip carries a distance with a unit").toMatch(/\d.*\b(mi|km)\b/);
        expect(info.paneClass, "lane tooltip is a child of the tooltip pane").toContain("leaflet-tooltip-pane");
        expect(info.paneZ).toBe("650");
        expect(info.bg, "background is the opaque --card colour (no alpha)").toBe(info.card);
        expect(info.bg).not.toMatch(/rgba|transparent/);
        expect(info.opacity).toBe("1");
        for (const c of info.chain) { expect(c.opacity, "no ancestor fades the tooltip").toBe("1"); expect(c.filter).toBe("none"); }
        await shot(page, `lane-tooltip-${theme}.png`);
      } finally { await cleanup(page, id); }
    });

    test("the lead sentence shows without a click; icon buttons have names and work by keyboard; caption gone", async ({ page }) => {
      let id: string | null = null;
      try {
        id = await openOutputMap(page, "p-median-us", loadFixture("p-median-us"));
        const summary = page.getByTestId("output-map-narrative-summary");
        await expect(summary).toBeVisible({ timeout: T });
        expect((await summary.textContent())!.trim().length).toBeGreaterThan(20);
        // MPR-6: the info popover and its button are gone.
        await expect(page.getByTestId("button-output-map-info")).toHaveCount(0);
        await expect(page.getByRole("button", { name: "About this result" })).toHaveCount(0);

        // Accessible names, no visible text, caption absent.
        await expect(page.getByRole("button", { name: "Export PNG" })).toHaveCount(1);
        await expect(page.getByRole("button", { name: "Copy to clipboard" })).toHaveCount(1);
        for (const tid of ["button-download-map-png", "button-copy-map-clipboard"]) {
          expect(((await page.getByTestId(tid).innerText()) ?? "").trim(), `${tid} is icon-only`).toBe("");
        }
        await expect(page.getByTestId("output-map-open-sites")).toHaveCount(0);
        await expect(page.getByText(/^Open warehouses:/)).toHaveCount(0);
        await shot(page, `result-card-${theme}.png`);

        // Download by keyboard (focus + Enter) really downloads a PNG.
        await page.getByTestId("button-download-map-png").focus();
        const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), page.keyboard.press("Enter")]);
        expect(dl.suggestedFilename()).toMatch(/\.png$/);

        // Copy by keyboard: toast confirms, and the clipboard holds a PNG (permission granted in-page via the browser context).
        await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
        await page.getByTestId("button-copy-map-clipboard").focus();
        await page.keyboard.press("Enter");
        await expect(page.getByText(/^Map copied to clipboard$/).first()).toBeVisible({ timeout: 30_000 });
        const type = await page.evaluate(async () => (await navigator.clipboard.read())[0].types.join(","));
        expect(type).toContain("image/png");
      } finally { await cleanup(page, id); }
    });

    test("tablet width 768px: the layer toggles overlay the map inside the page, no horizontal page scroll, icon buttons reachable (O5: no phone target)", async ({ page }) => {
      let id: string | null = null;
      try {
        await page.setViewportSize({ width: 768, height: 1024 });
        id = await openOutputMap(page, "p-median-us", loadFixture("p-median-us"));
        const row = page.getByTestId("output-map-toggles");
        await expect(row).toBeVisible({ timeout: T });
        // MPR-10b (F21): the toggles are a map overlay now, so containment replaces "the row wraps".
        const rb = (await row.boundingBox())!;
        expect(rb.x).toBeGreaterThanOrEqual(0);
        expect(rb.x + rb.width, "toggle overlay inside the viewport (right)").toBeLessThanOrEqual(768);
        const scroll = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, bsw: document.body.scrollWidth }));
        expect(scroll.sw, "no horizontal page scroll (documentElement)").toBeLessThanOrEqual(scroll.cw);
        expect(scroll.bsw, "no horizontal page scroll (body)").toBeLessThanOrEqual(scroll.cw);

        for (const tid of ["button-download-map-png", "button-copy-map-clipboard"]) {
          const b = page.getByTestId(tid);
          await b.scrollIntoViewIfNeeded();
          const r = (await b.boundingBox())!;
          expect(r, `${tid} has a box`).toBeTruthy();
          expect(r.x, `${tid} inside viewport (left)`).toBeGreaterThanOrEqual(0);
          expect(r.x + r.width, `${tid} inside viewport (right)`).toBeLessThanOrEqual(768);
          expect(r.width).toBeGreaterThanOrEqual(32);
          expect(r.height).toBeGreaterThanOrEqual(32);
          // Reachable: the topmost element at its centre is the button itself.
          const hit = await b.evaluate(el => { const q = el.getBoundingClientRect(); const t = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2); return t === el || el.contains(t); });
          expect(hit, `${tid} is the topmost element at its centre`).toBe(true);
        }
        // MMO-3: the objective box keeps inside the page at tablet width, under the layer bar.
        const card = (await page.getByTestId("objective-box").boundingBox())!;
        expect(card.x + card.width, "objective box inside viewport (right)").toBeLessThanOrEqual(768);
        expect(card.y, "objective box under the layer bar").toBeGreaterThanOrEqual(rb.y + rb.height);
        await shot(page, `tablet-${theme}.png`);
      } finally { await cleanup(page, id); }
    });
  });
}
