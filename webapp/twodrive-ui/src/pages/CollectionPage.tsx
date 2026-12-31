import { Alert, Button, EmptyState, Page, Stack, Text } from "@twodb/blocks";
import { Clock3, Share2, Star } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router";
import { useDrive } from "../context.tsx";
import { usePagedNodes } from "../hooks/paged.ts";
import { useSelection } from "../hooks/view.ts";
import { NodeBrowser, SelectionBar, ViewMode } from "../parts/NodeBrowser.tsx";
import { LoadingRows } from "../parts/Status.tsx";
import type { NodeInfo } from "../api/twodrive.ts";

export function CollectionPage({ area }: { area: "recent" | "starred" | "shared" }) {
  const { setDialog, host } = useDrive();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const collection = usePagedNodes(area);
  const selection = useSelection();
  const copy = area === "recent" ? { title: "Recent", description: "Files and folders you successfully opened. Private to you.", empty: "Nothing opened recently", icon: <Clock3 /> } : area === "starred" ? { title: "Starred", description: "Your own shortcuts across every drive you can access.", empty: "No starred items", icon: <Star /> } : { title: "Shared with me", description: "Live items shared with you by other workspace members.", empty: "Nothing has been shared with you", icon: <Share2 /> };
  const view = params.get("view") === "grid" ? "grid" : "list";
  const inspect = (node: NodeInfo) => { const next = new URLSearchParams(params); next.set("details", node.id); setParams(next); };
  const open = (node: NodeInfo) => {
    void host.call("twodrive.nodes.open", { node_id: node.id }).catch(() => undefined);
    if (node.kind === "folder") void navigate(`/f/${node.id}`); else setDialog({ kind: "preview", node });
  };
  return <Page width="wide" padding="lg" className="td-page"><Stack gap="lg">
    <div className="flex items-center justify-between gap-3"><Text as="h1" type="heading-5">{copy.title}</Text><ViewMode value={view} onChange={(next) => { const updated = new URLSearchParams(params); if (next === "grid") updated.set("view", next); else updated.delete("view"); setParams(updated, { replace: true }); }} /></div>
    <SelectionBar nodes={collection.items} selected={selection.selected} onClear={selection.clear} />
    {collection.error && !collection.data ? <Alert tone="danger" action={{ label: "Try again", onClick: () => void collection.refetch() }}>{collection.error instanceof Error ? collection.error.message : "Could not read this list."}</Alert> : collection.isPending ? <LoadingRows /> : collection.items.length ? <>
      <NodeBrowser nodes={collection.items} selected={selection.selected} onSelect={selection.select} onSelectAll={() => selection.all(collection.items.map((node) => node.id))} onOpen={open} onInspect={inspect} onPreview={(node) => setDialog({ kind: "preview", node })} view={view} />
      {collection.next ? <><Text variant="caption">Selection applies only to the {collection.items.length} loaded items across {collection.loadedPages} pages.</Text><Button variant="secondary" className="self-center" loading={collection.isFetchingNextPage} onClick={() => void collection.loadMore()}>Load more</Button></> : null}
    </> : <EmptyState size="md" icon={copy.icon} title={copy.empty} description={area === "shared" ? "When someone adds you as a viewer or editor, accessible items will appear here." : area === "starred" ? "Use the star action on any file or folder to find it quickly here." : "Open a file or folder and it will appear here."} />}
  </Stack></Page>;
}
