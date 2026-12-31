import { Button, PageHeader, Row, Rows, Section, Switch, Text } from "@twodb/blocks";
import { Plus } from "lucide-react";
import { useState } from "react";
import { call } from "../api/client.ts";
import { useAccount, useHere, useQuickAction } from "../parts/data.ts";
import { useSettings } from "../parts/settings.tsx";
import { AskDialog, TextDialog } from "../parts/dialogs.tsx";

export function SettingsPage() {
  const { me } = useHere();
  const { workspaces } = useAccount();
  const isDefault = workspaces.find((w) => w.id === me.workspace)?.is_default ?? false;
  const setDefault = useQuickAction<void>(() => call("kernel.account.set_default_workspace", { workspace: me.workspace }));
  const [open, setOpen] = useState<"rename" | "remove" | "new">();
  const close = () => setOpen(undefined);
  const settings = useSettings();
  return (
    <>
      <PageHeader
        title="Workspace settings"
        description={me.is_owner ? "The name, and the end of this workspace." : "Only the owner of the workspace can change them."}
        actions={
          <Button variant="secondary" onClick={() => setOpen("new")}>
            <Plus /> New workspace
          </Button>
        }
      />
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
          <Row
            title="Default workspace"
            description="Opens first after signing in, and when an app does not name one."
            actions={<Switch aria-label="Default workspace" checked={isDefault} disabled={setDefault.busy} onCheckedChange={(on) => on && !isDefault && setDefault.run(undefined)} />}
          />
          <Row title="Id" description={<Text as="span" variant="mono">{me.workspace}</Text>} />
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
      {open === "new" ? <TextDialog title="New workspace" label="Name" submit="Create" onClose={close} run={(name) => call("kernel.account.create_workspace", { name })} done="The workspace was created." /> : null}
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
            settings.open(null); // back to the Home, of the workspace that opens first
          }}
          done="The workspace is deleted."
        >
          All data of all members in this workspace is deleted. This cannot be undone.
        </AskDialog>
      ) : null}
    </>
  );
}
