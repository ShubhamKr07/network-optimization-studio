// T4 (Input Map v2) — the single exported stored-enum <-> label <->
// marker-style mapping for warehouse status. Every consumer (WarehouseTable,
// EntityMarkers, MapLegend, and later T5/T6's dialogs) imports THIS
// constant rather than re-declaring its own copy — this is what closes the
// recurring "shared status vocabulary drifts between callers" bug class
// this repo has hit before (see CLAUDE.md's DD-6 note). MPR-6: the words are
// the tables' (Candidate / Force open / Excluded, MPR-2), so the map, its
// legend, the dialogs and the tables can no longer disagree.
// jade-T12 (Chapter 9 JADE) — a plant (PLANT_ROLE, types.ts) has NO status
// vocabulary at all (`hasStatus: false`, no addition to this 3-value enum):
// solve_jade has no facility-open binary for plants, only warehouses get
// one (jadeInputs.ts's own file-header comment). JADE's warehouses DO use
// this exact WhStatus/warehouseStatusPresentation vocabulary unchanged
// (JADE_WAREHOUSE_ROLE, types.ts) — only the plant echelon has nothing to
// fold in here, by design, not by omission.
export type WhStatus = "active" | "forced_open" | "inactive";

export const warehouseStatusPresentation: Record<
  WhStatus,
  {
    label: "Candidate" | "Force open" | "Excluded";
    marker: "outline" | "filled" | "dashed";
  }
> = {
  active: { label: "Candidate", marker: "outline" }, // NOT filled — `active` is a Candidate
  forced_open: { label: "Force open", marker: "filled" },
  inactive: { label: "Excluded", marker: "dashed" },
};

/** MUX-15 (F31) — the SELECTED segment of a status control. Tokens, not colours: the contrast test measures them in both themes.
 *  Candidate was secondary-on-card (about 1.1:1); the muted-foreground fill is the quiet, readable one. */
export const statusSegment: Record<WhStatus, { className: string; bgToken: string; fgToken: string }> = {
  active: { className: "bg-muted-foreground text-background", bgToken: "muted-foreground", fgToken: "background" },
  forced_open: { className: "bg-primary text-primary-foreground", bgToken: "primary", fgToken: "primary-foreground" },
  inactive: { className: "bg-foreground text-background", bgToken: "foreground", fgToken: "background" },
};
