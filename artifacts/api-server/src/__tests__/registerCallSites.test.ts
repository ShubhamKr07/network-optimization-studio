import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// IPD1.1 -- after IPD1.7 `POST /auth/register` answers 202 and no session. Every caller that only needs an
// ACCOUNT goes through a registerAccount helper so a contract change is a one-file edit. This guard walks the tree
// (not a named file list) and names its exceptions in an asserted allow-list, each with a reason.
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const ROOTS = ["artifacts/api-server/src", "artifacts/studio/e2e", "scripts", "solvers", ".github"];
const SKIP_NAMES = new Set(["node_modules", "dist", "generated", "report", ".auth"]);
// Skipped by repo-relative path, never by bare name: the route handler itself.
const SKIP_PATHS = new Set(["artifacts/api-server/src/routes"]);
const EXT = /\.(m?[jt]sx?|cjs|py|sh|ya?ml)$/;

const ALLOWED: Record<string, string> = {
  "artifacts/api-server/src/__tests__/fixtures/registerAccount.ts": "the vitest helper itself",
  "artifacts/studio/e2e/helpers/registerAccount.ts": "the Playwright helper itself",
  "artifacts/api-server/src/__tests__/authLookupLeak.test.ts": "register 500 paths are the subject",
  "artifacts/api-server/src/__tests__/emailCodes.test.ts": "the sign-up code flow is the subject",
  "artifacts/api-server/src/__tests__/cohortJoin.test.ts": "sign-up carrying a class link code (register and confirm) is the subject",
  "artifacts/api-server/src/__tests__/cohortInvites.test.ts": "invite sign-up (POST /auth/register/invite) is the subject",
  "artifacts/api-server/src/__tests__/registerCallSites.test.ts": "this guard names the literal",
};
// Standalone scripts keep their own `registerAccount` function (they cannot import a test fixture): the literal may
// appear in them ONLY inside a function with that name.
const LOCAL_HELPER = new Set([
  "artifacts/api-server/src/migrations/watbotTestSet.ts",
  "artifacts/api-server/src/solver/tests/e2e_journey.py",
  "artifacts/studio/e2e/scripts/capture-solved-results.ts",
  "artifacts/studio/e2e/support/road-qa-lib.mjs",
  "scripts/measurement/plantCode.mjs", // shared by seed-cohort, prepare-cache and solve-burst
]);

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) {
      const rel = relative(REPO, join(dir, e.name));
      return SKIP_NAMES.has(e.name) || SKIP_PATHS.has(rel) ? [] : walk(join(dir, e.name));
    }
    return EXT.test(e.name) ? [join(dir, e.name)] : [];
  });
}
const files = ROOTS.flatMap((r) => walk(join(REPO, r))).map((f) => relative(REPO, f));
const LITERAL = /auth\/register/;

describe("every register caller goes through a registerAccount helper", () => {
  it("walks a non-vacuous tree", () => {
    expect(files.length).toBeGreaterThan(150);
    expect(files.some((f) => f.endsWith("fixtures/registerAccount.ts"))).toBe(true);
  });

  it("no file outside the allow-list names the register path", () => {
    const offenders = files.filter((f) => !(f in ALLOWED) && !LOCAL_HELPER.has(f) && LITERAL.test(readFileSync(join(REPO, f), "utf8")));
    expect(offenders).toEqual([]);
  });

  it("a standalone script names the path (register and confirm) only inside its registerAccount definition", () => {
    // A function start is `function`/`def`, or `const x = (async )?(...) =>`. The enclosing function is the nearest start
    // that is LESS indented than the hit, so an inner helper arrow (`const post = (...) =>`) above the hit does not mask it.
    const FN = /^\s*(?:export\s+)?(?:(?:async\s+)?(?:function\s+\w+|def\s+\w+)|(?:const|let)\s+\w+\s*=\s*(?:async\s+)?\()/;
    const indent = (l: string) => l.length - l.trimStart().length;
    const bad = [...LOCAL_HELPER].filter((f) => {
      const lines = readFileSync(join(REPO, f), "utf8").split("\n");
      const hits = lines.map((l, i) => (LITERAL.test(l) ? i : -1)).filter((i) => i >= 0);
      if (hits.length === 0) return true;
      return hits.some((h) => {
        let k = h;
        while (k >= 0 && !(FN.test(lines[k]!) && indent(lines[k]!) < indent(lines[h]!))) k--;
        return k < 0 || !/registerAccount|register_account/.test(lines[k]!);
      });
    });
    expect(bad).toEqual([]);
  });

  it("every allow-list entry still exists (a deleted file must leave the list)", () => {
    for (const f of [...Object.keys(ALLOWED), ...LOCAL_HELPER]) expect(files).toContain(f);
  });

  it("every allow-list entry still names the register path (an entry that no longer does is a stale exception)", () => {
    const stale = Object.keys(ALLOWED).filter((f) => !LITERAL.test(readFileSync(join(REPO, f), "utf8")));
    expect(stale).toEqual([]);
  });
});
