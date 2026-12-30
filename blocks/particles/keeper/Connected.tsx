import { AlertCircle, Check, Folder, Pencil, RotateCcw, Save } from "lucide-react";
import { useRef, useState } from "react";
import { Alert, Badge, Button, Card, CardContent, Checkbox, Chip, Drawer, IconButton, KeeperMemberPicker, PageHeader, Section, Select, Stack, Tabs, Text } from "../../src";
import type { Profile, ScreenProps } from "./types";
import { Empty, Loading, LibraryError, StateNotice } from "./show";

export function MembersDrawer({ fixture, state, dialog, openDialog, update, toast }: ScreenProps) {
  if (!dialog || !["members", "transfer", "private"].includes(dialog)) return null;
  if (state === "loading") return <Drawer open onOpenChange={(open) => !open && openDialog(null)} title="People & ownership"><Loading label="Loading people and ownership" /></Drawer>;
  if (state === "error") return <Drawer open onOpenChange={(open) => !open && openDialog(null)} title="People & ownership"><LibraryError /></Drawer>;
  const board = fixture.boards[0]!;
  const add = (id: string) => { const person = fixture.people.find((item) => item.id === id); if (!person) return; update((current) => ({ ...current, boards: current.boards.map((item) => item.id === board.id ? { ...item, members: [...item.members, person] } : item) })); toast(`${person.name} was added in this preview.`); };
  return <Drawer open onOpenChange={(open) => !open && openDialog(null)} title="People & ownership" description={`${board.name} · ${board.members.length} members`} className="w-[min(32rem,100vw)]">
    <Stack gap="lg"><Alert tone="info" icon title="One permission level">Every board member has full content and membership access. The owner is the single ownership-transfer authority; the owner cannot simply be removed.</Alert><StateNotice state={state} />
      <KeeperMemberPicker members={board.members} available={fixture.people} onAdd={add} onRemove={(id) => { update((current) => ({ ...current, boards: current.boards.map((item) => item.id === board.id ? { ...item, members: item.members.filter((member) => member.id !== id) } : item) })); toast("Member removed in this preview."); }} onTransfer={() => openDialog("transfer")} />
      <Card><CardContent><Stack gap="sm"><Text as="h3" variant="heading">Make this a private board</Text><Text variant="caption">Revoke every other member after confirming the complete current list. The hub refuses a stale membership set.</Text><Button variant="outlineWarning" className="w-fit" onClick={() => openDialog("private")}>Make board private</Button></Stack></CardContent></Card>
    </Stack>
  </Drawer>;
}

export function DeletedPage({ fixture, state, query, go, openDialog, update, toast }: ScreenProps) {
  if (state === "loading") return <Loading label="Loading recoverable items" />;
  if (state === "error") return <LibraryError />;
  const kind = query.get("kind") ?? "all";
  const rows = (state === "empty" ? [] : fixture.deleted).filter((item) => kind === "all" || item.kind === kind);
  const restore = (id: string) => { update((current) => ({ ...current, deleted: current.deleted.filter((item) => item.id !== id) })); toast("Item restored in this preview."); };
  return <>
    <PageHeader title="Deleted & archived" description="Recover private bookmarks, folders and boards. Permanent deletion is not part of v1." />
    <Alert tone="info" icon title="Recovery keeps context">Original locations are used only while still valid. Browser-originated deletions remain tombstones, not a Chrome-visible Deleted folder.</Alert>
    <div className="my-4 w-full sm:w-64"><Select aria-label="Recovery item kind" value={kind} onValueChange={(value) => go(`/keeper/deleted?kind=${value}`)} options={["all", "bookmark", "folder"].map((value) => ({ value, label: value === "all" ? "Everything recoverable" : `${value[0]!.toUpperCase()}${value.slice(1)}s` }))} /></div>
    {rows.length ? <Card><CardContent className="p-1"><ul className="divide-y divide-outline">{rows.map((item) => <li key={item.id} className="flex flex-wrap items-start gap-3 px-3 py-4"><span className="typ-body grid size-9 place-items-center rounded-md bg-stone"><RotateCcw className="size-4" /></span><div className="min-w-0 flex-1 basis-52"><Stack direction="row" gap="xs" wrap><Text type="body-bold">{item.title}</Text><Badge size="sm">{item.kind}</Badge><Badge size="sm" tone={item.origin === "chrome" ? "info" : "neutral"}>{item.origin}</Badge></Stack><Text variant="hint">{item.detail}</Text><Text variant="caption" className="mt-1">Original location: {item.location} · {item.when}</Text>{!item.locationValid ? <Text variant="danger" className="mt-1">The original folder is unavailable. Choose a destination before restoring.</Text> : null}</div><Stack direction="row" gap="xs"><Button size="sm" variant="outline" onClick={() => item.locationValid ? restore(item.id) : openDialog("restore")}>{item.locationValid ? <Check /> : <RotateCcw />} Restore</Button>{!item.locationValid ? <Button size="sm" variant="ghost" onClick={() => openDialog("restore")}>Choose destination</Button> : null}</Stack></li>)}</ul></CardContent></Card> : <Empty title="Nothing to recover" text="Archived bookmarks, folders and boards will appear here. No item is permanently deleted in v1." />}
  </>;
}

export function ProfilesPage(props: ScreenProps) {
  const { fixture, state, query, go } = props;
  const profile = fixture.profiles.find((item) => item.id === (query.get("profile") ?? "profile-work")) ?? fixture.profiles[0]!;
  if (state === "loading") return <Loading label="Loading Chrome profiles" />;
  if (state === "error") return <LibraryError />;
  return <>
    <StateNotice state={state} />
    <div>
      <Tabs label="Chrome profiles" value={profile.id} onValueChange={(id) => go(`/keeper/profiles/${id}`)} items={fixture.profiles.map((item) => ({ value: item.id, label: <span className="typ-body inline-flex items-center gap-1.5">{item.name}{item.status === "attention" ? <AlertCircle aria-label="Needs attention" className="size-3.5 shrink-0" /> : null}</span> }))} />
      <ProfileDetails key={profile.id} {...props} profile={profile} />
    </div>
  </>;
}

function ProfileDetails({ profile, query, update, toast, openDialog }: ScreenProps & { profile: Profile }) {
  const [editing, setEditing] = useState(query.get("edit") === "folders");
  const [selected, setSelected] = useState(() => new Set(profile.folders.filter((folder) => folder.synced).map((folder) => folder.id)));
  const original = useRef(new Set(profile.folders.filter((folder) => folder.synced).map((folder) => folder.id)));
  const active = profile.status !== "revoked";
  const start = () => {
    original.current = new Set(profile.folders.filter((folder) => folder.synced).map((folder) => folder.id));
    setSelected(new Set(original.current));
    setEditing(true);
  };
  const reset = () => { setSelected(new Set(original.current ?? [])); };
  const save = () => {
    update((current) => ({ ...current, profiles: current.profiles.map((item) => item.id === profile.id ? { ...item, folders: item.folders.map((folder) => ({ ...folder, synced: selected.has(folder.id) })) } : item) }));
    setEditing(false);
    toast("Synced folders saved in this preview.");
  };
  return <main className="mt-6 grid min-w-0 gap-6 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]" aria-label={`${profile.name} sync details`}>
    <Stack gap="lg" className="relative">
      <Section title="Synced folders" description={active ? editing ? "Choose which folders stay in step with Keeper." : `${profile.bookmarks.toLocaleString()} bookmarks.` : "No folders sync while this profile is disconnected."} actions={active && !editing ? <IconButton label="Edit synced folders" onClick={start}><Pencil /></IconButton> : undefined}>
        {active ? <FolderList profile={profile} selected={selected} setSelected={setSelected} editing={editing} /> : <Text variant="muted">Folder choices are retained for your records, but are not active.</Text>}
      </Section>
      {editing ? <div className="sticky bottom-0 mt-auto flex items-center justify-between gap-3 border-t border-outline bg-paper py-3">
        <IconButton label="Reset folder selection" onClick={reset}><RotateCcw /></IconButton>
        <Button onClick={save}><Save /> Save folders</Button>
      </div> : null}
    </Stack>

    <Stack gap="lg" className="md:border-l md:border-outline md:pl-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-outline pb-5">
        <div><Text as="h3" variant="heading">{profile.name}</Text><Text variant="caption">{profile.device}</Text></div>
        <Chip readOnly size="sm" tone={profile.status === "synced" ? "success" : profile.status === "attention" ? "warning" : "neutral"} dot>{profile.status === "synced" ? "Up to date" : profile.status === "attention" ? "Needs attention" : "Disconnected"}</Chip>
      </div>

      {profile.status === "attention" ? <Alert tone="warning" icon title="One bookmark needs your decision" action={{ label: "Review change", onClick: () => openDialog("conflict") }}>“Storybook documentation” changed in both Chrome and Keeper. Both versions are safe; sync resumes after you choose.</Alert> : null}
          {profile.status === "revoked" ? <Alert tone="neutral" icon title="This browser is disconnected">Its saved bookmarks remain in Keeper. Connect Chrome again to resume syncing with a new profile.</Alert> : null}

          {active ? <div className="flex flex-wrap items-center justify-between gap-3 border-t border-outline pt-4">
            <div><Text variant="label">Last activity</Text><Text variant="caption">{profile.seen}{profile.pending ? ` · ${profile.pending} changes waiting` : " · No changes waiting"}</Text></div>
            <Button size="sm" variant="ghost" onClick={() => toast("Mock only — a selected-root backup would be required first.", "info")}><RotateCcw /> Run full sync</Button>
          </div> : null}

          <div className="border-t border-outline pt-4">
            {active ? <details className="group">
              <summary className="w-fit cursor-pointer rounded-sm typ-caption outline-none focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2">Connection details</summary>
              <Stack gap="sm" className="mt-3">
                <Text variant="caption">Connected only to this Chrome installation. Revoking access never deletes bookmarks from Keeper.</Text>
                <Button variant="outlineDanger" size="sm" className="w-fit" onClick={() => openDialog("revoke")}>Disconnect this browser</Button>
              </Stack>
            </details> : <Text variant="hint">Disconnected {profile.seen}. Your Keeper library has not been changed.</Text>}
          </div>
    </Stack>
  </main>;
}

function FolderList({ profile, selected, setSelected, editing }: { profile: Profile; selected: Set<string>; setSelected: React.Dispatch<React.SetStateAction<Set<string>>>; editing: boolean }) {
  const rows: { id: string; name: string; depth: number }[] = [];
  const visible = profile.folders;
  const add = (parent: string | null, depth: number) => {
    for (const folder of visible.filter((item) => item.parent === parent)) {
      rows.push({ id: folder.id, name: folder.name, depth });
      add(folder.id, depth + 1);
    }
  };
  add(null, 0);
  return <ul aria-label={editing ? "Choose synced folders" : "Synced folders"}>{rows.map((folder) => <li key={folder.id}>
    <div className="typ-body flex items-center gap-2 py-1.5" style={{ paddingInlineStart: `${folder.depth * 20}px` }}>
      {editing ? <Checkbox size="sm" aria-label={`Sync ${folder.name}`} checked={selected.has(folder.id)} onCheckedChange={(checked) => {
        setSelected((current) => {
        const next = new Set(current);
        const ids = [folder.id];
        for (let index = 0; index < ids.length; index++) for (const child of profile.folders.filter((item) => item.parent === ids[index])) ids.push(child.id);
        for (const id of ids) checked ? next.add(id) : next.delete(id);
        return next;
        });
      }} /> : null}
      <Folder aria-hidden className="size-4 shrink-0" /><Text className="min-w-0 flex-1">{folder.name}</Text>{selected.has(folder.id) ? <Badge tone="success" size="sm" subtle>Synced</Badge> : null}
    </div>
  </li>)}</ul>;
}
