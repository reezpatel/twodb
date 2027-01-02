import { messageOf, useToasts } from "@twodb/app-kit";
import { Alert, Badge, Button, Card, CardContent, Field, OpenRow, OpenRows, Page, PaneHead, Section, Select, Stack, Switch, Text, useLargeViewport } from "@twodb/blocks";
import { Archive, Cloud, Database, Download, FileUp, Globe2, Images, Info, Keyboard, Save, ShieldCheck, SlidersHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router";
import { useKeeper } from "../context.tsx";
import { useLibrary, useOnline, useRefresh, useStart } from "../hooks.ts";
import type { BoardId, FolderId, PreferenceRow } from "../types.ts";
import { ProblemPage } from "../parts/Status.tsx";
import { DeletedPage } from "./DeletedPage.tsx";
import { ExportPage } from "./ExportPage.tsx";
import { ImportPage } from "./ImportPage.tsx";
import { ProfilesPage } from "./ProfilesPage.tsx";

const PARTS = [
  { id: "general", label: "General", about: "Quick-add defaults, links and privacy", icon: <SlidersHorizontal /> },
  { id: "chrome", label: "Chrome sync", about: "Profiles, selected folders and conflicts", icon: <Globe2 /> },
  { id: "deleted", label: "Deleted & archived", about: "Recover private bookmarks and folders", icon: <Archive /> },
  { id: "import", label: "Import", about: "Netscape HTML and Keeper JSON", icon: <FileUp /> },
  { id: "export", label: "Export", about: "Portable, owner-checked downloads", icon: <Download /> },
];

export function SettingsPage({ above, links = [] }: { above?: ReactNode; links?: { id: string; label: string; icon: ReactNode; onSelect: () => void }[] }) {
  const large = useLargeViewport();
  const navigate = useNavigate();
  const { part: requested } = useParams();
  const part = PARTS.find((item) => item.id === requested);
  if (requested && !part) return <Navigate to="/settings" replace />;
  const selected = part?.id ?? "general";
  return <div data-slot="keeper-settings" className="flex min-h-0 min-w-0 flex-1">
    <section data-slot="keeper-settings-list" aria-label="Settings sections" className={`${large ? "flex w-[20rem] shrink-0 border-r border-outline xl:w-[22rem]" : part ? "hidden" : "flex flex-1"} min-h-0 min-w-0 flex-col`}>
      <PaneHead level={1} title="Settings" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <OpenRows label="Settings">
          {PARTS.map((item) => <OpenRow key={item.id} title={item.label} description={item.about} media={item.icon} active={item.id === selected} onOpen={() => void navigate(`/settings/${item.id}`)} />)}
        </OpenRows>
        <Stack gap="sm" padding="md">
          {above}
          {links.map((link) => <Button key={link.id} variant="ghost" align="start" onClick={link.onSelect}>{link.icon} {link.label}</Button>)}
        </Stack>
      </div>
    </section>
    <section data-slot="keeper-settings-detail" className={`${large || part ? "flex flex-1" : "hidden"} min-h-0 min-w-0 flex-col`}>
      <PaneHead title={part?.label ?? "General"} onBack={() => void navigate("/settings")} />
      {selected === "general" ? <Page as="div" width="narrow" padding="md"><GeneralSettings /></Page> : null}
      {selected === "chrome" ? <ProfilesPage embedded /> : null}
      {selected === "deleted" ? <DeletedPage embedded /> : null}
      {selected === "import" ? <ImportPage embedded /> : null}
      {selected === "export" ? <ExportPage embedded /> : null}
    </section>
  </div>;
}

function GeneralSettings() {
  const start = useStart();
  const library = useLibrary();
  const online = useOnline();
  const { data, demo } = useKeeper();
  const refresh = useRefresh();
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
  return <Stack gap="lg">
    <Alert tone={demo ? "info" : online ? "success" : "warning"} icon title={demo ? "Labelled in-memory demo" : online ? "Connected for online Keeper work" : "You appear to be offline"}>{demo ? "Data and writes exist only in this JavaScript session. Nothing here represents a hub acknowledgement or durable save." : online ? "Reads and writes use the current workspace’s checked TwoDB connection. Browser storage is not a Keeper outbox." : "Reconnect before saving. Unsaved form text remains open; the web app has no durable offline replica."}</Alert>
    {error ? <Alert tone="danger" title="Settings were not saved">{error}</Alert> : null}
    <Section title="Quick-add defaults" description="These are starting choices, not silent fallbacks. Every save still names its destination.">
      <Card><CardContent className="p-5"><Stack gap="md">
        <Field label="Default board"><Select value={values.board} onValueChange={setBoard} options={[{ value: "", label: "No default" }, ...(start.data?.boards ?? []).filter((b) => !b.board.archived).map((b) => ({ value: b.board.id as string, label: b.board.name, description: b.board.kind }))]} /></Field>
        <Field label="Default bookmark folder"><Select value={values.folder} onValueChange={setFolder} disabled={!library.data} options={[{ value: "", label: "Unsorted" }, ...(library.data?.folders ?? []).filter((f) => !f.archived).map((f) => ({ value: f.id as string, label: f.name }))]} /></Field>
        {library.error ? <Text role="alert" variant="danger">{messageOf(library.error)}</Text> : null}
        <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-md border border-outline p-3"><Switch checked={values.health} onCheckedChange={setHealth} /><span><Text type="body-bold">Check link health</Text><Text variant="caption">Health is independent of metadata fetching. A dead-link report never deletes or changes your URL.</Text></span></label>
        <Button loading={busy} disabled={!preference} onClick={() => void save()}><Save /> Save defaults</Button>
        {!preference && !start.isPending ? <Text variant="caption">No preference row yet. The initial row must be created through the checked contract, not invented in browser storage.</Text> : null}
      </Stack></CardContent></Card>
    </Section>
    <Section title="Link metadata & asset cache" description="Server-maintained projections never replace your title, note or tags.">
      <Card><CardContent className="p-5"><Stack gap="lg">
        <InfoRow icon={<Images />} title="Authenticated, short-lived assets">Lists request favicon display assets; details may request an Open Graph image through keeper.asset.url. Missing or pending bytes use neutral placeholders, not fake previews.</InfoRow>
        <InfoRow icon={<Cloud />} title="No web asset byte cache">The browser may keep ordinary in-memory responses for this session. There is no persistent Keeper IndexedDB/localStorage cache or service-worker outbox. Native apps own encrypted on-demand asset caching.</InfoRow>
        <InfoRow icon={<Database />} title="Privacy boundaries">Canonical link cache rows are server-only. Private bookmark folders stay private; board content is visible only to explicit members.</InfoRow>
      </Stack></CardContent></Card>
    </Section>
    <Section title="Connection & recovery">
      <Card><CardContent className="p-5"><Stack gap="lg">
        <InfoRow icon={<ShieldCheck />} title="Authorization is not sync success">Metadata pending/failed and Chrome reconciliation are separate states. 403 Keeper denials do not erase a session; retryable network failures do not imply revoked access.</InfoRow>
        <InfoRow icon={<Keyboard />} title="Keyboard access">Press c for Quick add, / to focus page search, and g then b for Boards or g then k for Bookmarks. Every drag/order action has button equivalents.</InfoRow>
        <Badge size="sm" className="w-fit" icon={<Info />}>Schema and method names follow the reviewed Keeper plan</Badge>
      </Stack></CardContent></Card>
    </Section>
  </Stack>;
}

function InfoRow({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) { return <div className="flex gap-3"><span className="mt-0.5 shrink-0 text-ink-muted [&_svg]:size-5">{icon}</span><div><Text type="body-bold">{title}</Text><Text variant="caption" className="mt-1 leading-5">{children}</Text></div></div>; }
