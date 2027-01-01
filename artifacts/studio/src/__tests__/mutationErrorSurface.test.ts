import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve, join, relative, sep } from "node:path";

/**
 * A source-reading guard, in the style of the api-server's
 * maxCoverageWriteGuard.test.ts. The defect this project fixes arose because
 * six of nine mutation call sites had no onError; the tenth site added later
 * is how it would recur, and no behavioural test can see a handler that was
 * never written.
 */
// PWR-7: this guard read ONE file, so any new page's mutations fell outside
// it by construction — the same pattern-scoped blind spot that let
// handleSaveInputs, ImportDialog.tsx and lib/exportEntity.ts through. Adding
// a page here is cheaper than rediscovering the gap.
const SRCS: { path: string; minSites: number }[] = [
  // DU-6.2 — the four save mutate sites became autosave writes (lib/autosave.ts); 6 remain
  // (create, clone, delete, rename, enqueue-solve, save-as).
  { path: resolve(__dirname, "../pages/Workspace.tsx"), minSites: 6 },
  { path: resolve(__dirname, "../pages/auth/ForgotPassword.tsx"), minSites: 1 },
  { path: resolve(__dirname, "../pages/auth/ResetPassword.tsx"), minSites: 1 },
];

// Walk the whole src tree (like rawErrorMessageSurface.test.ts) so a mutation in
// a file nobody has listed yet is still seen. SRCS above stays for the
// per-file non-vacuity floor and the raw-message check.
const SRC_ROOT = resolve(__dirname, "..");
function collect(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    if (e === "__tests__") continue;
    const full = join(dir, e);
    if (statSync(full).isDirectory()) collect(full, out);
    else if (/\.tsx?$/.test(e) && !/\.test\.tsx?$/.test(e)) out.push(full);
  }
  return out;
}
const ALL_SRCS = collect(SRC_ROOT);
const rel = (f: string) => relative(SRC_ROOT, f).split(sep).join("/");

// Mutations with NO `onError:` that surface the failure another way. Named and
// asserted: add an entry (with its reason) rather than loosening the regex.
const ALLOWED_NO_ONERROR: { file: string; call: string; reason: string }[] = [
  { file: "components/FeedbackWidget.tsx", call: "submit.mutateAsync(", reason: "awaited in try/catch; the catch sets status=error and renders feedback-error" },
  { file: "components/workspace/watbot/useWatBotConversation.ts", call: "createConv.mutateAsync(", reason: "awaited in try/catch; the catch sets status=watbot_failed and Workspace renders watbot-error" },
  { file: "components/workspace/watbot/WatBotReportForm.tsx", call: "submit.mutateAsync(", reason: "awaited in try/catch; the catch calls setError and renders the role=alert line" },
  { file: "components/workspace/watbot/WatBotFeedback.tsx", call: "submit.mutateAsync(", reason: "awaited in try/catch; the catch calls setError and renders the role=alert line" },
  { file: "components/ImportDialog.tsx", call: "previewMutation.mutate(", reason: "renders describeImportError(previewMutation.error) when isError" },
  { file: "components/ImportDialog.tsx", call: "applyMutation.mutate(", reason: "renders describeImportError(applyMutation.error) when isError" },
  { file: "components/workspace/super/SuperNetworkImportDialog.tsx", call: "importMutation.mutate(", reason: "renders issues / describeImportError(importMutation.error) when isError" },
  { file: "components/workspace/super/SuperNetworkImportDialog.tsx", call: "createMutation.mutateAsync(", reason: "first-run create: .then(ok, err) — the error branch calls setFileErrors(describeWriteError(err)), rendered in super-import-file-error" },
  { file: "components/workspace/super/SuperSampleStart.tsx", call: "create.mutateAsync(", reason: "awaited in try/catch; the catch toasts describeWriteError" },
  { file: "components/workspace/super/SuperSampleStart.tsx", call: "importNetwork.mutateAsync(", reason: "awaited in try/catch; the catch toasts describeWriteError" },
  { file: "components/workspace/super/SuperRoadDistancesDialog.tsx", call: "fetchRoad.mutate(", reason: "renders describeRoadError(fetchRoad.error) in super-road-error when isError" },
  { file: "pages/auth/SignIn.tsx", call: "loginUser.mutate(", reason: "renders alert-login-error from describeWriteError(loginUser.error) when isError" },
  { file: "pages/auth/SignIn.tsx", call: "registerUser.mutate({ data: buildRegisterBody() }, { onSuccess: () => { setStep", reason: "renders alert-register-error from describeWriteError(registerUser.error) when isError (the resend call below has its own onError)" },
  { file: "pages/auth/SignIn.tsx", call: "confirm.mutate(", reason: "CodeStep renders confirmError from describeWriteError(confirm.error) in its role=alert line when isError" },
  { file: "pages/auth/SignIn.tsx", call: "emailCheck.mutate(", reason: "a failed page-side check is silent on purpose: the server repeats the check at register and answers 422 with the sentence" },
  { file: "components/DeleteAccountDialog.tsx", call: "deleteAccount.mutate(", reason: "renders alert-delete-error from describeWriteError(deleteAccount.error) when isError" },
];

// Ignore commented-out code so a `// foo.mutate(` note is not an offender,
// AND so a commented-out `onError:`/`toast(` inside an otherwise-real
// window can't be mistaken for a live handler satisfying the guard (WF-3
// review, minor 3 — both guards below filter comments out of SITE
// detection but used to leave them in the window text itself).
const isCode = (l: string) => !/^\s*(\/\/|\*|\/\*)/.test(l);
const stripComments = (text: string) => text.split("\n").filter(isCode).join("\n");

describe("Workspace mutation error surface", () => {
  it("every .mutate( call site has an onError before the next one begins", () => {
    const offenders: string[] = [];
    for (const SRC of ALL_SRCS) {
    const src = readFileSync(SRC, "utf8");
    const lines = src.split("\n");
    const sites = lines
      .map((line, i) => ({ line, i }))
      .filter(({ line }) => /\.mutate(Async)?\(/.test(line) && isCode(line));

    sites.forEach(({ line, i }, n) => {
      // Scope each site's window to where the NEXT site starts, so a
      // neighbour's handler can never be mistaken for this one's. A fixed
      // line count cannot do this: the real gaps between these sites range
      // from 4 to over 700 lines.
      const end = n + 1 < sites.length ? sites[n + 1].i : lines.length;
      const own = stripComments(lines.slice(i, end).join("\n"));
      const allowed = ALLOWED_NO_ONERROR.some(a => rel(SRC) === a.file && line.includes(a.call));
      if (!/onError\s*:/.test(own) && !allowed) offenders.push(`${rel(SRC)}:${i + 1} — ${line.trim()}`);
    });
    }
    expect(offenders).toEqual([]);
  });

  it("every ALLOWED_NO_ONERROR entry matches exactly one real call site", () => {
    const bad = ALLOWED_NO_ONERROR.filter(a => {
      const n = readFileSync(join(SRC_ROOT, a.file), "utf8").split("\n").filter(l => isCode(l) && l.includes(a.call)).length;
      return n !== 1;
    }).map(a => `${a.file} ${a.call}`);
    expect(bad).toEqual([]);
  });

  it("the tree walk covers files outside SRCS", () => {
    expect(ALL_SRCS.length).toBeGreaterThan(SRCS.length);
    expect(ALL_SRCS.map(rel)).toContain("components/workspace/super/SuperRoadDistancesDialog.tsx");
  });

  it("is not vacuous — it really finds the mutate sites", () => {
    for (const { path, minSites } of SRCS) {
      const src = readFileSync(path, "utf8");
      const count = (src.match(/\.mutate(Async)?\(/g) ?? []).length;
      expect(count, path).toBeGreaterThanOrEqual(minSites);
    }
  });

  it("no handler shows a raw error message instead of describeWriteError", () => {
    // The three pre-existing extractions all used `err.message`, which carries
    // buildErrorMessage's "HTTP 422 …" prefix plus the raw body.
    for (const { path } of SRCS) {
      expect(readFileSync(path, "utf8"), path).not.toMatch(/err instanceof Error \? err\.message/);
    }
  });

  // WF-3 gap fix — `.mutate(` isn't the only way to drop a write failure on
  // the floor: `handleSaveInputs` discarded `saveWholeInputsAsync()`'s
  // rejection via a `.catch(() => { /* silent */ })` that the scan above,
  // scoped to `.mutate(`/`.mutateAsync(`, structurally cannot see. Flags any
  // `.catch(` whose handler body never references the error (no toast, no
  // describeWriteError, no setError, no rethrow) — i.e. it binds a parameter
  // (or none at all) and then ignores it.
  //
  // A handler that deliberately needs no parameter (nothing to report, or it
  // unconditionally does something else useful) is still allowed, but only
  // by name, in ALLOWED_EMPTY_CATCHES below — same shape as the api-server's
  // maxCoverageWriteGuard.test.ts ALLOWED_INPUTS_WRITERS. This list exists so
  // each legitimate exception is a reviewable one-liner, not a loosened regex.
  // DU-6.1 — lib/autosave.ts's pagehide keepalive copies: the page is unloading, so nothing can
  // show the error, and the edit is still pending in the queue (a bfcache restore resends it).
  const ALLOWED_EMPTY_CATCHES: string[] = ["ignoreUnloadingKeepalive"];

  // Extracts the exact text of the `.catch( ... )` call starting at
  // `charOffset` (the index of its `.catch(`), by counting parens from the
  // opening one until its match closes — i.e. the call's own real extent,
  // not a guessed line count. WF-3 review, minor 4: the previous fixed
  // 15-line cap failed OPEN (an empty `.catch(` within 15 lines of some
  // unrelated `toast(`/`throw` would pass), and the "window ends where the
  // next site begins" alternative fails open too whenever a site is the
  // last (or only) one in the file, since the window then runs to EOF and
  // can pick up a later, unrelated site's handler. Paren-matching has
  // neither failure mode — it is bounded by the call's own syntax.
  function catchCallText(src: string, charOffset: number): string {
    const openIdx = src.indexOf("(", charOffset);
    let depth = 0;
    for (let i = openIdx; i < src.length; i++) {
      if (src[i] === "(") depth++;
      else if (src[i] === ")") {
        depth--;
        if (depth === 0) return src.slice(charOffset, i + 1);
      }
    }
    return src.slice(charOffset);
  }

  it("every .catch( handler in this file does something with the error it catches", () => {
    const offenders: string[] = [];
    for (const SRC of ALL_SRCS) {
    const src = readFileSync(SRC, "utf8");
    const lines = src.split("\n");
    const sites = lines
      .map((line, i) => ({ line, i }))
      .filter(({ line }) => /\.catch\(/.test(line) && isCode(line));

    // Char offset of the start of each line, to translate a site's line
    // index into a character offset for catchCallText.
    const lineStartChar: number[] = [];
    let running = 0;
    for (const l of lines) {
      lineStartChar.push(running);
      running += l.length + 1; // +1 for the stripped "\n"
    }

    sites.forEach(({ line, i }) => {
      const charOffset = lineStartChar[i] + line.indexOf(".catch(");
      const own = stripComments(catchCallText(src, charOffset));
      const usesError = /toast\s*\(|describeWriteError\(|setError\(|throw\b/.test(own);
      // Match the allow-list name against this SITE's own line only, not
      // the extracted window — otherwise a future allowed name could be
      // satisfied by text belonging to a neighbouring site (WF-3 review).
      if (!usesError && !ALLOWED_EMPTY_CATCHES.some(name => line.includes(name))) {
        offenders.push(`${SRC}:${i + 1} — ${line.trim()}`);
      }
    });
    }
    expect(offenders).toEqual([]);
  });
});
