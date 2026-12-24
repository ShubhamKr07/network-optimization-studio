// MPR-1 (spec §4.6) — the registry tableStandard.test.ts walks. Filled by MPR-2.
import type { ColumnDef } from "./types";

export interface RegisteredTable {
  tab: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  columns: () => ColumnDef<any>[];
  countNoun: string;
}
export const TABLE_TABS: RegisteredTable[] = [];
