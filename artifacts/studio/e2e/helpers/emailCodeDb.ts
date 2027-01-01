import { createHmac } from "node:crypto";
import { psqlLocal as psql } from "./psqlLocal";

/**
 * Local e2e gate only (DATABASE_URL required, localhost only: see psqlLocal.ts): plants a KNOWN code on the pending sign-up row
 * so a spec never reads a mailbox. The hash is computed exactly like the server (HMAC-SHA256 of `${id}:${code}` with
 * SESSION_SECRET; the local dev default is the repo's published one).
 */
export const KNOWN_CODE = "123456";
export function plantCode(email: string, purpose: "signup" | "instructor_request" = "signup", code = KNOWN_CODE): void {
  const id = psql("SELECT id FROM email_codes WHERE email = :'email' AND purpose = :'purpose';\n", { email, purpose });
  if (!id) throw new Error(`no pending ${purpose} row for ${email}`);
  const hash = createHmac("sha256", process.env.SESSION_SECRET || "arcadia-dev-secret").update(`${id}:${code}`).digest("hex");
  psql("UPDATE email_codes SET code_hash = :'hash' WHERE id = :'id' RETURNING id;\n", { hash, id });
}
