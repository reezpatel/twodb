import { messageOf, newId, useToasts } from "@twodb/app-kit";
import { keeperPreviewAttachment, keeperPreviewKind } from "@twodb/blocks";
import { Alert, Badge, Breadcrumb, Button, Drawer, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, FormDialog, IconButton, Input, KeeperLinkMetadata, KeeperMediaPreview, KeeperPinAttachments, KVField, Page, PageHeader, Select, Stack, Text, Textarea } from "@twodb/blocks";
import { ArrowLeft, Copy, ExternalLink, MoreHorizontal, Move, Pencil, Save } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useKeeper } from "../context.tsx";
import { checkedNote, checkedTags, checkedTitle, checkedUrl, byPlace, displayTitle, fetchLabel, fullTime, healthLabel } from "../domain.ts";
import { useBoard, useRefresh, useStart } from "../hooks.ts";
import type { BoardId, PinId, PinPatch, SectionId } from "../types.ts";
import { TagsField } from "../parts/TagsField.tsx";
import { ProblemPage } from "../parts/Status.tsx";
import { usePendingPinAttachments } from "../parts/pending-pin-attachments.ts";
import { usePinAttachmentPreview } from "../parts/usePinAttachmentPreview.ts";

export function PinPage({ boardId: boardParam, pinId: pinParam, presentation = "page", onClose }: { boardId?: BoardId; pinId?: PinId; presentation?: "page" | "drawer"; onClose?: () => void }) {
  const boardId = boardParam ?? useParams().boardId as BoardId | undefined;
  const pinId = pinParam ?? useParams().pinId as PinId | undefined;
  const board = useBoard(boardId);
  const start = useStart();
  const { data, demo } = useKeeper();
  const refresh = useRefresh();
  const navigate = useNavigate();
  const { toast } = useToasts();
  const pin = board.data?.items.find((item) => item.id === pinId && !item.archived);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [section, setSection] = useState<string | null>(null);
  const [tags, setTags] = useState<string[] | null>(null);
  const [destination, setDestination] = useState("");
  const [destinationSection, setDestinationSection] = useState("");
  const [moving, setMoving] = useState(false);
  const [moveMode, setMoveMode] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pendingAttachments = usePendingPinAttachments(boardId ?? "", pinId ?? "");
  // Hooks must run in the same order while the board query is loading or failing.
  const previewAttachment = keeperPreviewAttachment((board.data?.attachments ?? []).filter((row) => row.pin_id === pinId).sort((a, b) => byPlace(a, b) || a.id.localeCompare(b.id)));
  const previewUrl = usePinAttachmentPreview(previewAttachment);
  const previewKind = previewAttachment ? keeperPreviewKind(previewAttachment) : undefined;
  if (board.error && !board.data) return <ProblemPage error={board.error} retry={() => void board.refetch()} />;
  if (board.data && !pin) return <ProblemPage error={new Error("This pin is missing or no longer visible.")} retry={() => void board.refetch()} />;
  if (!board.data || !pin || !boardId) return <Page width="narrow"><Text role="status" variant="muted">Loading pin details…</Text></Page>;
  const current = board.data;
  const ownTags = current.pin_tags.filter((link) => link.pin_id === pin.id).map((link) => current.tags.find((tag) => tag.id === link.tag_id)?.name).filter((name): name is string => !!name);
  const values = { title: title ?? pin.title, url: url ?? pin.url, note: note ?? pin.note, section: section ?? pin.section_id ?? "", tags: tags ?? ownTags };
  const save = async () => {
    setError("");
    const patch: PinPatch = {};
    try {
      if (values.title !== pin.title) patch.title = checkedTitle(values.title);
      if (values.note !== pin.note) patch.note = checkedNote(values.note);
      if (values.url !== pin.url && pin.kind === "link") patch.url = checkedUrl(values.url);
      if (values.section !== (pin.section_id ?? "")) patch.section_id = (values.section || null) as SectionId | null;
      if (values.tags.join("\n") !== ownTags.join("\n")) patch.tags = checkedTags(values.tags);
      if (!Object.keys(patch).length) { setEditing(false); return; }
    } catch (cause) { setError(messageOf(cause)); return; }
    setBusy(true);
    try { await data.savePin(boardId, pin.id, patch); await refresh(); toast(demo ? "Changes saved in the labelled demo." : "Pin changes saved. Metadata state is independent."); setEditing(false); setTitle(null); setUrl(null); setNote(null); setSection(null); setTags(null); }
    catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  };
  const move = async () => {
    if (!destination) { setError("Choose a destination board."); return; }
    setBusy(true); setError("");
    try {
      const created = await data.movePin(boardId, pin.id, destination as BoardId, newId<"PinRow">() as PinId, (destinationSection || null) as SectionId | null, moveMode);
      await refresh(); toast(moveMode ? "Pin moved to the destination board." : "A fresh pin was copied. The original remains active."); setMoving(false); navigate(`/boards/${destination}/pins/${created.id}`);
    } catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  };
  const retryAttachment = async ({ id, file }: { id: string; file: File }) => {
    await data.addPinAttachment(boardId, pin.id, newId<"PinAttachmentRow">() as import("../types.ts").PinAttachmentRow["id"], file, file.name, file.type || "application/octet-stream");
    pendingAttachments.clear(id);
    await refresh();
    toast("Attachment uploaded.");
  };
  const beginMove = () => { setDestination(""); setDestinationSection(""); setMoving(true); };
  const editForm = <>
    {pin.kind === "link" ? <Field label="URL"><Input type="url" value={values.url} onChange={(e) => setUrl(e.target.value)} /></Field> : <Badge size="sm">Note pin</Badge>}
    <Field label="Your title"><Input value={values.title} onChange={(e) => setTitle(e.target.value)} /></Field>
    <Field label="Note"><Textarea rows={presentation === "drawer" ? 4 : 7} value={values.note} onChange={(e) => setNote(e.target.value)} /></Field>
    <Field label="Section"><Select value={values.section} onValueChange={setSection} options={[{ value: "", label: "Top level" }, ...current.sections.filter((s) => !s.archived).map((s) => ({ value: s.id as string, label: s.name }))]} /></Field>
    <TagsField value={values.tags} onChange={setTags} suggestions={current.tags.map((tag) => tag.name)} />
    <Stack direction="row" gap="sm" justify="end"><Button variant="ghost" disabled={busy} onClick={() => { setEditing(false); setTitle(null); setUrl(null); setNote(null); setSection(null); setTags(null); setError(""); }}>Cancel</Button><Button loading={busy} onClick={() => void save()}><Save /> Save changes</Button></Stack>
  </>;
  const attachments = <>
    {pendingAttachments.files.length ? <Alert tone="danger" icon title="Some files need another upload">The pin and every completed attachment were saved. Retry only the failed files below; original files remain available for this browser session.</Alert> : null}
    <KeeperPinAttachments disabled={current.board.archived} pending={pendingAttachments.files} onRetry={retryAttachment} attachments={current.attachments.filter((row) => row.pin_id === pin.id)} onAdd={async (file, progress) => { await data.addPinAttachment(boardId, pin.id, newId<"PinAttachmentRow">(), file, file.name, file.type || "application/octet-stream", progress); await refresh(); toast(demo ? "Attachment added in the labelled demo." : "Attachment uploaded."); }} onOpen={async (attachment) => { await data.openPinAttachment(attachment); }} onRemove={async (attachment) => { await data.removePinAttachment(boardId, pin.id, attachment.id); await refresh(); toast("Attachment removed."); }} />
  </>;
  const linkMetadata = pin.kind === "link" ? <KeeperLinkMetadata resolvedTitle={pin.resolved_title} description={pin.resolved_description} siteName={pin.site_name} finalUrl={pin.final_url} state={pin.fetch_state} stateLabel={fetchLabel(pin.fetch_state)} fetchedAt={fullTime(pin.fetched_at)} healthLabel={healthLabel(pin.health_state)} healthTone={pin.health_state === "ok" ? "success" : pin.health_state === "dead" ? "danger" : "neutral"} /> : null;
  const moveDialog = moving ? <FormDialog open onOpenChange={(open) => !open && !busy && setMoving(false)} title="Move or copy pin" description="Cross-board move creates a fresh destination pin and removes the source from board lists. Copy leaves the original in place." submitLabel={moveMode ? "Move pin" : "Copy pin"} busy={busy} error={error} onSubmit={() => void move()}>
    <Field label="Destination board"><Select value={destination} onValueChange={(value) => { setDestination(value); setDestinationSection(""); }} options={(start.data?.boards ?? []).filter((b) => !b.board.archived && b.board.id !== boardId).map((b) => ({ value: b.board.id as string, label: b.board.name, description: b.board.kind }))} placeholder="Choose a board" /></Field>
    <Field label="Destination section"><Select value={destinationSection} onValueChange={setDestinationSection} options={[{ value: "", label: "Top level" }, ...(start.data?.boards.find((b) => b.board.id === destination)?.sections ?? []).filter((s) => !s.archived).map((s) => ({ value: s.id as string, label: s.name }))]} /></Field>
    <div role="group" aria-label="Move or copy" className="grid grid-cols-2 gap-2"><Button type="button" variant={moveMode ? "selected" : "outline"} onClick={() => setMoveMode(true)}><Move /> Move</Button><Button type="button" variant={!moveMode ? "selected" : "outline"} onClick={() => setMoveMode(false)}><Copy /> Copy</Button></div>
  </FormDialog> : null;

  const actions = <DropdownMenu><DropdownMenuTrigger asChild><IconButton label="Pin actions"><MoreHorizontal /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end" layer="top">
    <DropdownMenuItem disabled={current.board.archived} onSelect={() => setEditing(!editing)}><Pencil /> {editing ? "Preview pin" : "Edit pin"}</DropdownMenuItem>
    {pin.url ? <DropdownMenuItem onSelect={() => window.open(pin.url, "_blank", "noopener,noreferrer")}><ExternalLink /> Open original link</DropdownMenuItem> : null}
    <DropdownMenuItem disabled={busy || current.board.archived} onSelect={beginMove}><Move /> Move or copy</DropdownMenuItem>
  </DropdownMenuContent></DropdownMenu>;
  const content = <Stack data-slot="keeper-pin-detail-content" gap="lg">
    {previewAttachment && previewKind ? <KeeperMediaPreview src={previewUrl} name={previewAttachment.name} kind={previewKind} /> : null}
    {editing ? <Stack gap="md">{editForm}</Stack> : <>
      <div className="grid gap-3 border-y border-outline py-4">
        <KVField name="Type" value={pin.kind === "note" ? "Note pin" : "Link pin"} />
        <KVField name="Board" value={current.board.name} />
        <KVField name="Section" value={current.sections.find((s) => s.id === pin.section_id)?.name ?? "Top level"} />
        {pin.url ? <KVField name="Link" value={pin.site_name || pin.url} href={pin.url} /> : null}
        <KVField name="Tags" value={ownTags.length ? <Stack direction="row" gap="xs" wrap justify="end">{ownTags.map((tag) => <Badge key={tag} size="sm">{tag}</Badge>)}</Stack> : "None"} />
      </div>
      {linkMetadata}
      <Stack gap="sm"><Text as="h3" type="body-bold">Note</Text><Text type="body" className="whitespace-pre-wrap leading-6">{pin.note || "No note"}</Text></Stack>
    </>}
    {attachments}
  </Stack>;

  if (presentation === "drawer") {
    return <div data-slot="keeper-pin-detail-drawer"><Drawer open onOpenChange={(open) => !open && onClose?.()} side="right" title={displayTitle(pin)} description={`${current.board.name} · saved ${fullTime(pin.created_at)}`} actions={actions} footer={<Text type="micro">Added {fullTime(pin.created_at)} · {current.board.kind} board</Text>} className="w-[min(28rem,94vw)]">
      {content}
      {moveDialog}
    </Drawer></div>;
  }

  return <Page width="narrow" padding="lg" className="mx-auto">
    <Breadcrumb items={[{ label: "Boards", href: "/keeper/boards", onOpen: () => navigate("/boards") }, { label: current.board.name, href: `/keeper/boards/${boardId}`, onOpen: () => navigate(`/boards/${boardId}`) }, { label: displayTitle(pin) }]} />
    <PageHeader className="mt-3" title={displayTitle(pin)} description={`${current.board.name} · saved ${fullTime(pin.created_at)}`} actions={<><IconButton label="Back to board" variant="outline" onClick={() => navigate(`/boards/${boardId}`)}><ArrowLeft /></IconButton>{actions}</>} />
    <div data-slot="keeper-pin-detail-layout" className="mt-5">
      {error ? <Alert tone="danger" className="mb-4" title="The requested change was not saved">{error}</Alert> : null}
      {content}
      <div className="mt-6 border-t border-outline pt-4"><Text type="micro">Added {fullTime(pin.created_at)} · {current.board.kind} board</Text></div>
    </div>
    {moveDialog}
  </Page>;
}
