// MUX-13 (F23): one "City, ST" place format everywhere.
import { describe, it, expect } from "vitest";
import { facilityCityLabel } from "@/components/workspace/tabs/CostSummaryTab";
import { formatCityState } from "@/lib/formatLocation";
import { isApplePlatform } from "@/lib/platform";

describe("place format (MUX-13)", () => {
  it("facilityCityLabel uses 'City, ST' for base and added facilities", () => {
    expect(facilityCityLabel("WH1", [{ id: "WH1", city: "Dallas", state: "TX" }], [])).toBe("Dallas, TX");
    expect(facilityCityLabel("A1", [], [{ id: "A1", city: "Winston-Salem", state: "NC" }])).toBe("Winston-Salem, NC");
    expect(formatCityState("Dallas", "TX")).toBe("Dallas, TX");
  });
  it("isApplePlatform tells Mac from the rest (F26)", () => {
    const set = (p: string) => Object.defineProperty(navigator, "platform", { value: p, configurable: true });
    set("MacIntel");
    expect(isApplePlatform()).toBe(true);
    set("Win32");
    expect(isApplePlatform()).toBe(false);
  });
});
