import { createContext, type ReactNode } from "react";

/** Workspace's Super Data menu, rendered by DataTable in its toolbar for a table that has no file actions of its own.
 * `null` (the default) = none. Provided by Workspace.tsx only on `SUPER_ACTIONS_BESIDE_FILTER_TABS`. */
export const ToolbarActionSlot = createContext<ReactNode>(null);
