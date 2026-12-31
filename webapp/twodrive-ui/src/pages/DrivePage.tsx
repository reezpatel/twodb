import type { DriveId, NodeId, SortKey } from "../domain.ts";
import { Alert, Badge, Button, EmptyState, IconButton, Page, Stack, Text } from "@twodb/blocks";
import { CloudOff, Folder, FolderPlus, RefreshCw, Search } from "lucide-react";
import { useEffect } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { useDrive, useActionError } from "../context.tsx";
import { usePagedFolder } from "../hooks/paged.ts";
import { useNode } from "../hooks/nodes.ts";
import { useSelection } from "../hooks/view.ts";
import { NodeBrowser, SelectionBar, ViewMode } from "../parts/NodeBrowser.tsx";
import { UploadControls } from "../parts/UploadControls.tsx";
import { DriveAdminMenu } from "../parts/DriveAdminMenu.tsx";
import { LoadingRows, Problem } from "../parts/Status.tsx";
import type { NodeInfo } from "../api/twodrive.ts";

export function DrivePage({ root = false }: { root?: boolean }) {
  const params = useParams();
  const driveParam = root ? params.driveId as DriveId | undefined : undefined;
  const nodeId = root ? null : params.nodeId as NodeId | undefined;
  const { start, setDestination, setDialog, drive, host } = useDrive();
  const navigate = useNavigate();
  const [query, setQuery] = useSearchParams();
  const sort = validSort(query.get("sort"));
  const direction = query.get("dir") === "desc" ? "desc" : "asc";
  const driveId = nodeId ? undefined : driveParam ?? start.my_files.id;
  const node = useNode(nodeId ?? undefined);
  const actualDriveId = nodeId ? node.data?.node.drive_id : driveId;
  const currentDrive = drive(actualDriveId);
  const listing = usePagedFolder(actualDriveId, nodeId ?? null, sort, direction);
  const selection = useSelection();
  const problem = useActionError();
  const view = query.get("view") === "grid" ? "grid" : query.get("view") === "list" ? "list" : (() => { try { return localStorage.getItem("twodrive-view") === "grid" ? "grid" : "list"; } catch { return "list"; } })();

  useEffect(() => { if (actualDriveId) setDestination({ driveId: actualDriveId, parentId: nodeId ?? null }); }, [actualDriveId, nodeId, setDestination]);
  useEffect(() => { selection.clear(); }, [actualDriveId, nodeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = (item: NodeInfo) => {
    void host.call("twodrive.nodes.open", { node_id: item.id }).catch(() => undefined);
    if (item.kind === "folder") void navigate(`/f/${item.id}`);
    else setDialog({ kind: "preview", node: item });
  };
  const inspect = (item: NodeInfo) => { const next = new URLSearchParams(query); next.set("details", item.id); setQuery(next); };
  const update = (key: string, value: string) => { const next = new URLSearchParams(query); next.set(key, value); setQuery(next, { replace: true }); if (key === "view") try { localStorage.setItem("twodrive-view", value); } catch { /* harmless preference */ } };
  const changeSort = (next: SortKey) => {
    const params = new URLSearchParams(query);
    if (next === sort) params.set("dir", direction === "asc" ? "desc" : "asc");
    else { params.set("sort", next); params.set("dir", next === "updated" || next === "size" ? "desc" : "asc"); }
    setQuery(params, { replace: true });
  };
  if (nodeId && node.error && !node.data) return <Problem error={node.error} retry={() => void node.refetch()} notFound />;
  if (nodeId && !node.data) return <Page width="wide"><LoadingRows /></Page>;
  const title = nodeId ? node.data!.node.name : currentDrive?.name ?? "Drive unavailable";

  return <Page width="wide" padding="lg" className="td-page"><Stack gap="lg">
    {currentDrive?.state === "unavailable" ? <Alert tone="warning" icon={<CloudOff />} title="This mount is not fully reachable">The last available index is shown. New changes may fail; usage totals are not treated as zero.</Alert> : null}
    <div className="flex flex-wrap items-center justify-between gap-3 pb-3"><div className="flex items-center gap-2"><Text as="h1" type="heading-5">{title}</Text>{currentDrive?.read_only ? <Badge tone="neutral" size="sm">Read only</Badge> : null}</div><div className="flex items-center gap-2"><UploadControls drive={currentDrive} iconOnly /><IconButton label="New folder" variant="outline" size="md" disabled={!currentDrive || currentDrive.read_only || currentDrive.role === "view"} onClick={() => setDialog({ kind: "new-folder" })}><FolderPlus className="size-3.5" strokeWidth={1.5} /></IconButton><IconButton label="Refresh this folder" size="md" onClick={() => void listing.refetch().catch(problem)}><RefreshCw /></IconButton><IconButton label="Search this folder" size="md" onClick={() => void navigate(`/search?subtree=${nodeId ?? ""}&drive=${actualDriveId}`)}><Search /></IconButton>{currentDrive ? <DriveAdminMenu drive={currentDrive} /> : null}<ViewMode value={view} onChange={(mode) => update("view", mode)} /></div></div>
    <SelectionBar nodes={listing.items} selected={selection.selected} onClear={selection.clear} />
    {listing.error && !listing.data ? <Alert tone="danger" action={{ label: "Try again", onClick: () => void listing.refetch() }}>{listing.error instanceof Error ? listing.error.message : "This folder could not be read."}</Alert> : listing.isPending ? <LoadingRows /> : listing.items.length ? <>
      <NodeBrowser nodes={listing.items} selected={selection.selected} onSelect={selection.select} onSelectAll={() => selection.all(listing.items.map((node) => node.id))} onOpen={open} onInspect={inspect} onPreview={(item) => setDialog({ kind: "preview", node: item })} view={view} sort={sort} direction={direction} onSort={changeSort} />
      {listing.next ? <Button variant="secondary" className="self-center" loading={listing.isFetchingNextPage} onClick={() => void listing.loadMore()}>Load more</Button> : null}
    </> : <EmptyState size="md" icon={<Folder />} title="A fresh folder" description={currentDrive?.read_only ? "There are no files in this part of the mount." : "Add a folder or upload files. You can also drop a whole folder here."} action={!currentDrive?.read_only ? <Button variant="secondary" onClick={() => setDialog({ kind: "new-folder" })}><FolderPlus />New folder</Button> : undefined} />}
    {listing.isFetching && listing.data ? <Text type="caption" role="status">Refreshing from the server…</Text> : null}
  </Stack></Page>;
}

function validSort(value: string | null): SortKey { return value === "size" || value === "kind" || value === "updated" ? value : "name"; }
