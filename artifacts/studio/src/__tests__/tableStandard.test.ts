import { describe, expect, it } from "vitest";
import { TABLE_TABS } from "@/components/data-table/tableRegistry";
import { NUMERIC_KINDS } from "@/components/data-table/types";
import { HEADER_VALUES } from "@/components/data-table/vocabulary";

// Headers that are data, not vocabulary: the Solution Summary's value column is headed by the scenario's own name.
const ALLOWED_NON_VOCABULARY_HEADERS = ["cost-summary.value"];
const ALIGN = /\b(text-(left|right|center)|font-mono)\b/;

describe("table standard (spec §4.6)", () => {
  it("every registered table follows the column contract", () => {
    for (const t of TABLE_TABS) {
      expect(t.countNoun, `${t.tab}: countNoun`).toBeTruthy();
      for (const c of t.columns()) {
        const where = `${t.tab}.${c.id}`;
        if (NUMERIC_KINDS.has(c.kind)) expect(c.unit !== undefined, `${where}: numeric column needs unit or unit: null`).toBe(true);
        expect(ALIGN.test(c.cellClassName ?? ""), `${where}: alignment and monospace are the shell's job`).toBe(false);
        if (typeof c.header === "string" && c.header !== "" && !ALLOWED_NON_VOCABULARY_HEADERS.includes(where))
          expect(HEADER_VALUES.has(c.header), `${where}: header "${c.header}" not in vocabulary`).toBe(true);
      }
    }
  });
  it("registers every table tab, once", () => {
    expect(TABLE_TABS.length).toBeGreaterThanOrEqual(22);
    expect(new Set(TABLE_TABS.map(t => t.tab)).size).toBe(TABLE_TABS.length);
  });
  it("the non-vocabulary allow-list names real columns", () => {
    const real = TABLE_TABS.flatMap(t => t.columns().map(c => `${t.tab}.${c.id}`));
    for (const w of ALLOWED_NON_VOCABULARY_HEADERS) expect(real, w).toContain(w);
  });
});
