import { useState, type KeyboardEvent } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export interface AddEntityOption {
  kind: "wh" | "cs" | "pl";
  label: string;
  testId: string;
}

/** Per-model entry lists (spec §6.3). Delivery (fixed geography) passes no menu at all. */
export const WH_CS_OPTIONS: AddEntityOption[] = [
  { kind: "wh", label: "Warehouse", testId: "button-input-map-place-wh" },
  { kind: "cs", label: "Customer", testId: "button-input-map-place-cs" },
];
export const MINE_STATION_OPTIONS: AddEntityOption[] = [
  { kind: "wh", label: "Mine", testId: "button-input-map-place-wh" },
  { kind: "cs", label: "Station", testId: "button-input-map-place-cs" },
];
export const REFINERY_CUSTOMER_OPTIONS: AddEntityOption[] = [
  { kind: "wh", label: "Refinery", testId: "button-input-map-place-wh" },
  { kind: "cs", label: "Customer", testId: "button-input-map-place-cs" },
];
export const PLANT_WH_CS_OPTIONS: AddEntityOption[] = [
  { kind: "pl", label: "Plant", testId: "button-input-map-place-pl" },
  ...WH_CS_OPTIONS,
];

/** "Add Entities" button + menu listing only the entity types the model supports. */
export function AddEntitiesMenu({ options, onChoose }: { options: AddEntityOption[]; onChoose: (kind: AddEntityOption["kind"]) => void }) {
  const [open, setOpen] = useState(false);
  if (options.length === 0) return null;

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("[role=menuitem]"));
    const i = items.indexOf(document.activeElement as HTMLElement);
    items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="h-7 gap-1 text-xs" aria-haspopup="menu" data-testid="button-add-entities">
          Add Entities
          <ChevronDown className="w-3.5 h-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-40 p-1" align="start" role="menu" aria-label="Add Entities" onKeyDown={onKeyDown}>
        {options.map((o) => (
          <button
            key={o.kind}
            type="button"
            role="menuitem"
            className="block min-h-6 w-full rounded px-2 py-1 text-left text-xs hover:bg-muted focus:bg-muted focus:outline-none"
            data-testid={o.testId}
            onClick={() => {
              setOpen(false);
              onChoose(o.kind);
            }}
          >
            {o.label}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
