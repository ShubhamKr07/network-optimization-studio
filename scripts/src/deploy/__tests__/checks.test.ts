import { describe, it, expect } from "vitest";
import { parseSmokeArgs, resolveEnv, rollupByService, formatResults } from "../smoke.js";
import { findBundleSrc } from "../checks/viteEnvBaked.js";
import { cookiePair } from "../checks/types.js";
import { postgresTls } from "../checks/postgresTls.js";
import { cookieAttributes } from "../checks/cookieAttributes.js";
import type { CheckResult, SmokeCtx } from "../checks/types.js";

describe("smoke arg/env resolution", () => {
  it("defaults to production live URLs", () => {
    const env = resolveEnv(parseSmokeArgs([]), {});
    expect(env.apiBase).toBe("https://api.networkdesignbook.com");
    expect(env.studioBase).toBe("https://app.networkdesignbook.com");
  });

  it("flags beat env beat default, and trailing slashes are trimmed", () => {
    const env = resolveEnv(parseSmokeArgs(["--api-base", "http://localhost:3001/"]), {
      NOS_API_BASE: "http://env:9",
      NOS_STUDIO_BASE: "http://env-studio:8/",
    });
    expect(env.apiBase).toBe("http://localhost:3001"); // flag wins over env
    expect(env.studioBase).toBe("http://env-studio:8"); // env wins over default, slash trimmed
  });
});

describe("rollupByService", () => {
  const mk = (name: string, pass: boolean, warn = false): CheckResult => ({ name, pass, warn, detail: "", ms: 1 });
  it("groups api vs studio and treats warn as non-failing", () => {
    const roll = rollupByService([
      mk("postgres_tls", true),
      mk("free_tier_wakeup", false, true), // warn → not a failure
      mk("vite_env_baked", false), // hard fail on studio
      mk("cors_preflight", false), // hard fail on api
    ]);
    const api = roll.find((r) => r.service === "nos-api")!;
    const studio = roll.find((r) => r.service === "nos-studio")!;
    expect(api.smokePass).toBe(false);
    expect(api.failedChecks).toEqual(["cors_preflight"]); // warn excluded
    expect(studio.smokePass).toBe(false);
    expect(studio.failedChecks).toEqual(["vite_env_baked"]);
  });
});

describe("pure helpers", () => {
  it("findBundleSrc extracts the first module script", () => {
    expect(findBundleSrc('<script type="module" crossorigin src="/assets/index-abc.js"></script>')).toBe("/assets/index-abc.js");
    expect(findBundleSrc("<html>no script</html>")).toBeNull();
  });
  it("cookiePair takes the name=value before the first semicolon", () => {
    expect(cookiePair("nos_session=abc123; Path=/; Secure; SameSite=None")).toBe("nos_session=abc123");
  });
  it("formatResults tags PASS/WARN/FAIL", () => {
    const s = formatResults([
      { name: "a", pass: true, detail: "ok", ms: 1 },
      { name: "b", pass: false, warn: true, detail: "slow", ms: 2 },
      { name: "c", pass: false, detail: "bad", ms: 3 },
    ]);
    expect(s).toContain("[PASS] a");
    expect(s).toContain("[WARN] b");
    expect(s).toContain("[FAIL] c");
  });
});

describe("postgresTls check with injected fetch", () => {
  const ctx = (impl: typeof fetch): SmokeCtx => ({ fetch: impl, cookieJar: { value: null }, createdAccounts: [] });
  const env = { apiBase: "http://api", studioBase: "http://studio" };

  it("passes when healthz reports db:ok", async () => {
    const fakeFetch = (async () => ({ ok: true, status: 200, json: async () => ({ status: "ok", db: "ok" }) })) as unknown as typeof fetch;
    const r = await postgresTls(env, ctx(fakeFetch));
    expect(r.pass).toBe(true);
  });

  it("fails when db is down", async () => {
    const fakeFetch = (async () => ({ ok: true, status: 200, json: async () => ({ status: "ok", db: "down" }) })) as unknown as typeof fetch;
    const r = await postgresTls(env, ctx(fakeFetch));
    expect(r.pass).toBe(false);
    expect(r.detail).toContain("db=down");
  });
});

describe("cookieAttributes check with injected fetch", () => {
  const ctx = (impl: typeof fetch): SmokeCtx => ({ fetch: impl, cookieJar: { value: null }, createdAccounts: [] });
  const loginWith = (setCookie: string, status = 200) =>
    (async () => new Response("{}", { status, headers: { "set-cookie": setCookie } })) as unknown as typeof fetch;
  const withCreds = async (fn: () => Promise<void>) => {
    const prev = [process.env.SMOKE_EMAIL, process.env.SMOKE_PASSWORD];
    process.env.SMOKE_EMAIL = "smoke@example.test"; process.env.SMOKE_PASSWORD = "smoke-password-123";
    try { await fn(); } finally {
      if (prev[0] === undefined) delete process.env.SMOKE_EMAIL; else process.env.SMOKE_EMAIL = prev[0];
      if (prev[1] === undefined) delete process.env.SMOKE_PASSWORD; else process.env.SMOKE_PASSWORD = prev[1];
    }
  };

  // Production is identified by https, not by an onrender.com host: the API moved to a custom domain
  // (api.networkdesignbook.com) and a host-name test silently dropped the Secure/SameSite=None assertion.
  it("requires Secure + SameSite=None on an https custom-domain API", () => withCreds(async () => {
    const env = { apiBase: "https://api.networkdesignbook.com", studioBase: "https://app.networkdesignbook.com" };
    const bare = await cookieAttributes(env, ctx(loginWith("sid=abc; Path=/; HttpOnly")));
    expect(bare.pass).toBe(false);
    const full = await cookieAttributes(env, ctx(loginWith("sid=abc; Path=/; HttpOnly; Secure; SameSite=None")));
    expect(full.pass).toBe(true);
  }));

  it("does not require Secure on local http", () => withCreds(async () => {
    const env = { apiBase: "http://localhost:3001", studioBase: "http://localhost:5174" };
    const r = await cookieAttributes(env, ctx(loginWith("sid=abc; Path=/; HttpOnly")));
    expect(r.pass).toBe(true);
  }));

  it("captures the session cookie for the credentialed checks and records no account", () => withCreds(async () => {
    const c = ctx(loginWith("sid=abc; Path=/; HttpOnly"));
    await cookieAttributes({ apiBase: "http://localhost:3001", studioBase: "http://localhost:5174" }, c);
    expect(c.cookieJar.value).toBe("sid=abc");
    expect(c.createdAccounts).toEqual([]);
  }));

  it("logs in; it never registers", () => withCreds(async () => {
    const urls: string[] = [];
    const spy = (async (u: string | URL | Request) => { urls.push(String(u)); return new Response("{}", { status: 200, headers: { "set-cookie": "sid=abc" } }); }) as unknown as typeof fetch;
    await cookieAttributes({ apiBase: "http://localhost:3001", studioBase: "http://localhost:5174" }, ctx(spy));
    expect(urls).toEqual(["http://localhost:3001/api/auth/login"]);
  }));

  it("fails loudly, naming the missing variables, when the smoke account is not configured", async () => {
    const prev = [process.env.SMOKE_EMAIL, process.env.SMOKE_PASSWORD];
    delete process.env.SMOKE_EMAIL; delete process.env.SMOKE_PASSWORD;
    try {
      let called = false;
      const spy = (async () => { called = true; return new Response("{}"); }) as unknown as typeof fetch;
      const r = await cookieAttributes({ apiBase: "http://localhost:3001", studioBase: "http://localhost:5174" }, ctx(spy));
      expect(r.pass).toBe(false);
      expect(r.detail).toContain("SMOKE_EMAIL");
      expect(r.detail).toContain("SMOKE_PASSWORD");
      expect(called).toBe(false);
    } finally {
      if (prev[0] !== undefined) process.env.SMOKE_EMAIL = prev[0];
      if (prev[1] !== undefined) process.env.SMOKE_PASSWORD = prev[1];
    }
  });

  it("a wrong password is a failure with the status, and the password is never in the detail", () => withCreds(async () => {
    const r = await cookieAttributes({ apiBase: "http://localhost:3001", studioBase: "http://localhost:5174" }, ctx(loginWith("sid=abc", 401)));
    expect(r.pass).toBe(false);
    expect(r.detail).toContain("401");
    expect(r.detail).not.toContain("smoke-password-123");
  }));
});
