import { Badge, Button, Input, Textarea } from "@twodb/blocks";
import { Bookmark, Pin } from "lucide-react";
import { useEffect, useState } from "react";
import type { Capture, SaveDraft } from "../sync/engine";
import type { Draft, KeeperState } from "../state";
import { message } from "../messages";
import { ErrorNotice, SavedNotice } from "./Common";

export function CaptureForm({ state, initialKind, initialCapture, existing, onSaved }: { state: KeeperState; initialKind: "bookmark" | "pin"; initialCapture?: Capture; existing?: Draft; onSaved?: () => void }): React.JSX.Element {
  const params = existing?.params;
  const [kind, setKind] = useState<"bookmark" | "pin">(existing?.kind ?? initialKind);
  const [title, setTitle] = useState(params?.title ?? initialCapture?.title ?? "");
  const [url, setUrl] = useState(params?.url ?? initialCapture?.url ?? "");
  const [note, setNote] = useState(params?.note ?? "");
  const [tags, setTags] = useState(params?.tags.join(", ") ?? "");
  const [destination, setDestination] = useState(existing?.kind === "pin" ? existing.params.board : existing?.kind === "bookmark" ? existing.params.folder ?? "" : initialKind === "pin" ? state.default_board_id ?? "" : state.default_folder_id ?? "");
  const [section, setSection] = useState<string | null>(existing?.kind === "pin" ? existing.params.section ?? null : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const boards = state.overview?.boards.filter((summary) => !summary.board.archived) ?? [];
  const board = boards.find((summary) => summary.board.id === destination);
  const folders = Object.values(state.nodes).filter((node) => node.kind === "folder" && node.present && node.keeper_row_id);
  useEffect(() => { if (kind === "pin" && destination && !boards.some((summary) => summary.board.id === destination)) setDestination(""); }, [boards, destination, kind]);
  const save = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault(); setBusy(true); setError(null);
    const draft: SaveDraft = { kind, title, url, destination, section, note, tags: tags.split(",").map((tag) => tag.trim()).filter(Boolean) };
    try {
      const result = await message<Draft>({ type: "save", draft, id: existing?.id });
      if (result.status === "saved") { setSaved(true); onSaved?.(); }
      else setError(result.error ?? "Not saved. This draft is stored locally; retry when online.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Not saved. Your draft is stored locally."); }
    finally { setBusy(false); }
  };
  if (saved) return <div className="keeper-section"><SavedNotice text={`${kind === "pin" ? "Pin" : "Bookmark"} saved. Metadata and Chrome reconciliation may still be pending.`} /><Button variant="secondary" onClick={() => { setSaved(false); setNote(""); }}>Edit another</Button></div>;
  return <form className="keeper-section" onSubmit={(event) => void save(event)}>
    <div className="keeper-row"><h2>Save to Keeper</h2><Badge tone="neutral" size="sm">Online save</Badge></div>
    <div className="keeper-action-grid">
      <Button type="button" variant={kind === "pin" ? "primary" : "secondary"} onClick={() => { setKind("pin"); setDestination(state.default_board_id ?? ""); }}><Pin /> Save current website as a pin</Button>
      <Button type="button" variant={kind === "bookmark" ? "primary" : "secondary"} onClick={() => { setKind("bookmark"); setDestination(state.default_folder_id ?? ""); }}><Bookmark /> Bookmark current tab</Button>
    </div>
    <label className="keeper-label">Title<input className="keeper-native-input" required maxLength={2048} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
    <label className="keeper-label">Website URL<input className="keeper-native-input" required type="url" maxLength={8192} value={url} onChange={(event) => setUrl(event.target.value)} /></label>
    {kind === "pin" ? <>
      <label className="keeper-label">Board<select className="keeper-native-input" required value={destination} onChange={(event) => { setDestination(event.target.value); setSection(null); }}><option value="">Choose a board</option>{boards.map((summary) => <option key={summary.board.id} value={summary.board.id}>{summary.board.name}</option>)}</select></label>
      {board && board.sections.length > 0 ? <label className="keeper-label">Section<select className="keeper-native-input" value={section ?? ""} onChange={(event) => setSection(event.target.value || null)}><option value="">No section</option>{board.sections.filter((item) => !item.archived).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label> : null}
      {!state.default_board_id ? <p className="keeper-muted">Choose a board explicitly. Keeper never pins to a fallback board.</p> : null}
    </> : <label className="keeper-label">Folder<select className="keeper-native-input" value={destination} onChange={(event) => setDestination(event.target.value)}><option value="">Unsorted (Keeper only)</option>{folders.map((folder) => <option key={folder.chrome_id} value={folder.keeper_row_id!}>{folder.title}</option>)}</select></label>}
    <label className="keeper-label">Tags <span className="keeper-muted">Comma separated</span><Input value={tags} onChange={(event) => setTags(event.target.value)} /></label>
    <label className="keeper-label">Note<Textarea value={note} maxLength={20_000} onChange={(event) => setNote(event.target.value)} /></label>
    <ErrorNotice error={error} />
    <Button type="submit" loading={busy} disabled={!title || !url || (kind === "pin" && !destination)}>{existing ? "Retry save" : kind === "pin" ? "Save pin" : "Save bookmark"}</Button>
    <span className="keeper-muted">Saved means the hub accepted this item. Sync and metadata are reported separately.</span>
  </form>;
}
