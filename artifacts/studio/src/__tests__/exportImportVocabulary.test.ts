// MUX-1: user-visible copy says Export/Import, never Download/Upload.
import { describe, it, expect } from "vitest";
import ts from "typescript";
import fs from "node:fs";
import path from "node:path";

const SRC = path.resolve(__dirname, "..");
const WORD = /\b(download|upload)(s|ed|ing)?\b/i;
// kebab-case ids (test ids passed through props, e.g. "button-download-") are not copy
const IDENT = /^[a-z0-9-]*-[a-z0-9-]*$/;
const SKIP_ATTRS = new Set(["data-testid", "className", "href", "download", "key"]);
// Asserted allow-list: file suffix + exact text. An entry that stops matching must be deleted.
const ALLOW: Array<{ file: string; text: string }> = [
  { file: "lib/copyMapToClipboard.ts", text: "downloaded" },
  { file: "pages/legal/legalText.ts", text: "" }, // whole file: legal copy
];

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "__tests__" || e.name === "generated" || e.name === "node_modules") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p);
  }
  return out;
}

function strings(file: string): string[] {
  const sf = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isJsxAttribute(n) && SKIP_ATTRS.has(n.name.getText())) return;
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.push(n.text);
    else if (ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) out.push(n.text);
    else if (ts.isJsxText(n)) out.push(n.text);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

const rel = (f: string) => path.relative(SRC, f).split(path.sep).join("/");
const hits = walk(SRC).flatMap((f) =>
  strings(f).filter((s) => WORD.test(s) && !IDENT.test(s.trim())).map((s) => ({ file: rel(f), text: s.trim() })),
);
const allowed = (h: { file: string; text: string }) =>
  ALLOW.some((a) => a.file === h.file && (a.text === "" || a.text === h.text));

describe("Export/Import vocabulary (MUX-1)", () => {
  it("no user-visible Download/Upload string outside the allow-list", () => {
    expect(hits.filter((h) => !allowed(h))).toEqual([]);
  });
  it("every allow-list entry still matches something", () => {
    for (const a of ALLOW) expect(hits.some((h) => allowed(h) && h.file === a.file), a.file).toBe(true);
  });
});
