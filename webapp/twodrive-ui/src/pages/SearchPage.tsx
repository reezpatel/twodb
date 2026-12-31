import type { DriveId, NodeId } from "../domain.ts";
import { Alert, Button, EmptyState, Field, Input, Page, Select, Stack, Text } from "@twodb/blocks";
import { Search, SearchX } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useDrive } from "../context.tsx";
import { usePagedSearch } from "../hooks/paged.ts";
import { useSelection } from "../hooks/view.ts";
import { NodeBrowser, SelectionBar, ViewMode } from "../parts/NodeBrowser.tsx";
import { LoadingRows } from "../parts/Status.tsx";
import type { NodeKind, NodeInfo } from "../api/twodrive.ts";

export function SearchPage() {
  const { drives, setDialog, host } = useDrive();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const query = params.get("q") ?? "";
  const [text, setText] = useState(query);
  const driveId = (params.get("drive") || null) as DriveId | null;
  const kind = params.get("kind") as NodeKind | null;
  const subtreeId = params.get("subtree") as NodeId | null;
  const enabled = query.trim().length > 0;
  const view = params.get("view") === "grid" ? "grid" : "list";
  const result = usePagedSearch({ query: query.trim(), drive_id: driveId, subtree_id: subtreeId, kind: kind === "file" || kind === "folder" ? kind : null }, enabled);
  const selection = useSelection();
  useEffect(() => setText(query), [query]);
  const update = (key: string, value: string) => { const next = new URLSearchParams(params); if (value) next.set(key, value); else next.delete(key); setParams(next, { replace: true }); };
  const submit = (event: FormEvent) => { event.preventDefault(); update("q", text.trim()); };
  const inspect = (node: NodeInfo) => { const next = new URLSearchParams(params); next.set("details", node.id); setParams(next); };
  const open = (node: NodeInfo) => {
    void host.call("twodrive.nodes.open", { node_id: node.id }).catch(() => undefined);
    if (node.kind === "folder") void navigate(`/f/${node.id}`); else setDialog({ kind: "preview", node });
  };
  return <Page width="wide" padding="lg" className="td-page"><Stack gap="lg">
    <div className="flex items-center justify-between gap-3"><Text as="h1" type="heading-5">Search</Text><ViewMode value={view} onChange={(next) => update("view", next === "grid" ? next : "")} /></div>
    <form className="td-search-form" role="search" onSubmit={submit}><Field label="Search names" htmlFor="drive-search" className="min-w-0 flex-1"><Input id="drive-search" type="search" size="lg" autoFocus value={text} onChange={(event) => setText(event.target.value)} placeholder="Try a project, invoice, or folder name" /></Field><Button size="lg" type="submit" disabled={!text.trim()}><Search />Search</Button></form>
    <div className="td-filter-row"><Field label="Drive" layout="inline" size="sm"><Select value={driveId ?? ""} onValueChange={(value) => update("drive", value)} options={[{ value: "", label: "All accessible drives" }, ...drives.map((drive) => ({ value: drive.id, label: drive.name }))]} /></Field><Field label="Type" layout="inline" size="sm"><Select value={kind ?? ""} onValueChange={(value) => update("kind", value)} options={[{ value: "", label: "Files & folders" }, { value: "file", label: "Files only" }, { value: "folder", label: "Folders only" }]} /></Field></div>
    {subtreeId ? <Alert tone="neutral" action={{ label: "Search everywhere", onClick: () => update("subtree", "") }}>Searching only this folder and its descendants. Access is rechecked for every result.</Alert> : null}
    {enabled ? <SelectionBar nodes={result.items} selected={selection.selected} onClear={selection.clear} /> : null}
    {!enabled ? <EmptyState size="md" icon={<Search />} title="Search across your workspace" description="Enter at least one character. Results are permission-filtered before pagination." /> : result.error && !result.data ? <Alert tone="danger" action={{ label: "Try again", onClick: () => void result.refetch() }}>{result.error instanceof Error ? result.error.message : "Search failed."}</Alert> : result.isPending ? <LoadingRows /> : result.items.length ? <>
      <Text variant="caption">{result.items.length} results loaded for “{query}”{result.next ? " · more available" : ""}</Text>
      <NodeBrowser nodes={result.items} selected={selection.selected} onSelect={selection.select} onSelectAll={() => selection.all(result.items.map((node) => node.id))} onOpen={open} onInspect={inspect} onPreview={(node) => setDialog({ kind: "preview", node })} view={view} />
      {result.next ? <Button variant="secondary" className="self-center" loading={result.isFetchingNextPage} onClick={() => void result.loadMore()}>Load more results</Button> : null}
    </> : <EmptyState size="md" icon={<SearchX />} title="No matching names" description="Try fewer characters, a different drive, or include both files and folders." action={<Button variant="secondary" onClick={() => setParams({})}>Clear search</Button>} />}
  </Stack></Page>;
}
