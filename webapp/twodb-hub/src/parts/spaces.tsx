import { call, type WorkspaceId } from "../api/client.ts";
import type { Space } from "../api/kernel.ts";
import { useRead } from "./data.ts";
import { AskDialog, TextDialog } from "./dialogs.tsx";
import { Loaded } from "./Loaded.tsx";

interface In {
  workspace: WorkspaceId;
  onClose: () => void;
}

export function NewSpace({ workspace, onClose }: In) {
  return <TextDialog title="New space" label="Name" submit="Create" onClose={onClose} run={(name) => call("kernel.space.create", { name }, workspace)} />;
}

export function RenameSpace({ workspace, space, onClose }: In & { space: Space }) {
  return (
    <TextDialog title="Rename space" label="Name" submit="Save" start={space.name} onClose={onClose} run={(name) => call("kernel.space.rename", { space: space.id, name }, workspace)} />
  );
}

export function DeleteSpace({ workspace, space, onClose }: In & { space: Space }) {
  const lost = useRead("kernel.space.delete_preview", { space: space.id }, workspace);
  return (
    <AskDialog
      title={`Delete “${space.name}”?`}
      submit="Delete"
      type={lost.data?.length ? space.name : undefined}
      onClose={onClose}
      ready={!!lost.data} // never without having shown what is lost
      run={() => call("kernel.space.delete", { space: space.id }, workspace)}
      done="The space is being deleted."
    >
      <Loaded of={lost}>
        {(lost) =>
          lost.length ? (
            <>
              This cannot be undone. Entries that are in no other space are deleted:{" "}
              {lost.map((l) => `${l.rows} × ${l.plugin} ${l.table}`).join(", ")}.
            </>
          ) : (
            "Nothing is lost: no entry is only in this space."
          )
        }
      </Loaded>
    </AskDialog>
  );
}
