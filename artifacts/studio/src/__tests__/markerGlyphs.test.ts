import { describe, it, expect } from "vitest";
import { factoryGlyph, warehouseGlyph, customerGlyph, customerGlyphBox, CUSTOMER_GLYPH_MIN_PX } from "@/components/workspace/map/markerGlyphs";

const all = () => [factoryGlyph(), warehouseGlyph("outline"), warehouseGlyph("filled"), warehouseGlyph("dashed"), customerGlyph(20)];

describe("markerGlyphs (MUX-6)", () => {
  it("every builder returns a raw svg string on a token variable with no hard-coded hex", () => {
    for (const svg of all()) {
      expect(typeof svg).toBe("string");
      expect(svg.startsWith("<svg")).toBe(true);
      expect(svg).toMatch(/var\(--map-/);
      expect(svg).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
    expect(factoryGlyph()).toContain("var(--map-plant)");
    expect(customerGlyph(20)).toContain("var(--map-customer-stroke)");
  });

  it("the three warehouse styles differ and selected adds the selection ring", () => {
    const [o, f, d] = [warehouseGlyph("outline"), warehouseGlyph("filled"), warehouseGlyph("dashed")];
    expect(new Set([o, f, d]).size).toBe(3);
    expect(f).toContain('fill="var(--map-warehouse-open)"');
    expect(d).toContain("stroke-dasharray");
    expect(o).not.toContain("stroke-dasharray");
    for (const g of [warehouseGlyph("outline", true), factoryGlyph(true), customerGlyph(20, undefined, true)]) expect(g).toContain("--map-ring-select");
    expect(warehouseGlyph("outline")).not.toContain("--map-ring-select");
  });

  it("customerGlyph clamps below CUSTOMER_GLYPH_MIN_PX and never shrinks the 12 px of today", () => {
    expect(CUSTOMER_GLYPH_MIN_PX).toBe(14);
    expect(customerGlyph(12)).toBe(customerGlyph(CUSTOMER_GLYPH_MIN_PX));
    expect(customerGlyph(30)).not.toBe(customerGlyph(CUSTOMER_GLYPH_MIN_PX));
    expect(customerGlyphBox(0)).toBe(CUSTOMER_GLYPH_MIN_PX + 4);
    expect(customerGlyphBox(20, true)).toBe(customerGlyphBox(20) + 6);
  });
});
