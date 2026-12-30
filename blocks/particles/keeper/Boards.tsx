import { ArrowLeft, Ellipsis, ExternalLink, MoreHorizontal, Move, Pencil, Plus, Save, UsersRound } from "lucide-react";
import { Badge, Button, Chip, Drawer, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, IconButton, Input, KeeperLinkMetadata, KeeperMediaPreview, KeeperPinAttachments, KVField, keeperPreviewAttachment, keeperPreviewKind, PageHeader, Select, Stack, Text, Textarea } from "../../src";
import { useState } from "react";
import type { ScreenProps } from "./types";
import { Empty, LinkList, Loading, LibraryError, StateNotice } from "./show";

export function BoardPage({ fixture, state, query, openDialog, go }: ScreenProps) {
  const board = fixture.boards.find((item) => item.id === "board-product");
  if (state === "loading") return <Loading label="Loading Product discovery" />;
  if (state === "error") return <LibraryError />;
  if (!board || state === "not-found") return <Empty title="This board is unavailable" text="You may no longer be a member, or the address may be wrong." action={<Button onClick={() => go("/keeper/boards")}><ArrowLeft /> All boards</Button>} />;
  const section = query.get("section") ?? "all";
  const pins = (state === "empty" ? [] : fixture.pins.filter((pin) => pin.board === board.id && (section === "all" || pin.section === section))).sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  return <>
    <PageHeader title={<Stack direction="row" align="center" gap="sm"><span aria-hidden>{board.icon}</span>{board.name}</Stack>} actions={<DropdownMenu><DropdownMenuTrigger asChild><IconButton variant="outline" size="lg" label="Board menu"><MoreHorizontal /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => openDialog("edit-board")}><Pencil /> Edit</DropdownMenuItem><DropdownMenuItem onSelect={() => openDialog("members")}><UsersRound /> Members</DropdownMenuItem></DropdownMenuContent></DropdownMenu>} />
    <Stack gap="lg">
      <StateNotice state={state} />
      <div role="group" aria-label="Pin sections" className="flex flex-wrap items-center gap-1.5"><Chip shape="square" selected={section === "all"} onClick={() => go("/keeper/boards/board-product")}>All</Chip>{board.sections.filter((item) => !item.archived).map((item) => <Chip key={item.id} shape="square" selected={section === item.id} onClick={() => go(`/keeper/boards/board-product?section=${item.id}`)}>{item.name}</Chip>)}<Chip shape="square" aria-label="Add section" title="Add section" onClick={() => openDialog("section")}><Plus /></Chip></div>
      {pins.length ? <LinkList pins={pins} onOpen={(id) => go(`/keeper/boards/board-product/pins/${id}`)} /> : <Empty title="Begin this collection" text="Add a link or a note. New pins appear first in their section." />}
    </Stack>
  </>;
}

export function PinPage({ fixture, state, openDialog, go, update, toast, pinId = "pin-research", presentation = "page", onClose }: ScreenProps & { pinId?: string; presentation?: "page" | "drawer"; onClose?: () => void }) {
  const pin = fixture.pins.find((item) => item.id === pinId) ?? fixture.pins[0]!;
  const [title, setTitle] = useState(pin.title);
  const [note, setNote] = useState(pin.note);
  const [url, setUrl] = useState(pin.url);
  const [section, setSection] = useState(pin.section ?? "");
  const [editing, setEditing] = useState(state === "edit");
  const board = fixture.boards[0]!;
  if (state === "loading") return <Loading label="Loading pin details" />;
  if (state === "error") return <LibraryError />;
  if (state === "not-found") return <Empty title="This pin is unavailable" text="Return to the board to choose another pin." action={<Button onClick={() => go("/keeper/boards/board-product")}><ArrowLeft /> Back to board</Button>} />;
  const save = () => { update((current) => ({ ...current, pins: current.pins.map((item) => item.id === pin.id ? { ...item, title, note, url, section: section || null } : item) })); setEditing(false); toast("Pin updated in this preview. Its position is unchanged."); };
  const attachments = <KeeperPinAttachments attachments={(pin.attachments ?? []).map((row) => ({ id: row.id, board_id: pin.board, pin_id: pin.id, file: row.id, name: row.name, kind: row.kind, size: row.size, added_by: pin.author, created_at: pin.createdAt, place: row.id }))} onAdd={async (file) => { update((current) => ({ ...current, pins: current.pins.map((item) => item.id === pin.id ? { ...item, attachments: [...(item.attachments ?? []), { id: `attachment-${Date.now()}`, name: file.name, kind: file.type || "application/octet-stream", size: file.size, pending: true }] } : item) })); toast("Attachment added to this pin in the preview only.", "info"); }} onOpen={async () => { toast("Mock file only — no download was requested.", "info"); }} onRemove={async (row) => { update((current) => ({ ...current, pins: current.pins.map((item) => item.id === pin.id ? { ...item, attachments: (item.attachments ?? []).filter((attachment) => attachment.id !== row.id) } : item) })); toast("Attachment removed from this pin in the preview.", "info"); }} />;
  const preview = keeperPreviewAttachment(pin.attachments ?? []);
  const previewKind = preview ? keeperPreviewKind(preview) : undefined;
  const previewUrl = preview?.url;
  const metadata = <KeeperLinkMetadata resolvedTitle="Design Systems 101" description="A practical introduction to design systems and the shared language they create." siteName="Nielsen Norman Group" finalUrl={pin.url} state={state === "metadata-error" ? "failed" : "ready"} stateLabel={state === "metadata-error" ? "Metadata could not be refreshed" : "Metadata ready"} fetchedAt="Today, 08:30" healthLabel="Link reachable" healthTone="success" />;
  const form = <><Field label="URL"><Input value={url} onChange={(event) => setUrl(event.target.value)} /></Field><Field label="Your title"><Input value={title} onChange={(event) => setTitle(event.target.value)} /></Field><Field label="Note"><Textarea rows={presentation === "drawer" ? 4 : 5} value={note} onChange={(event) => setNote(event.target.value)} /></Field><Field label="Section"><Select value={section} onValueChange={setSection} options={[{ value: "", label: "Unsectioned" }, ...board.sections.map((item) => ({ value: item.id, label: item.name }))]} /></Field><Stack direction="row" gap="sm"><Button onClick={save}><Save /> Save changes</Button><Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button></Stack></>;
  const actions = <DropdownMenu><DropdownMenuTrigger asChild><IconButton label="Pin actions"><Ellipsis /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end" layer="top"><DropdownMenuItem onSelect={() => setEditing(!editing)}><Pencil /> {editing ? "Preview pin" : "Edit pin"}</DropdownMenuItem>{pin.url ? <DropdownMenuItem onSelect={() => toast("External links are disabled in this particle.", "info")}><ExternalLink /> Open original link</DropdownMenuItem> : null}<DropdownMenuItem onSelect={() => openDialog("move-pin")}><Move /> Move or copy</DropdownMenuItem></DropdownMenuContent></DropdownMenu>;
  const content = <Stack data-slot="keeper-pin-detail-content" gap="lg">{preview && previewKind ? <KeeperMediaPreview src={previewUrl} name={preview.name} kind={previewKind} /> : null}{editing ? <Stack gap="md">{form}</Stack> : <><div className="grid gap-3 border-y border-outline py-4"><KVField name="Type" value={pin.kind === "note" ? "Note pin" : "Link pin"} /><KVField name="Board" value={board.name} /><KVField name="Section" value={board.sections.find((item) => item.id === pin.section)?.name ?? "Unsectioned"} />{pin.url ? <KVField name="Link" value={pin.site || pin.url} href={pin.url} /> : null}<KVField name="Tags" value={pin.tags.length ? <Stack direction="row" gap="xs" wrap justify="end">{pin.tags.map((tag) => <Badge key={tag} size="sm">{tag}</Badge>)}</Stack> : "None"} /></div>{metadata}<Stack gap="sm"><Text as="h3" type="body-bold">Note</Text><Text className="whitespace-pre-wrap leading-6">{pin.note || "No note"}</Text></Stack></>}{attachments}</Stack>;
  if (presentation === "drawer") return <div data-slot="keeper-pin-detail-drawer"><Drawer open onOpenChange={(next) => !next && onClose?.()} side="right" title={pin.title} description={`${board.name} · saved ${pin.created.toLowerCase()} by ${pin.author}`} actions={actions} footer={<Text type="micro">Added {pin.created} · {board.kind} board</Text>} className="w-[min(28rem,94vw)]">
    <StateNotice state={state} />{content}
  </Drawer></div>;
  return <>
    <PageHeader title={pin.title} description={`${board.name} · saved ${pin.created.toLowerCase()} by ${pin.author}`} actions={<><IconButton label="Back to board" variant="outline" onClick={() => go("/keeper/boards/board-product")}><ArrowLeft /></IconButton>{actions}</>} />
    <StateNotice state={state} />
    <div data-slot="keeper-pin-detail-layout">
      {content}
      <div className="mt-6 border-t border-outline pt-4"><Text type="micro">Added {pin.created} · {board.kind} board</Text></div>
    </div>
  </>;
}
