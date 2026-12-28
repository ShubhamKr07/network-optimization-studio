import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { statusSegment, type WhStatus } from "@/components/workspace/map/statusPresentation";

// MUX-15 (F31) — the selected status segment must stand out from the track in both themes.
// Colours are read from the tokens in index.css, never copied here.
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

function hsl(theme: string, token: string): [number, number, number] {
  const m = themes[theme].match(new RegExp(`--${token}:\\s*(\\d+(?:\\.\\d+)?) (\\d+(?:\\.\\d+)?)% (\\d+(?:\\.\\d+)?)%`));
  if (!m) throw new Error(`--${token} missing from ${theme}`);
  return [+m[1], +m[2], +m[3]];
}
function luminance([h, s, l]: [number, number, number]): number {
  s /= 100; l /= 100;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(f(0)) + 0.7152 * lin(f(8)) + 0.0722 * lin(f(4));
}
const ratio = (a: [number, number, number], b: [number, number, number]) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

describe("status segment contrast (F31)", () => {
  for (const theme of ["light", "dark"]) {
    for (const status of Object.keys(statusSegment) as WhStatus[]) {
      it(`${status} selected is at least 3:1 against the track (${theme})`, () => {
        const { bgToken, fgToken } = statusSegment[status];
        expect(ratio(hsl(theme, bgToken), hsl(theme, "card"))).toBeGreaterThanOrEqual(3);
        expect(ratio(hsl(theme, bgToken), hsl(theme, fgToken))).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
  it("the Tailwind classes name the same tokens the test measures", () => {
    for (const { className, bgToken, fgToken } of Object.values(statusSegment)) {
      expect(className).toContain(`bg-${bgToken}`);
      expect(className).toContain(`text-${fgToken}`);
    }
  });
  it("is not vacuous: the old Candidate tint (secondary on card) fails", () => {
    for (const theme of ["light", "dark"]) expect(ratio(hsl(theme, "secondary"), hsl(theme, "card"))).toBeLessThan(3);
  });
});
