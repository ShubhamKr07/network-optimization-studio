// IPD1.7 -- shared by the measurement scripts. Register now answers 202 and the account exists only after the emailed code
// is confirmed, so a script registers, plants a KNOWN code on the pending row, and confirms. Needs DATABASE_URL pointing at
// the SAME local database the API uses, and the API run with EMAIL_DRY_RUN=1 (no Resend key locally; register answers 503
// when the send fails). Refuses any non-local database: this writes to email_codes.
import { createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";

export const KNOWN_CODE = "123456";

function localUrl() {
  const url = process.env.DATABASE_URL;
  let host = "";
  try { host = new URL(url ?? "").hostname; } catch { /* handled below */ }
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    console.error("These scripts plant a sign-up code in the database: DATABASE_URL must be a LOCAL database (localhost, 127.0.0.1 or ::1).");
    process.exit(2);
  }
  return url;
}

export function plantCode(email) {
  const psql = (sql, vars) => execFileSync("psql", [localUrl(), "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", ...Object.entries(vars).flatMap(([k, v]) => ["-v", `${k}=${v}`])], { input: sql, encoding: "utf8", timeout: 15_000 }).trim().split("\n")[0] ?? "";
  const id = psql("SELECT id FROM email_codes WHERE email = :'email' AND purpose = 'signup';\n", { email });
  if (!id) throw new Error(`no pending sign-up for ${email}`);
  const hash = createHmac("sha256", process.env.SESSION_SECRET || "arcadia-dev-secret").update(`${id}:${KNOWN_CODE}`).digest("hex");
  psql("UPDATE email_codes SET code_hash = :'hash' WHERE id = :'id' RETURNING id;\n", { hash, id });
}

/** `post(path, body, cookie)` is the script's own fetch wrapper. Returns the confirm response (201 + session cookie) or the register response if it did not answer 202. */
export async function registerAccount(post, email, pw) {
  const reg = await post("/api/auth/register", { email, password: pw, acceptTerms: true });
  if (reg.status !== 202) return reg;
  plantCode(email);
  const nos = (typeof reg.headers.getSetCookie === "function" ? reg.headers.getSetCookie() : []).map((c) => c.split(";")[0]).find((c) => c.startsWith("nos_code="));
  return post("/api/auth/register/confirm", { email, code: KNOWN_CODE }, nos);
}
