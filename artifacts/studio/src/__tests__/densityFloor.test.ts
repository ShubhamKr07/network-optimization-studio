import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve, join, relative, sep } from "node:path";

// DU-1.4 set the 11px text floor; MUX-15 (N11, N12) raises it to 12px and adds the 24px target floor.
// Whole-tree: walks every non-test source file under src, so a new control cannot dodge it by living in a file nobody named.
const SRC_ROOT = resolve(__dirname, "..");
const MIN_TEXT_PX = 12;
const css = readFileSync(resolve(SRC_ROOT, "index.css"), "utf8");
const tokenPx = (name: string): number => {
  const m = css.match(new RegExp(`--${name}:\\s*([\\d.]+)rem`));
  if (!m) throw new Error(`--${name} not found in index.css`);
  return parseFloat(m[1]) * 16;
};

/** Exceptions are named with a reason each, and asserted below to still be needed. The 12px text floor has none. */
/** `<Checkbox>` usages with a visible box under 24px: the row is the target, the box is decoration. */
const ALLOWED_SMALL_CHECKBOX: Record<string, string> = {
  "components/workspace/map/mapControls.tsx": "aria-hidden, pointer-events-none, tabIndex -1: the whole menu row is the 24px+ target",
};

// An inline size is sub-12 when px < 12 or rem/em < 0.75; unitless numbers are px.
const FONT_SIZE = /(?:\bfontSize:\s*["']?|\bfont-size:\s*)(\d*\.?\d+)(px|rem|em)?/g;
const TEXT_CLASS = /\btext-\[(\d*\.?\d+)(px|rem)\]/g;
const px = (n: number, unit?: string) => (unit === "rem" || unit === "em" ? n * 16 : n);

function subTwelve(line: string, text2xsPx: number): boolean {
  for (const m of line.matchAll(TEXT_CLASS)) if (px(parseFloat(m[1]), m[2]) < MIN_TEXT_PX) return true;
  for (const m of line.matchAll(FONT_SIZE)) if (px(parseFloat(m[1]), m[2]) < MIN_TEXT_PX) return true;
  return /(?<![\w-])text-2xs(?![\w-])/.test(line) && text2xsPx < MIN_TEXT_PX;
}
const isCode = (l: string) => !/^\s*(\/\/|\*|\/\*)/.test(l);
function collect(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    if (e === "__tests__") continue;
    const full = join(dir, e);
    if (statSync(full).isDirectory()) collect(full, out);
    else if (/\.(?:tsx?|css)$/.test(e) && !/\.test\.tsx?$/.test(e)) out.push(full);
  }
  return out;
}
const rel = (f: string) => relative(SRC_ROOT, f).split(sep).join("/");
const read = (p: string) => readFileSync(resolve(SRC_ROOT, p), "utf8");
// Boolean, so a failure prints one line, not the whole source file.
const has = (p: string, re: RegExp | string) => (typeof re === "string" ? read(p).includes(re) : re.test(read(p)));

describe("12px text floor (N11)", () => {
  it("no source file uses a text size below 12px, with text-2xs resolved against index.css", () => {
    const text2xs = tokenPx("text-2xs");
    const offenders: string[] = [];
    for (const f of collect(SRC_ROOT))
      readFileSync(f, "utf8").split("\n").forEach((line, i) => {
        if (isCode(line) && subTwelve(line, text2xs)) offenders.push(`${rel(f)}:${i + 1}`);
      });
    expect(offenders).toEqual([]);
  });
  it("is not vacuous", () => {
    expect(subTwelve("text-[11px]", 12)).toBe(true);
    expect(subTwelve("text-[10.5px]", 12)).toBe(true);
    expect(subTwelve("text-[0.6875rem]", 12)).toBe(true);
    expect(subTwelve("text-[12px]", 12)).toBe(false);
    expect(subTwelve("text-[13px]", 12)).toBe(false);
    expect(subTwelve('style={{ fontSize: "11px" }}', 12)).toBe(true);
    expect(subTwelve("style={{ fontSize: 11 }}", 12)).toBe(true);
    expect(subTwelve("style={{ fontSize: 12 }}", 12)).toBe(false);
    expect(subTwelve("font-size:11px;", 12)).toBe(true);
    expect(subTwelve("font-size: 0.5em", 12)).toBe(true);
    expect(subTwelve('fontSize: "0.75rem"', 12)).toBe(false);
    expect(subTwelve("text-2xs", 11)).toBe(true);
    expect(subTwelve("text-2xs", 12)).toBe(false);
    expect(subTwelve("text-2xsx", 11)).toBe(false);
  });
  it("the text-2xs token resolves to at least 12px, and the kicker is too", () => {
    expect(tokenPx("text-2xs")).toBeGreaterThanOrEqual(MIN_TEXT_PX);
    expect(css).not.toMatch(/\.scnd-kicker\s*\{[^}]*font-size:\s*1[01](\.5)?px/);
  });
});

function smallButtonClasses(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/<(?:button|Button)\b[^>]*?\bclassName="([^"]*)"/gs)) {
    const hasMin = /\bmin-[hw]-(?:6|7|8|9|10|11|12)\b/.test(m[1]);
    const small = [...m[1].matchAll(/(?<![\w:-])(h|w|size)-(\d+(?:\.\d+)?)(?![\w./])/g)].some(x => +x[2] < 6);
    if (small && !hasMin) out.push(m[1]);
  }
  return out;
}

describe("24px pointer-target floor (N12)", () => {
  // The four shared controls carry the floor in their own source, so every table and dialog inherits it (O10).
  it("Checkbox grows its hit area to 24px around the 16px box", () => {
    expect(has("components/ui/checkbox.tsx", "after:-inset-1")).toBe(true);
  });
  it("Term triggers are at least 24px", () => {
    expect(has("components/workspace/ResultCard.tsx", /<button[^>]*className="[^"]*min-h-6[^"]*min-w-6/s)).toBe(true);
  });
  it("the icon-only toggles of this bundle are at least 24px (summary chevron)", () => {
    expect(has("components/workspace/ResultCard.tsx", /data-testid="result-card-summary-toggle"(?:(?!<\/button>)[\s\S]){0,300}?className="[^"]*min-h-6[^"]*min-w-6/)).toBe(true);
  });
  it("the sidebar delete confirm's buttons are 24px targets (N10)", () => {
    const src = read("components/workspace/SidebarTree.tsx");
    for (const id of ["button-confirm-delete-", "button-cancel-delete-"])
      expect(new RegExp(`data-testid=\\{\`${id}(?:(?!<\\/button>)[\\s\\S]){0,300}?className="[^"]*min-h-6`).test(src)).toBe(true);
  });
  it("every <summary> toggle is a 24px target (QA-3: Solver details was 16px)", () => {
    const offenders: string[] = [];
    for (const f of collect(SRC_ROOT).filter(f => f.endsWith(".tsx")))
      for (const m of readFileSync(f, "utf8").matchAll(/<summary\b[^>]*?className="([^"]*)"/gs))
        if (!/\bmin-h-6\b|\bpy-(?:1|1\.5|2|3)\b|\bp-(?:2|3|4)\b/.test(m[1])) offenders.push(rel(f));
    expect(offenders).toEqual([]);
  });
  it("DeleteRowButton is 24px", () => {
    expect(has("components/data-table/entityCells.tsx", /className="[^"]*\bh-6 w-6\b[^"]*"\s*>\s*<X /)).toBe(true);
  });
  it("DataTable sort buttons are at least 24px tall", () => {
    expect(has("components/data-table/DataTable.tsx", /className="[^"]*\bmin-h-6\b[^"]*"\s*onClick=\{\(\) => cycleSort/)).toBe(true);
  });
  it("no <Checkbox> overrides its box below 24px of target unless allow-listed", () => {
    const offenders: string[] = [];
    for (const f of collect(SRC_ROOT).filter(f => f.endsWith(".tsx"))) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/<Checkbox\b[^>]*?\bclassName="([^"]*)"/gs))
        if (/(?<![\w:-])(?:h|w|size)-(?:[0-3](?:\.5)?)(?![\w.])/.test(m[1]) && !(rel(f) in ALLOWED_SMALL_CHECKBOX)) offenders.push(rel(f));
    }
    expect(offenders).toEqual([]);
    for (const f of Object.keys(ALLOWED_SMALL_CHECKBOX)) expect(has(f, /<Checkbox\b[^>]*?\bclassName="[^"]*(?:h|w|size)-3\.5/s)).toBe(true);
  });
  it("no literal-class <button> or <Button> in the tree is sized under 24px (new bundle controls included)", () => {
    const offenders: string[] = [];
    for (const f of collect(SRC_ROOT).filter(f => f.endsWith(".tsx")))
      for (const c of smallButtonClasses(readFileSync(f, "utf8"))) offenders.push(`${rel(f)}: ${c}`);
    expect(offenders).toEqual([]);
  });
  it("the button scan is not vacuous", () => {
    expect(smallButtonClasses('<button type="button" className="h-4 w-4 rounded">')).toHaveLength(1);
    expect(smallButtonClasses('<Button\n size="sm" className="size-5">')).toHaveLength(1);
    expect(smallButtonClasses('<button className="h-5 min-h-6 w-5 min-w-6">')).toHaveLength(0);
    expect(smallButtonClasses('<button className="h-8 w-8">')).toHaveLength(0);
  });
});
