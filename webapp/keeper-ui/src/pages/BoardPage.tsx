import { messageOf, newId, useToasts } from "@twodb/app-kit";
import { Alert, Badge, Breadcrumb, Button, Card, CardContent, Field, FormDialog, Input, KeeperLinkRow, Page, PageHeader, Select, Stack, Text, VirtualList } from "@twodb/blocks";
import { Archive, ArrowDownAZ, ArrowUpDown, ListFilter, Lock, Plus, Search, UsersRound } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { useKeeper } from "../context.tsx";
import { activeSections, byPlace, displayTitle, filterPins, pinTags, type PinFilter } from "../domain.ts";
import { useBoard, useRefresh } from "../hooks.ts";
import type { BoardId, PinId, SectionId } from "../types.ts";
import { ProblemPage } from "../parts/Status.tsx";

export function BoardPage({ onAdd }: { onAdd: (board: string) => void }) {
  const id = useParams().boardId as BoardId | undefined;
  const board = useBoard(id);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [dragging, setDragging] = useState<PinId | null>(null);
  const [busy, setBusy] = useState<PinId | null>(null);
  const [actionError, setActionError] = useState("");
  const [sectionDialog, setSectionDialog] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const { data } = useKeeper();
  const refresh = useRefresh();
  const { toast } = useToasts();
  const filter: PinFilter = { text: params.get("q") ?? "", section: params.get("section") ?? "all", tag: params.get("tag") ?? "", kind: (["link", "note"].includes(params.get("kind") ?? "") ? params.get("kind") : "all") as PinFilter["kind"], archived: params.get("archived") === "1" };
  const setFilter = (next: Partial<PinFilter>) => {
    const value = { ...filter, ...next };
    const query = new URLSearchParams();
    if (value.text) query.set("q", value.text);
    if (value.section !== "all") query.set("section", value.section);
    if (value.tag) query.set("tag", value.tag);
    if (value.kind !== "all") query.set("kind", value.kind);
    if (value.archived) query.set("archived", "1");
    setParams(query, { replace: true });
  };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "/" && !(event.target as HTMLElement)?.matches("input,textarea,select,[contenteditable=true]")) { event.preventDefault(); search.current?.focus(); }
    };
    window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key);
  }, []);
  const pins = useMemo(() => board.data ? filterPins(board.data, filter) : [], [board.data, filter.text, filter.section, filter.tag, filter.kind, filter.archived]);
  const filtered = !!(filter.text || filter.tag || filter.section !== "all" || filter.kind !== "all");
  if (board.error && !board.data) return <ProblemPage error={board.error} retry={() => void board.refetch()} />;
  if (!id) return null;
  const current = board.data;
  const order = async (pinId: PinId, direction: -1 | 1) => {
    if (!current) return;
    const ordered = current.items.filter((p) => !p.archived).sort(byPlace);
    const index = ordered.findIndex((p) => p.id === pinId);
    const neighbor = ordered[index + direction];
    if (!neighbor) return;
    setBusy(pinId); setActionError("");
    // Keeper has one ordered list. Crossing a section boundary carries the pin
    // into that neighbouring section rather than producing a same-place no-op.
    const targetSection = neighbor.section_id;
    const intent = direction < 0 ? { before: neighbor.id } : { after: neighbor.id };
    try { await data.orderPin(id, pinId, targetSection, intent); await refresh(); }
    catch (cause) { setActionError(messageOf(cause)); toast(messageOf(cause), { tone: "error" }); }
    finally { setBusy(null); }
  };
  const drop = async (targetPin: PinId) => {
    if (!dragging || dragging === targetPin || !current) return;
    const moving = dragging;
    const target = current.items.find((p) => p.id === targetPin);
    if (!target) return;
    setDragging(null); setBusy(moving); setActionError("");
    try { await data.orderPin(id, moving, target.section_id, { before: targetPin }); await refresh(); }
    catch (cause) { setActionError(messageOf(cause)); toast(messageOf(cause), { tone: "error" }); }
    finally { setBusy(null); }
  };
  return (
    <Page width="wide" padding="lg" className="mx-auto">
      {current ? <>
        <Breadcrumb items={[{ label: "Boards", href: "/keeper/boards", onOpen: () => navigate("/boards") }, { label: current.board.name }]} />
        <PageHeader className="mt-3" title={<Stack direction="row" align="center" gap="sm"><span aria-hidden>{current.board.icon || "🔖"}</span>{current.board.name}</Stack>} description={`${current.pins} active pins · ordered list · ${current.board.kind === "shared" ? "shared with explicit members" : "private"}`} actions={<><Button variant="outline" onClick={() => navigate(`/boards/${id}/members`)}><UsersRound /> Members <Badge size="sm">{current.members.length}</Badge></Button><Button disabled={current.board.archived} onClick={() => onAdd(id)}><Plus /> Add pin</Button></>} />
        <Stack gap="md">
          {current.board.archived ? <Alert tone="warning" icon title="This board is archived">Content is read-only here until restored. Restore it from the board settings below or the Deleted view.</Alert> : null}
          {actionError ? <Alert tone="danger" title="The order was not changed">{actionError}</Alert> : null}
          <Card><CardContent className="grid gap-3 p-3 lg:grid-cols-[minmax(200px,1fr)_repeat(3,minmax(130px,auto))]">
            <Input ref={search} aria-label="Search this board" value={filter.text} onChange={(e) => setFilter({ text: e.target.value })} placeholder="Search titles, links, notes, tags…" startIcon={<Search />} />
            <Select aria-label="Filter by section" value={filter.section} onValueChange={(section) => setFilter({ section })} options={[{ value: "all", label: "All sections" }, { value: "unsectioned", label: "Top level only" }, ...activeSections(current).map((section) => ({ value: section.id as string, label: section.name }))]} />
            <Select aria-label="Filter by tag" value={filter.tag} onValueChange={(tag) => setFilter({ tag })} options={[{ value: "", label: "All tags" }, ...current.tags.map((tag) => ({ value: tag.id as string, label: tag.name }))]} />
            <Select aria-label="Filter by pin kind" value={filter.kind} onValueChange={(kind) => setFilter({ kind: kind as PinFilter["kind"] })} options={[{ value: "all", label: "Links & notes" }, { value: "link", label: "Links only" }, { value: "note", label: "Notes only" }]} />
          </CardContent></Card>
          <Stack direction="row" align="center" justify="between" gap="sm" wrap>
            <Stack direction="row" align="center" gap="sm"><Badge size="sm" icon={current.board.kind === "shared" ? <UsersRound /> : <Lock />}>{current.board.kind}</Badge><Text variant="caption">{pins.length} shown{filtered ? " · filtered" : ""}</Text></Stack>
            <Stack direction="row" gap="xs" wrap>{filtered ? <Button size="sm" variant="link" onClick={() => setParams({})}><ListFilter /> Clear filters</Button> : null}<Button size="sm" variant={filter.archived ? "selectedHighlight" : "outline"} onClick={() => setFilter({ archived: !filter.archived })}><Archive /> {filter.archived ? "View active" : "Archived pins"}</Button><Button size="sm" variant="outline" disabled={current.board.archived} onClick={() => setSectionDialog(true)}><Plus /> Section</Button></Stack>
          </Stack>
          {board.isPending ? <Text role="status" variant="muted">Loading ordered pins…</Text> : pins.length ? (
            <Card><CardContent className="p-1">
              {pins.length > 100 ? <div className="flex h-[min(720px,70dvh)] min-h-80 flex-col"><VirtualList label="Ordered board pins" count={pins.length} rowHeight={112} keyOf={(index) => pins[index]!.id} current={busy ? pins.findIndex((p) => p.id === busy) : undefined}>{(index) => <PinRow key={pins[index]!.id} pin={pins[index]!} index={index} pins={pins} boardId={id} current={current} busy={busy} dragging={dragging} setDragging={setDragging} onOrder={order} onDrop={drop} onOpen={() => navigate(`/boards/${id}/pins/${pins[index]!.id}`)} />}</VirtualList></div> : <ul aria-label="Ordered board pins" className="divide-y divide-outline">{pins.map((pin, index) => <PinRow key={pin.id} pin={pin} index={index} pins={pins} boardId={id} current={current} busy={busy} dragging={dragging} setDragging={setDragging} onOrder={order} onDrop={drop} onOpen={() => navigate(`/boards/${id}/pins/${pin.id}`)} />)}</ul>}
            </CardContent></Card>
          ) : <Card><CardContent><div className="py-10 text-center"><ArrowDownAZ className="mx-auto mb-3 size-8 text-ink-muted" /><Text as="h2" variant="heading">{filtered ? "No pins match this view" : filter.archived ? "No archived pins" : "Begin this ordered list"}</Text><Text variant="caption" className="mx-auto mt-2 max-w-sm">{filtered ? "Clear a filter or try another title, URL, note, or tag." : "Add a link or note. Pins stay in a simple list; use sections and ordering to give them context."}</Text>{!filtered && !filter.archived ? <Button className="mt-4" onClick={() => onAdd(id)}><Plus /> Add the first pin</Button> : null}</div></CardContent></Card>}
          <div className="flex flex-wrap items-center justify-between gap-3"><Text variant="tiny" className="inline-flex items-center gap-1.5"><ArrowUpDown className="size-3.5" />Drag rows, or use the arrow buttons for the same checked reorder operation.</Text><Button variant="link" size="sm" onClick={async () => { setActionError(""); try { await data.saveBoard(id, { archived: !current.board.archived }); await refresh(); toast(current.board.archived ? "Board restored." : "Board archived. Find it under Archived boards or Deleted."); } catch (cause) { setActionError(messageOf(cause)); } }}>{current.board.archived ? "Restore board" : "Archive board"}</Button></div>
        </Stack>
      </> : <Text role="status" variant="muted">Loading board…</Text>}
      {sectionDialog ? <SectionDialog board={id} onClose={() => setSectionDialog(false)} /> : null}
    </Page>
  );
}

function PinRow({ pin, index, pins, boardId, current, busy, dragging, setDragging, onOrder, onDrop, onOpen }: { pin: import("../types.ts").PinRow; index: number; pins: import("../types.ts").PinRow[]; boardId: BoardId; current: NonNullable<ReturnType<typeof useBoard>["data"]>; busy: PinId | null; dragging: PinId | null; setDragging: (id: PinId | null) => void; onOrder: (id: PinId, direction: -1 | 1) => void; onDrop: (id: PinId) => void; onOpen: () => void }) {
  const section = current.sections.find((s) => s.id === pin.section_id);
  return <KeeperLinkRow title={displayTitle(pin)} kind={pin.kind} url={pin.url || undefined} note={pin.note} tags={pinTags(pin, current).map((tag) => ({ id: tag.id, label: tag.name }))} badges={<>{section ? <Badge size="sm">{section.name}</Badge> : null}{pin.archived ? <Badge size="sm" tone="warning">Archived</Badge> : null}</>} selected={dragging === pin.id} busy={busy === pin.id} position={index} count={pins.length} onOpen={onOpen} onExternal={pin.url ? () => window.open(pin.url, "_blank", "noopener,noreferrer") : undefined} onMove={!pin.archived && !current.board.archived ? (direction) => void onOrder(pin.id, direction) : undefined} draggable={!pin.archived && !current.board.archived} onDragStart={(event) => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/keeper-pin", `${boardId}:${pin.id}`); setDragging(pin.id); }} onDragOver={(event) => { if (dragging) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; } }} onDrop={(event) => { event.preventDefault(); onDrop(pin.id); }} />;
}

function SectionDialog({ board, onClose }: { board: BoardId; onClose: () => void }) {
  const { data } = useKeeper(); const refresh = useRefresh(); const { toast } = useToasts();
  const [name, setName] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const save = async () => { if (!name.trim()) { setError("Section name is required."); return; } setBusy(true); setError(""); try { await data.createSection(board, newId<"BoardSectionRow">() as SectionId, name.trim()); await refresh(); toast("Section added."); onClose(); } catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); } };
  return <FormDialog open onOpenChange={(open) => !open && onClose()} title="Add a section" description="Sections add context without changing the board’s one-list layout." submitLabel="Add section" busy={busy} error={error} onSubmit={() => void save()}><Field label="Section name"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field></FormDialog>;
}
