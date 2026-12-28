// T3 — stable opaque ids + cosmetic human display codes for scenario-local
// added entities (warehouses/customers). The uid is the join key and never
// changes; the display code is regenerated whenever city/state changes and
// exists purely for readability (WH-STATE-CITY-SEQ / CS-STATE-CITY-SEQ).
// T11 (Step A) — mines/stations join the same identity model
// (MN-STATE-CITY-SEQ / ST-STATE-CITY-SEQ, am-/as-<uuid> uids), matching the
// backend's own mintAddedEntityUid prefix convention exactly.

function randomUuid(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`
  );
}

// jade-T12 (Chapter 9 JADE) — "pl" joins the identity model, matching the
// backend's own `mintAddedEntityUid` "ap-" prefix (services/import.ts)
// exactly, and consolidating what PlantsTab.tsx (T11) had to mint locally
// (that file's own header comment explains why T11/T12 didn't share this
// module directly — separate, potentially-concurrent leaves-first tasks).
const UID_PREFIX: Record<"wh" | "cs" | "mn" | "st" | "pl", string> = {
  wh: "aw",
  cs: "ac",
  mn: "am",
  st: "as",
  pl: "ap",
};

export function newUid(kind: "wh" | "cs" | "mn" | "st" | "pl"): string {
  return `${UID_PREFIX[kind]}-${randomUuid()}`;
}

export function cityCode(city: string): string {
  return city.toUpperCase().replace(/[^A-Z]/g, "");
}

function pad2(n: number): string {
  return n.toString().padStart(2, "0");
}

const DISPLAY_CODE_PREFIX: Record<"wh" | "cs" | "mn" | "st" | "pl", string> = {
  wh: "WH",
  cs: "CS",
  mn: "MN",
  st: "ST",
  pl: "PL",
};

export function nextDisplayCode(
  kind: "wh" | "cs" | "mn" | "st" | "pl",
  state: string,
  city: string,
  existingCodes: Iterable<string>,
): string {
  const prefix = DISPLAY_CODE_PREFIX[kind];
  const taken = new Set(existingCodes);
  // Defensive, not currently true of any shipped dataset — measured
  // 2026-09-28, every base warehouse/customer row across all six models
  // (including max-coverage-us, formerly chens-cosmetics-cn's China
  // dataset, since its US dataset swap) carries a non-blank state. Guards
  // against a future dataset or a scenario-added entity with `state: ""`:
  // omit the state segment entirely rather than emitting a double dash
  // (`WH--CITY-01`); every other caller (a real 2-letter state) is
  // unaffected.
  // QA-5: a blank city (new entity before a location is set) drops its segment too: `WH-01`, never `WH--01`.
  const base = [prefix, state, cityCode(city)].filter(Boolean).join("-");
  let seq = 1;
  let candidate = `${base}-${pad2(seq)}`;
  while (taken.has(candidate)) {
    seq += 1;
    candidate = `${base}-${pad2(seq)}`;
  }
  return candidate;
}
