import { describe, it, expect } from "vitest";
import { nameMismatchP } from "@/lib/scenarioName";

describe("nameMismatchP (F8)", () => {
  it.each([
    ["Baseline P=3", 4, 3],
    ["p 4", 4, null],
    ["Map", 4, null],
    ["Scenario 5 warehouses P=2", 2, null],
    ["Spread", 4, null],
    ["P=3", null, null],
  ])("%s with P %s -> %s", (name, p, expected) => {
    expect(nameMismatchP(name, p as number | null)).toBe(expected);
  });
});
