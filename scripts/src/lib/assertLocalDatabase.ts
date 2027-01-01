/**
 * Hosts this script may delete from. **An ALLOWLIST, deliberately — the first
 * version was a denylist of hosting providers and it did not match this repo's
 * own production database.**
 *
 * `render.yaml:41-42` records that `nos-api`'s `DATABASE_URL` was set in the
 * Dashboard to Render's **INTERNAL** connection string, whose host is the bare
 * instance id with no domain suffix (`…@dpg-xxxxxxxxxxxxxxxxxxxx-a/nos_postgres`).
 * A `/render\.com|…/` denylist refuses the *external* URL and sails straight
 * past the internal one that production actually uses. The same denylist also
 * missed Supabase's `…pooler.supabase.com` (it only listed `.co`) and Neon's
 * `.build` hosts — a provider denylist loses this race permanently, because it
 * has to enumerate every hostname anyone might ever deploy to.
 *
 * `PURGE_ALLOW_HOST` is the escape hatch for a non-local test database (a
 * throwaway container on another host, say). It is opt-in per invocation and
 * never defaulted.
 */
export const ALLOWED_HOSTS = ["localhost", "127.0.0.1", "::1", "[::1]"];

export function assertPurgeableDatabase(databaseUrl: string | undefined): void {
  if (!databaseUrl) {
    throw new Error("Refusing to purge: DATABASE_URL is not set.");
  }
  let host: string;
  try {
    const parsed = new URL(databaseUrl);
    host = parsed.hostname;
    // libpq lets a query parameter override the URL's host, so a localhost URL could still connect elsewhere.
    for (const key of ["host", "hostaddr", "service"]) {
      if (parsed.searchParams.has(key)) {
        throw new Error(
          `Refusing to purge: DATABASE_URL carries a "${key}" query parameter, which libpq honours over the URL host, ` +
          `so the host check cannot be trusted. Remove it; a throwaway remote database is named with PURGE_ALLOW_HOST instead.`,
        );
      }
    }
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("Refusing to purge: DATABASE_URL carries")) throw e;
    throw new Error("Refusing to purge: DATABASE_URL is not a parseable URL.");
  }
  const allowed = [...ALLOWED_HOSTS];
  if (process.env.PURGE_ALLOW_HOST) allowed.push(process.env.PURGE_ALLOW_HOST);
  if (!allowed.includes(host)) {
    throw new Error(
      `Refusing to purge: database host ${JSON.stringify(host)} is not in the allowlist ` +
      `(${allowed.join(", ")}). This script deletes rows unattended after every e2e run and is ` +
      `for local/CI test databases only. If this really is a throwaway database, set ` +
      `PURGE_ALLOW_HOST=${host} for that invocation.`,
    );
  }
}
