import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// MMO-4 (M-5): the white glyph on the dark-blue launcher fill must be >= 4.5:1 in both themes;
// the circle against the card (nearest map chrome) is >= 3:1. Colours are read from index.css tokens.
const css = readFileSync(resolve(__dirname, "../index.css"), "utf8");
const block = (sel: RegExp) => {
  const m = css.match(sel);
  if (!m) throw new Error(`block ${sel} not found`);
  let depth = 0;
  for (let i = m.index! + m[0].length - 1; i < css.length; i++) {
    if (css[i] === "{") depth++;
    if (css[i] === "}" && --depth === 0) return css.slice(m.index!, i);
  }
  throw new Error("unbalanced");
};
const themes: Record<string, string> = { light: block(/:root\s*\{/), dark: block(/\.dark\s*\{/) };
type HSL = [number, number, number];
function hsl(theme: string, token: string): HSL {
  const m = themes[theme].match(new RegExp(`--${token}:\\s*(\\d+(?:\\.\\d+)?) (\\d+(?:\\.\\d+)?)% (\\d+(?:\\.\\d+)?)%`));
  if (!m) throw new Error(`--${token} missing from ${theme}`);
  return [+m[1], +m[2], +m[3]];
}
function luminance([h, s, l]: HSL): number {
  s /= 100; l /= 100;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(f(0)) + 0.7152 * lin(f(8)) + 0.0722 * lin(f(4));
}
const ratio = (a: HSL, b: HSL) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe("WatBot launcher contrast (M-5)", () => {
  for (const theme of ["light", "dark"]) {
    it(`white icon on the fill is >= 4.5:1 and the fill >= 3:1 against the card (${theme})`, () => {
      const r1 = ratio(hsl(theme, "watbot"), hsl(theme, "watbot-foreground"));
      const r2 = ratio(hsl(theme, "watbot"), hsl(theme, "card"));
      expect(r1).toBeGreaterThanOrEqual(4.5);
      expect(r2).toBeGreaterThanOrEqual(3);
    });
  }

  // MMO-R1: hover/active fills are opaque tokens (alpha let map tiles show through and dip the icon below 4.5:1);
  // the open indicator is a dark-blue ring around a white gap, visible on any tile.
  const launcher = readFileSync(resolve(__dirname, "../components/workspace/watbot/WatBotLauncher.tsx"), "utf8");
  for (const theme of ["light", "dark"]) {
    for (const state of ["hover", "active"]) {
      it(`${state} fill is an opaque token and the icon stays >= 4.5:1 on it (${theme})`, () => {
        expect(ratio(hsl(theme, `watbot-${state}`), hsl(theme, "watbot-foreground"))).toBeGreaterThanOrEqual(4.5);
      });
    }
    it(`open ring (watbot) against its white gap is >= 3:1 (${theme})`, () => {
      expect(ratio(hsl(theme, "watbot"), hsl(theme, "watbot-foreground"))).toBeGreaterThanOrEqual(3);
    });
  }
  it("the launcher uses the opaque tokens and the dark ring / white gap, no alpha fills", () => {
    expect(launcher).toContain("hover:bg-watbot-hover");
    expect(launcher).toContain("active:bg-watbot-active");
    expect(launcher).not.toMatch(/bg-watbot\/\d/);
    expect(launcher).toContain("ring-watbot ring-offset-2 ring-offset-watbot-foreground");
  });
});
