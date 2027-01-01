import { describe, it, expect } from "vitest";
import type { Chapter } from "@/lib/chapters";
import { isChapterLocked, lockReason, LOCK_COPY } from "@/lib/chapterLock";

// `as unknown as Chapter`: the fixtures sit OUTSIDE the closed StudioModelType union on purpose (see Landing.lockedRendering.test.tsx).
const open = { path: "/c-open", modelId: "fixture-open-model" } as unknown as Chapter;
const site = { path: "/c-site", modelId: "fixture-site-model", locked: true } as unknown as Chapter;

describe("chapterLock", () => {
  it("an unlocked chapter with no class locks is open", () => {
    expect(isChapterLocked(open)).toBe(false);
    expect(lockReason(open)).toBeNull();
  });
  it("labsOff defaults to [] (a caller with no class)", () => {
    expect(isChapterLocked(open, undefined)).toBe(false);
    expect(lockReason(open, undefined)).toBeNull();
  });
  it("a lab the instructor turned off is locked, with the instructor reason", () => {
    expect(isChapterLocked(open, ["fixture-open-model"])).toBe(true);
    expect(lockReason(open, ["fixture-open-model"])).toBe("instructor");
  });
  it("another lab in labsOff does not lock this one", () => {
    expect(isChapterLocked(open, ["some-other-model"])).toBe(false);
  });
  it("the site lock wins, and reads 'site' even when the instructor also turned the lab off", () => {
    expect(isChapterLocked(site)).toBe(true);
    expect(lockReason(site)).toBe("site");
    expect(lockReason(site, ["fixture-site-model"])).toBe("site");
  });
  it("the two copies are the contract strings", () => {
    expect(LOCK_COPY).toEqual({ site: "This chapter is locked.", instructor: "Your instructor has turned this lab off" });
  });
});
