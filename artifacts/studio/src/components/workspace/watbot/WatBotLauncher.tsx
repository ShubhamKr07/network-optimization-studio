import type { RefObject } from "react";
import { cn } from "@/lib/utils";
import glyphUrl from "@/assets/watbot-glyph.svg";

/** Single-colour WatBot glyph: a CSS mask, so it takes `currentColor` (an <img> cannot). Decorative. */
export function WatBotGlyph({ className }: { className?: string }) {
  const mask = `url("${glyphUrl}") center / contain no-repeat`;
  return <span aria-hidden="true" data-testid="watbot-glyph" className={cn("inline-block bg-current", className)} style={{ mask, WebkitMask: mask }} />;
}

export interface WatBotLauncherProps {
  open: boolean;
  /** Status says WatBot cannot answer; the button is disabled unless the panel is already open. */
  unavailable: boolean;
  onToggle: () => void;
  buttonRef: RefObject<HTMLButtonElement | null>;
}

/** MUX-3 (D-6): the only WatBot entry point besides the Ask chips; mounted through `mapCornerSlot` on the maps. */
export function WatBotLauncher({ open, unavailable, onToggle, buttonRef }: WatBotLauncherProps) {
  return (
    <button type="button" ref={buttonRef} onClick={onToggle} aria-pressed={open} aria-label="WatBot" title="WatBot"
      disabled={unavailable && !open} data-testid="button-watbot"
      className={cn("relative grid size-8 place-items-center rounded-md border border-border shadow hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60", open ? "bg-secondary" : "bg-card/95")}>
      <WatBotGlyph className="size-4" />
      {unavailable && <span aria-label="unavailable" className="absolute right-0.5 top-0.5 size-2 rounded-full bg-warning" />}
    </button>
  );
}
