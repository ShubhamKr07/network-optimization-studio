// IPD1.7 -- shared by the measurement scripts. Register now answers 202 and the account exists only after the emailed code
// is confirmed, so a script registers, plants a KNOWN code on the pending row, and confirms. Needs DATABASE_URL pointing at
// the SAME local database the API uses, and the API run with EMAIL_DRY_RUN=1 (no Resend key locally; register answers 503
// when the send fails). Refuses any non-local database (before the register POST): this writes to email_codes.
// The scripts' API target must be loopback too (requireLoopbackBase).
import { createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";

export const KNOWN_CODE = "123456";

// Mirrors scripts/src/lib/assertLocalDatabase.ts (assertPurgeableDatabase, minus the PURGE_ALLOW_HOST escape hatch); keep in step.
export function assertLocalDatabase(url) {
  let u;
  try { u = new URL(url ?? ""); } catch { throw new Error("Refusing to plant a code: DATABASE_URL is unset or not a parseable URL."); }
  // libpq honours these over the URL host, and a comma list means multi-host failover.
  for (const key of ["host", "hostaddr", "service"]) {
    if (u.searchParams.has(key)) throw new Error(`Refusing to plant a code: DATABASE_URL carries a "${key}" query parameter, which libpq honours over the URL host.`);
  }
  if (url.split("?")[0].includes(",")) throw new Error("Refusing to plant a code: DATABASE_URL lists several hosts.");
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(u.hostname)) {
    throw new Error("Refusing to plant a code: DATABASE_URL must be a LOCAL database (localhost, 127.0.0.1 or ::1).");
  }
  return url;
}

/** libpq also reads PGHOST/PGHOSTADDR/PGSERVICE*, which could redirect a connection the URL check approved. */
export const pgSafeEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(PGHOST|PGSERVICE)/.test(k)));

/** Sign-up needs a planted code in the TARGET's database, so only a loopback API can work. Call before any network request. */
export function requireLoopbackBase(base) {
  if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(base.replace(/\/$/, ""))) {
    throw new Error(`Refusing ${base}: MEASURE_BASE_URL must be a loopback http URL (sign-up plants a code in the local database, which a remote API cannot see).`);
  }
  return base.replace(/\/$/, "");
}

export function plantCode(email) {
  const env = pgSafeEnv();
  const psql = (sql, vars) => execFileSync("psql", [assertLocalDatabase(process.env.DATABASE_URL), "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", ...Object.entries(vars).flatMap(([k, v]) => ["-v", `${k}=${v}`])], { input: sql, encoding: "utf8", timeout: 15_000, env }).trim().split("\n")[0] ?? "";
  const id = psql("SELECT id FROM email_codes WHERE email = :'email' AND purpose = 'signup';\n", { email });
  if (!id) throw new Error(`no pending sign-up for ${email}`);
  const hash = createHmac("sha256", process.env.SESSION_SECRET || "arcadia-dev-secret").update(`${id}:${KNOWN_CODE}`).digest("hex");
  psql("UPDATE email_codes SET code_hash = :'hash' WHERE id = :'id' RETURNING id;\n", { hash, id });
}

/** `post(path, body, cookie)` is the script's own fetch wrapper. Returns the confirm response (201 + session cookie) or the register response if it did not answer 202. */
export async function registerAccount(post, email, pw) {
  assertLocalDatabase(process.env.DATABASE_URL);   // BEFORE the POST: a refused target must not create an account
  const reg = await post("/api/auth/register", { email, password: pw, acceptTerms: true });
  if (reg.status !== 202) return reg;
  plantCode(email);
  const nos = (typeof reg.headers.getSetCookie === "function" ? reg.headers.getSetCookie() : []).map((c) => c.split(";")[0]).find((c) => c.startsWith("nos_code="));
  return post("/api/auth/register/confirm", { email, code: KNOWN_CODE }, nos);
}
