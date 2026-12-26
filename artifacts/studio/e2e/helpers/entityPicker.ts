import { expect, type Page } from "@playwright/test";

/**
 * MPF-7 — choose an EntityPicker option: open the trigger, search, click the match. An option whose quiet id line IS `search`
 * (an id like "C4") wins over cmdk's fuzzy ranking; otherwise the first match. Returns the option's text.
 */
export async function pickEntity(page: Page, testId: string, search: string): Promise<string> {
  const popper = page.locator("[data-radix-popper-content-wrapper]");
  await page.getByTestId(testId).click();
  const options = page.locator("[data-radix-popper-content-wrapper] [cmdk-item]");
  await expect(options.first()).toBeVisible();
  const total = await options.count();
  await page.locator("[data-radix-popper-content-wrapper] [cmdk-input]").fill(search);
  // cmdk re-ranks asynchronously: wait for the list to narrow before choosing, or the click lands on a row that moves.
  await expect.poll(() => options.count(), { timeout: 3_000 }).toBeLessThan(total).catch(() => undefined);
  const esc = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const exact = options.filter({ has: page.locator(".font-mono", { hasText: new RegExp(`^${esc}$`) }) });
  const option = (await exact.count()) > 0 ? exact.first() : options.first();
  const text = (await option.innerText()).trim();
  await option.click();
  await expect(popper).toHaveCount(0); // the closing popover must be gone before the next picker opens
  return text;
}
