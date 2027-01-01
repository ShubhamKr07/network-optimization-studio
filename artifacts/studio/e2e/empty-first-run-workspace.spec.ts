/**
 * Browser E2E — QA regression: empty-first-run Workspace state.
 *
 * A logged-in user opening a model's Workspace (`/chapter-3`) with ZERO
 * scenarios created yet must not crash, must show a sensible empty state in
 * the Scenarios sidebar section and the tab content area, must gate Outputs
 * (disabled — no solved run possible with no scenario) and Run Optimizer
 * (disabled — nothing to solve), and the create-first-scenario flow must
 * actually work end to end (the dialog is reachable and, once confirmed,
 * becomes the active scenario). The Input Map one-shot seed fires only when
 * the user made NO sidebar choice first (WFX-SEED): the second test below is
 * the real-browser proof of that, and Workspace.test.tsx "one-shot Input Map
 * seeding" covers it at unit level; this first test clicks through the sidebar,
 * so its chosen view is kept.
 *
 * This targets the same bug CLASS documented in CLAUDE.md's "A `<Dialog>`
 * triggered from an early-return branch must also be RENDERED in that same
 * branch" gotcha (Studio.tsx's pre-Workspace first-run crash) — Workspace.tsx
 * has a single always-rendered return (no early-return branches), so this
 * spec is regression coverage for that structural invariant holding, not
 * just a feature check.
 */
import { test, expect, type Page } from "./fixtures";
import { registerAccount } from "./helpers/registerAccount";

const HEADER_TIMEOUT = 10_000;

async function registerFreshAccount(page: Page): Promise<void> {
  const email = `e2e-emptyfirstrun-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`;
  const resp = await registerAccount(page.request, {
    data: { email, password: "correcthorse1", acceptTerms: true },
  });
  expect(resp.status()).toBe(201);
}

test.describe("Empty-first-run Workspace state", () => {
  test("brand-new account with zero scenarios: no crash, sensible empty state, create-first-scenario works", async ({ page }) => {
    test.setTimeout(60_000);

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", msg => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", err => pageErrors.push(String(err)));

    await registerFreshAccount(page);
    await page.goto("/chapter-3");

    // 1. Page renders, no crash.
    await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: HEADER_TIMEOUT });

    // 2. Scenarios sidebar: empty state + reachable create control. Scoped
    // to the sidebar section testid — the new content-area CTA (item 4
    // below) also contains the substring "No scenarios yet", which makes an
    // unscoped getByText a strict-mode ambiguity violation.
    // SCU-1.6 (spec B1.5) — the sidebar loads EXPANDED, so the empty state is
    // painted in the panel itself (no hover flyout, no opacity-0 pill to
    // defeat a bare toBeVisible()).
    const scenariosSection = page.getByTestId("sidebar-section-scenarios");
    await expect(page.getByTestId("sidebar-tree")).toHaveAttribute("data-collapsed", "false");
    const emptyRow = scenariosSection.getByText("No scenarios yet");
    await expect(emptyRow).toBeVisible();
    const createBtn = page.getByTestId("button-create-scenario");
    await expect(createBtn).toBeVisible();
    await expect(createBtn).toBeEnabled();

    // 3. Header: chapter summary renders, Run Optimizer present but
    // disabled (no scenario to solve), Bundle 6 header-rework removals hold
    // (no scenario-context select / user-email / logout inside Workspace —
    // those only ever lived in AppShell, which Workspace does not use).
    await expect(page.getByTestId("workspace-chapter-summary")).toBeVisible();
    await expect(page.getByTestId("button-run-optimizer")).toBeDisabled();
    await expect(page.getByTestId("select-scenario-context")).toHaveCount(0);
    await expect(page.getByTestId("text-user-email")).toHaveCount(0);
    await expect(page.getByTestId("button-logout")).toHaveCount(0);

    // 4. Content area with no scenario: a centered "create your first
    // scenario" call to action, not blank/broken and not a permanent
    // misleading "Loading…".
    await expect(page.getByTestId("create-first-scenario-cta")).toBeVisible();
    await expect(page.getByTestId("button-create-first-scenario")).toBeVisible();

    // 5. Every sidebar Inputs entry opens without crashing AND — with no
    // scenario — shows the same CTA rather than a stuck "Loading…"
    // placeholder; Results stay disabled (the scenario has no run).
    for (const entity of ["warehouses", "customers", "optimization-parameters", "input-map", "distances"]) {
      await page.getByTestId(`sidebar-input-${entity}`).click();
      await expect(page.getByTestId("create-first-scenario-cta")).toBeVisible();
      await expect(page.getByTestId("tab-content-loading")).toHaveCount(0);
    }
    await expect(page.getByTestId("sidebar-output-output-map")).toHaveAttribute("aria-describedby", /sidebar-reason-/);
    await expect(page.getByTestId("sidebar-output-open-warehouses")).toHaveAttribute("aria-describedby", /sidebar-reason-/);

    // 6. Create-first-scenario flow: dialog opens and is actually rendered
    // (the historical bug class), confirming creates a real scenario and it
    // becomes active. The view chosen in step 5 (Distances) is kept (WFX-SEED);
    // the Input Map auto-open is proven by the second test in this file.
    await createBtn.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: HEADER_TIMEOUT });
    await dialog.getByRole("button", { name: /create/i }).click();

    // WFX-SEED: a sidebar choice made before the scenario loads is KEPT, not seeded over. Step 5 above last
    // clicked "distances", so that view stays; the Input Map one-shot seed only fires when the user made no
    // choice (covered by Workspace.test.tsx "one-shot Input Map seeding").
    await expect(page.getByTestId("distances-tab")).toBeVisible({ timeout: HEADER_TIMEOUT });
    await expect(page.getByTestId("input-map-tab")).toHaveCount(0);
    await expect(page.getByTestId("sidebar-section-scenarios").getByText("No scenarios yet")).not.toBeVisible();
    await expect(page.getByTestId("create-first-scenario-cta")).not.toBeVisible();
    await expect(page.getByTestId("button-run-optimizer")).toBeEnabled();

    expect(consoleErrors, `unexpected console errors:\n${consoleErrors.join("\n")}`).toEqual([]);
    expect(pageErrors, `unexpected page errors:\n${pageErrors.join("\n")}`).toEqual([]);

    // Cleanup — delete the created scenario via the API.
    const scenariosResp = await page.request.get("/api/scenarios?modelId=p-median-us");
    const scenarios = await scenariosResp.json();
    for (const s of scenarios) {
      await page.request.delete(`/api/scenarios/${s.id}`);
    }
  });

  test("deleting the last scenario from the sidebar returns to the create-first-scenario CTA (no phantom scenario)", async ({ page }) => {
    test.setTimeout(60_000);

    // Regression for the delete-all-then-reopen bug: the optimistic list
    // cache update wrote a phantom query key (getListScenariosQueryKey()
    // with no modelId) so the deleted scenario lingered in the cached list,
    // and the deleted scenario's per-id cache was never purged — either kept
    // `currentScenario` truthy, hiding the CTA after the last scenario was
    // deleted.
    const consoleErrors: string[] = [];
    page.on("console", msg => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    await registerFreshAccount(page);
    await page.goto("/chapter-3");
    await expect(page.getByTestId("workspace-page")).toBeVisible({ timeout: HEADER_TIMEOUT });

    // Create one scenario (becomes active).
    await page.getByTestId("button-create-scenario").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: HEADER_TIMEOUT });
    await dialog.getByRole("button", { name: /create/i }).click();
    await expect(page.getByTestId("input-map-tab")).toBeVisible({ timeout: HEADER_TIMEOUT });
    await expect(page.getByTestId("create-first-scenario-cta")).not.toBeVisible();

    // Grab its id from the sidebar delete button, then delete it via the
    // real sidebar confirm flow (SidebarTree's inline confirm row).
    // MPR-5 — the row's actions live in its "⋯" menu (always visible on the active row).
    const menuBtn = page.locator('[data-testid^="button-scenario-menu-"]').first();
    const testId = await menuBtn.getAttribute("data-testid");
    const id = testId!.replace("button-scenario-menu-", "");
    await menuBtn.click({ timeout: HEADER_TIMEOUT });
    await page.getByTestId(`button-delete-scenario-${id}`).click({ timeout: HEADER_TIMEOUT });
    await page.getByTestId(`button-confirm-delete-${id}`).click({ timeout: HEADER_TIMEOUT });

    // Server truly returns [] and the CTA comes back synchronously — no
    // phantom scenario, no stuck loading, no lingering ?scenario= param.
    await expect(page.getByTestId("create-first-scenario-cta")).toBeVisible({ timeout: HEADER_TIMEOUT });
    await expect(page.getByTestId("tab-content-loading")).toHaveCount(0);
    expect(new URL(page.url()).searchParams.get("scenario")).toBeNull();

    const check = await page.request.get("/api/scenarios?modelId=p-median-us");
    expect(await check.json()).toEqual([]);
    expect(consoleErrors, `unexpected console errors:\n${consoleErrors.join("\n")}`).toEqual([]);
  });
});
