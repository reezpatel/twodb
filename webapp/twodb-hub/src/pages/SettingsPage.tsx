import { Button, PageHeader, Row, Rows, Section } from "@twodb/blocks";
import { useState } from "react";
import { useNavigate } from "react-router";
import { call } from "../api/client.ts";
import { useHere } from "../parts/data.ts";
import { AskDialog, TextDialog } from "../parts/dialogs.tsx";

export function SettingsPage() {
  const { me } = useHere();
  const [open, setOpen] = useState<"rename" | "remove">();
  const close = () => setOpen(undefined);
  const navigate = useNavigate();
  return (
    <>
      <PageHeader title="Settings" description={me.is_owner ? undefined : "Only the owner of the workspace can change them."} />
      <Section title="Workspace">
        <Rows>
          <Row
            title="Name"
            description={me.workspace_name}
            actions={
              me.is_owner ? (
                <Button size="sm" variant="secondary" onClick={() => setOpen("rename")}>
                  Rename
                </Button>
              ) : null
            }
          />
          <Row title="Id" description={me.workspace} />
        </Rows>
      </Section>
      {me.is_owner ? (
        <Section title="Delete">
          <Rows>
            <Row
              title="Delete this workspace"
              description="With everything in it, for all members."
              actions={
                <Button size="sm" variant="outlineDanger" onClick={() => setOpen("remove")}>
                  Delete…
                </Button>
              }
            />
          </Rows>
        </Section>
      ) : null}
      {open === "rename" ? (
        <TextDialog title="Rename workspace" label="Name" submit="Save" start={me.workspace_name} onClose={close} run={(name) => call("kernel.workspace.rename", { name }, me.workspace)} />
      ) : null}
      {open === "remove" ? (
        <AskDialog
          title={`Delete “${me.workspace_name}”?`}
          submit="Delete workspace"
          type={me.workspace_name}
          onClose={close}
          run={async () => {
            await call("kernel.account.delete_workspace", { workspace: me.workspace });
            navigate("/");
          }}
          done="The workspace is deleted."
        >
          All data of all members in this workspace is deleted. This cannot be undone.
        </AskDialog>
      ) : null}
    </>
  );
}
