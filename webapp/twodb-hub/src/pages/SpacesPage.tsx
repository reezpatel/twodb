import { Button, EmptyState, IconButton, PageHeader, Row, Rows, Text } from "@twodb/blocks";
import { Boxes, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { call } from "../api/client.ts";
import type { Space } from "../api/kernel.ts";
import { useHere, useRead } from "../parts/data.ts";
import { AskDialog, TextDialog } from "../parts/dialogs.tsx";
import { Loaded } from "../parts/Loaded.tsx";

export function SpacesPage() {
  const { me } = useHere();
  const spaces = useRead("kernel.spaces", {}, me.workspace);
  const [open, setOpen] = useState<"new" | { rename: Space } | { remove: Space }>();
  const close = () => setOpen(undefined);
  const add = (
    <Button onClick={() => setOpen("new")}>
      <Plus /> New space
    </Button>
  );
  return (
    <>
      <PageHeader
        title="Spaces"
        description={me.is_owner ? "Parts of the workspace, such as Work and Private. Apps show what is in the selected ones." : "Only the owner of the workspace can change them."}
        actions={me.is_owner ? add : null}
      />
      <Loaded of={spaces}>
        {(all) =>
          all.length ? (
            <Rows>
              {all.map((s) => (
                <Row
                  key={s.id}
                  media={<Boxes />}
                  title={s.name}
                  description={<Text as="span" variant="mono">{s.id}</Text>}
                  actions={
                    me.is_owner ? (
                      <>
                        <IconButton label={`Rename ${s.name}`} onClick={() => setOpen({ rename: s })}>
                          <Pencil />
                        </IconButton>
                        <IconButton label={`Delete ${s.name}`} variant="danger" onClick={() => setOpen({ remove: s })}>
                          <Trash2 />
                        </IconButton>
                      </>
                    ) : null
                  }
                />
              ))}
            </Rows>
          ) : (
            <EmptyState icon={<Boxes />} title="No spaces yet" action={me.is_owner ? add : null} />
          )
        }
      </Loaded>
      {open === "new" ? (
        <TextDialog title="New space" label="Name" submit="Create" onClose={close} run={(name) => call("kernel.space.create", { name }, me.workspace)} />
      ) : null}
      {typeof open === "object" && "rename" in open ? (
        <TextDialog
          title="Rename space"
          label="Name"
          submit="Save"
          start={open.rename.name}
          onClose={close}
          run={(name) => call("kernel.space.rename", { space: open.rename.id, name }, me.workspace)}
        />
      ) : null}
      {typeof open === "object" && "remove" in open ? <Remove space={open.remove} onClose={close} /> : null}
    </>
  );
}

function Remove({ space, onClose }: { space: Space; onClose: () => void }) {
  const { me } = useHere();
  const lost = useRead("kernel.space.delete_preview", { space: space.id }, me.workspace);
  return (
    <AskDialog
      title={`Delete “${space.name}”?`}
      submit="Delete"
      type={lost.data?.length ? space.name : undefined}
      onClose={onClose}
      ready={!!lost.data} // never without having shown what is lost
      run={() => call("kernel.space.delete", { space: space.id }, me.workspace)}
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
