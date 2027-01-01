/**
 * MPR-12 (Phase 6 DU-6.4's planned real-browser checks) — autosave against the REAL api-server: nothing about the
 * save itself is mocked. The one route override is the failure simulation in the leave-prompt test (a 500 on the
 * scenario PATCH), which is the only way to hold a write in the `error` state.
 *
 * What each test proves, and what it deliberately does not:
 *  - tab close / navigation away: an edit still inside the 1 s debounce window reaches the server through the
 *    `pagehide` keepalive flush. The test asserts, immediately before leaving, that the indicator reads "Saving…"
 *    AND that the page has sent zero PATCHes, so the debounce write cannot be the thing that persisted the edit.
 *  - leave prompt: `beforeunload` is raised while a write is pending or failed and not otherwise.
 *  - timing: a burst coalesces to ONE PATCH, sent after the debounce, and the indicator goes Saving… -> Saved.
 *  - undo: header Undo and Ctrl/Cmd+Z revert to the server row; the stack holds 20 steps.
 * Target: E2E_BASE_URL (never without it — e2e/CLAUDE.md).
 */
import { test, expect, type Page } from "./fixtures";
import { registerAccount } from "./helpers/registerAccount";
import type { APIRequestContext, BrowserContext } from "@playwright/test";
import { SOLVED_MODEL_INPUTS } from "./helpers/solvedModelInputs";
import { isAutosaveWrite, waitForAutosave } from "./helpers/autosave";
import { readGroupedNumber } from "./helpers/inputTable";

const T = 10_000;
const DEBOUNCE_MS = 1000;

async function register(page: Page, tag: string): Promise<void> {
  const email = `e2e-${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`;
  const reg = await registerAccount(page.request, { data: { email, password: "correcthorse1", acceptTerms: true } });
  expect(reg.status()).toBe(201);
}

async function createScenario(page: Page): Promise<string> {
  const create = await page.request.post("/api/scenarios", {
    data: { name: `Autosave ${Date.now()}`, modelId: "p-median-us", inputs: SOLVED_MODEL_INPUTS["p-median-us"] },
  });
  expect(create.status(), await create.text()).toBe(201);
  return String((await create.json()).id);
}

async function openCustomers(page: Page, id: string) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/chapter-3?scenario=${id}`);
  await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
  await page.getByTestId("sidebar-input-customers").click({ timeout: T });
  const input = page.locator('[data-testid^="input-customer-demand-"]').first();
  await expect(input).toBeVisible({ timeout: T });
  await expect(input).toBeEnabled({ timeout: T });
  return input;
}

/** The first customer's demand as the server holds it: an override if present, else `fallback` (the seed value). */
async function serverDemand(req: APIRequestContext, id: string, customerId: string, fallback: number): Promise<number> {
  const res = await req.get(`/api/scenarios/${id}`);
  expect(res.ok()).toBe(true);
  const inputs = (await res.json()).inputs as { customerOverrides?: { id: string; demand?: number }[] };
  return inputs.customerOverrides?.find(o => o.id === customerId)?.demand ?? fallback;
}

const customerIdOf = async (input: ReturnType<Page["locator"]>) =>
  ((await input.getAttribute("data-testid")) ?? "").replace("input-customer-demand-", "");

/** Commit a demand edit the way the app commits it (blur), without waiting for the save. */
async function typeDemand(input: ReturnType<Page["locator"]>, value: number): Promise<void> {
  await input.fill(String(value));
  await input.press("Tab");
}

/** Counts every PATCH on a scenario that any page in the context sends. */
function countPatches(context: BrowserContext): { count: () => number } {
  let n = 0;
  context.on("request", r => { if (r.method() === "PATCH" && /\/api\/scenarios\/\d+$/.test(new URL(r.url()).pathname)) n += 1; });
  return { count: () => n };
}

for (const how of ["tab close", "navigation away"] as const) {
  test(`an edit inside the debounce window survives ${how} (pagehide keepalive)`, async ({ page, context }) => {
    test.setTimeout(60_000);
    await register(page, "close");
    const id = await createScenario(page);
    // Page-side witnesses, so a miss can be told apart: did `pagehide` run, and did it issue the keepalive fetch?
    // (A bare close that never runs `pagehide` is a harness artefact; a fetch that was issued but never landed is not.)
    const witness: string[] = [];
    page.on("console", m => { if (m.text().startsWith("KA:")) witness.push(m.text()); });
    await page.addInitScript(() => {
      window.addEventListener("pagehide", () => console.log("KA:pagehide"), true);
      const f = window.fetch;
      window.fetch = function (this: unknown, ...a: Parameters<typeof fetch>) {
        if ((a[1] as RequestInit | undefined)?.keepalive) console.log("KA:keepalive-fetch");
        return f.apply(this as never, a as never);
      } as typeof fetch;
    });
    const input = await openCustomers(page, id);
    const cid = await customerIdOf(input);
    const original = await readGroupedNumber(input);
    const edited = original + 7;
    const patches = countPatches(context);
    const req = context.request;
    // accept any beforeunload the pending write raises, so the test exercises the unload, not the prompt
    page.on("dialog", d => { void d.accept(); });

    await typeDemand(input, edited);
    await expect(page.getByTestId("autosave-status")).toHaveAttribute("data-status", "saving", { timeout: 3_000 });
    expect(patches.count(), "the debounce write must not have gone out yet, or this proves nothing about keepalive").toBe(0);
    const leftAt = Date.now();
    expect(await serverDemand(req, id, cid, original), "server row still holds the old value when we leave").toBe(original);

    // `runBeforeUnload` makes the close behave like a user closing the tab (unload events run); a bare
    // `page.close()` kills the target without firing `pagehide`, which would test nothing.
    if (how === "tab close") await page.close({ runBeforeUnload: true });
    else await page.goto("/");
    expect(Date.now() - leftAt, "must leave inside the debounce window").toBeLessThan(DEBOUNCE_MS + 3_000);

    await expect.poll(() => serverDemand(req, id, cid, original), {
      message: `edit never reached the server after ${how}; page-side witnesses: ${JSON.stringify(witness)} (expect pagehide + keepalive-fetch)`,
      timeout: 15_000, intervals: [250, 500, 1000],
    }).toBe(edited);
    // a second, independent read through a brand-new page of the same session
    const reader = await context.newPage();
    const res = await reader.request.get(`/api/scenarios/${id}`);
    const inputs = (await res.json()).inputs as { customerOverrides?: { id: string; demand?: number }[] };
    expect(inputs.customerOverrides?.find(o => o.id === cid)?.demand).toBe(edited);
    await reader.request.delete(`/api/scenarios/${id}`);
    await reader.close();
  });
}

test("leave prompt: a failed write raises beforeunload (stay, then leave); a clean draft raises none", async ({ page }) => {
  test.setTimeout(90_000);
  await register(page, "prompt");
  const id = await createScenario(page);
  const input = await openCustomers(page, id);
  const original = await readGroupedNumber(input);
  const dialogs: { type: string }[] = [];
  let mode: "dismiss" | "accept" = "dismiss";
  page.on("dialog", d => { dialogs.push({ type: d.type() }); void (mode === "accept" ? d.accept() : d.dismiss()); });

  // 1) clean: an unedited draft navigates away with no prompt.
  const clean = await page.context().newPage();
  clean.on("dialog", d => { dialogs.push({ type: `clean-${d.type()}` }); void d.dismiss(); });
  await clean.goto(`/chapter-3?scenario=${id}`);
  await expect(clean.getByTestId("workspace-page")).toBeVisible({ timeout: T });
  await clean.getByTestId("sidebar-input-customers").click({ timeout: T });
  await clean.goto("/");
  await expect(clean.getByTestId("workspace-page")).toHaveCount(0);
  expect(dialogs.filter(d => d.type.startsWith("clean-")), "no prompt with nothing pending").toEqual([]);
  await clean.close({ runBeforeUnload: true });
  expect(dialogs.filter(d => d.type.startsWith("clean-"))).toEqual([]);

  // 2) pending (saving): the prompt is raised while the write is inside its debounce window.
  await page.route(/\/api\/scenarios\/\d+$/, async route => {
    if (route.request().method() === "PATCH") await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "boom" }) });
    else await route.fallback();
  });
  await typeDemand(input, original + 11);
  await expect(page.getByTestId("autosave-status")).toHaveAttribute("data-status", "saving", { timeout: 3_000 });
  const closing = page.close({ runBeforeUnload: true });
  await expect.poll(() => dialogs.filter(d => d.type === "beforeunload").length, { timeout: 5_000 }).toBeGreaterThanOrEqual(1);
  await closing;
  expect(page.isClosed(), "dismissing the prompt keeps the page open").toBe(false);

  // 3) failed: after the 500 the indicator reads error, and leaving still prompts.
  await expect(page.getByTestId("autosave-status")).toHaveAttribute("data-status", "error", { timeout: 15_000 });
  const before = dialogs.filter(d => d.type === "beforeunload").length;
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => dialogs.filter(d => d.type === "beforeunload").length, { timeout: 5_000 }).toBeGreaterThan(before);
  expect(page.isClosed()).toBe(false);

  // 4) accepting the prompt lets the page go.
  mode = "accept";
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => page.isClosed(), { timeout: 5_000 }).toBe(true);
});

test("timing: a burst of edits is ONE PATCH sent after the debounce; the indicator goes Saving… then Saved", async ({ page, context }) => {
  test.setTimeout(60_000);
  await register(page, "timing");
  const id = await createScenario(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/chapter-3?scenario=${id}`);
  await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: T });
  await page.getByTestId("sidebar-input-optimization-parameters").click({ timeout: T });
  const thumb = page.getByTestId("slider-p-value").getByRole("slider");
  await expect(thumb).toBeVisible({ timeout: T });
  const startP = Number(await thumb.getAttribute("aria-valuenow"));

  const patches: { at: number }[] = [];
  page.on("request", r => { if (r.method() === "PATCH" && /\/api\/scenarios\/\d+$/.test(new URL(r.url()).pathname)) patches.push({ at: Date.now() }); });
  // record every indicator state change in the page itself, so a brief "Saving…" cannot be missed between polls
  await page.evaluate(() => {
    const w = window as unknown as { __seen: string[] };
    w.__seen = [];
    const note = () => {
      const el = document.querySelector('[data-testid="autosave-status"]');
      const s = el ? `${el.getAttribute("data-status")}:${(el.textContent ?? "").trim()}` : "none";
      if (w.__seen[w.__seen.length - 1] !== s) w.__seen.push(s);
    };
    new MutationObserver(note).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    note();
  });

  await thumb.focus();
  const KEYS = 4;
  for (let i = 0; i < KEYS; i++) await page.keyboard.press("ArrowRight"); // back-to-back, far inside one debounce window
  const lastKeyAt = Date.now();
  await waitForAutosave(page);
  await page.waitForTimeout(DEBOUNCE_MS + 500); // a stray second write would show up here

  expect(patches.length, "one PATCH for the whole burst").toBe(1);
  expect(patches[0].at - lastKeyAt, "the write waits for the debounce after the LAST key").toBeGreaterThanOrEqual(DEBOUNCE_MS - 300);
  const seen = await page.evaluate(() => (window as unknown as { __seen: string[] }).__seen);
  const saving = seen.indexOf("saving:Saving…");
  const saved = seen.indexOf("saved:Saved");
  expect(saving, JSON.stringify(seen)).toBeGreaterThanOrEqual(0);
  expect(saved, JSON.stringify(seen)).toBeGreaterThan(saving);
  expect(seen.filter(s => s.startsWith("saving")).length, "indicator enters saving once for the burst").toBe(1);
  const endP = Number(await thumb.getAttribute("aria-valuenow"));
  expect(endP).toBe(startP + KEYS);
  const row = await (await context.request.get(`/api/scenarios/${id}`)).json();
  expect((row.inputs as { p: number }).p, "the single write carried the final value").toBe(endP);
  await page.request.delete(`/api/scenarios/${id}`);
});

test.describe("undo", () => {
  test("header Undo and Ctrl/Cmd+Z each revert the last autosaved edit, and the server row follows", async ({ page, context }) => {
    test.setTimeout(90_000);
    await register(page, "undo");
    const id = await createScenario(page);
    const input = await openCustomers(page, id);
    const cid = await customerIdOf(input);
    const original = await readGroupedNumber(input);
    const req = context.request;
    const undo = page.getByTestId("button-undo");
    await expect(undo).toBeDisabled();

    await typeDemand(input, original + 100);
    await waitForAutosave(page);
    await typeDemand(input, original + 200);
    await waitForAutosave(page);
    expect(await serverDemand(req, id, cid, original)).toBe(original + 200);
    await expect(undo).toBeEnabled();

    await undo.click({ timeout: T });
    await expect(input).toHaveValue(new RegExp(`^${(original + 100).toLocaleString("en-US")}$`), { timeout: T });
    await expect.poll(() => serverDemand(req, id, cid, original), { timeout: 15_000 }).toBe(original + 100);

    await page.locator("body").click({ position: { x: 5, y: 5 } }); // focus outside any field
    await page.keyboard.press("ControlOrMeta+z");
    await expect(input).toHaveValue(original.toLocaleString("en-US"), { timeout: T });
    await expect.poll(() => serverDemand(req, id, cid, original), { timeout: 15_000 }).toBe(original);
    await expect(undo).toBeDisabled({ timeout: T });
    await page.request.delete(`/api/scenarios/${id}`);
  });

  test("the history holds 20 steps: the 21st edit's own starting value is gone and a 21st undo does nothing", async ({ page, context }) => {
    test.setTimeout(240_000);
    await register(page, "undocap");
    const id = await createScenario(page);
    const input = await openCustomers(page, id);
    const cid = await customerIdOf(input);
    const original = await readGroupedNumber(input);
    const req = context.request;
    const undo = page.getByTestId("button-undo");
    const BASE = 5000;
    const EDITS = 21;
    for (let i = 1; i <= EDITS; i++) { // one save window each: wait for Saved before the next edit
      await typeDemand(input, BASE + i);
      await waitForAutosave(page);
    }
    expect(await serverDemand(req, id, cid, original)).toBe(BASE + EDITS);

    // 20 undos: each lands one step back. The 21st-oldest step (the original value) was evicted.
    for (let n = 1; n <= 20; n++) {
      await expect(undo, `undo #${n} available`).toBeEnabled({ timeout: T });
      await undo.click({ timeout: T });
      await expect(input).toHaveValue((BASE + EDITS - n).toLocaleString("en-US"), { timeout: T });
    }
    await expect(undo, "stack exhausted after 20").toBeDisabled({ timeout: T });
    await waitForAutosave(page);
    expect(await serverDemand(req, id, cid, original), "oldest reachable value is the first edit, not the seed").toBe(BASE + 1);
    expect(BASE + 1).not.toBe(original);

    // a 21st undo (shortcut, focus outside fields) changes nothing, in the page or on the server
    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForTimeout(DEBOUNCE_MS + 1_000);
    await expect(input).toHaveValue((BASE + 1).toLocaleString("en-US"));
    expect(await serverDemand(req, id, cid, original)).toBe(BASE + 1);
    await page.request.delete(`/api/scenarios/${id}`);
  });
});

void isAutosaveWrite;
