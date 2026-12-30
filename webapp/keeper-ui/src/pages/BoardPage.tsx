import { messageOf, newId, useToasts } from "@twodb/app-kit";
import { Alert, Breadcrumb, Button, Card, CardContent, Chip, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, FormDialog, Grid, IconButton, Input, KeeperPinCard, Page, PageHeader, Stack, Text } from "@twodb/blocks";
import { MoreHorizontal, Pencil, Plus, StickyNote, UsersRound } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { useKeeper } from "../context.tsx";
import { displayTitle, firstPinImage, fullTime, relativeTime } from "../domain.ts";
import { useBoard, useRefresh } from "../hooks.ts";
import type { BoardDetails, BoardId, SectionId } from "../types.ts";
import { ProblemPage } from "../parts/Status.tsx";
import { useAsset } from "../parts/useAsset.ts";
import { usePinAttachmentPreview } from "../parts/usePinAttachmentPreview.ts";

export function BoardPage({ onMembers, aside }: { onMembers: (board: string) => void; aside?: ReactNode }) {
  const id = useParams().boardId as BoardId | undefined;
  const board = useBoard(id);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [actionError, setActionError] = useState("");

  const [sectionDialog, setSectionDialog] = useState(false);
  const [editing, setEditing] = useState(false);
  const { data } = useKeeper();
  const refresh = useRefresh();
  const { toast } = useToasts();
  const section = params.get("section") ?? "all";
  const pins = useMemo(() => board.data ? board.data.items.filter((pin) => !pin.archived && (section === "all" || pin.section_id === section)).sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id)) : [], [board.data, section]);
  if (board.error && !board.data) return <ProblemPage error={board.error} retry={() => void board.refetch()} />;
  if (!id) return null;
  const current = board.data;
  return (
    <Page width="wide" padding="lg" className="mx-auto">
      {current ? <>
        <Breadcrumb items={[{ label: "Boards", href: "/keeper/boards", onOpen: () => navigate("/boards") }, { label: current.board.name }]} />
        <PageHeader className="mt-3" title={<Stack direction="row" align="center" gap="sm"><span aria-hidden>{current.board.icon || "🔖"}</span>{current.board.name}</Stack>} actions={<DropdownMenu><DropdownMenuTrigger asChild><IconButton variant="outline" size="lg" label="Board menu"><MoreHorizontal /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem disabled={current.board.archived} onSelect={() => setEditing(true)}><Pencil /> Edit</DropdownMenuItem><DropdownMenuItem onSelect={() => onMembers(id)}><UsersRound /> Members</DropdownMenuItem></DropdownMenuContent></DropdownMenu>} />
        <Stack gap="md">
          {current.board.archived ? <Alert tone="warning" icon title="This board is archived">Content is read-only here until restored. Restore it from the board settings below or the Deleted view.</Alert> : null}
          {actionError ? <Alert tone="danger" title="The board was not changed">{actionError}</Alert> : null}
          <div role="group" aria-label="Pin sections" className="flex flex-wrap items-center gap-1.5"><Chip shape="square" selected={section === "all"} onClick={() => setParams({}, { replace: true })}>All</Chip>{current.sections.filter((item) => !item.archived).map((item) => <Chip key={item.id} shape="square" selected={section === item.id} onClick={() => setParams({ section: item.id }, { replace: true })}>{item.name}</Chip>)}<Chip shape="square" aria-label="Add section" title="Add section" disabled={current.board.archived} onClick={() => setSectionDialog(true)}><Plus /></Chip></div>
          {board.isPending ? <Text role="status" variant="muted">Loading pins…</Text> : pins.length ? (
            <Grid data-slot="keeper-pin-grid" columns="cards" gap="md" as="ul" aria-label="Board pins">{pins.map((pin) => <PinCard key={pin.id} pin={pin} current={current} onOpen={() => navigate(`/boards/${id}/pins/${pin.id}`)} />)}</Grid>
          ) : <Card><CardContent><div className="py-10 text-center"><StickyNote className="mx-auto mb-3 size-8 text-ink-muted" /><Text as="h2" variant="heading">Begin this list</Text><Text variant="caption" className="mx-auto mt-2 max-w-sm">Add a link or note. New pins appear first; use sections to give them context.</Text></div></CardContent></Card>}
          <div className="flex justify-end"><Button variant="link" size="sm" onClick={async () => { setActionError(""); try { await data.saveBoard(id, { archived: !current.board.archived }); await refresh(); toast(current.board.archived ? "Board restored." : "Board archived. Find it under Archived boards or Deleted."); } catch (cause) { setActionError(messageOf(cause)); } }}>{current.board.archived ? "Restore board" : "Archive board"}</Button></div>
        </Stack>
      </> : <Text role="status" variant="muted">Loading board…</Text>}
      {sectionDialog ? <SectionDialog board={id} onClose={() => setSectionDialog(false)} /> : null}
      {editing && current ? <EditBoardDialog board={current} onClose={() => setEditing(false)} /> : null}
      {aside}
    </Page>
  );
}

function PinCard({ pin, current, onOpen }: { pin: import("../types.ts").PinRow; current: BoardDetails; onOpen: () => void }) {
  const preview = usePinAttachmentPreview(firstPinImage(current.attachments, pin.id));
  const favicon = useAsset(pin.kind === "link" ? { Pin: { board: current.board.id, id: pin.id } } : null, pin.has_favicon === true, "favicon");
  return <KeeperPinCard title={displayTitle(pin)} description={pin.note || pin.resolved_description || ""} addedAt={`Added ${relativeTime(pin.created_at)}`} addedAtTitle={fullTime(pin.created_at)} previewUrl={preview} previewAlt={firstPinImage(current.attachments, pin.id)?.name ?? ""} faviconUrl={favicon.url} note={pin.kind === "note"} onOpen={onOpen} />;
}

function SectionDialog({ board, onClose }: { board: BoardId; onClose: () => void }) {
  const { data } = useKeeper();
  const refresh = useRefresh();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false); const { toast } = useToasts();
  const [error, setError] = useState("");
  const save = async () => { if (!name.trim()) { setError("Section name is required."); return; } setBusy(true); setError(""); try { await data.createSection(board, newId<"BoardSectionRow">() as SectionId, name.trim()); await refresh(); toast("Section added."); onClose(); } catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); } };
  return <FormDialog open onOpenChange={(open) => !open && !busy && onClose()} title="Add a section" description="Sections provide context without changing creation-time pin order." submitLabel="Add section" busy={busy} error={error} onSubmit={() => void save()}><Field label="Section name"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field></FormDialog>;
}

function EditBoardDialog({ board, onClose }: { board: BoardDetails; onClose: () => void }) {
  const { data } = useKeeper();
  const refresh = useRefresh();
  const [name, setName] = useState(board.board.name);
  const [description, setDescription] = useState(board.board.description);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => { setBusy(true); setError(""); try { await data.saveBoard(board.board.id, { name, description }); await refresh(); onClose(); } catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); } };
  return <FormDialog open onOpenChange={(open) => !open && !busy && onClose()} title="Edit board" submitLabel="Save changes" busy={busy} error={error} onSubmit={() => void save()}><Stack gap="md"><Field label="Board name"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Description"><Input value={description} onChange={(e) => setDescription(e.target.value)} /></Field></Stack></FormDialog>;
}
