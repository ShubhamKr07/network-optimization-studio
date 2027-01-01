import type { Chapter } from "@/lib/chapters";

/** The chapter is locked for THIS user: the site locked it (chapters.ts, mirrored in the manifest), or their instructor turned it off. */
export const isChapterLocked = (c: Chapter, labsOff: readonly string[] = []): boolean => c.locked === true || labsOff.includes(c.modelId);
export const lockReason = (c: Chapter, labsOff: readonly string[] = []): "site" | "instructor" | null =>
  c.locked === true ? "site" : labsOff.includes(c.modelId) ? "instructor" : null;
export const LOCK_COPY = { site: "This chapter is locked.", instructor: "Your instructor has turned this lab off" } as const;
