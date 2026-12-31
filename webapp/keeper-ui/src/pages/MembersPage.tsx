import { messageOf, useToasts } from "@twodb/app-kit";
import { Alert, Badge, Breadcrumb, Button, Card, CardContent, Checkbox, Field, FormDialog, KeeperMemberPicker, Page, PageHeader, Stack, Text } from "@twodb/blocks";
import { ArrowLeft, Lock, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useKeeper } from "../context.tsx";
import { useBoard, usePeople, useRefresh } from "../hooks.ts";
import type { BoardId, UserId } from "../types.ts";
import { ProblemPage } from "../parts/Status.tsx";

export function MembersPage() {
  const id = useParams().boardId as BoardId | undefined;
  const board = useBoard(id);
  const people = usePeople();
  const { data, currentUser } = useKeeper();
  const refresh = useRefresh();
  const navigate = useNavigate();
  const { toast } = useToasts();
  const [busyId, setBusyId] = useState<string>();
  const [error, setError] = useState("");
  const [transfer, setTransfer] = useState<UserId | null>(null);
  const [removeOld, setRemoveOld] = useState(false);
  const [privatize, setPrivatize] = useState(false);
  const [busy, setBusy] = useState(false);
  if ((board.error && !board.data) || (people.error && !people.data)) return <ProblemPage error={board.error ?? people.error} retry={() => { void board.refetch(); void people.refetch(); }} />;
  if (!id || !board.data || !people.data) return <Page width="narrow"><Text role="status" variant="muted">Loading board membership…</Text></Page>;
  const current = board.data;
  const owner = current.board.owner_id;
  const members = current.members.map((membership) => ({ id: membership.user_id as string, name: people.data!.find((p) => p.user === membership.user_id)?.name ?? "Former workspace member", email: people.data!.find((p) => p.user === membership.user_id)?.email, owner: membership.user_id === owner, current: membership.user_id === currentUser }));
  const available = people.data.map((p) => ({ id: p.user as string, name: p.name, email: p.email }));
  const isOwner = owner === currentUser;
  const change = async (user: string, add: boolean) => {
    setBusyId(user); setError("");
    try { await data.changeMembers(id, add ? [user as UserId] : [], add ? [] : [user as UserId]); await refresh(); toast(add ? "Member added with full access." : "Member removed."); }
    catch (cause) { setError(messageOf(cause)); } finally { setBusyId(undefined); }
  };
  const doTransfer = async () => {
    if (!transfer) return;
    setBusy(true); setError("");
    try { await data.transferBoard(id, owner, transfer, removeOld); await refresh(); toast("Ownership transferred atomically."); setTransfer(null); setRemoveOld(false); }
    catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  };
  const makePrivate = async () => {
    setBusy(true); setError("");
    try { await data.setBoardPrivate(id, current.members.filter((m) => m.user_id !== owner).map((m) => m.user_id)); await refresh(); toast("All other members removed; the board is private."); setPrivatize(false); }
    catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  };
  const transferName = available.find((p) => p.id === transfer)?.name ?? "this member";
  return (
    <Page width="narrow" padding="lg" className="mx-auto">
      <Breadcrumb items={[{ label: current.board.name, href: `/keeper/boards/${id}`, onOpen: () => navigate(`/boards/${id}`) }, { label: "Members" }]} />
      <PageHeader className="mt-3" title="People & ownership" description={`${current.board.name} · ${current.members.length} ${current.members.length === 1 ? "member" : "members"}`} actions={<Button variant="outline" onClick={() => navigate(`/boards/${id}`)}><ArrowLeft /> Back</Button>} />
      <Stack gap="md">
        <Alert tone="info" icon title="One permission level">Every board member has full content and membership access. The owner is the single ownership-transfer authority; the owner cannot simply be removed.</Alert>
        {error ? <Alert tone="danger" title="Membership was not changed">{error}</Alert> : null}
        {!isOwner ? <Alert tone="warning" title="Ownership actions are limited">Only the current owner can confirm a transfer. The hub remains authoritative for all membership checks.</Alert> : null}
        <Card><CardContent className="p-4"><KeeperMemberPicker members={members} available={available} busyId={busyId} onAdd={(user) => void change(user, true)} onRemove={(user) => void change(user, false)} onTransfer={isOwner ? (user) => setTransfer(user as UserId) : undefined} /></CardContent></Card>
        {isOwner && current.members.length > 1 ? <Card><CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center"><span className="text-ink-muted [&_svg]:size-5"><Lock /></span><div className="min-w-0 flex-1"><Text variant="heading">Make this board private</Text><Text variant="caption">Revokes every current non-owner member in one checked operation. Their names must match this membership revision.</Text></div><Button variant="outlineWarning" onClick={() => setPrivatize(true)}>Make private</Button></CardContent></Card> : null}
        <Text variant="caption">Ownership transfer requires an online hub call. A stale owner revision is a conflict, never last-write-wins.</Text>
      </Stack>
      {transfer ? <FormDialog open onOpenChange={(open) => !open && !busy && setTransfer(null)} title={`Transfer ownership to ${transferName}?`} description="The new owner is installed before the old owner can be removed. This operation is atomic and online-only." submitLabel="Transfer ownership" busy={busy} error={error} onSubmit={() => void doTransfer()}>
        <Alert tone="warning" icon title="Administration changes immediately">Content permissions remain full-access for every remaining member.</Alert>
        <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-outline p-3"><Checkbox checked={removeOld} onCheckedChange={(checked) => setRemoveOld(checked === true)} /><span><Text type="body-bold">Remove me after transfer</Text><Text variant="caption">Optional. If unchecked, you remain a full-access member.</Text></span></label>
      </FormDialog> : null}
      {privatize ? <FormDialog open onOpenChange={(open) => !open && !busy && setPrivatize(false)} title="Revoke all other members?" description={`${current.members.length - 1} ${current.members.length - 1 === 1 ? "person" : "people"} will lose access. Only you will remain.`} submitLabel="Make board private" submitVariant="danger" busy={busy} error={error} onSubmit={() => void makePrivate()}><Stack direction="row" gap="xs" wrap>{members.filter((m) => !m.owner).map((m) => <Badge key={m.id} size="sm">{m.name}</Badge>)}</Stack><Field label="Confirmed membership"><Text variant="caption">This dialog submits the complete current non-owner list so a concurrent change is refused.</Text></Field><Button type="button" variant="ghost" onClick={() => setPrivatize(false)}><ShieldCheck /> Keep current members</Button></FormDialog> : null}
    </Page>
  );
}
