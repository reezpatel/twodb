import { Alert, Field, Select } from "@twodb/blocks";
import { useState } from "react";
import { useDrive } from "../context.tsx";
import { operationKey } from "../domain.ts";
import { useMembers } from "../hooks/nodes.ts";
import { ActionForm } from "../parts/ActionForm.tsx";
import type { DriveInfo } from "../api/twodrive.ts";

export function RecoverDriveDialog({ drive, onClose }: { drive: DriveInfo; onClose(): void }) {
  const { host, refresh, me } = useDrive();
  const [member, setMember] = useState("");
  const members = useMembers();
  return <ActionForm title="Recover shared-drive management" description="An audited exceptional action for a missing or removed creator. Choose an active workspace member as the new manager." submit="Assign new manager" onClose={onClose} disabled={!member} onRun={async () => {
    await host.call(me.is_owner ? "twodrive.drives.recover" : "twodrive.admin.drives.recover", { drive_id: drive.id, new_manager: member, operation_key: operationKey("recover-drive") });
    await refresh();
  }}><Field label="New active manager" htmlFor="new-manager"><Select id="new-manager" value={member} onValueChange={setMember} options={(members.data ?? []).filter((person) => !person.disabled).map((person) => ({ value: person.user, label: person.name }))} searchable placeholder="Choose a workspace member" /></Field><Alert tone="warning">Use this only when the original creator cannot manage the drive. It does not change file contents or member grants.</Alert></ActionForm>;
}
