// RRT — pure polyline helpers (no DB import). Simplify with Douglas-Peucker, encode as a Google polyline at precision 5.
export type LngLat = [number, number];

function segDist2(p: LngLat, a: LngLat, b: LngLat): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  const ex = p[0] - (a[0] + t * dx), ey = p[1] - (a[1] + t * dy);
  return ex * ex + ey * ey;
}

function dp(points: LngLat[], tol: number): LngLat[] {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const tol2 = tol * tol;
  const stack: [number, number][] = [[0, points.length - 1]];   // explicit stack: 50k-point routes would blow the call stack
  while (stack.length) {
    const [lo, hi] = stack.pop()!;
    let best = -1, at = -1;
    for (let i = lo + 1; i < hi; i++) { const d = segDist2(points[i]!, points[lo]!, points[hi]!); if (d > best) { best = d; at = i; } }
    if (at >= 0 && best > tol2) { keep[at] = 1; stack.push([lo, at], [at, hi]); }
  }
  return points.filter((_, i) => keep[i]);
}

/** Keeps both endpoints; doubles `tolDeg` until at most `maxPoints` remain. */
export function simplify(points: LngLat[], tolDeg: number, maxPoints: number): LngLat[] {
  if (points.length <= 2) return points.slice();
  let tol = tolDeg, out = dp(points, tol);
  while (out.length > maxPoints) out = dp(out, (tol *= 2));   // re-simplify the survivors: cheap, and the error stays within the doubled tolerance
  return out;
}

/** Input is [lat, lng]; precision 5. */
export function encodePolyline(latLng: [number, number][]): string {
  let out = "", pLat = 0, pLng = 0;
  const enc = (v: number) => {
    let n = v < 0 ? ~(v << 1) : v << 1;
    while (n >= 0x20) { out += String.fromCharCode((0x20 | (n & 0x1f)) + 63); n >>= 5; }
    out += String.fromCharCode(n + 63);
  };
  for (const [lat, lng] of latLng) {
    const a = Math.round(lat * 1e5), b = Math.round(lng * 1e5);
    enc(a - pLat); enc(b - pLng); pLat = a; pLng = b;
  }
  return out;
}
