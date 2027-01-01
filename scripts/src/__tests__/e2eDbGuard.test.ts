import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { psqlLocal } from "../../../artifacts/studio/e2e/helpers/psqlLocal";

const HELPERS = new URL("../../../artifacts/studio/e2e/helpers/", import.meta.url);
afterEach(() => vi.unstubAllEnvs());

describe("the Playwright psql helper refuses a non-local database before it starts any process", () => {
  it.each([
    "postgresql://u:p@dpg-abc123-a.oregon-postgres.render.com/db",
    "postgresql://u:p@db.example.test:5432/nos",
    "postgresql://u:p@10.0.0.5:5432/nos",
  ])("throws for %s", (url) => {
    vi.stubEnv("DATABASE_URL", url); vi.stubEnv("PURGE_ALLOW_HOST", "");
    expect(() => psqlLocal("select 1;\n", {})).toThrow(/Refusing to purge: database host/);
  });
  it.each([
    ["postgresql://u@localhost/db?host=db.example.test", "host"],
    ["postgresql://u@localhost/db?hostaddr=203.0.113.5", "hostaddr"],
    ["postgresql://u@localhost/db?service=prod", "service"],
  ])("a localhost URL that libpq would redirect is refused: %s", (url, key) => {
    vi.stubEnv("DATABASE_URL", url); vi.stubEnv("PURGE_ALLOW_HOST", "");
    expect(() => psqlLocal("select 1;\n", {})).toThrow(new RegExp(`carries a "${key}" query parameter`));
  });
  it("an unset DATABASE_URL is the clear prerequisite error", () => {
    vi.stubEnv("DATABASE_URL", "");
    expect(() => psqlLocal("select 1;\n", {})).toThrow(/DATABASE_URL is required/);
  });
  it("PURGE_ALLOW_HOST opts ONE named throwaway host in: the guard passes (psql then fails to connect, which is not the guard)", () => {
    vi.stubEnv("DATABASE_URL", "postgresql://u:p@ci-db.example.test:5432/nos"); vi.stubEnv("PURGE_ALLOW_HOST", "ci-db.example.test");
    let message = "";
    try { psqlLocal("select 1;\n", {}); } catch (e) { message = e instanceof Error ? e.message : String(e); }
    expect(message).not.toMatch(/Refusing to purge/);
  });
});

describe("no e2e helper can bypass the guard", () => {
  const files = readdirSync(HELPERS).filter((f) => f.endsWith(".ts"));
  it("only psqlLocal.ts spawns psql; every other helper that touches the database imports it", () => {
    const users = files.filter((f) => /\bpsql(Local)?\b/.test(readFileSync(new URL(f, HELPERS), "utf8")) && f !== "psqlLocal.ts");
    expect(users.length, "non-vacuous: the scan found the helpers that use it").toBeGreaterThanOrEqual(5);   // adminDb, termsDb, emailCodeDb, roadCache, instructorDb
    for (const f of users) {
      const src = readFileSync(new URL(f, HELPERS), "utf8");
      expect(src, f).toMatch(/from "\.\/psqlLocal"/);
      expect(src, f).not.toMatch(/execFileSync\(\s*"psql"/);
    }
    expect(readFileSync(new URL("psqlLocal.ts", HELPERS), "utf8")).toMatch(/assertPurgeableDatabase\([^)]*\)[\s\S]*execFileSync/);   // the guard runs BEFORE the spawn
  });
});

// Untyped plain-JS module: a computed specifier keeps tsc from demanding a declaration file.
const PLANT = "../../measurement/plantCode.mjs";
const plant = (): Promise<any> => import(/* @vite-ignore */ PLANT);
describe("the standalone .mjs harnesses mirror the same guard (IPD1.15)", () => {
  const BAD = [
    "postgresql://u@localhost/db?host=db.example.test",
    "postgresql://u@localhost/db?hostaddr=203.0.113.5",
    "postgresql://u@localhost/db?service=prod",
    "postgresql://u@localhost,db.example.test/db",
    "postgresql://u:p@db.example.test:5432/nos",
  ];
  it.each(BAD)("measurement/plantCode.mjs refuses %s", async (url) => {
    const { assertLocalDatabase } = await plant();
    expect(() => assertLocalDatabase(url)).toThrow(/Refusing to plant a code/);
  });
  it("plantCode.mjs accepts a plain local URL (non-vacuous)", async () => {
    const { assertLocalDatabase } = await plant();
    expect(assertLocalDatabase("postgresql://u@localhost:5432/nos_dev")).toBeTruthy();
  });
  it("plantCode.mjs refuses a remote MEASURE_BASE_URL and accepts loopback", async () => {
    const { requireLoopbackBase } = await plant();
    expect(() => requireLoopbackBase("https://nos-measure-api.example.test")).toThrow(/loopback/);
    expect(requireLoopbackBase("http://localhost:3001/")).toBe("http://localhost:3001");
  });
  it.each(BAD.slice(0, 3))("road-qa-lib.mjs refuses %s at import, before any network call", (url) => {
    const lib = fileURLToPath(new URL("../../../artifacts/studio/e2e/support/road-qa-lib.mjs", import.meta.url));
    let stderr = "";
    try {
      execFileSync("node", [lib], { env: { ...process.env, E2E_BASE_URL: "http://localhost:1", DATABASE_URL: url.replace("/db", "/nos_rrt6_qa") }, stdio: "pipe" });
    } catch (e) { stderr = String((e as { stderr?: Buffer }).stderr); }
    expect(stderr).toMatch(/query parameter/);
  });
});
