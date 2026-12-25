/** F8 — the P a scenario's name claims (e.g. "Baseline P=3"), when it disagrees with its real P; else null. */
export function nameMismatchP(name: string, p: number | null): number | null {
  const m = /\bp\s*=?\s*(\d+)/i.exec(name);
  return m && p != null && Number(m[1]) !== p ? Number(m[1]) : null;
}
