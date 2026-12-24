// MPR-2 (spec §4.2/§4.3) — the place + optional Latitude/Longitude/ZIP columns every
// entity input table (Warehouses, Customers, Plants, Mines, Stations) used to copy.
import type { ReactNode } from "react";
import { formatCoord } from "@/lib/formatLocation";
import { PlaceCell } from "./PlaceCell";
import { HEADER } from "./vocabulary";
import type { ColumnDef } from "./types";

export interface PlaceRow { displayId: string; city: string; state: string; lat: number; lng: number; zip?: string }

export const placeName = (r: { city: string; state: string }) => (r.state ? `${r.city}, ${r.state}` : r.city);
/** DataTable `search` for place tables: name and ID (O7). */
export const placeSearch = (r: PlaceRow) => `${placeName(r)} ${r.displayId}`;

export function placeColumns<T extends PlaceRow>(o: {
  header: string;
  /** false = the dataset has no state data: show the city alone. Default true. */
  showState?: boolean;
  /** Filter-only State column: Warehouses keep a select, the rest a text filter. */
  stateFilter?: "text" | "select";
  hasZip?: boolean;
  /** The precheck chip on added rows. */
  adornment?: (r: T) => ReactNode;
}): ColumnDef<T>[] {
  const name = (r: PlaceRow) => (o.showState === false ? r.city : placeName(r));
  const cols: ColumnDef<T>[] = [
    {
      id: "place",
      header: o.header,
      kind: "place",
      filter: "text",
      value: r => name(r),
      cell: r => {
        const extra = o.adornment?.(r);
        const cell = <PlaceCell name={name(r)} id={r.displayId} />;
        return extra ? <div className="flex items-center gap-1">{cell}{extra}</div> : cell;
      },
    },
    // Filter-only: the ID filter the old ID column carried.
    { id: "id", header: HEADER.id, kind: "text", filter: "text", hidden: true, value: r => r.displayId, cell: () => null },
  ];
  if (o.stateFilter)
    cols.push({ id: "state", header: HEADER.state, kind: "text", filter: o.stateFilter, hidden: true, value: r => r.state || null, cell: () => null });
  cols.push(
    { id: "lat", header: HEADER.latitude, kind: "rate", unit: null, optional: true, value: r => r.lat, cell: r => formatCoord(r.lat) },
    { id: "lng", header: HEADER.longitude, kind: "rate", unit: null, optional: true, value: r => r.lng, cell: r => formatCoord(r.lng) },
  );
  if (o.hasZip)
    cols.push({ id: "zip", header: HEADER.zip, kind: "text", filter: "text", optional: true, value: r => r.zip ?? null, cell: r => r.zip ?? "—" });
  return cols;
}
