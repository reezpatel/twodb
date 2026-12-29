import { BookOpen, FolderPlus } from "lucide-react";
import { useState } from "react";
import { Alert, Badge, Button, Checkbox, Field, FormDialog, Input, KeeperConflictComparison, Select, Switch, Text, Textarea } from "../../src";
import type { ScreenProps } from "./types";

function Dialog({ title, description, submitLabel = "Save", close, children, onSubmit, danger = false, busy = false, error }: { title: string; description?: string; submitLabel?: string; close: () => void; children: React.ReactNode; onSubmit?: () => void; danger?: boolean; busy?: boolean; error?: string }) {
  return <FormDialog open onOpenChange={(next) => !next && close()} title={title} description={description} submitLabel={submitLabel} submitVariant={danger ? "danger" : "primary"} hideSubmit={!onSubmit} onSubmit={onSubmit ?? (() => {})} busy={busy} error={error}>{children}</FormDialog>;
}

export function Dialogs(props: ScreenProps & { closeDialog: () => void }) {
  const { dialog, fixture, closeDialog, update, toast } = props;
  const close = closeDialog;
  if (!dialog) return null;
  const changed = (message: string) => { close(); toast(message); };
  if (dialog === "quick-add") return <QuickAdd {...props} closeDialog={close} />;
  if (dialog === "board") return <BoardDialog close={close} update={update} toast={toast} />;
  if (dialog === "section") return <NameDialog title="Add a section" label="Section name" placeholder="For example, Later" close={close} save={(name) => { update((current) => ({ ...current, boards: current.boards.map((board) => board.id === "board-product" ? { ...board, sections: [...board.sections, { id: "section-preview", name }] } : board) })); changed("Section added in this preview."); }} />;
  if (dialog.startsWith("folder")) return <NameDialog title={dialog.includes(":") ? "New nested folder" : "New top-level folder"} label="Folder name" placeholder="A place for useful links" close={close} save={(name) => { const parent = dialog.split(":")[1] ?? null; update((current) => ({ ...current, folders: [...current.folders, { id: "folder-preview", name, parent, source: "manual" }] })); changed("Folder added in this preview."); }} />;
  if (dialog === "bulk-move") return <Dialog title="Move selected bookmarks" description="Selected rows move together. Their notes, tags, and duplicate identities are preserved." close={close} submitLabel="Move bookmarks" onSubmit={() => changed("Selected bookmarks moved in this preview.")}><Field label="Destination folder"><Select defaultValue="folder-design" options={fixture.folders.map((folder) => ({ value: folder.id, label: folder.name }))} /></Field></Dialog>;
  if (dialog === "move-pin") return <Dialog title="Move or copy pin" description="Moving across boards creates a fresh destination pin and archives the source. Within this board, only the section changes." close={close} submitLabel="Move pin" onSubmit={() => changed("Pin moved in this preview; its section was updated.")}><Field label="Destination board"><Select defaultValue="board-product" options={fixture.boards.map((board) => ({ value: board.id, label: board.name }))} /></Field><Field label="Section"><Select defaultValue="research" options={[{ value: "", label: "Unsectioned" }, ...fixture.boards[0]!.sections.map((section) => ({ value: section.id, label: section.name }))]} /></Field><label className="typ-body flex items-start gap-3"><Switch /><span><Text type="body-bold">Leave a copy</Text><Text variant="caption">Copy leaves the original pin active in Product discovery.</Text></span></label></Dialog>;
  if (dialog === "transfer") return <Dialog title="Transfer ownership to Maya Chen?" description="The new owner is installed before the old owner can be removed. This operation is atomic and online-only." close={close} submitLabel="Transfer ownership" onSubmit={() => changed("Ownership transferred in this preview.")}><Alert tone="warning" icon title="Administration changes immediately">Content permissions remain full-access for every remaining member.</Alert></Dialog>;
  if (dialog === "private") return <Dialog title="Revoke all other members?" description="Maya Chen will lose access. Only you will remain on Product discovery." close={close} submitLabel="Make board private" danger onSubmit={() => changed("Board made private in this preview.")}><Alert tone="warning" icon title="Confirmed membership">The complete current non-owner list is checked, so a concurrent member change cannot be silently revoked.</Alert><Badge>Maya Chen</Badge></Dialog>;
  if (dialog === "restore") return <Dialog title="Restore bookmark" description="The original folder no longer exists. Choose a valid destination instead of guessing a recovery path." close={close} submitLabel="Restore" onSubmit={() => changed("Bookmark restored to the selected folder in this preview.")}><Alert tone="warning" title="Original location unavailable">The bookmark and its notes are still intact.</Alert><Field label="Destination folder"><Select defaultValue="folder-reading" options={[{ value: "", label: "Unsorted" }, ...fixture.folders.map((folder) => ({ value: folder.id, label: folder.name }))]} /></Field></Dialog>;
  if (dialog === "roots") return <Dialog title="Choose folders to sync" description="Only these Chrome folders will stay in step with Keeper. Your other bookmarks remain untouched." close={close} submitLabel="Save folders" onSubmit={() => changed("Synced folders saved in this preview.")}><Alert tone="info" title="A backup comes first">Keeper saves a backup of the selected folders before changing their sync settings.</Alert>{["Bookmarks bar", "Work", "Other bookmarks", "Mobile bookmarks"].map((root, index) => <label key={root} className="typ-body flex items-center gap-2"><Checkbox defaultChecked={index < 2} aria-label={root} /><span>{root}</span><Badge size="sm">{index < 2 ? "Sync" : "Not synced"}</Badge></label>)}</Dialog>;
  if (dialog === "conflict") return <ConflictDialog {...props} closeDialog={close} />;
  if (dialog === "revoke") return <Dialog title="Disconnect Work Chrome?" description="This browser will stop syncing. Your bookmarks and other connected browsers are not affected." close={close} submitLabel="Disconnect browser" danger onSubmit={() => changed("Work Chrome disconnected in this preview.")}><Text variant="caption">To sync this browser again, connect it from the Keeper extension.</Text></Dialog>;
  if (dialog === "import-running") return <TransferDialog kind="import" close={close} toast={toast} />;
  if (dialog === "export-running") return <TransferDialog kind="export" close={close} toast={toast} />;
  return null;
}

function QuickAdd({ fixture, closeDialog, update, toast }: ScreenProps & { closeDialog: () => void }) {
  const [kind, setKind] = useState<"bookmark" | "pin">("bookmark");
  const [url, setUrl] = useState("https://example.com/a-useful-reference");
  const [title, setTitle] = useState("A useful reference");
  const [note, setNote] = useState("Saved for the next design review.");
  const [destination, setDestination] = useState("folder-design");
  const save = () => {
    if (kind === "bookmark") update((current) => ({ ...current, bookmarks: [{ id: "bookmark-preview", title, url, folder: destination || null, source: "manual", note, tags: ["read-later"], created: "Just now", createdAt: Date.now(), site: "example.com" }, ...current.bookmarks] }));
    else update((current) => ({ ...current, pins: [{ id: "pin-preview", board: "board-product", kind: "link", title, url, note, section: destination || null, tags: ["research"], author: "Reez", created: "Just now", createdAt: Date.now() }, ...current.pins] }));
    closeDialog(); toast(`${kind === "bookmark" ? "Bookmark" : "Pin"} saved in this preview.`);
  };
  return <Dialog title="Quick add" description="Save a link as a private bookmark or a board pin. Your title and notes stay separate from fetched metadata." close={closeDialog} submitLabel={kind === "bookmark" ? "Save bookmark" : "Save pin"} onSubmit={save}>
    <div className="grid grid-cols-2 gap-2"><Button variant={kind === "bookmark" ? "selectedHighlight" : "outline"} onClick={() => { setKind("bookmark"); setDestination("folder-design"); }}><BookOpen /> Bookmark</Button><Button variant={kind === "pin" ? "selectedHighlight" : "outline"} onClick={() => { setKind("pin"); setDestination("research"); }}><FolderPlus /> Board pin</Button></div>
    <Field label="URL"><Input autoFocus type="url" value={url} onChange={(event) => setUrl(event.target.value)} /></Field><Field label="Title"><Input value={title} onChange={(event) => setTitle(event.target.value)} /></Field><Field label="Note"><Textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} /></Field>
    <Field label={kind === "bookmark" ? "Private folder" : "Board section"}><Select value={destination} onValueChange={setDestination} options={kind === "bookmark" ? [{ value: "", label: "Unsorted" }, ...fixture.folders.map((folder) => ({ value: folder.id, label: folder.name }))] : [{ value: "", label: "Unsectioned" }, ...fixture.boards[0]!.sections.map((section) => ({ value: section.id, label: section.name }))]} /></Field>
    <Alert tone="info" title="Mock save only">No page is fetched and nothing is sent to your real Keeper library.</Alert>
  </Dialog>;
}

function BoardDialog({ close, update, toast }: { close: () => void; update: ScreenProps["update"]; toast: ScreenProps["toast"] }) {
  const [name, setName] = useState("Design references");
  return <Dialog title="New board" description="Start with yourself as owner. Added people have full content and membership access." close={close} submitLabel="Create board" onSubmit={() => { update((current) => ({ ...current, boards: [...current.boards, { id: "board-preview", name, description: "A new collection of useful references.", icon: "🔖", kind: "private", members: current.people.slice(0, 1), sections: [] }] })); close(); toast("Board created in this preview."); }}><Field label="Board name"><Input autoFocus value={name} onChange={(event) => setName(event.target.value)} /></Field><Field label="Description"><Textarea defaultValue="A new collection of useful references." /></Field></Dialog>;
}

function NameDialog({ title, label, placeholder, close, save }: { title: string; label: string; placeholder: string; close: () => void; save: (name: string) => void }) {
  const [name, setName] = useState("");
  return <Dialog title={title} description="Names are private to this collection. No manual pin position is involved." close={close} submitLabel="Create" onSubmit={() => name.trim() && save(name.trim())}><Field label={label}><Input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder={placeholder} /></Field></Dialog>;
}

function ConflictDialog({ closeDialog: close, toast }: ScreenProps & { closeDialog: () => void }) {
  const [choice, setChoice] = useState("retry");
  const label = choice === "retry" ? "Keep both and retry" : choice === "dismiss" ? "Leave both unchanged" : "Use selected version";
  return <Dialog title="Choose which version to keep" description="“Storybook documentation” changed in Chrome and Keeper. Both versions are still safe." close={close} submitLabel={label} busy={choice === "keeper" || choice === "chrome"} onSubmit={() => { close(); toast("Your choice was applied in this preview."); }}><Field label="Your choice"><Select value={choice} onValueChange={setChoice} options={[{ value: "retry", label: "Keep both and try syncing again" }, { value: "keeper", label: "Use the Keeper version in both places" }, { value: "chrome", label: "Use the Chrome version in both places" }, { value: "dismiss", label: "Leave both versions unchanged" }]} /></Field><KeeperConflictComparison keeper={{ label: "Keeper", title: "Storybook documentation", url: "https://storybook.js.org/docs", location: "Work / Design systems", note: "Component workshop and interaction testing.", updated: "Today, 09:14" }} chrome={{ label: "Chrome", title: "Storybook — component workshop", url: "https://storybook.js.org/docs", location: "Bookmarks bar / Design", note: "Review before the next component audit.", updated: "Today, 09:21" }} /><Text variant="caption">Keeper saves a backup before applying your choice.</Text></Dialog>;
}

function TransferDialog({ kind, close, toast }: { kind: "import" | "export"; close: () => void; toast: ScreenProps["toast"] }) {
  return <Dialog title={kind === "import" ? "Import bookmarks" : "Prepare library export"} description="The hub reports committed progress. A timer never marks an uncompleted transfer as saved." close={close} submitLabel={kind === "import" ? "Start checked import" : "Prepare export"} onSubmit={() => { close(); toast(`${kind === "import" ? "Import" : "Export"} started in this preview.`); }}><Alert tone="info" title="Design preview">No file is read, uploaded, or downloaded. Use the screen selector to review running, complete, and failed states.</Alert></Dialog>;
}

