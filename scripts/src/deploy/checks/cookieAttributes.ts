import { type Check, timed, firstSetCookie } from "./types.js";

/**
 * The session cookie must carry `Secure` + `SameSite=None` in production (R0.3), the exact attributes required for the
 * cookie to be sent on a cross-site fetch from nos-studio. IPD1: an account can no longer be created without a mailbox
 * (sign-up needs an emailed code), so the smoke LOGS IN with a provisioned student account (SMOKE_EMAIL and
 * SMOKE_PASSWORD from the operator's shell; never in the repo) instead of registering a throwaway one. The login
 * response sets the same cookie with the same attributes as register did. Captures the cookie into ctx for the
 * credentialed checks that follow. Guards the "logout/login silently fails cross-site" class.
 */
export const cookieAttributes: Check = async (env, ctx) => {
  const name = "cookie_attributes";
  const email = process.env.SMOKE_EMAIL;
  const password = process.env.SMOKE_PASSWORD;
  if (!email || !password) {
    return { name, pass: false, ms: 0, detail: "SMOKE_EMAIL and SMOKE_PASSWORD are not set: the smoke logs in with a provisioned account (docs/ops/smoke.md)" };
  }
  const { value: res, ms } = await timed(() =>
    ctx.fetch(`${env.apiBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: env.studioBase },
      body: JSON.stringify({ email, password, acceptTerms: true }),
    }),
  );
  const setCookie = firstSetCookie(res.headers);
  if (setCookie) ctx.cookieJar.value = setCookie.split(";")[0];
  const isProd = /^https:\/\//i.test(env.apiBase);
  const hasSecure = !!setCookie && /;\s*Secure/i.test(setCookie);
  const hasSameSiteNone = !!setCookie && /;\s*SameSite=None/i.test(setCookie);
  // In production both are required; locally (http) Secure+None are correctly absent, so only
  // require that a cookie was set at all.
  const pass = res.ok && !!setCookie && (isProd ? hasSecure && hasSameSiteNone : true);
  return {
    name,
    pass,
    ms,
    detail: pass
      ? isProd
        ? "login set cookie with Secure + SameSite=None"
        : "login set a session cookie (local http: Secure/None not expected)"
      : `login status=${res.status}, cookie=${setCookie ? "present" : "absent"}, Secure=${hasSecure}, SameSite=None=${hasSameSiteNone}`,
  };
};
