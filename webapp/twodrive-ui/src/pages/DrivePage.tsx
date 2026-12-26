import type { DriveId, NodeId, SortKey } from "../domain.ts";
import { Alert, Badge, Breadcrumb, Button, EmptyState, IconButton, Page, Stack, Text } from "@twodb/blocks";
import { CloudOff, Folder, FolderPlus, LayoutGrid, List, RefreshCw, Search } from "lucide-react";
import { useEffect } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { useDrive, useActionError } from "../context.tsx";
import { usePagedFolder } from "../hooks/paged.ts";
import { useNode } from "../hooks/nodes.ts";
import { useSelection } from "../hooks/view.ts";
import { NodeBrowser, SelectionBar } from "../parts/NodeBrowser.tsx";
import { UploadControls } from "../parts/UploadControls.tsx";
import { DriveAdminMenu } from "../parts/DriveAdminMenu.tsx";
import { LoadingRows, Problem } from "../parts/Status.tsx";
import type { NodeInfo } from "../api/twodrive.ts";

export function DrivePage({ root = false }: { root?: boolean }) {
  const params = useParams();
  const driveParam = root ? undefined : params.driveId as DriveId | undefined;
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
  const update = (key: string, value: string) => { const next = new URLSearchParams(query); next.set(key, value); setQuery(next, { replace: true }); if (key === "view") try { localStorage.setItem("twodrive-view", value); } catch { /* harmless preference */ } };
  const changeSort = (next: SortKey) => {
    const params = new URLSearchParams(query);
    if (next === sort) params.set("dir", direction === "asc" ? "desc" : "asc");
    else { params.set("sort", next); params.set("dir", next === "updated" || next === "size" ? "desc" : "asc"); }
    setQuery(params, { replace: true });
  };
  if (nodeId && node.error && !node.data) return <Problem error={node.error} retry={() => void node.refetch()} notFound />;
  if (nodeId && !node.data) return <Page width="wide"><LoadingRows /></Page>;
  const title = nodeId ? node.data!.node.name : currentDrive?.name ?? "My Files";
  const crumbs = nodeId ? [{ label: currentDrive?.name ?? "Drive", onOpen: () => void navigate(`/d/${actualDriveId}`), href: `/twodrive/d/${actualDriveId}` }, ...node.data!.path.map((part) => ({ label: part.name, onOpen: part.id ? () => void navigate(`/f/${part.id}`) : undefined, href: part.id ? `/twodrive/f/${part.id}` : undefined }))] : [];

  return <Page width="wide" padding="lg" className="td-page">
    <Stack gap="lg">
      <div className="td-page-heading">
        <div className="min-w-0">
          {crumbs.length ? <Breadcrumb items={crumbs} /> : <Text variant="label">Your workspace</Text>}
          <div className="mt-2 flex flex-wrap items-center gap-2"><h1 className="td-page-title">{title}</h1>{currentDrive?.kind === "mount" ? <Badge tone={currentDrive.read_only ? "warning" : "neutral"}>{currentDrive.read_only ? "Read-only mount" : "Host mount"}</Badge> : null}</div>
          <p className="td-page-description">{currentDrive?.kind === "personal" ? "Private to you until you share an item" : currentDrive?.kind === "shared" ? "Workspace files, organized together" : currentDrive?.kind === "mount" ? "Files on an approved server or NAS folder" : "Files and folders"}</p>
        </div>
        <div className="td-heading-actions"><UploadControls drive={currentDrive} />{nodeId ? <IconButton label="Search this folder" variant="outline" size="xl" onClick={() => void navigate(`/search?subtree=${nodeId}&drive=${actualDriveId}`)}><Search /></IconButton> : null}<IconButton label="New folder" variant="outline" size="xl" disabled={!currentDrive || currentDrive.read_only || currentDrive.role === "view"} onClick={() => setDialog({ kind: "new-folder" })}><FolderPlus /></IconButton>{currentDrive ? <DriveAdminMenu drive={currentDrive} /> : null}</div>
      </div>
      {currentDrive?.state === "unavailable" ? <Alert tone="warning" icon={<CloudOff />} title="This mount is not fully reachable">The last available index is shown. New changes may fail; usage totals are not treated as zero.</Alert> : null}
      {currentDrive?.read_only ? <Alert tone="neutral" title="Read-only access">You can browse, preview and download. Changes are disabled because this mount does not permit writes.</Alert> : null}
      <div className="td-toolbar">
        <div className="flex min-w-0 items-center gap-2"><Text variant="caption">{listing.items.length} loaded{listing.next ? " · more available" : ""}</Text></div>
        <div className="flex items-center gap-1"><IconButton label="Refresh this folder" size="lg" onClick={() => void listing.refetch().catch(problem)}><RefreshCw /></IconButton><IconButton label="List view" size="lg" active={view === "list"} aria-pressed={view === "list"} onClick={() => update("view", "list")}><List /></IconButton><IconButton label="Grid view" size="lg" active={view === "grid"} aria-pressed={view === "grid"} onClick={() => update("view", "grid")}><LayoutGrid /></IconButton></div>
      </div>
      <SelectionBar nodes={listing.items} selected={selection.selected} onClear={selection.clear} />
      {listing.error && !listing.data ? <Alert tone="danger" action={{ label: "Try again", onClick: () => void listing.refetch() }}>{listing.error instanceof Error ? listing.error.message : "This folder could not be read."}</Alert> : listing.isPending ? <LoadingRows /> : listing.items.length ? <>
        <NodeBrowser nodes={listing.items} selected={selection.selected} onSelect={selection.select} onSelectAll={() => selection.all(listing.items.map((item) => item.id))} onOpen={open} onPreview={(item) => setDialog({ kind: "preview", node: item })} view={view} sort={sort} direction={direction} onSort={changeSort} />
        {listing.next ? <Button variant="secondary" className="self-center" loading={listing.isFetchingNextPage} onClick={() => void listing.loadMore()}>Load more</Button> : null}
      </> : <EmptyState size="md" icon={<Folder />} title="A fresh folder" description={currentDrive?.read_only ? "There are no files in this part of the mount." : "Add a folder or upload files. You can also drop a whole folder here."} action={!currentDrive?.read_only ? <Button variant="secondary" onClick={() => setDialog({ kind: "new-folder" })}><FolderPlus />New folder</Button> : undefined} />}
      {listing.isFetching && listing.data ? <Text variant="caption" role="status">Refreshing from the server…</Text> : null}
    </Stack>
  </Page>;
}

function validSort(value: string | null): SortKey {
  return value === "size" || value === "kind" || value === "updated" ? value : "name";
}
