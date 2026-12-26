/**
 * Browser E2E — the model-page follow-up bundle (MPF): one `describe` per task.
 *
 * MPF-1 (F8/F10): after Keep working, Run shows a VISIBLE reason ("Solving… (started n s ago)")
 * and the scenario chip's Solving button reopens the progress overlay. The job responses are
 * controlled (synthetic enqueue + held poll), as in solve-overlay-contract.spec.ts, so the solve
 * is guaranteed still running when asserted; real CBC timing belongs to pytest.
 */
import { test, expect, type Page } from "./fixtures";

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
