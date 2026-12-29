import { AlertCircle, ArrowLeft, Check, Folder, Globe2, RotateCcw } from "lucide-react";
import { Alert, Badge, Button, Card, CardContent, Chip, KeeperMemberPicker, PageHeader, Section, Select, Stack, Tabs, Text } from "../../src";
import type { ScreenProps } from "./types";
import { Empty, Loading, LibraryError, StateNotice } from "./show";

export function MembersPage({ fixture, state, go, openDialog, update, toast }: ScreenProps) {
  if (state === "loading") return <Loading label="Loading people and ownership" />;
  if (state === "error") return <LibraryError />;
  const board = fixture.boards[0]!;
  const add = (id: string) => { const person = fixture.people.find((item) => item.id === id); if (!person) return; update((current) => ({ ...current, boards: current.boards.map((item) => item.id === board.id ? { ...item, members: [...item.members, person] } : item) })); toast(`${person.name} was added in this preview.`); };
  return <>
    <PageHeader title="People & ownership" description={`${board.name} · ${board.members.length} members`} actions={<Button variant="outline" onClick={() => go("/keeper/boards/board-product")}><ArrowLeft /> Back to board</Button>} />
    <Stack gap="lg"><Alert tone="info" icon title="One permission level">Every board member has full content and membership access. The owner is the single ownership-transfer authority; the owner cannot simply be removed.</Alert><StateNotice state={state} />
      <KeeperMemberPicker members={board.members} available={fixture.people} onAdd={add} onRemove={(id) => { update((current) => ({ ...current, boards: current.boards.map((item) => item.id === board.id ? { ...item, members: item.members.filter((member) => member.id !== id) } : item) })); toast("Member removed in this preview."); }} onTransfer={() => openDialog("transfer")} />
      <Card><CardContent><Stack gap="sm"><Text as="h3" variant="heading">Make this a private board</Text><Text variant="caption">Revoke every other member after confirming the complete current list. The hub refuses a stale membership set.</Text><Button variant="outlineWarning" className="w-fit" onClick={() => openDialog("private")}>Make board private</Button></Stack></CardContent></Card>
    </Stack>
  </>;
}

export function DeletedPage({ fixture, state, query, go, openDialog, update, toast }: ScreenProps) {
  if (state === "loading") return <Loading label="Loading recoverable items" />;
  if (state === "error") return <LibraryError />;
  const kind = query.get("kind") ?? "all";
  const rows = (state === "empty" ? [] : fixture.deleted).filter((item) => kind === "all" || item.kind === kind);
  const restore = (id: string) => { update((current) => ({ ...current, deleted: current.deleted.filter((item) => item.id !== id) })); toast("Item restored in this preview."); };
  return <>
    <PageHeader title="Deleted & archived" description="Recover private bookmarks, folders and pins. Permanent deletion is not part of v1." />
    <Alert tone="info" icon title="Recovery keeps context">Original locations are used only while still valid. Browser-originated deletions remain tombstones, not a Chrome-visible Deleted folder.</Alert>
    <div className="my-4 w-full sm:w-64"><Select aria-label="Recovery item kind" value={kind} onValueChange={(value) => go(`/keeper/deleted?kind=${value}`)} options={["all", "bookmark", "folder", "pin"].map((value) => ({ value, label: value === "all" ? "Everything recoverable" : `${value[0]!.toUpperCase()}${value.slice(1)}s` }))} /></div>
    {rows.length ? <Card><CardContent className="p-1"><ul className="divide-y divide-outline">{rows.map((item) => <li key={item.id} className="flex flex-wrap items-start gap-3 px-3 py-4"><span className="typ-body grid size-9 place-items-center rounded-md bg-stone"><RotateCcw className="size-4" /></span><div className="min-w-0 flex-1 basis-52"><Stack direction="row" gap="xs" wrap><Text type="body-bold">{item.title}</Text><Badge size="sm">{item.kind}</Badge><Badge size="sm" tone={item.origin === "chrome" ? "info" : "neutral"}>{item.origin}</Badge></Stack><Text variant="hint">{item.detail}</Text><Text variant="caption" className="mt-1">Original location: {item.location} · {item.when}</Text>{!item.locationValid ? <Text variant="danger" className="mt-1">The original folder is unavailable. Choose a destination before restoring.</Text> : null}</div><Stack direction="row" gap="xs"><Button size="sm" variant="outline" onClick={() => item.locationValid ? restore(item.id) : openDialog("restore")}>{item.locationValid ? <Check /> : <RotateCcw />} Restore</Button>{!item.locationValid ? <Button size="sm" variant="ghost" onClick={() => openDialog("restore")}>Choose destination</Button> : null}</Stack></li>)}</ul></CardContent></Card> : <Empty title="Nothing to recover" text="Archived bookmarks, folders, boards and pins will appear here. No item is permanently deleted in v1." />}
  </>;
}

export function ProfilesPage({ fixture, state, query, openDialog, go, toast }: ScreenProps) {
  if (state === "loading") return <Loading label="Loading Chrome profiles" />;
  if (state === "error") return <LibraryError />;
  const profile = fixture.profiles.find((item) => item.id === (query.get("profile") ?? "profile-work")) ?? fixture.profiles[0]!;
  const active = profile.status !== "revoked";
  return <>
    <PageHeader title="Chrome sync" description="Keep the folders you choose in step with Keeper. Everything else in Chrome stays private and untouched." />
    <StateNotice state={state} />
    <div className="mt-6">
      <Tabs label="Chrome profiles" value={profile.id} onValueChange={(id) => go(`/keeper/profiles/${id}`)} items={fixture.profiles.map((item) => ({ value: item.id, label: <span className="typ-body inline-flex items-center gap-1.5">{item.name}{item.status === "attention" ? <AlertCircle aria-label="Needs attention" className="size-3.5 shrink-0" /> : null}</span> }))} />
      <Text variant="hint" className="mt-2">Connect another browser from the Keeper Chrome extension.</Text>
      <main className="mt-6 min-w-0" aria-label={`${profile.name} sync details`}>
        <Stack gap="lg">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-outline pb-5">
            <div className="flex min-w-0 items-center gap-3">
              <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-md border border-outline bg-stone"><Globe2 className="size-5" /></span>
              <div><Text as="h3" variant="heading">{profile.name}</Text><Text variant="caption">{profile.device}</Text></div>
            </div>
            <Chip readOnly size="sm" tone={profile.status === "synced" ? "success" : profile.status === "attention" ? "warning" : "neutral"} dot>{profile.status === "synced" ? "Up to date" : profile.status === "attention" ? "Needs attention" : "Disconnected"}</Chip>
          </div>

          {profile.status === "attention" ? <Alert tone="warning" icon title="One bookmark needs your decision" action={{ label: "Review change", onClick: () => openDialog("conflict") }}>“Storybook documentation” changed in both Chrome and Keeper. Both versions are safe; sync resumes after you choose.</Alert> : null}
          {profile.status === "revoked" ? <Alert tone="neutral" icon title="This browser is disconnected">Its saved bookmarks remain in Keeper. Connect Chrome again to resume syncing with a new profile.</Alert> : null}

          <Section title="Synced folders" description={active ? `${profile.bookmarks.toLocaleString()} bookmarks across ${profile.roots.length} ${profile.roots.length === 1 ? "folder" : "folders"}. Changes travel both ways.` : "No folders sync while this profile is disconnected."} actions={active ? <Button size="sm" variant="outline" onClick={() => openDialog("roots")}>Choose folders</Button> : undefined}>
            {active ? <ul className="divide-y divide-outline border-y border-outline">{profile.roots.map((root) => <li key={root} className="flex items-center gap-3 py-3"><Folder aria-hidden className="size-4 shrink-0" /><Text>{root}</Text></li>)}</ul> : <Text variant="muted">Folder choices are retained for your records, but are not active.</Text>}
          </Section>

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
      </main>
    </div>
  </>;
}

