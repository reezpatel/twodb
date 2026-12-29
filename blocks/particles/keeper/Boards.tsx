import { Archive, ArrowDownUp, ArrowLeft, ExternalLink, FolderPlus, Plus, Save, UsersRound } from "lucide-react";
import { Alert, Badge, Button, Card, CardContent, Field, Grid, Input, KeeperLinkMetadata, PageHeader, Section, Select, Stack, Text, Textarea } from "../../src";
import { useState } from "react";
import type { ScreenProps } from "./types";
import { Empty, LinkList, Loading, LibraryError, StateNotice } from "./show";

export function BoardPage({ fixture, state, query, openDialog, go }: ScreenProps) {
  const board = fixture.boards.find((item) => item.id === "board-product");
  if (state === "loading") return <Loading label="Loading Product discovery" />;
  if (state === "error") return <LibraryError />;
  if (!board || state === "not-found") return <Empty title="This board is unavailable" text="You may no longer be a member, or the address may be wrong." action={<Button onClick={() => go("/keeper/boards")}><ArrowLeft /> All boards</Button>} />;
  const text = query.get("q") ?? "";
  const section = query.get("section") ?? "all";
  const archived = query.get("archived") === "1";
  const allPins = fixture.pins.filter((pin) => pin.board === board.id && !!pin.archived === archived).sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  const pins = (state === "empty" ? [] : allPins).filter((pin) => (section === "all" || pin.section === (section === "none" ? null : section)) && `${pin.title} ${pin.url} ${pin.note} ${pin.tags.join(" ")}`.toLowerCase().includes(text.toLowerCase()));
  return <>
    <PageHeader title={<Stack direction="row" align="center" gap="sm"><span aria-hidden>{board.icon}</span>{board.name}</Stack>} description={`${allPins.length} ${archived ? "archived" : "active"} pins · ${board.kind === "shared" ? "shared with explicit members" : "private"}`} actions={<><Button variant="outline" onClick={() => go("/keeper/boards/board-product/members")}><UsersRound /> Members <Badge size="sm">{board.members.length}</Badge></Button><Button onClick={() => openDialog("quick-add")}><Plus /> Add pin</Button></>} />
    <Stack gap="lg">
      <Text variant="muted">{board.description}</Text>
      {archived ? <Alert tone="info" icon title="Archived pins">Restore a pin from its details. Editing or section changes never change its creation-time position.</Alert> : null}
      <StateNotice state={state} />
      <Card><CardContent><div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_12rem_auto]"><Input aria-label="Search this board" value={text} onChange={(event) => go(`/keeper/boards/board-product${text ? `?q=${encodeURIComponent(event.target.value)}` : ""}`)} placeholder="Search titles, links, notes, tags…" /><Select aria-label="Section" value={section} onValueChange={(value) => go(`/keeper/boards/board-product?section=${value}`)} options={[{ value: "all", label: "All sections" }, { value: "none", label: "Unsectioned" }, ...board.sections.map((item) => ({ value: item.id, label: item.name }))]} /><Button variant="outline" onClick={() => openDialog("section")}><FolderPlus /> Section</Button></div></CardContent></Card>
      <div className="flex flex-wrap items-center justify-between gap-3"><Text variant="caption" className="inline-flex items-center gap-1.5"><ArrowDownUp className="size-3.5" />Newest pins first. Edits do not change their position.</Text><Button variant={archived ? "selectedHighlight" : "outline"} size="sm" onClick={() => go(`/keeper/boards/board-product${archived ? "" : "?archived=1"}`)}><Archive /> {archived ? "View active" : "Archived pins"}</Button></div>
      {pins.length ? <Section title={section === "all" ? "All pins" : section === "none" ? "Unsectioned" : board.sections.find((item) => item.id === section)?.name ?? "Section"} description={`${pins.length} pins · newest created first`}><LinkList pins={pins} onOpen={(id) => go(`/keeper/boards/board-product/pins/${id}`)} /></Section> : <Empty title={text || section !== "all" ? "No pins match this view" : archived ? "No archived pins" : "Begin this collection"} text="Add a link or a note. New pins appear first in their section." action={<Button onClick={() => openDialog("quick-add")}><Plus /> Add the first pin</Button>} />}
    </Stack>
  </>;
}

export function PinPage({ fixture, state, openDialog, go, update, toast }: ScreenProps) {
  const pin = fixture.pins.find((item) => item.id === "pin-research")!;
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
  return <>
    <PageHeader title={pin.title} description={`${board.name} · saved ${pin.created.toLowerCase()} by ${pin.author}`} actions={<><Button variant="outline" onClick={() => go("/keeper/boards/board-product")}><ArrowLeft /> Back to board</Button><Button onClick={() => setEditing(!editing)}>{editing ? "Preview" : "Edit pin"}</Button></>} />
    <StateNotice state={state} />
    <Grid columns="main-side" gap="lg">
      <Stack gap="lg">
        <Card><CardContent><Stack gap="md">
          {editing ? <><Field label="URL"><Input value={url} onChange={(event) => setUrl(event.target.value)} /></Field><Field label="Your title"><Input value={title} onChange={(event) => setTitle(event.target.value)} /></Field><Field label="Note"><Textarea rows={5} value={note} onChange={(event) => setNote(event.target.value)} /></Field><Field label="Section"><Select value={section} onValueChange={setSection} options={[{ value: "", label: "Unsectioned" }, ...board.sections.map((item) => ({ value: item.id, label: item.name }))]} /></Field><Stack direction="row" gap="sm"><Button onClick={save}><Save /> Save changes</Button><Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button></Stack></> : <><Text variant="muted">{pin.note}</Text><Text variant="label">Original URL</Text><Text variant="mono" wrap="anywhere">{pin.url}</Text><Stack direction="row" gap="xs" wrap><Button variant="outline" size="sm" onClick={() => toast("External links are disabled in this particle.", "info")}><ExternalLink /> Open original</Button><Button variant="outline" size="sm" onClick={() => openDialog("move-pin")}>Move or copy</Button></Stack></>}
        </Stack></CardContent></Card>
        <Card><CardContent><Stack gap="sm"><Text as="h3" variant="heading">Your context</Text><Text variant="caption">Section, tags, and private notes are separate from fetched page metadata.</Text><Stack direction="row" wrap gap="xs">{pin.tags.map((tag) => <Badge key={tag} shape="pill">{tag}</Badge>)}<Badge tone="neutral">{board.sections.find((item) => item.id === pin.section)?.name ?? "Unsectioned"}</Badge></Stack></Stack></CardContent></Card>
      </Stack>
      <Stack gap="lg">
        <KeeperLinkMetadata resolvedTitle="Design Systems 101" description="A practical introduction to design systems and the shared language they create." siteName="Nielsen Norman Group" finalUrl={pin.url} state={state === "metadata-error" ? "failed" : "ready"} stateLabel={state === "metadata-error" ? "Metadata could not be refreshed" : "Metadata ready"} fetchedAt="Today, 08:30" healthLabel="Link reachable" healthTone="success" onRefresh={() => toast("Mock only — no network request was made.", "info")} refreshError={state === "metadata-error" ? "The remote site did not respond. Your title and note are safe." : undefined} />
        <Card><CardContent><Button variant="outlineWarning" onClick={() => toast("Mock only — the pin was not archived.", "info")}><Archive /> Archive pin</Button><Text variant="caption" className="mt-2">Recovery keeps the original section when it is still available.</Text></CardContent></Card>
      </Stack>
    </Grid>
  </>;
}

