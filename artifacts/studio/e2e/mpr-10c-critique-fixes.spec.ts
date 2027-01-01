/**
 * MPR-10c — real-browser coverage for the second re-critique's P1s whose behaviour lives in layout or the real
 * query cache: F1 the P bound, F2 the no-plan recovery, F4 the invalid-draft Run block, F5 the phantom run, F6 the
 * capped scenario list. Results are SEEDED (helpers/seedSolvedResult.ts); the solver never runs here.
 * Target: E2E_BASE_URL (never without it — e2e/CLAUDE.md).
 */
import { test, expect, type Page } from "./fixtures";
import { registerAccount } from "./helpers/registerAccount";
import { seedSolvedResult } from "./helpers/seedSolvedResult";
import { SOLVED_MODEL_INPUTS } from "./helpers/solvedModelInputs";

const T = 10_000;

async function register(page: Page, tag: string): Promise<void> {
  const email = `e2e-${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`;
  const reg = await registerAccount(page.request, { data: { email, password: "correcthorse1", acceptTerms: true } });
  expect(reg.status()).toBe(201);
}

async function createScenario(page: Page, name: string, inputs: Record<string, unknown>): Promise<string> {
  const create = await page.request.post("/api/scenarios", { data: { name, modelId: "p-median-us", inputs } });
  expect(create.status(), await create.text()).toBe(201);
  return String((await create.json()).id);
}

async function candidateCount(page: Page): Promise<number> {
  const ds = await (await page.request.get("/api/dataset?modelId=p-median-us")).json();
  return ds.warehouses.length;
}

async function open(page: Page, id: string, entry?: string): Promise<void> {
  await page.goto(`/chapter-3?scenario=${id}`);
  await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
  if (entry) await page.getByTestId(entry).click({ timeout: T });
}

test("F1: P above the candidate count is bounded, explained, and blocks Run", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await register(page, "f1");
  const n = await candidateCount(page);
  const id = await createScenario(page, "Too many", { ...SOLVED_MODEL_INPUTS["p-median-us"], p: n + 6 });
  await open(page, id, "sidebar-input-optimization-parameters");
  const thumb = page.getByTestId("slider-p-value").getByRole("slider");
  await expect(thumb).toHaveAttribute("aria-valuemax", String(n), { timeout: T });
  await expect(page.getByTestId("text-p-problem")).toHaveText(`P can't exceed ${n} candidates.`);
  const quick = await page.locator('[data-testid^="button-p-quick-"]').evaluateAll(els => els.map(e => Number((e.getAttribute("data-testid") ?? "").replace("button-p-quick-", ""))));
  expect(quick.length).toBeGreaterThan(0);
  expect(Math.max(...quick), "no quick-pick above the candidate count").toBeLessThanOrEqual(n);
  const run = page.getByTestId("button-run-optimizer");
  await expect(run).toBeDisabled();
  await expect(run).toHaveAttribute("title", `P can't exceed ${n} candidates.`);
  await expect(page.getByTestId("run-pointer")).toHaveCount(0);
  // picking a quick value inside the bound re-enables Run
  await page.getByTestId(`button-p-quick-${Math.min(...quick)}`).click();
  await expect(run).toBeEnabled({ timeout: T });
  await expect(page.getByTestId("text-p-problem")).toHaveCount(0);
});

test("F2: a no-plan result names the cause, drops the chip and the empty map, and Change settings opens the parameters", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await register(page, "f2");
  const n = await candidateCount(page);
  const id = await createScenario(page, "No plan", { ...SOLVED_MODEL_INPUTS["p-median-us"], p: n + 6 });
  await seedSolvedResult(page, id, {
    status: "infeasible", solutionStatus: "infeasible", terminationReason: "infeasible", achievedGap: null, solverIncumbentObjective: null,
    objective: 0, runTimeSec: 0.2, quality: "infeasible", edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: "Model is infeasible",
  });
  await open(page, id, "sidebar-output-output-map");
  await expect(page.getByTestId("output-map-narrative-summary")).toHaveText("No plan meets these settings.", { timeout: T });
  await expect(page.getByTestId("result-card-cause")).toHaveText(`P is ${n + 6}, but only ${n} candidates can open.`);
  await expect(page.getByTestId("result-card-quality")).toHaveCount(0);
  await expect(page.getByTestId("objective-box-header")).not.toContainText("No plan found");
  await expect(page.locator(".leaflet-container")).toHaveCount(0);
  await page.getByTestId("button-change-settings").click();
  await expect(page.getByTestId("optimization-parameters-tab")).toBeVisible({ timeout: T });
});

test("F4: an invalid Max time draft blocks Run, with its reason, until it is corrected", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await register(page, "f4");
  const id = await createScenario(page, "Draft", SOLVED_MODEL_INPUTS["p-median-us"]);
  await open(page, id, "sidebar-input-optimization-parameters");
  const run = page.getByTestId("button-run-optimizer");
  await expect(run).toBeEnabled({ timeout: T });
  await expect(page.getByTestId("run-pointer")).toBeVisible();
  const time = page.getByTestId("input-time-limit");
  await time.fill("0");
  await expect(run).toBeDisabled();
  await expect(run).toHaveAttribute("title", /Max time \(seconds\): Enter a whole number of seconds from 5 to 600\./);
  await expect(page.getByTestId("run-blocked-draft")).toBeVisible();
  await expect(page.getByTestId("run-pointer")).toHaveCount(0);
  // Cmd/Ctrl+Enter honours the block too
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.getByTestId("solve-progress-overlay")).toHaveCount(0);
  await time.fill("90");
  await expect(run).toBeEnabled({ timeout: T });
  await expect(page.getByTestId("run-pointer")).toBeVisible();
});

test("F5: a once-solved scenario never shows a second run, across repeated loads and a refetch", async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await register(page, "f5");
  const id = await createScenario(page, "Once", SOLVED_MODEL_INPUTS["p-median-us"]);
  await seedSolvedResult(page, id, {
    status: "optimal", solutionStatus: "optimal", terminationReason: "optimality_proven", achievedGap: 0, solverIncumbentObjective: 1,
    objective: 1, runTimeSec: 0.2, quality: "Proven optimal", edges: [], metrics: {}, details: { openWarehouseIds: [] }, solverUsed: "CBC", infeasibilityReason: null,
  });
  for (let i = 0; i < 6; i++) {
    await open(page, id, "sidebar-output-output-map");
    await expect(page.getByTestId("output-map-tab")).toBeVisible({ timeout: T });
    // let the scenario and list queries settle and any refetch land
    await page.waitForTimeout(800);
    await expect(page.getByTestId("text-result-history-position"), `load ${i + 1}`).toHaveCount(0);
  }
  // a window-focus refetch hands back a new object for the same run
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await page.waitForTimeout(800);
  await expect(page.getByTestId("text-result-history-position")).toHaveCount(0);
});

for (const [width, height, count] of [[1440, 900, 9], [1024, 768, 13]] as const) {
  test(`F6: with ${count} scenarios at ${width}px the list is capped, the active one in view, and Results reachable`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await register(page, `f6-${count}`);
    let last = "";
    for (let i = 1; i <= count; i++) last = await createScenario(page, `Scenario ${i}`, SOLVED_MODEL_INPUTS["p-median-us"]);
    await open(page, last);
    const scroller = page.getByTestId("sidebar-scenarios-scroll");
    await expect(scroller).toBeVisible({ timeout: T });
    const box = (await scroller.boundingBox())!;
    expect(box.height, "list is capped").toBeLessThanOrEqual(210);
    expect(await scroller.evaluate(el => el.scrollHeight > el.clientHeight), "list scrolls").toBe(true);
    // the active (last) scenario is scrolled into the visible part of the list
    const active = (await page.getByTestId(`sidebar-scenario-${last}`).boundingBox())!;
    expect(active.y).toBeGreaterThanOrEqual(box.y - 1);
    expect(active.y + active.height).toBeLessThanOrEqual(box.y + box.height + 1);
    // Inputs and Results headings are on screen, not pushed below the fold
    const results = (await page.getByTestId("sidebar-section-outputs").boundingBox())!;
    expect(results.y, "Results section starts inside the viewport").toBeLessThan(height - 60);
    const inputs = (await page.getByTestId("sidebar-section-inputs").boundingBox())!;
    expect(inputs.y).toBeLessThan(box.y + box.height + 200);
    // the roving tab stop and 44 px rows survive the cap
    const row = (await page.getByTestId(`sidebar-scenario-${last}`).boundingBox())!;
    expect(row.height).toBeGreaterThanOrEqual(44);
    await expect(page.getByTestId(`sidebar-scenario-${last}`)).toHaveAttribute("tabindex", "0");
  });
}
