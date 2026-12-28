// MUX-13 (D-11): button and menu-item labels are Title Case; table headers stay sentence case.
import { describe, it, expect } from "vitest";
import ts from "typescript";
import fs from "node:fs";
import path from "node:path";
import { chapterForModelId } from "@/lib/chapters";

const SRC = path.resolve(__dirname, "..");
const LOWER = new Set(["a", "an", "the", "of", "to", "on", "in"]);
const TAGS = /^(Button|button|DropdownMenuItem|DropdownMenuCheckboxItem|DropdownMenuRadioItem|ContextMenuItem|MenuItem|SelectItem)$/;

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "__tests__" || e.name === "generated" || e.name === "node_modules") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p);
  }
  return out;
}

function isTitleCase(label: string): boolean {
  const words = label.replace(/\([^)]*\)/g, "").trim().split(/\s+/).filter(Boolean);
  return words.every((w, i) => {
    if (!/^[A-Za-z]/.test(w)) return true; // digits, symbols, punctuation
    if (i > 0 && LOWER.has(w)) return true;
    return /^[A-Z]/.test(w);
  });
}

// Label = the direct text children of a button-like element; a label with no letters is an icon.
function labels(file: string): string[] {
  const sf = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isJsxElement(n) && TAGS.test(n.openingElement.tagName.getText())) {
      // With no {expression} child every text child is the label (icon + text); with one, only the lead
      // text counts - fragments after an expression ("{n} warehouse", "s") are not labels.
      const kids = n.children.filter((c) => !(ts.isJsxText(c) && !c.text.trim()));
      const dynamic = kids.some((c) => ts.isJsxExpression(c) && !(c.expression && ts.isStringLiteral(c.expression)));
      for (const c of dynamic ? kids.slice(0, 1) : kids) {
        const t = ts.isJsxText(c) ? c.text : ts.isJsxExpression(c) && c.expression && ts.isStringLiteral(c.expression) ? c.expression.text : "";
        const label = t.replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
        if (/[A-Za-z]/.test(label)) out.push(label);
      }
    }
    // String-prop labels on DownloadMenu: `label="..."` and `action={{ label: "..." }}`.
    if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.tagName.getText() === "DownloadMenu") {
      for (const a of n.attributes.properties) {
        if (!ts.isJsxAttribute(a) || !a.initializer) continue;
        const init = a.initializer;
        if (a.name.getText() === "label" && ts.isStringLiteral(init)) out.push(init.text);
        if (a.name.getText() === "action" && ts.isJsxExpression(init) && init.expression && ts.isObjectLiteralExpression(init.expression)) {
          for (const pr of init.expression.properties) {
            if (ts.isPropertyAssignment(pr) && pr.name.getText() === "label" && ts.isStringLiteral(pr.initializer)) out.push(pr.initializer.text);
          }
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

const rel = (f: string) => path.relative(SRC, f).split(path.sep).join("/");
const allLabels = walk(SRC).flatMap((f) => labels(f));
const bad = walk(SRC).flatMap((f) => labels(f).filter((t) => !isTitleCase(t)).map((t) => ({ file: rel(f), text: t })));
const LABEL_FLOOR = 100;

describe("Super subtitle (MUX-13, F33)", () => {
  it("fits on one line at 1024 px (the header subtitle is single-line truncated)", () => {
    expect(chapterForModelId("super-model")!.description.length).toBeLessThanOrEqual(100);
  });
});

describe("Button vocabulary (MUX-13)", () => {
  it("isTitleCase keeps articles and short prepositions lower case", () => {
    expect(isTitleCase("Run Optimizer")).toBe(true);
    expect(isTitleCase("Add Entities")).toBe(true);
    expect(isTitleCase("Show Full Summary")).toBe(true);
    expect(isTitleCase("Back to Results")).toBe(true);
    expect(isTitleCase("Run optimizer")).toBe(false);
    expect(isTitleCase("Try again")).toBe(false);
  });
  it("every button and menu-item label is Title Case", () => {
    expect(bad).toEqual([]);
  });
  it("is not vacuous: the walk finds a realistic number of labels (119 found when measured, MUX-R1)", () => {
    expect(allLabels.length).toBeGreaterThan(LABEL_FLOOR);
  });

});
