import { useMemo, useState } from "react";
import { FolderOpen, RotateCcw, Trash2 } from "lucide-react";
import { Alert, Button, DriveFileList, EmptyState, Page, PageHeader, Stack } from "@twodb/blocks";
import { useDrive } from "../hooks/useDrive";
import { useEntryActions } from "../hooks/useEntryActions";

/** Trash scene for the active virtual storage — restore or purge forever. */
export function TrashScene() {
  const { activeStorage, entries, entriesLoading, entriesError } = useDrive();
  const { restore, purge, emptyTrash } = useEntryActions();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const selectedEntries = useMemo(() => entries.filter((e) => selected.has(e.id)), [entries, selected]);

  if (!activeStorage) {
    return <EmptyState size="fill" icon={<FolderOpen />} title="Select a virtual storage on the left to see its trash." />;
  }

  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Page>
      <PageHeader
        title={`Trash — ${activeStorage.name}`}
        description="Trashed files stay until you purge them."
        actions={
          <Button
            variant="secondary"
            size="sm"
            disabled={entries.length === 0}
            onClick={() => {
              if (window.confirm("Permanently delete everything in the trash? This cannot be undone.")) void emptyTrash();
            }}
          >
            <Trash2 /> Empty trash
          </Button>
        }
      />
      {entriesError ? <Alert tone="danger" className="mb-3">{entriesError}</Alert> : null}
      <DriveFileList
        mode="trash"
        entries={entries}
        selectedIds={selected}
        onToggle={toggle}
        onRestore={(e) => void restore([e.id])}
        onDelete={(e) => {
          if (window.confirm(`Permanently delete "${e.name}"?`)) void purge([e.path]);
        }}
        loading={entriesLoading}
        emptyText="Trash is empty."
      />
      {selectedEntries.length > 0 ? (
        <Stack direction="row" gap="sm" align="center" >
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void restore(selectedEntries.map((e) => e.id));
              setSelected(new Set());
            }}
          >
            <RotateCcw /> Restore {selectedEntries.length} selected
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              if (window.confirm(`Permanently delete ${selectedEntries.length} item(s)?`)) {
                void purge(selectedEntries.map((e) => e.path));
                setSelected(new Set());
              }
            }}
          >
            <Trash2 /> Delete forever
          </Button>
        </Stack>
      ) : null}
    </Page>
  );
}
