// MPR-1 (spec §4.3, D4) — optional columns (coordinates, ZIP) per table, per viewer.
import { Columns3 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";

const key = (tableId: string, col: string) => `nos:table-cols:${tableId}:${col}`;
export function readShown(tableId: string, col: string): boolean {
  try { return localStorage.getItem(key(tableId, col)) === "1"; } catch { return false; }
}
function writeShown(tableId: string, col: string, on: boolean) {
  try { localStorage.setItem(key(tableId, col), on ? "1" : "0"); } catch { /* private mode: in-memory only */ }
}
export function ColumnsMenu({ tableId, columns, shown, onChange }: {
  tableId: string; columns: { id: string; label: string }[]; shown: Set<string>; onChange: (next: Set<string>) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-7 gap-1 text-xs"><Columns3 className="size-3.5" aria-hidden />Columns</Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 space-y-1 p-3 text-sm">
        {columns.map(c => (
          <label key={c.id} className="flex items-center gap-2">
            <input type="checkbox" checked={shown.has(c.id)} onChange={e => {
              const next = new Set(shown); if (e.target.checked) next.add(c.id); else next.delete(c.id);
              writeShown(tableId, c.id, e.target.checked); onChange(next);
            }} />
            {c.label}
          </label>
        ))}
      </PopoverContent>
    </Popover>
  );
}
