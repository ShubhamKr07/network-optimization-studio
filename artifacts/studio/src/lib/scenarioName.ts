/** F8 — the P a scenario's name claims (e.g. "Baseline P=3"), when it disagrees with its real P; else null. */
export function nameMismatchP(name: string, p: number | null): number | null {
  const m = /\bp\s*=?\s*(\d+)/i.exec(name);
  return m && p != null && Number(m[1]) !== p ? Number(m[1]) : null;
}

/** MUX-14 (F30) — the server suffixes a taken name ("Base" -> "Base (2)"); the note says so, or null when nothing changed. */
export function suffixNote(requested: string, saved: string): string | null {
  return requested.trim() === saved ? null : `"${requested.trim()}" was already used, so this scenario is named "${saved}".`;
}
