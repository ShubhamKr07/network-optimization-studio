import { createContext, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NO_OVERRIDES_REASON } from "@/components/data-table/ClearOverridesConfirm";
import type { DownloadFormat } from "@/components/data-table/DownloadMenu";

// MPR-10b (F10) — the Super Model's one "Data ▾" menu. It replaces the loose
// Import network / Export ▾ / Upload ▾ / Download ▾ buttons: the table's own
// file actions (when a table is on screen) and the whole-network ones live in
// one popover, so the toolbar is [Data ▾] [primary action] on every tab.

export interface SuperNetworkActions {
  /** Absent while browsing result history (importing writes). */
  importNetwork?: () => void;
  exportNetwork: (format: DownloadFormat) => void;
}

/** Provided by Workspace so a table's Data menu can carry the network actions too. */
export const SuperNetworkActionsContext = createContext<SuperNetworkActions | null>(null);

export interface SuperTableFileActions {
  /** Test-id stem: `super-<table>-upload-<fmt>` / `super-<table>-download-<fmt>`. */
  table: string;
  /** Non-null disables Upload (read-only while browsing history). */
  uploadDisabledReason?: string;
  onUpload: (format: DownloadFormat) => void;
  onDownload: (format: DownloadFormat) => void;
  /** MUX-8 (D-19/D-23) — "Clear Overrides", only on the distance-overrides table. `count` saved rows. */
  clearOverrides?: { count: number; onSelect: () => void };
}

const FORMATS: Array<{ format: DownloadFormat; label: string }> = [
  { format: "csv", label: "CSV" },
  { format: "json", label: "JSON" },
  { format: "xlsx", label: "XLSX" },
];

function FormatRow({ label, ids, disabledReason, onPick }: {
  label: string;
  ids: Record<DownloadFormat, string>;
  disabledReason?: string;
  onPick: (format: DownloadFormat) => void;
}) {
  return (
    <div className="flex items-center gap-1 px-1 py-0.5" role="group" aria-label={label}>
      <span className="w-20 text-xs text-muted-foreground" aria-hidden="true">{label}</span>
      {FORMATS.map(({ format, label: fmt }) => (
        <button
          key={format}
          type="button"
          disabled={disabledReason != null}
          title={disabledReason}
          aria-label={`${label} ${fmt}`}
          data-testid={ids[format]}
          onClick={() => onPick(format)}
          className="rounded px-2 py-1 text-xs hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
        >
          {fmt}
        </button>
      ))}
    </div>
  );
}

export function SuperDataMenu({ network, tableFiles }: { network: SuperNetworkActions | null; tableFiles?: SuperTableFileActions }) {
  const [open, setOpen] = useState(false);
  const close = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) => { setOpen(false); fn(...a); };
  const t = tableFiles?.table;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="h-7 gap-1 text-xs" data-testid="super-data-menu">
          Data
          <ChevronDown className="size-3.5" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-1" data-testid="super-data-menu-content">
        {tableFiles && t && (
          <div className="pb-1">
            <div className="px-2 py-1 text-2xs uppercase tracking-wide text-muted-foreground">This table</div>
            <FormatRow label="Import" disabledReason={tableFiles.uploadDisabledReason} onPick={close(tableFiles.onUpload)}
              ids={{ csv: `super-${t}-upload-csv`, json: `super-${t}-upload-json`, xlsx: `super-${t}-upload-xlsx` }} />
            <FormatRow label="Export" onPick={close(tableFiles.onDownload)}
              ids={{ csv: `super-${t}-download-csv`, json: `super-${t}-download-json`, xlsx: `super-${t}-download-xlsx` }} />
            {tableFiles.clearOverrides && (
              <button type="button" data-testid={`super-${t}-clear-overrides`}
                disabled={tableFiles.uploadDisabledReason != null || tableFiles.clearOverrides.count === 0}
                title={tableFiles.uploadDisabledReason ?? (tableFiles.clearOverrides.count === 0 ? NO_OVERRIDES_REASON : undefined)}
                onClick={close(tableFiles.clearOverrides.onSelect)}
                className="block w-full rounded px-2 py-1 text-left text-xs hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50">
                Clear Overrides
              </button>
            )}
          </div>
        )}
        {network && (
          <div className={tableFiles ? "border-t pt-1" : undefined}>
            <div className="px-2 py-1 text-2xs uppercase tracking-wide text-muted-foreground">Whole network</div>
            {network.importNetwork && (
              <button type="button" data-testid="super-toolbar-import" onClick={close(network.importNetwork)}
                className="block w-full rounded px-2 py-1 text-left text-xs hover:bg-muted">
                Import network
              </button>
            )}
            <FormatRow label="Export" onPick={close(network.exportNetwork)}
              ids={{ csv: "super-toolbar-export-csv", json: "super-toolbar-export-json", xlsx: "super-toolbar-export-xlsx" }} />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
