import { pairKey as key, type SuperInputs } from "../validation/inputs/superInputs.js";

export interface RoadPair { fromId: string; toId: string; miles: number }

/** D8 — the only road-validity implementation (precheck and the solve payload both call it; Python and the Studio never
 *  recompute it). Exact equality is intended: both sides are the same stored JSON numbers, and a move writes new numbers. */
export function validRoadPairs(v: SuperInputs): RoadPair[] {
  const rd = v.roadDistances;
  if (!rd) return [];
  const at = new Map([...v.plants, ...v.warehouses, ...v.customers].map(l => [l.id, l]));
  const same = (id: string) => {
    const l = at.get(id), c = rd.coords[id];
    return !!l && !!c && l.lat === c[0] && l.lng === c[1];
  };
  return rd.pairs.filter(p => same(p.fromId) && same(p.toId));
}
