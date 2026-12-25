import { describe, it, expect } from "vitest";
import { BAND_COLORS, BAND_DASH, getBandColor, getBandDash, OVERFLOW_BAND_COLOR } from "@/lib/bandPalette";
import { OVERFLOW_BAND } from "@/lib/bands";

// Bundle 3 (T10) — static token-representation contract: BAND_COLORS must be
// the CSS-var references into --band-0..4 (index.css), not literal hex, so
// the tokens stay the single source of truth. A literal-hex array with the
// same values would fail this on purpose.
describe("BAND_COLORS", () => {
  it("is the --band-0..4 CSS-var reference array, not literal hex", () => {
    expect(BAND_COLORS).toEqual([
      "var(--band-0)",
      "var(--band-1)",
      "var(--band-2)",
      "var(--band-3)",
      "var(--band-4)",
    ]);
  });

  it("has exactly 5 entries", () => {
    expect(BAND_COLORS).toHaveLength(5);
  });
});

describe("getBandColor", () => {
  it("returns the color at the given index", () => {
    expect(getBandColor(0)).toBe(BAND_COLORS[0]);
    expect(getBandColor(2)).toBe(BAND_COLORS[2]);
  });

  it("clamps to the last color when the index exceeds the palette", () => {
    expect(getBandColor(6)).toBe(BAND_COLORS[4]);
    expect(getBandColor(99)).toBe(BAND_COLORS[BAND_COLORS.length - 1]);
  });

  it("leaves every in-range index 0..4 byte-for-byte unchanged", () => {
    expect(getBandColor(0)).toBe(BAND_COLORS[0]);
    expect(getBandColor(1)).toBe(BAND_COLORS[1]);
    expect(getBandColor(2)).toBe(BAND_COLORS[2]);
    expect(getBandColor(3)).toBe(BAND_COLORS[3]);
    expect(getBandColor(4)).toBe(BAND_COLORS[4]);
  });

  // jade-A1
  it("returns the distinct overflow color for OVERFLOW_BAND (-1), not the last band color", () => {
    expect(getBandColor(OVERFLOW_BAND)).toBe(OVERFLOW_BAND_COLOR);
    expect(getBandColor(OVERFLOW_BAND)).toBe("var(--band-overflow)");
    expect(getBandColor(OVERFLOW_BAND)).not.toBe(getBandColor(4));
    expect(getBandColor(OVERFLOW_BAND)).not.toBe(BAND_COLORS[4]);
  });
});

describe("BAND_DASH (DU-1.2)", () => {
  it("has one entry per band colour and every entry is distinct", () => {
    expect(BAND_DASH).toHaveLength(5);
    expect(new Set(BAND_DASH).size).toBe(5);
  });
  it("clamps past the last band; overflow has its own pattern no band uses", () => {
    expect(getBandDash(9)).toBe(BAND_DASH[4]);
    expect(getBandDash(OVERFLOW_BAND)).toBeDefined();
    expect(BAND_DASH).not.toContain(getBandDash(OVERFLOW_BAND));
    expect(getBandDash(0)).toBeUndefined();
  });
});
