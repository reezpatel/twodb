import { RotateCcw, Trash2 } from "lucide-react";
import { Alert } from "../../design-elements/atoms/alert/alert";
import { Button } from "../../design-elements/atoms/button/button";
import { DataCell, DataRow, DataTable, TableCard, TableEmpty } from "../../design-elements/atoms/data-table/data-table";
import { Checkbox } from "../../ui/form/checkbox";
import { FormDialog } from "../../ui/form-dialog/form-dialog";
import type { InkeepConsoleDeletedItem, InkeepConsolePurgeConfirmation } from "./types";

export interface InkeepConsoleDeletedTableProps {
  items: InkeepConsoleDeletedItem[];
  selectedIds: readonly string[];
  loading?: boolean;
  error?: string | null;
  busy?: boolean;
  onToggle: (item: InkeepConsoleDeletedItem, selected: boolean) => void;
  onToggleAll: (selected: boolean) => void;
}

/** Mixed deleted-folder/deleted-bookmark table with controlled selection. */
function InkeepConsoleDeletedTable({ items, selectedIds, loading, error, busy, onToggle, onToggleAll }: InkeepConsoleDeletedTableProps) {
  if (loading && items.length === 0)
    return (
      <TableCard>
        <TableEmpty>Loading deleted items…</TableEmpty>
      </TableCard>
    );
  if (error && items.length === 0)
    return (
      <TableCard>
        <TableEmpty>
          <span role="alert" className="text-destructive">
            {error}
          </span>
        </TableEmpty>
      </TableCard>
    );
  if (items.length === 0)
    return (
      <TableCard>
        <TableEmpty>Deleted is empty.</TableEmpty>
      </TableCard>
    );
  const allSelected = items.every((item) => selectedIds.includes(item.id));
  const someSelected = !allSelected && items.some((item) => selectedIds.includes(item.id));
  return (
    <TableCard>
      <DataTable minWidth="sm" columns={[{ label: "Select", mobile: true }, "Title", "Type", { label: "Created", mobile: false }]}>
        {items.map((item) => {
          const selected = selectedIds.includes(item.id);
          return (
            <DataRow key={`${item.kind}:${item.id}`} selected={selected} aria-selected={selected}>
              <DataCell cellWidth="icon">
                <Checkbox
                  aria-label={`Select ${item.title}`}
                  checked={selected}
                  disabled={busy}
                  onCheckedChange={(checked) => onToggle(item, checked === true)}
                />
              </DataCell>
              <DataCell tone="strong" truncate="md">
                <span title={item.url ?? item.title}>{item.title}</span>
              </DataCell>
              <DataCell tone="muted">{item.kind === "folder" ? "Folder and contents" : "Bookmark"}</DataCell>
              <DataCell tone="muted" hideOnMobile>
                {item.createdLabel ?? item.createdAt.slice(0, 10)}
              </DataCell>
            </DataRow>
          );
        })}
      </DataTable>
      <div className="flex items-center gap-2 border-t border-outline bg-stone/40 px-3 py-2 text-xs text-ink-muted">
        <Checkbox
          aria-label="Select all deleted items"
          checked={allSelected ? true : someSelected ? "indeterminate" : false}
          disabled={busy}
          onCheckedChange={(checked) => onToggleAll(checked === true)}
        />
        <span>{selectedIds.length ? `${selectedIds.length} selected` : "Select items to restore or purge"}</span>
      </div>
    </TableCard>
  );
}

export interface InkeepConsoleDeletedScreenProps extends InkeepConsoleDeletedTableProps {
  confirmation?: InkeepConsolePurgeConfirmation;
  onRestoreSelected: () => void;
  onRequestPurge: (scope: Exclude<InkeepConsolePurgeConfirmation, null>) => void;
  onPurgeOpenChange: (open: boolean) => void;
  onConfirmPurge: () => void;
}

/** Deleted lifecycle screen: restore, selected purge, and Empty Deleted confirmation. */
function InkeepConsoleDeletedScreen({
  items,
  selectedIds,
  loading,
  error,
  busy,
  onToggle,
  onToggleAll,
  confirmation = null,
  onRestoreSelected,
  onRequestPurge,
  onPurgeOpenChange,
  onConfirmPurge,
}: InkeepConsoleDeletedScreenProps) {
  return (
    <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4 sm:p-6">
      <Alert tone="info">
        Deleted items are removed from every synced browser and are never synced back. Restore returns them to their original folder where possible.
      </Alert>
      {error && items.length > 0 ? <Alert tone="danger">{error}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!selectedIds.length || busy} onClick={onRestoreSelected}>
          <RotateCcw />
          {busy ? "Working…" : "Restore selected"}
        </Button>
        <Button variant="outline" disabled={!selectedIds.length || busy} onClick={() => onRequestPurge("selected")}>
          <Trash2 />
          Delete selected forever
        </Button>
        <Button variant="danger" disabled={!items.length || busy} onClick={() => onRequestPurge("all")}>
          Empty Deleted
        </Button>
      </div>
      <InkeepConsoleDeletedTable
        items={items}
        selectedIds={selectedIds}
        loading={loading}
        error={error}
        busy={busy}
        onToggle={onToggle}
        onToggleAll={onToggleAll}
      />
      <FormDialog
        open={confirmation !== null}
        onOpenChange={(open) => {
          if (!busy) onPurgeOpenChange(open);
        }}
        title={confirmation === "all" ? "Empty Deleted permanently?" : "Delete selected items permanently?"}
        description={
          confirmation === "all"
            ? `All ${items.length} listed items and their contents will be permanently removed from this workspace.`
            : `${selectedIds.length} selected items will be permanently removed. Browsers remove their matching copies on a later reconciliation.`
        }
        submitLabel="Delete permanently"
        busy={busy}
        onSubmit={onConfirmPurge}
      >
        <Alert tone="warning">This cannot be undone.</Alert>
      </FormDialog>
    </div>
  );
}

export { InkeepConsoleDeletedScreen, InkeepConsoleDeletedTable };
