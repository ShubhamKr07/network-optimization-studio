import type { APIRequestContext, APIResponse } from "@playwright/test";
import { KNOWN_CODE, plantCode } from "./emailCodeDb";
import { assertPurgeableDatabase } from "../../../../scripts/src/lib/assertLocalDatabase";

/** Drop-in for the old single register POST: register (202), plant a known code, confirm. Returns the CONFIRM response (201, session cookie on `request`). */
export async function registerAccount(request: APIRequestContext, opts: { data: Record<string, unknown> }): Promise<APIResponse> {
  // The register POST creates a pending row and sends mail, and plantCode can only work against a local DB: refuse BEFORE the POST.
  assertPurgeableDatabase(process.env.DATABASE_URL);
  const base = process.env.E2E_BASE_URL ?? "";
  if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/.test(base)) throw new Error(`registerAccount refuses a non-loopback E2E_BASE_URL (${JSON.stringify(base)}): it plants a code in the local database`);
  const reg = await request.post("/api/auth/register", opts);
  if (reg.status() !== 202) return reg;
  const email = String(opts.data.email).trim().toLowerCase();
  plantCode(email);
  return request.post("/api/auth/register/confirm", { data: { email, code: KNOWN_CODE } }); // the nos_code cookie rides in the request context's jar
}
