import type { Page } from "@playwright/test";

// MPR-4b — on a model page the unit and theme toggles live in the header gear popover. Open it (idempotent) before
// touching `unit-toggle-*` / `theme-toggle-*`. Where there is no gear (Landing and the auth pages mount the toggles
// inline, or not at all) this is a no-op, so callers need not know which surface they are on.
export async function openDisplaySettings(page: Page): Promise<void> {
  const gear = page.getByTestId("button-display-settings");
  // Waits for the gear (the page may still be loading); no gear after the wait means an inline-toggle surface.
  if (!(await gear.waitFor({ state: "visible", timeout: 10_000 }).then(() => true, () => false))) return;
  // aria-expanded flips synchronously; the popover node itself lingers through its exit animation.
  if ((await gear.getAttribute("aria-expanded")) !== "true") await gear.click();
  await page.getByTestId("settings-popover").waitFor({ state: "visible" });
}
