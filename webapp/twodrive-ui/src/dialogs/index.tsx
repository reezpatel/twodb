import { useDrive } from "../context.tsx";
import { ArchiveDialog } from "./ArchiveDialog.tsx";
import { DeleteDialog, EmptyTrashDialog, RestoreDialog } from "./DeleteDialogs.tsx";
import { DeleteDriveDialog, NewDriveDialog, NewFolderDialog, RenameDriveDialog, RenameNodeDialog } from "./BasicDialogs.tsx";
import { PreviewDialog } from "./PreviewDialog.tsx";
import { ReplaceDialog } from "./ReplaceDialog.tsx";
import { RecoverDriveDialog } from "./RecoveryDialog.tsx";
import { ShareDialog } from "./ShareDialog.tsx";
import { TransferDialog } from "./TransferDialog.tsx";

export function DriveDialogs() {
  const { dialog, setDialog } = useDrive();
  if (!dialog) return null;
  const close = () => setDialog(null);
  switch (dialog.kind) {
    case "new-folder": return <NewFolderDialog onClose={close} />;
    case "new-drive": return <NewDriveDialog onClose={close} />;
    case "rename-drive": return <RenameDriveDialog drive={dialog.drive} onClose={close} />;
    case "delete-drive": return <DeleteDriveDialog drive={dialog.drive} onClose={close} />;
    case "recover-drive": return <RecoverDriveDialog drive={dialog.drive} onClose={close} />;
    case "rename": return <RenameNodeDialog node={dialog.node} onClose={close} />;
    case "share": return <ShareDialog node={dialog.node} onClose={close} />;
    case "preview": return <PreviewDialog node={dialog.node} onClose={close} />;
    case "replace": return <ReplaceDialog node={dialog.node} onClose={close} />;
    case "delete": return <DeleteDialog nodes={dialog.nodes} permanent={dialog.permanent} mounted={dialog.mounted} onClose={close} />;
    case "restore": return <RestoreDialog nodes={dialog.nodes} onClose={close} />;
    case "transfer": return <TransferDialog nodes={dialog.nodes} mode={dialog.mode} onClose={close} />;
    case "archive": return <ArchiveDialog nodes={dialog.nodes} onClose={close} />;
    case "empty-trash": return <EmptyTrashDialog drive={dialog.drive} onClose={close} />;
  }
}
