import { messageOf, newId, useToasts } from "@twodb/app-kit";
import { Alert, Badge, Breadcrumb, Button, Card, CardContent, Field, FormDialog, Grid, Input, KeeperLinkMetadata, Page, PageHeader, Select, Stack, Text, Textarea } from "@twodb/blocks";
import { Archive, ArrowLeft, Copy, ExternalLink, Move, Save } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useKeeper } from "../context.tsx";
import { checkedNote, checkedTags, checkedTitle, checkedUrl, displayTitle, fetchLabel, fullTime, healthLabel } from "../domain.ts";
import { useBoard, useRefresh, useStart } from "../hooks.ts";
import type { BoardId, PinId, PinPatch, SectionId } from "../types.ts";
import { TagsField } from "../parts/TagsField.tsx";
import { ProblemPage } from "../parts/Status.tsx";
import { useAsset } from "../parts/useAsset.ts";

export function PinPage() {
  const boardId = useParams().boardId as BoardId | undefined;
  const pinId = useParams().pinId as PinId | undefined;
  const board = useBoard(boardId);
  const start = useStart();
  const { data, demo } = useKeeper();
  const refresh = useRefresh();
  const navigate = useNavigate();
  const { toast } = useToasts();
  const pin = board.data?.items.find((item) => item.id === pinId);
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
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState("");
  const image = useAsset(boardId && pinId ? { Pin: { board: boardId, id: pinId } } : null, pin?.has_image === true);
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
  const archive = async () => {
    setBusy(true); setError("");
    try { await data.archivePin(boardId, pin.id, !pin.archived); await refresh(); toast(pin.archived ? "Pin restored." : "Pin archived. Recover it from Archived pins or Deleted."); if (pin.archived) navigate(`/boards/${boardId}`); }
    catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  };
  const move = async () => {
    if (!destination) { setError("Choose a destination board."); return; }
    setBusy(true); setError("");
    try {
      const created = await data.movePin(boardId, pin.id, destination as BoardId, newId<"PinRow">() as PinId, (destinationSection || null) as SectionId | null, moveMode);
      await refresh(); toast(moveMode ? "Pin moved; the source is archived." : "A fresh pin was copied. The original remains active."); setMoving(false); navigate(`/boards/${destination}/pins/${created.id}`);
    } catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  };
  const requestRefresh = async () => {
    setRefreshing(true); setRefreshError("");
    try { const state = await data.refresh({ Pin: { board: boardId, id: pin.id } }); toast(`Refresh accepted: ${state.state}. Completion arrives with later data.`); await refresh(); }
    catch (cause) { setRefreshError(messageOf(cause)); } finally { setRefreshing(false); }
  };
  return (
    <Page width="wide" padding="lg" className="mx-auto">
      <Breadcrumb items={[{ label: "Boards", href: "/keeper/boards", onOpen: () => navigate("/boards") }, { label: current.board.name, href: `/keeper/boards/${boardId}`, onOpen: () => navigate(`/boards/${boardId}`) }, { label: displayTitle(pin) }]} />
      <PageHeader className="mt-3" title={displayTitle(pin)} description={`${pin.kind === "note" ? "Note pin" : "Link pin"} · ${current.board.kind} board`} actions={<><Button variant="outline" onClick={() => navigate(`/boards/${boardId}`)}><ArrowLeft /> Back to board</Button>{!editing ? <Button disabled={current.board.archived} onClick={() => setEditing(true)}>Edit pin</Button> : null}</>} />
      {error ? <Alert tone="danger" className="mb-4" title="The requested change was not saved">{error}</Alert> : null}
      <Grid columns="split" gap="lg" align="start">
        <Stack gap="md">
          <Card><CardContent className="p-5">
            <Stack gap="md">
              {editing ? <>
                {pin.kind === "link" ? <Field label="URL"><Input type="url" value={values.url} onChange={(e) => setUrl(e.target.value)} /></Field> : <Badge size="sm">Note pin</Badge>}
                <Field label="Your title"><Input value={values.title} onChange={(e) => setTitle(e.target.value)} /></Field>
                <Field label="Note"><Textarea rows={7} value={values.note} onChange={(e) => setNote(e.target.value)} /></Field>
                <Field label="Section"><Select value={values.section} onValueChange={setSection} options={[{ value: "", label: "Top level" }, ...current.sections.filter((s) => !s.archived).map((s) => ({ value: s.id as string, label: s.name }))]} /></Field>
                <TagsField value={values.tags} onChange={setTags} suggestions={current.tags.map((tag) => tag.name)} />
                <Stack direction="row" gap="sm" justify="end"><Button variant="ghost" disabled={busy} onClick={() => { setEditing(false); setTitle(null); setUrl(null); setNote(null); setSection(null); setTags(null); setError(""); }}>Cancel</Button><Button loading={busy} onClick={() => void save()}><Save /> Save changes</Button></Stack>
              </> : <>
                <div><Text variant="label">Your title</Text><Text as="div" variant="title" wrap="anywhere" className="mt-1">{pin.title || "No title override"}</Text></div>
                {pin.url ? <div><Text variant="label">Original URL</Text><Text as="div" variant="mono" wrap="anywhere" className="mt-1 leading-5">{pin.url}</Text><Button variant="outline" size="sm" className="mt-2" onClick={() => window.open(pin.url, "_blank", "noopener,noreferrer")}><ExternalLink /> Open original link</Button></div> : null}
                <div><Text variant="label">Note</Text><Text as="div" className="mt-1 whitespace-pre-wrap leading-6">{pin.note || "No note"}</Text></div>
                <div><Text variant="label">Section</Text><Text className="mt-1">{current.sections.find((s) => s.id === pin.section_id)?.name ?? "Top level"}</Text></div>
                <div><Text variant="label">Tags</Text><Stack direction="row" gap="xs" wrap className="mt-2">{ownTags.length ? ownTags.map((tag) => <Badge key={tag} size="sm" shape="pill">{tag}</Badge>) : <Text variant="muted">No tags</Text>}</Stack></div>
              </>}
            </Stack>
          </CardContent></Card>
          <Card><CardContent className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy || current.board.archived || pin.archived} onClick={() => { setDestination(""); setDestinationSection(""); setMoving(true); }}><Move /> Move or copy</Button><Button variant={pin.archived ? "secondary" : "outlineWarning"} loading={busy} onClick={() => void archive()}><Archive /> {pin.archived ? "Restore pin" : "Archive pin"}</Button></CardContent></Card>
        </Stack>
        <Stack gap="md">
          {pin.kind === "link" ? <KeeperLinkMetadata resolvedTitle={pin.resolved_title} description={pin.resolved_description} siteName={pin.site_name} finalUrl={pin.final_url} state={pin.fetch_state} stateLabel={fetchLabel(pin.fetch_state)} fetchedAt={fullTime(pin.fetched_at)} healthLabel={healthLabel(pin.health_state)} healthTone={pin.health_state === "ok" ? "success" : pin.health_state === "dead" ? "danger" : "neutral"} imageUrl={image.url} imageAlt={pin.resolved_title ? `Preview for ${pin.resolved_title}` : "Link preview"} onRefresh={() => void requestRefresh()} refreshing={refreshing} refreshError={refreshError} /> : <Card><CardContent><Text variant="heading">A note, not a fetched link</Text><Text variant="caption" className="mt-2">Note pins have no server link metadata. They remain part of this board’s chronological list.</Text></CardContent></Card>}
          <Card><CardContent><Text variant="heading">Pin history</Text><dl className="mt-3 grid gap-2 text-sm"><div className="flex justify-between gap-3"><dt className="text-ink-muted">Added</dt><dd>{fullTime(pin.created_at)}</dd></div><div className="flex justify-between gap-3"><dt className="text-ink-muted">Board</dt><dd>{current.board.name}</dd></div><div className="flex justify-between gap-3"><dt className="text-ink-muted">State</dt><dd>{pin.archived ? "Archived" : "Active"}</dd></div></dl></CardContent></Card>
        </Stack>
      </Grid>
      {moving ? <FormDialog open onOpenChange={(open) => !open && !busy && setMoving(false)} title="Move or copy pin" description="Cross-board move creates a fresh destination pin and archives the source. Copy leaves the original active." submitLabel={moveMode ? "Move pin" : "Copy pin"} busy={busy} error={error} onSubmit={() => void move()}>
        <Field label="Destination board"><Select value={destination} onValueChange={(value) => { setDestination(value); setDestinationSection(""); }} options={(start.data?.boards ?? []).filter((b) => !b.board.archived && b.board.id !== boardId).map((b) => ({ value: b.board.id as string, label: b.board.name, description: b.board.kind }))} placeholder="Choose a board" /></Field>
        <Field label="Destination section"><Select value={destinationSection} onValueChange={setDestinationSection} options={[{ value: "", label: "Top level" }, ...(start.data?.boards.find((b) => b.board.id === destination)?.sections ?? []).filter((s) => !s.archived).map((s) => ({ value: s.id as string, label: s.name }))]} /></Field>
        <div role="group" aria-label="Move or copy" className="grid grid-cols-2 gap-2"><Button type="button" variant={moveMode ? "selected" : "outline"} onClick={() => setMoveMode(true)}><Move /> Move</Button><Button type="button" variant={!moveMode ? "selected" : "outline"} onClick={() => setMoveMode(false)}><Copy /> Copy</Button></div>
      </FormDialog> : null}
    </Page>
  );
}
