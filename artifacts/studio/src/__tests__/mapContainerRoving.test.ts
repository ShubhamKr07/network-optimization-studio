import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// F13 guard: every <MapContainer> must mount a <RovingMarkerFocus />, or its markers go back to one tab stop each.
const ALLOWED_WITHOUT: string[] = [];
const root = join(__dirname, "..");

describe("every MapContainer mounts RovingMarkerFocus", () => {
  it("counts match per file", () => {
    const files = (readdirSync(root, { recursive: true }) as string[]).filter(
      (f) => /\.tsx$/.test(f) && !f.includes("__tests__"),
    );
    const bad: string[] = [];
    for (const f of files) {
      const src = readFileSync(join(root, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      const maps = (src.match(/<MapContainer\b/g) ?? []).length;
      if (!maps || ALLOWED_WITHOUT.includes(f)) continue;
      if (maps !== (src.match(/<RovingMarkerFocus\b/g) ?? []).length) bad.push(f);
    }
    expect(bad).toEqual([]);
  });
});
