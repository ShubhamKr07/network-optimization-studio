// F26 — keyboard hints show the Mac glyph only on Apple platforms.
export function isApplePlatform(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.platform);
}
