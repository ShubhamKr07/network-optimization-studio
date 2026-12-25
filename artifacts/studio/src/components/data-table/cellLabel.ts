import { createContext, useContext } from "react";

/** F27 — DataTable provides "<column> for <row>" to the cell it renders; the shared input cells use it as their accessible name. */
export const CellLabelContext = createContext<string | undefined>(undefined);
export const useCellLabel = () => useContext(CellLabelContext);
