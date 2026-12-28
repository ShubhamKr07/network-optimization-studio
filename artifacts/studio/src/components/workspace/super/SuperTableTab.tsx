import { useContext, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/data-table/DataTable";
import type { ColumnDef } from "@/components/data-table/types";
import { READ_ONLY_TITLE } from "@/components/data-table/entityCells";
import type { SuperInputsLike, SuperTable } from "@/lib/superNetwork";
import { superRowKey } from "@/lib/superFiles";
import {
  capabilityGrid, capabilityGridRows, demandGrid, demandGridRows, gridColumns, isEntityTable, SUPER_TABLE_TERMS, setCapabilityCell, setCapabilityCost,
  setDemandCell, superColumns, type CapabilityRow, type DemandRow, type GridRow, type Item, type Row, type SuperOptions,
} from "./superTables";
import type { DownloadFormat } from "@/components/data-table/DownloadMenu";
import { SuperDataMenu, SuperNetworkActionsContext } from "./SuperDataMenu";
import { toast } from "@/hooks/use-toast";
import { downloadBlob } from "@/lib/clientCsv";
import { describeWriteError } from "@/lib/describeWriteError";
import { superTableToFile } from "@/lib/superFiles";
import { SuperTableUploadDialog } from "./SuperTableUploadDialog";
import { SUPER_ADD_FORMS, superAddDisabledReason } from "./superAddForms";
import { ClearOverridesConfirm } from "@/components/data-table/ClearOverridesConfirm";
import { TableTermsNote } from "@/components/workspace/TableTermsNote";
import { SuperAddRowDialog } from "./SuperAddRowDialog";

const COUNT_NOUN: Record<SuperTable, string> = {
  products: "products", plants: "plants", warehouses: "warehouses", customers: "customers",
  plantProducts: "plants", demand: "customers", distanceOverrides: "distances",
};

export interface SuperTableTabProps {
  table: SuperTable;
  rows: Row[];
  onChange(rows: Row[]): void;
  /** Entity tables only: the caller confirms and cascades. Without it the row is just filtered out. */
  onDelete?(row: Row): void;
  readOnly: boolean;
  options?: SuperOptions;
  /** The whole draft: location-ID uniqueness, the Add form's dropdown sources and the server limits read it.
   *  This table's own rows always come from `rows`. */
  network: SuperInputsLike;
}

export function SuperTableTab({ table, rows, onChange, onDelete, readOnly, options = {}, network }: SuperTableTabProps) {
  const items = useMemo<Item[]>(() => rows.map((r, i) => ({ r, i })), [rows]);
  const [adding, setAdding] = useState(false);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const addTable = table === "distanceOverrides" ? null : table; // D-23: overrides arrive only through Import
  const networkActions = useContext(SuperNetworkActionsContext);
  const net = useMemo(() => ({ ...network, [table]: rows }) as SuperInputsLike, [network, table, rows]);
  const addBlocked = readOnly ? READ_ONLY_TITLE : addTable && superAddDisabledReason(addTable, net);
  const columns = superColumns(
    table, options, readOnly,
    (i, key, value) => onChange(rows.map((r, j) => (j === i ? { ...r, [key]: value } : r))),
    it => (isEntityTable(table) && onDelete ? onDelete(it.r) : onChange(rows.filter((_, j) => j !== it.i))),
  );
  // Spec §4.4 — capability and demand are grids over the stored long rows; edits write the matching row.
  const isGrid = table === "plantProducts" || table === "demand";
  // The long rows, typed once: the grids are views over them.
  const capRows = rows as unknown as CapabilityRow[];
  const demandRows = rows as unknown as DemandRow[];
  const products = net.products as { id: string; name: string }[];
  const gridRows = useMemo<GridRow[]>(() => {
    if (table === "plantProducts") return capabilityGridRows(capabilityGrid({ products, plants: net.plants as { id: string }[], plantProducts: capRows }));
    if (table === "demand") return demandGridRows(demandGrid({ products, customers: net.customers as { id: string }[], demand: demandRows }));
    return [];
  }, [table, products, net, capRows, demandRows]);
  const gridCols = isGrid
    ? gridColumns({
        table, products, readOnly,
        places: (table === "plantProducts" ? net.plants : net.customers) as { id: string }[],
        edit: (id, productId, v) => onChange(table === "plantProducts" ? setCapabilityCell(capRows, id, productId, v) : setDemandCell(demandRows, id, productId, v)),
        editCost: (id, v) => onChange(setCapabilityCost(capRows, id, v)),
      })
    : [];
  // QFX-2b — per-table files. Upload writes only the draft (via onChange), through the Replace/Merge dialog.
  const [uploadFormat, setUploadFormat] = useState<DownloadFormat | null>(null);
  async function handleDownload(format: DownloadFormat) {
    try {
      const { blob, filename } = await superTableToFile(table, rows, format);
      downloadBlob(filename, blob, blob.type);
    } catch (err) {
      toast({ title: "Export failed", description: describeWriteError(err, "Could not export the table."), variant: "destructive" });
    }
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={`super-tab-${table}`}>
      <DataTable<Item | GridRow>
        rows={isGrid ? gridRows : items}
        rowKey={it => ("i" in it ? String(it.i) : it.id)}
        columns={(isGrid ? gridCols : columns) as ColumnDef<Item | GridRow>[]}
        tableId={`super-${table}`}
        countNoun={COUNT_NOUN[table]}
        testIds={{ row: it => (isGrid ? `super-row-${table}-${(it as GridRow).id}` : `super-row-${table}-${superRowKey(table, (it as Item).r)}`), empty: `super-${table}-empty` }}
        emptyState={<p className="text-sm text-muted-foreground p-4">No rows yet.</p>}
        footer={SUPER_TABLE_TERMS[table] && <TableTermsNote id={`super-${table}-terms`} terms={SUPER_TABLE_TERMS[table]} />}
        toolbar={{
          // MPR-10b (F10): one Data menu (this table's Upload/Download + the whole network), then the primary Add.
          upload: (
            <SuperDataMenu network={networkActions}
              tableFiles={{ table, uploadDisabledReason: readOnly ? READ_ONLY_TITLE : undefined, onUpload: setUploadFormat, onDownload: format => void handleDownload(format),
                clearOverrides: !addTable ? { count: rows.length, onSelect: () => setConfirmingClear(true) } : undefined }} />
          ),
          add: !addTable ? undefined : (
            <span className="flex items-center gap-2">
              <Button size="sm" variant="outline" disabled={addBlocked !== null} title={addBlocked ?? undefined}
                data-testid={`super-${table}-add`} onClick={() => setAdding(true)}>
                {SUPER_ADD_FORMS[addTable].label}
              </Button>
              {addBlocked && !readOnly && <span className="text-xs text-muted-foreground" data-testid={`super-${table}-add-reason`}>{addBlocked}</span>}
            </span>
          ),
        }}
      />
      {confirmingClear && (
        <ClearOverridesConfirm count={rows.length} onCancel={() => setConfirmingClear(false)}
          onConfirm={() => { setConfirmingClear(false); onChange([]); }} />
      )}
      {adding && addTable && (
        <SuperAddRowDialog table={addTable} network={net}
          onAdd={row => { onChange([...rows, row]); setAdding(false); }}
          onCancel={() => setAdding(false)} />
      )}
      {uploadFormat && (
        <SuperTableUploadDialog table={table} format={uploadFormat} rows={rows} onApply={onChange} onClose={() => setUploadFormat(null)} />
      )}
    </div>
  );
}
