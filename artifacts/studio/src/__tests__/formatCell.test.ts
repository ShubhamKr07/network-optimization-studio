import { describe, expect, it } from "vitest";
import { formatDistance, formatMoney, formatQuantity, formatRate, formatShare } from "@/components/data-table/formatCell";

describe("formatCell (spec §4.2)", () => {
  it("distance: whole numbers, one decimal under 10", () => {
    expect(formatDistance(1972.6675)).toBe("1,973");
    expect(formatDistance(389.42)).toBe("389");
    expect(formatDistance(1.63)).toBe("1.6");
    expect(formatDistance(0)).toBe("0.0");
  });
  it("distance: decides decimals on the ROUNDED value (CX2)", () => {
    expect(formatDistance(9.94)).toBe("9.9");
    expect(formatDistance(9.95)).toBe("10");
    expect(formatDistance(9.96)).toBe("10");
    expect(formatDistance(10)).toBe("10");
    expect(formatDistance(-9.96)).toBe("-10");
    expect(formatDistance(-9.94)).toBe("-9.9");
  });
  it("quantity and money: whole, en-US separators", () => {
    expect(formatQuantity(138698)).toBe("138,698");
    expect(formatQuantity(210000000)).toBe("210,000,000");
    expect(formatMoney(103466460.24)).toBe("103,466,460");
  });
  it("rate: two decimals; share: whole percent", () => {
    expect(formatRate(0.07)).toBe("0.07");
    expect(formatRate(10)).toBe("10.00");
    expect(formatShare(47.6)).toBe("48%");
  });
});
