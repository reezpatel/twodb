import { messageOf, newId, useToasts } from "@twodb/app-kit";
import { Button, Card, CardContent, Field, FormDialog, Grid, Input, KeeperBoardCard, Page, PageHeader, Select, Stack, Text } from "@twodb/blocks";
import { Archive, FolderPlus, LayoutList, Lock, UsersRound } from "lucide-react";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useKeeper } from "../context.tsx";
import { checkedName } from "../domain.ts";
import { usePeople, useRefresh, useStart } from "../hooks.ts";
import type { BoardId, UserId } from "../types.ts";
import { ProblemPage } from "../parts/Status.tsx";

export function BoardsPage() {
  const start = useStart();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const archived = params.get("archived") === "1";
  const [creating, setCreating] = useState(false);
  if (start.error && !start.data) return <ProblemPage error={start.error} retry={() => void start.refetch()} />;
  const boards = (start.data?.boards ?? []).filter((item) => item.board.archived === archived);
  return (
    <Page width="wide" padding="lg" className="mx-auto">
      <PageHeader title={archived ? "Archived boards" : "Boards with a point of view"} description="Boards with sections, newest pins first. Private means only the owner; shared means explicit full-access members." actions={<Button onClick={() => setCreating(true)}><FolderPlus /> New board</Button>} />
      <Stack gap="md">
        <Stack direction="row" align="center" justify="between" gap="sm" wrap>
          <div role="group" aria-label="Board archive filter" className="flex gap-1 rounded-md border border-outline bg-card p-1"><Button size="sm" variant={!archived ? "selectedHighlight" : "ghost"} onClick={() => setParams({})}><LayoutList /> Active</Button><Button size="sm" variant={archived ? "selectedHighlight" : "ghost"} onClick={() => setParams({ archived: "1" })}><Archive /> Archived</Button></div>
          <Text variant="caption">{boards.length} {boards.length === 1 ? "board" : "boards"}</Text>
        </Stack>
        {boards.length ? <Grid data-slot="keeper-board-grid" columns="responsive-cards" gap="md">{boards.map((item) => <KeeperBoardCard key={item.board.id} name={item.board.name} icon={item.board.icon} color={item.board.color} shared={item.board.kind === "shared"} members={item.members.length} pins={item.pins} sections={item.sections.filter((s) => !s.archived).length} archived={item.board.archived} onOpen={() => navigate(`/boards/${item.board.id}`)} />)}</Grid> : <Card><CardContent className="p-8 text-center"><span aria-hidden className="mx-auto mb-3 block w-fit text-ink-muted [&_svg]:size-8">{archived ? <Archive /> : <UsersRound />}</span><Text as="h2" variant="heading">{archived ? "No archived boards" : "Make room for a collection"}</Text><Text variant="caption" className="mx-auto mt-2 max-w-sm">{archived ? "Archived boards stay recoverable from this view. Permanent deletion is not part of v1." : "Start with a reading list, research thread, or a shared set of references. Add sections and pins after naming the board."}</Text>{!archived ? <Button className="mt-4" onClick={() => setCreating(true)}><FolderPlus /> Create your first board</Button> : null}</CardContent></Card>}
      </Stack>
      {creating ? <NewBoardDialog onClose={() => setCreating(false)} /> : null}
    </Page>
  );
}

function NewBoardDialog({ onClose }: { onClose: () => void }) {
  const { data, demo, currentUser } = useKeeper();
  const people = usePeople();
  const refresh = useRefresh();
  const navigate = useNavigate();
  const { toast } = useToasts();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [members, setMembers] = useState<UserId[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    try { checkedName(name, "Board name"); } catch (cause) { setError(messageOf(cause)); return; }
    setBusy(true); setError("");
    try {
      const id = newId<"BoardRow">() as BoardId;
      await data.createBoard(id, name.trim(), members, description.trim());
      await refresh();
      toast(demo ? "Created in the labelled demo." : "Board created.");
      onClose(); void navigate(`/boards/${id}`);
    } catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  };
  return <FormDialog open onOpenChange={(open) => !open && !busy && onClose()} title="New board" description="The board starts with you as owner. Added people have full content and membership access." submitLabel="Create board" busy={busy} error={error} onSubmit={() => void save()}>
    <Field label="Board name"><Input value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="Research, reading, planning…" maxLength={200} /></Field>
    <Field label="Description" hint="A short purpose makes this collection easier to return to."><Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What belongs on this board?" maxLength={2000} /></Field>
    <Field label="Share with" hint="Optional. Leave empty for a private board with only you.">
      <Select value={members[0] ?? ""} onValueChange={(id) => setMembers(id ? [id as UserId] : [])} searchable options={[{ value: "", label: "Only me · private", icon: <Lock /> }, ...(people.data ?? []).filter((p) => p.user !== currentUser).map((p) => ({ value: p.user as string, label: p.name, description: p.email, icon: <UsersRound /> }))]} />
    </Field>
    {people.error ? <Text role="alert" variant="danger">{messageOf(people.error)}</Text> : null}
    <Card><CardContent><Text variant="caption">You can add more people or transfer ownership later. Board kind never grants access by itself.</Text></CardContent></Card>
  </FormDialog>;
}
