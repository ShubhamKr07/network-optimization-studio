import type { APIRequestContext, APIResponse } from "@playwright/test";

/**
 * Drop-in for `page.request.post("/api/auth/register", { data })`: creates an account and returns the response of the
 * call that created it (status 201, session cookie stored on `request`). IPD1.7 changes this body only.
 */
export async function registerAccount(request: APIRequestContext, opts: { data: Record<string, unknown> }): Promise<APIResponse> {
  return request.post("/api/auth/register", opts);
}
