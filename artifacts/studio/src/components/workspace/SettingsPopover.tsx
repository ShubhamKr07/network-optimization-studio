import { Settings } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { UnitToggle } from "@/components/UnitToggle";
import { ThemeToggle } from "@/components/ThemeToggle";

// MPR-4b — unit and theme live behind one gear. Radix Popover owns open state,
// aria-expanded, Escape and outside-click; the trigger toggles it.
export function SettingsPopover() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" data-testid="button-display-settings" aria-label="Display settings: units and theme"
          className="w-8 h-8 rounded flex items-center justify-center border border-[color:var(--ink-500)] text-[color:var(--surface-band-fg)] hover:bg-white/10 transition-colors">
          <Settings className="w-4 h-4" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto space-y-3 p-3" data-testid="settings-popover">
        <div className="space-y-1">
          <div className="text-xs font-medium text-muted-foreground">Distance units</div>
          <UnitToggle />
        </div>
        <div className="space-y-1">
          <div className="text-xs font-medium text-muted-foreground">Theme</div>
          <ThemeToggle />
        </div>
        <p className="text-xs text-muted-foreground max-w-56">Applies to every model. Auto uses each model's own unit.</p>
      </PopoverContent>
    </Popover>
  );
}
