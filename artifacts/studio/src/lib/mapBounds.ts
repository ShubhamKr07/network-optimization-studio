// E5.1 — map bounds derived from the model's manifest (GET /api/models)
// instead of a hardcoded per-page constant, so a new model's map is
// correctly bounded with zero map-component changes as long as its
// manifest sets countryBounds.

export interface CountryBounds {
  sw: number[];
  ne: number[];
}

export interface MapBoundsProps {
  maxBounds: [[number, number], [number, number]];
  center: [number, number];
  minZoom: number;
}

// Continental US — used only if a model's manifest is missing/not yet
// loaded (e.g. GET /api/models hasn't resolved), never as a silent
// substitute for a real per-model value once one exists.
const FALLBACK_BOUNDS: MapBoundsProps = {
  maxBounds: [[24, -125], [50, -66]],
  center: [39.5, -98.35],
  minZoom: 3,
};

export function getMapBoundsProps(countryBounds: CountryBounds | undefined): MapBoundsProps {
  if (!countryBounds || countryBounds.sw.length !== 2 || countryBounds.ne.length !== 2) {
    return FALLBACK_BOUNDS;
  }
  const [swLat, swLng] = countryBounds.sw;
  const [neLat, neLng] = countryBounds.ne;
  return {
    maxBounds: [[swLat, swLng], [neLat, neLng]],
    center: [(swLat + neLat) / 2, (swLng + neLng) / 2],
    minZoom: 3,
  };
}

/** MUX-5 (F32) — fitBounds options: 5 % of the container per axis, plus `reserveBottom` px at the
 *  bottom so the band bar never covers a marker. A container not yet laid out (jsdom, or under 20 px)
 *  would make the padded zoom NaN, so no padding there; a reserve that would leave under 40 px of
 *  usable height is dropped. */
export function fitOptions(width: number, height: number, reserveBottom = 0) {
  if (width <= 20 || height <= 20) return { padding: [0, 0] as [number, number] };
  const px = Math.round(width * 0.05), py = Math.round(height * 0.05);
  const reserve = height - 2 * py - reserveBottom >= 40 ? reserveBottom : 0;
  return { paddingTopLeft: [px, py] as [number, number], paddingBottomRight: [px, py + reserve] as [number, number] };
}
