import { useDrive } from "../context.tsx";
import { operationKey } from "../domain.ts";
import type { NodeInfo } from "../api/twodrive.ts";
import { openDownload } from "../downloads.ts";

export function useNodeActions() {
  const { host, refresh, setDialog } = useDrive();
  const download = async (node: NodeInfo) => {
    await openDownload(host, "twodrive.file.download", { node_id: node.id });
  };
  const open = async (node: NodeInfo) => {
    await host.call("twodrive.nodes.open", { node_id: node.id });
    if (node.kind === "folder") return;
    setDialog({ kind: "preview", node });
  };  const star = async (node: NodeInfo) => {
    await host.call("twodrive.nodes.star", { node_id: node.id, starred: !node.starred });
    await refresh();
  };
  const trash = async (nodes: NodeInfo[]) => {
    await host.call("twodrive.nodes.trash", { node_ids: nodes.map((node) => node.id), operation_key: operationKey("trash") });
    await refresh();
  };
  return { download, open, star, trash };
}
