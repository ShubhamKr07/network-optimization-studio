import { expect, type Page, type Response } from "@playwright/test";

// DU-6.2 — Workspace autosaves: there is no Save button. A spec makes its edit inside `autosaved`, which registers
// the response listener BEFORE the edit (the PATCH goes out ~1 s after it) and then waits for the indicator to settle.
const AUTOSAVE_PATH = /^\/api\/scenarios\/\d+(\/(inbound-)?distance-bands)?$/;
export const isAutosaveWrite = (r: Response) => r.request().method() === "PATCH" && AUTOSAVE_PATH.test(new URL(r.url()).pathname);

/** Runs `edit`, then waits for its autosave PATCH to succeed and the indicator to settle on "Saved". */
export async function autosaved(page: Page, edit: () => Promise<void>, timeout = 15_000): Promise<void> {
  const write = page.waitForResponse(isAutosaveWrite, { timeout });
  await edit();
  expect((await write).ok()).toBe(true);
  await expect(page.getByTestId("autosave-status")).toHaveAttribute("data-status", "saved", { timeout });
}

/**
 * Waits for the autosave that the edit JUST made to land. Call it right after the edit: the edit flips the indicator
 * to "saving" within a frame and it stays there for the 1 s debounce plus the request, so "saved" cannot be a stale
 * leftover from an earlier edit unless the edit never happened. (Prefer `autosaved` where the edit is one statement.)
 */
export async function waitForAutosave(page: Page, timeout = 15_000): Promise<void> {
  const status = page.getByTestId("autosave-status");
  await expect(status).toHaveAttribute("data-status", "saving", { timeout: 3_000 }).catch(() => undefined);
  await expect(status).toHaveAttribute("data-status", "saved", { timeout });
}
