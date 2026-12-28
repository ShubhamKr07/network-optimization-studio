import { useId, useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GAZETTEER } from "@/lib/gazetteer";
import { loadZipIndex, searchLocations, type LocationHit, type ZipIndex } from "@/lib/zipIndex";

export const NO_SEARCH_NOTE =
  "City and ZIP search is not available for this model. Use Pick on Map, or type the latitude and longitude.";

/** City / five-digit ZIP combobox shared by the Add Entities dialogs. `enabled` false (non-US models, D-20) renders the note instead. */
export function LocationSearchField({ enabled, onSelect }: { enabled: boolean; onSelect: (hit: LocationHit) => void }) {
  const listId = useId();
  const [query, setQuery] = useState("");
  const [zips, setZips] = useState<ZipIndex | null>(null);
  const [zipFailed, setZipFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const hits = useMemo(() => searchLocations(query, GAZETTEER, zips), [query, zips]);

  if (!enabled) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="location-search-unavailable">
        {NO_SEARCH_NOTE}
      </p>
    );
  }

  function choose(hit: LocationHit) {
    onSelect(hit);
    setQuery(hit.label);
    setOpen(false);
  }

  return (
    <div className="relative space-y-1">
      <Label htmlFor={`${listId}-input`} className="text-xs font-semibold text-foreground">
        Search city or ZIP
      </Label>
      <Input
        id={`${listId}-input`}
        role="combobox"
        aria-expanded={open && hits.length > 0}
        aria-controls={listId}
        aria-activedescendant={open && hits[active] ? `${listId}-${active}` : undefined}
        autoComplete="off"
        value={query}
        placeholder="e.g. Kansas City or 66101"
        data-testid="location-search-input"
        onFocus={() => loadZipIndex().then((z) => { setZips(z); setZipFailed(false); }, () => setZipFailed(true))}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
            setActive((a) => (hits.length ? (a + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length : 0));
          } else if (e.key === "Enter" && open && hits[active]) {
            e.preventDefault();
            choose(hits[active]);
          } else if (e.key === "Escape" && open) {
            e.stopPropagation(); // close the list, not the dialog
            setOpen(false);
          }
        }}
      />
      {zipFailed && (
        <p className="text-xs text-muted-foreground" role="status" data-testid="location-search-zip-failed">
          ZIP search unavailable, use Pick on Map.
        </p>
      )}
      {open && hits.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-50 mt-1 max-h-48 w-full overflow-y-auto rounded-md border bg-popover p-1 text-xs shadow-md"
          data-testid="location-search-results"
        >
          {hits.map((h, i) => (
            <li
              key={h.label}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`min-h-6 cursor-pointer rounded px-2 py-1 ${i === active ? "bg-accent text-accent-foreground" : ""}`}
              data-testid={`location-search-option-${i}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(h)}
            >
              {h.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
