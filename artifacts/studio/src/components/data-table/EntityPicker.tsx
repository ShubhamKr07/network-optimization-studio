import { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";

/** MPF-7 (O18) — `primary` is the city name; `secondary` the quiet id line (table standard). */
export interface PickerOption { id: string; primary: string; secondary?: string }

/** City-first options: primary "City, ST" (else the display id); secondary the display id when a city exists. */
export function pickerOptions(
  ids: Iterable<string>,
  loc: (id: string) => { city?: string; state?: string } | undefined,
  display: (id: string) => string,
): PickerOption[] {
  return [...ids].map(id => {
    const l = loc(id);
    const d = display(id);
    return l?.city ? { id, primary: l.state ? `${l.city}, ${l.state}` : l.city, secondary: d } : { id, primary: d };
  });
}

/** Searchable combobox that only ever reports a canonical id. */
export function EntityPicker({ value, onChange, options, placeholder, ariaLabel, disabled, testId, invalid, describedBy, title, onClose }: {
  value: string;
  onChange: (id: string) => void;
  options: PickerOption[];
  placeholder: string;
  ariaLabel: string;
  disabled?: boolean;
  testId: string;
  invalid?: boolean;
  describedBy?: string;
  title?: string;
  /** Fired when the popover closes (chosen or not) — lets a form mark the field touched. */
  onClose?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const chosen = options.find(o => o.id === value);
  return (
    <Popover open={open} onOpenChange={o => { setOpen(o); if (!o) onClose?.(); }}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={describedBy}
          disabled={disabled}
          title={title}
          data-testid={testId}
          className="h-7 w-48 justify-between px-2 text-xs font-normal"
        >
          <span className="truncate">
            {chosen ? chosen.primary : <span className="text-muted-foreground">{placeholder}</span>}
          </span>
          <ChevronsUpDown className="ml-1 h-3 w-3 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      {/* z-[1100] (ui/popover) already stacks above DialogContent (z-50). */}
      <PopoverContent className="w-64 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search" />
          {/* stopPropagation: inside a modal Dialog, react-remove-scroll otherwise swallows wheel events on this portalled list. */}
          <CommandList className="max-h-60" onWheel={e => e.stopPropagation()}>
            <CommandEmpty>No match</CommandEmpty>
            {options.map(o => (
              <CommandItem
                key={o.id}
                value={`${o.primary} ${o.secondary ?? ""} ${o.id}`}
                onSelect={() => { onChange(o.id); setOpen(false); onClose?.(); }}
                className="flex-col items-start gap-0"
              >
                <span className="flex w-full items-center text-xs">
                  {o.primary}
                  {o.id === value && <Check className="ml-auto h-3 w-3" />}
                </span>
                {o.secondary && <span className="font-mono text-xs text-muted-foreground">{o.secondary}</span>}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
