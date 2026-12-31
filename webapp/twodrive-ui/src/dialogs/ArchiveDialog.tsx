import { Field, Input } from "@twodb/blocks";
import { useState } from "react";
import { useNavigate } from "react-router";
import { useDrive } from "../context.tsx";
import { cleanName, operationKey } from "../domain.ts";
import { ActionForm } from "../parts/ActionForm.tsx";
import type { NodeInfo } from "../api/twodrive.ts";

export function ArchiveDialog({ nodes, onClose }: { nodes: NodeInfo[]; onClose(): void }) {
  const { host } = useDrive();
  const navigate = useNavigate();
  const [name, setName] = useState(nodes.length === 1 ? `${nodes[0]!.name.replace(/\.zip$/i, "")}.zip` : "TwoDrive selection.zip");
  return <ActionForm title="Create a ZIP download" description={`${nodes.length} selected ${nodes.length === 1 ? "item" : "items"}. Folder hierarchy and empty folders are preserved by the server.`} submit="Create ZIP" onClose={onClose} disabled={!name.trim() || !nodes.length || nodes.length > 100} onRun={async () => {
    const archive = await host.call("twodrive.archive.create", { ids: nodes.map((node) => node.id), name: cleanName(name, "Archive name"), operation_key: operationKey("archive") });
    onClose();
    await navigate(`/archive/${archive.id}`);
  }}><Field label="Archive filename" htmlFor="archive-name" hint="Duplicate archive paths and excessive selections are rejected safely."><Input id="archive-name" autoFocus value={name} onChange={(event) => setName(event.target.value)} /></Field>{nodes.length > 100 ? <p className="text-sm text-destructive">Select at most 100 items. The current selection has {nodes.length}.</p> : null}</ActionForm>;
}
