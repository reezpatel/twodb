import { messageOf, useToasts } from "@twodb/app-kit";
import { Alert, Badge, Button, Card, CardContent, Field, Page, PageHeader, Select, Stack, Switch, Text } from "@twodb/blocks";
import { Archive, Cloud, Database, Download, FileUp, Images, Info, Keyboard, Save, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { useKeeper } from "../context.tsx";
import { useLibrary, useOnline, useRefresh, useStart } from "../hooks.ts";
import type { BoardId, FolderId, PreferenceRow } from "../types.ts";
import { ProblemPage } from "../parts/Status.tsx";

export function SettingsPage() {
  const start = useStart();
  const library = useLibrary();
  const online = useOnline();
  const { data, me, demo } = useKeeper();
  const refresh = useRefresh();
  const navigate = useNavigate();
  const { toast } = useToasts();
  const [board, setBoard] = useState<string | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [health, setHealth] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (start.error && !start.data) return <ProblemPage error={start.error} retry={() => void start.refetch()} />;
  const preference = start.data?.preference;
  const values = { board: board ?? preference?.default_board_id ?? "", folder: folder ?? preference?.default_folder_id ?? "", health: health ?? preference?.health_checks ?? true };
  const save = async () => {
    if (!preference) { setError("No preference row is available yet. Refresh after the Keeper contract creates your initial settings."); return; }
    setBusy(true); setError("");
    try { const next: PreferenceRow = { ...preference, default_board_id: (values.board || null) as BoardId | null, default_folder_id: (values.folder || null) as FolderId | null, health_checks: values.health }; await data.savePreference(next); await refresh(); toast(demo ? "Defaults saved in the labelled demo." : "Keeper defaults saved."); setBoard(null); setFolder(null); setHealth(null); }
    catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  };
  return (
    <Page width="narrow" padding="lg" className="mx-auto">
      <PageHeader title="Keeper settings" description={me.workspace_name} />
      <Stack gap="md">
        <Alert tone={demo ? "info" : online ? "success" : "warning"} icon title={demo ? "Labelled in-memory demo" : online ? "Connected for online Keeper work" : "You appear to be offline"}>{demo ? "Data and writes exist only in this JavaScript session. Nothing here represents a hub acknowledgement or durable save." : online ? "Reads and writes use the current workspace’s checked TwoDB connection. Browser storage is not a Keeper outbox." : "Reconnect before saving. Unsaved form text remains open; the web app has no durable offline replica."}</Alert>
        {error ? <Alert tone="danger" title="Settings were not saved">{error}</Alert> : null}
        <Card><CardContent className="p-5"><Stack gap="md"><div><Text as="h2" variant="heading">Quick-add defaults</Text><Text variant="caption">These are starting choices, not silent fallbacks. Every save still names its destination.</Text></div>
          <Field label="Default board"><Select value={values.board} onValueChange={setBoard} options={[{ value: "", label: "No default" }, ...(start.data?.boards ?? []).filter((b) => !b.board.archived).map((b) => ({ value: b.board.id as string, label: b.board.name, description: b.board.kind }))]} /></Field>
          <Field label="Default bookmark folder"><Select value={values.folder} onValueChange={setFolder} disabled={!library.data} options={[{ value: "", label: "Unsorted" }, ...(library.data?.folders ?? []).filter((f) => !f.archived).map((f) => ({ value: f.id as string, label: f.name }))]} /></Field>
          {library.error ? <Text role="alert" variant="danger">{messageOf(library.error)}</Text> : null}
          <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-md border border-outline p-3"><Switch checked={values.health} onCheckedChange={setHealth} /><span><Text type="body-bold">Check link health</Text><Text variant="caption">Health is independent of metadata fetching. A dead-link report never deletes or changes your URL.</Text></span></label>
          <Button loading={busy} disabled={!preference} onClick={() => void save()}><Save /> Save defaults</Button>
          {!preference && !start.isPending ? <Text variant="caption">No preference row yet. The initial row must be created through the checked contract, not invented in browser storage.</Text> : null}
        </Stack></CardContent></Card>
        <Card><CardContent className="p-5"><Stack gap="md"><Text as="h2" variant="heading">Data, archive & portability</Text>
          <Action icon={<FileUp />} title="Import bookmarks" text="Netscape HTML and Keeper JSON v1 with checked progress and result counts." onClick={() => navigate("/import")} action="Import" />
          <Action icon={<Download />} title="Export your library" text="Owner-checked, expiring downloads. Select a folder and whether archived rows are included." onClick={() => navigate("/export")} action="Export" />
          <Action icon={<Archive />} title="Deleted & archived" text="Recover private bookmarks/folders and visible board content with original-location checks." onClick={() => navigate("/deleted")} action="Review" />
        </Stack></CardContent></Card>
        <Card><CardContent className="p-5"><Stack gap="md"><div><Text as="h2" variant="heading">Link metadata & asset cache</Text><Text variant="caption">Server-maintained projections never replace your title, note or tags.</Text></div>
          <InfoRow icon={<Images />} title="Authenticated, short-lived assets">Lists request favicon display assets; details may request an Open Graph image through keeper.asset.url. Missing or pending bytes use neutral placeholders, not fake previews.</InfoRow>
          <InfoRow icon={<Cloud />} title="No web asset byte cache">The browser may keep ordinary in-memory responses for this session. There is no persistent Keeper IndexedDB/localStorage cache or service-worker outbox. Native apps own encrypted on-demand asset caching.</InfoRow>
          <InfoRow icon={<Database />} title="Privacy boundaries">Canonical link cache rows are server-only. Private bookmark tags/folders stay private; board content is visible only to explicit members.</InfoRow>
        </Stack></CardContent></Card>
        <Card><CardContent className="p-5"><Stack gap="md"><Text as="h2" variant="heading">Connection & recovery</Text><InfoRow icon={<ShieldCheck />} title="Authorization is not sync success">Metadata pending/failed and Chrome reconciliation are separate states. 403 Keeper denials do not erase a session; retryable network failures do not imply revoked access.</InfoRow><InfoRow icon={<Keyboard />} title="Keyboard access">Press c for Quick add, / to focus page search, and g then b for Boards or g then k for Bookmarks. Every drag/order action has button equivalents.</InfoRow><Badge size="sm" className="w-fit" icon={<Info />}>Schema and method names follow the reviewed Keeper plan</Badge></Stack></CardContent></Card>
      </Stack>
    </Page>
  );
}
function Action({ icon, title, text, action, onClick }: { icon: ReactNode; title: string; text: string; action: string; onClick: () => void }) { return <div className="flex flex-col gap-3 border-t border-outline pt-3 first:border-0 first:pt-0 sm:flex-row sm:items-center"><span className="text-ink-muted [&_svg]:size-5">{icon}</span><div className="min-w-0 flex-1"><Text type="body-bold">{title}</Text><Text variant="caption">{text}</Text></div><Button variant="outline" size="sm" onClick={onClick}>{action}</Button></div>; }
function InfoRow({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) { return <div className="flex gap-3"><span className="mt-0.5 shrink-0 text-ink-muted [&_svg]:size-5">{icon}</span><div><Text type="body-bold">{title}</Text><Text variant="caption" className="mt-1 leading-5">{children}</Text></div></div>; }
