import { describe, it, expect } from "vitest";
import { nextFreeName } from "../services/uniqueScenarioName.js";

describe("nextFreeName (MUX-14)", () => {
  it("leaves a free name unchanged", () => expect(nextFreeName("Base", [])).toBe("Base"));
  it("suffixes (2)", () => expect(nextFreeName("Base", ["Base"])).toBe("Base (2)"));
  it("suffixes (3)", () => expect(nextFreeName("Base", ["Base", "Base (2)"])).toBe("Base (3)"));
  it("a requested '(2)' that is taken becomes (3)", () => expect(nextFreeName("Base (2)", ["Base (2)"])).toBe("Base (3)"));
  it("ignores case and surrounding spaces", () => expect(nextFreeName("  base ", ["BASE"])).toBe("base (2)"));
});
