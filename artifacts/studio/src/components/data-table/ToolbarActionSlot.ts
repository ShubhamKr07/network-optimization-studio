import { createContext, type ReactNode } from "react";

/** Workspace's Super Import/Export actions, rendered by DataTable beside its Filter button.
 * `null` (the default) = none. Provided by Workspace.tsx only on `SUPER_ACTIONS_BESIDE_FILTER_TABS`. */
export const ToolbarActionSlot = createContext<ReactNode>(null);
