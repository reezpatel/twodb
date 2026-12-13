import { useEffect, useState } from "react";
import { Check, Circle, Loader2, Plus } from "lucide-react";
import { Button, Input, Select, Sidebar, type SidebarItem } from "@twodb/blocks";
import type { CodeSession } from "../../../shared/api";
import { nodeRepo } from "../../lib/api";
import { codeSidenavStyles as sidenavStyles } from "./sidenav.style";

function StatusIcon({ status }: { status: "running" | "done" | "idle" }) {
  if (status === "running") {
    return (
      <span className="code-sidenav__status code-sidenav__status--running">
        <Loader2 size={14} aria-hidden="true" />
      </span>
    );
  }
  if (status === "done") {
    return (
      <span className="code-sidenav__status code-sidenav__status--done">
        <Check size={14} aria-hidden="true" />
      </span>
    );
  }
  return (
    <span className="code-sidenav__status">
      <Circle size={14} aria-hidden="true" />
    </span>
  );
}

function NewSessionDialog({ onDone }: { onDone: (session: CodeSession | null) => void }) {
  const [title, setTitle] = useState("");
  const [folder, setFolder] = useState("");
  const [nodeId, setNodeId] = useState("");
  const [nodes, setNodes] = useState<Array<{ id: string; name: string; status: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let active = true;
    void nodeRepo.listNodes().then(
      (data) => {
        if (active) setNodes(data.nodes);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, []);

  const online = nodes.filter((node) => node.status === "online");

  useEffect(() => {
    if (!nodeId && online[0]) setNodeId(online[0].id);
  }, [online, nodeId]);

  const create = async () => {
    setPending(true);
    setError(null);
    try {
      const { codeRepo } = await import("../../lib/api");
      const response = await codeRepo.createSession({
        title: title.trim(),
        node_id: nodeId,
        folder: folder.trim(),
      });
      onDone(response.session);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="grid gap-2 rounded-sm border border-outline bg-paper p-2">
      <Input placeholder="Session title" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus />
      <Select
        aria-label="Machine"
        placeholder="machine"
        options={[
          { value: "", label: online.length === 0 ? "No online machines" : "Select machine" },
          ...online.map((node) => ({ value: node.id, label: node.name })),
        ]}
        value={nodeId}
        onValueChange={setNodeId}
      />
      <Input placeholder="Folder on machine — e.g. ~/projects/app" value={folder} onChange={(event) => setFolder(event.target.value)} />
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      <div className="flex gap-2">
        <Button size="sm" disabled={title.trim().length === 0 || folder.trim().length === 0 || nodeId === "" || pending} onClick={() => void create()}>
          {pending ? "Creating…" : "Create"}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onDone(null)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function Sidenav({
  sessions,
  runningIds,
  selectedId,
  onSelect,
  onCreate,
}: {
  sessions: CodeSession[];
  runningIds: Set<string>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate: (session: CodeSession | null) => void;
}) {
  const [creating, setCreating] = useState(false);
  const items: SidebarItem[] = sessions.map((session) => ({
    id: session.id,
    label: session.title,
    description: session.folder,
    leading: <StatusIcon status={runningIds.has(session.id) ? "running" : "idle"} />,
    variant: "detailed",
    onSelect: () => onSelect(session.id),
  }));

  return (
    <div className="code-sidenav">
      <style jsx>{sidenavStyles}</style>
      <Sidebar
        title="Files and sessions"
        aria-label="Code workbench navigation"
        actions={[{ id: "new-session", label: "New session", icon: <Plus size={15} />, onClick: () => setCreating(true) }]}
        toolbar={
          creating ? (
            <NewSessionDialog
              onDone={(session) => {
                setCreating(false);
                if (session) onCreate(session);
              }}
            />
          ) : null
        }
        items={items}
        activeId={selectedId}
        empty="No sessions yet — create one with +."
        className="w-full border-r-0 bg-transparent"
        defaultWidth={240}
        minWidth={180}
        maxWidth={400}
        resizable={false}
      />
    </div>
  );
}
