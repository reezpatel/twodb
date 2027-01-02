import { messageOf, newId, useToasts } from "@twodb/app-kit";
import { Button, Card, CardContent, Field, FormDialog, Input, KeeperBoardRow, OpenRows, Page, Select, Text } from "@twodb/blocks";
import { FolderPlus, Lock, UsersRound } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { useKeeper } from "../context.tsx";
import { checkedName } from "../domain.ts";
import { usePeople, useRefresh, useStart } from "../hooks.ts";
import type { BoardId, UserId } from "../types.ts";
import { BoardIconField } from "../parts/BoardIconField.tsx";
import { ProblemPage } from "../parts/Status.tsx";

export function BoardsPage({ onCreateBoard }: { onCreateBoard?: () => void }) {
  const start = useStart();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const openCreate = () => (onCreateBoard ? onCreateBoard() : setCreating(true));
  if (start.error && !start.data) return <ProblemPage error={start.error} retry={() => void start.refetch()} />;
  const boards = (start.data?.boards ?? []).filter((item) => !item.board.archived);
  return (
    <Page as="div" width="full" padding="none">
      {boards.length ? <div data-slot="keeper-board-list"><OpenRows label="Boards">{boards.map((item) => <KeeperBoardRow key={item.board.id} name={item.board.name} icon={item.board.icon || "🔖"} color={item.board.color} shared={item.board.kind === "shared"} members={item.members.length} pins={item.pins} sections={item.sections.filter((s) => !s.archived).length} onOpen={() => navigate(`/boards/${item.board.id}`)} />)}</OpenRows></div> : <Card className="m-6"><CardContent className="p-8 text-center"><UsersRound aria-hidden className="mx-auto mb-3 size-8 text-ink-muted" /><Text as="h2" variant="heading">Make room for a collection</Text><Text variant="caption" className="mx-auto mt-2 max-w-sm">Start with a reading list, research thread, or a shared set of references. Add sections and pins after naming the board.</Text><Button className="mt-4" onClick={openCreate}><FolderPlus /> Create your first board</Button></CardContent></Card>}
      {creating ? <NewBoardDialog onClose={() => setCreating(false)} /> : null}
    </Page>
  );
}

export function NewBoardDialog({ onClose }: { onClose: () => void }) {
  const { data, demo, currentUser } = useKeeper();
  const people = usePeople();
  const refresh = useRefresh();
  const navigate = useNavigate();
  const { toast } = useToasts();
  const [icon, setIcon] = useState("🔖");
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
      await data.createBoard(id, name.trim(), members, description.trim(), icon);
      await refresh();
      toast(demo ? "Created in the labelled demo." : "Board created.");
      onClose(); void navigate(`/boards/${id}`);
    } catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  };
  return <FormDialog open onOpenChange={(open) => !open && !busy && onClose()} title="New board" description="The board starts with you as owner. Added people have full content and membership access." submitLabel="Create board" busy={busy} error={error} onSubmit={() => void save()}>
    <BoardIconField value={icon} onChange={setIcon} />
    <Field label="Board name"><Input value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="Research, reading, planning…" maxLength={200} /></Field>
    <Field label="Description" hint="A short purpose makes this collection easier to return to."><Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What belongs on this board?" maxLength={2000} /></Field>
    <Field label="Share with" hint="Optional. Leave empty for a private board with only you.">
      <Select value={members[0] ?? ""} onValueChange={(id) => setMembers(id ? [id as UserId] : [])} searchable options={[{ value: "", label: "Only me · private", icon: <Lock /> }, ...(people.data ?? []).filter((p) => p.user !== currentUser).map((p) => ({ value: p.user as string, label: p.name, description: p.email, icon: <UsersRound /> }))]} />
    </Field>
    {people.error ? <Text role="alert" variant="danger">{messageOf(people.error)}</Text> : null}
    <Card><CardContent><Text variant="caption">You can add more people or transfer ownership later. Board kind never grants access by itself.</Text></CardContent></Card>
  </FormDialog>;
}
