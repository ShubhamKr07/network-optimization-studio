import { z } from "zod";

// MUX-9 (S-1) — how a scenario's distances are produced. OPTIONAL and absent
// means "textbook" (the dataset's own matrix); it is deliberately never added
// to a manifest `required[]` (root CLAUDE.md gotcha: all existing rows lack it).
// Super has its own, richer `distanceMethod` (superInputs.ts) and does not use this.
export const distanceMethodField = z.enum(["textbook", "haversine", "road"]).optional();
