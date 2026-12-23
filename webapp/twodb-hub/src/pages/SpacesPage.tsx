import { Button, EmptyState, IconButton, PageHeader, Row, Rows, Text } from "@twodb/blocks";
import { Boxes, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Space } from "../api/kernel.ts";
import { useHere, useRead } from "../parts/data.ts";
import { Loaded } from "../parts/Loaded.tsx";
import { DeleteSpace, NewSpace, RenameSpace } from "../parts/spaces.tsx";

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
      {open === "new" ? <NewSpace workspace={me.workspace} onClose={close} /> : null}
      {typeof open === "object" && "rename" in open ? <RenameSpace workspace={me.workspace} space={open.rename} onClose={close} /> : null}
      {typeof open === "object" && "remove" in open ? <DeleteSpace workspace={me.workspace} space={open.remove} onClose={close} /> : null}
    </>
  );
}
