import type { ResolvedSolveInput, SolveInput } from "../../solver/pmedian.js";

/** Test helper: a Textbook (no overlay) ResolvedSolveInput, what the resolver returns for a scenario without a distance method. */
export const noOverlay = (input: SolveInput): ResolvedSolveInput => ({ ...input, resolved: null });
