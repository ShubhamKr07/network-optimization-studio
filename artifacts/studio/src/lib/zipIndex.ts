// City / ZIP search for the Add Entities dialog. The ZIP centroid file
// (`zip-us.json`, ~844 KB raw / ~252 KB gzip) is built by
// `scripts/build-zip-index.mjs` and is only ever pulled in by `loadZipIndex()`
// (dynamic import -> its own chunk), never the main bundle.
import { nearestCity, type GazCity } from "./gazetteer";

export type ZipIndex = Record<string, readonly number[]>;

export interface LocationHit {
  label: string;
  city: string;
  state: string;
  lat: number;
  lng: number;
}

// USPS 3-digit ZIP prefix -> state (a ZCTA carries no state). Ranges are inclusive.
const PREFIX_STATES: ReadonlyArray<readonly [number, number, string]> = [
  [5, 5, "NY"], [10, 27, "MA"], [28, 29, "RI"], [30, 38, "NH"], [39, 49, "ME"], [50, 59, "VT"], [60, 69, "CT"],
  [70, 89, "NJ"], [100, 149, "NY"], [150, 196, "PA"], [197, 199, "DE"], [200, 200, "DC"], [201, 201, "VA"],
  [202, 205, "DC"], [206, 219, "MD"], [220, 246, "VA"], [247, 268, "WV"], [270, 289, "NC"], [290, 299, "SC"],
  [300, 319, "GA"], [320, 349, "FL"], [350, 369, "AL"], [370, 385, "TN"], [386, 397, "MS"], [398, 399, "GA"],
  [400, 427, "KY"], [430, 459, "OH"], [460, 479, "IN"], [480, 499, "MI"], [500, 528, "IA"], [530, 549, "WI"],
  [550, 567, "MN"], [570, 577, "SD"], [580, 588, "ND"], [590, 599, "MT"], [600, 629, "IL"], [630, 658, "MO"],
  [660, 679, "KS"], [680, 693, "NE"], [700, 714, "LA"], [716, 729, "AR"], [730, 749, "OK"], [750, 799, "TX"],
  [800, 816, "CO"], [820, 831, "WY"], [832, 838, "ID"], [840, 847, "UT"], [850, 865, "AZ"], [870, 884, "NM"],
  [885, 885, "TX"], [889, 898, "NV"], [900, 961, "CA"], [967, 968, "HI"], [970, 979, "OR"], [980, 994, "WA"],
  [995, 999, "AK"],
];

export function stateForZip(zip: string): string | null {
  const p = Number(zip.slice(0, 3));
  return PREFIX_STATES.find(([a, b]) => p >= a && p <= b)?.[2] ?? null;
}

let zipPromise: Promise<ZipIndex> | null = null;
export function loadZipIndex(): Promise<ZipIndex> {
  // A failed chunk load must not be cached forever: reset, rethrow, the next call retries.
  zipPromise ??= import("./zip-us.json").then(
    (m) => m.default as ZipIndex,
    (e) => { zipPromise = null; throw e; },
  );
  return zipPromise;
}

/** Pure: a five-digit ZIP (when the index is loaded) or a city prefix. City names repeat across states, so every hit carries its state. */
export function searchLocations(
  query: string,
  gazetteer: readonly GazCity[],
  zips: ZipIndex | null,
  limit = 8,
): LocationHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  if (/^\d{5}$/.test(q)) {
    const z = zips?.[q];
    if (!z) return [];
    // A ZCTA has no place name or state: the state comes from the ZIP prefix, the city from the
    // nearest gazetteer city inside that state (never across a state line); none -> state only.
    const state = stateForZip(q);
    if (!state) return [];
    const inState = gazetteer.filter((g) => g.state === state);
    const near = inState.length ? nearestCity(z[0], z[1], inState) : null;
    return [{ label: near ? `${q}, near ${near.city}, ${state}` : `${q}, ${state}`, city: near?.city ?? "", state, lat: z[0], lng: z[1] }];
  }
  return gazetteer
    .filter((g) => `${g.city}, ${g.state}`.toLowerCase().startsWith(q))
    .sort((a, b) => a.city.localeCompare(b.city) || a.state.localeCompare(b.state))
    .slice(0, limit)
    .map((g) => ({ label: `${g.city}, ${g.state}`, city: g.city, state: g.state, lat: g.lat, lng: g.lng }));
}
