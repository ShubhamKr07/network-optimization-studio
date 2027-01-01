import type { APIRequestContext, APIResponse } from "@playwright/test";
import { KNOWN_CODE, plantCode } from "./emailCodeDb";

/** Drop-in for the old single register POST: register (202), plant a known code, confirm. Returns the CONFIRM response (201, session cookie on `request`). */
export async function registerAccount(request: APIRequestContext, opts: { data: Record<string, unknown> }): Promise<APIResponse> {
  const reg = await request.post("/api/auth/register", opts);
  if (reg.status() !== 202) return reg;
  const email = String(opts.data.email).trim().toLowerCase();
  plantCode(email);
  return request.post("/api/auth/register/confirm", { data: { email, code: KNOWN_CODE } }); // the nos_code cookie rides in the request context's jar
}
