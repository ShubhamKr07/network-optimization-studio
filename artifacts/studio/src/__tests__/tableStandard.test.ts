import { describe, expect, it } from "vitest";
import { TABLE_TABS } from "@/components/data-table/tableRegistry";
import { NUMERIC_KINDS } from "@/components/data-table/types";
import { HEADER_VALUES } from "@/components/data-table/vocabulary";

// D1 — tabs still on the deprecated `number`/`enum` kinds. MPR-2 empties this list.
const ALLOWED_LEGACY_KIND_TABS: string[] = [];
const ALIGN = /\btext-(left|right|center)\b/;

describe("table standard (spec §4.6)", () => {
  it("every registered table follows the column contract", () => {
    for (const t of TABLE_TABS) {
      expect(t.countNoun, `${t.tab}: countNoun`).toBeTruthy();
      for (const c of t.columns()) {
        const where = `${t.tab}.${c.id}`;
        if (c.kind === "number" || c.kind === "enum") expect(ALLOWED_LEGACY_KIND_TABS, where).toContain(t.tab);
        if (NUMERIC_KINDS.has(c.kind)) expect(c.unit !== undefined, `${where}: numeric column needs unit or unit: null`).toBe(true);
        expect(ALIGN.test(c.cellClassName ?? ""), `${where}: alignment is the shell's job`).toBe(false);
        if (typeof c.header === "string" && c.header !== "") expect(HEADER_VALUES.has(c.header), `${where}: header "${c.header}" not in vocabulary`).toBe(true);
      }
    }
  });
  it("is non-vacuous once MPR-2 registers the tabs", () => {
    // MPR-1 ships an empty registry; MPR-2 flips this to expect >= 22.
    expect(TABLE_TABS.length).toBeGreaterThanOrEqual(0);
  });
});
