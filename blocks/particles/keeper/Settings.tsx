import { ArrowRight, Cloud, Download, FileUp, Globe2, Images, Info, LockKeyhole, Upload } from "lucide-react";
import { Alert, Button, Card, CardContent, Field, Grid, Input, KeeperTransferStatus, PageHeader, Section, Select, Stack, Switch, Text } from "../../src";
import type { ScreenProps } from "./types";
import { Loading, LibraryError, StateNotice } from "./show";

export function ImportPage({ state, openDialog, toast }: ScreenProps) {
  if (state === "loading") return <Loading label="Preparing import" />;
  if (state === "error") return <LibraryError />;
  const status = state === "running" || state === "complete" || state === "failed";
  return <>
    <PageHeader title="Import bookmarks" description="Bring in Netscape bookmark HTML or Keeper JSON v1. Imported markup is always treated as text." />
    <Alert tone="info" icon title="Duplicate rows are preserved by default">Skip exact duplicates only if you explicitly choose it. Keeper never merges bookmark identities by normalized URL.</Alert>
    <Grid columns="main-side" gap="lg" className="mt-4">
      <Card><CardContent><Stack gap="md"><Field label="Bookmark file"><Input type="file" aria-label="Bookmark file" accept=".html,.json,text/html,application/json" /></Field><Field label="Destination folder"><Select defaultValue="folder-design" options={[{ value: "", label: "Unsorted" }, { value: "folder-design", label: "Work / Design systems" }, { value: "folder-reading", label: "Reading" }]} /></Field><label className="typ-body flex items-start gap-3"><Switch defaultChecked /><span><Text type="body-bold">Keep intentional duplicates</Text><Text variant="caption">Preserve rows with the same URL in different folders.</Text></span></label><label className="typ-body flex items-start gap-3"><Switch /><span><Text type="body-bold">Skip exact duplicates</Text><Text variant="caption">Only when you explicitly choose this option.</Text></span></label><Button onClick={() => openDialog("import-running")}><Upload /> Start import</Button></Stack></CardContent></Card>
      <Stack gap="lg">{status ? <KeeperTransferStatus kind="import" fileName="browser-bookmarks.html" state={state === "running" ? "running" : state === "failed" ? "failed" : "complete"} total={state === "complete" ? 128 : 240} completed={state === "running" ? 86 : state === "complete" ? 128 : 61} failed={state === "failed" ? 3 : 0} created={state === "complete" ? 121 : 58} skipped={state === "complete" ? 7 : 0} errors={state === "failed" ? [{ row: 42, code: "keeper.url_unsupported", message: "Only absolute HTTP(S) URLs are supported." }, { row: 67, code: "keeper.limit", message: "The folder name is too long." }] : []} /> : <Card><CardContent><Text as="h3" variant="heading">Checked before it is saved</Text><Text variant="caption" className="mt-2">Folder cycles, invalid URLs, text limits, and file size are validated before committed counts appear.</Text></CardContent></Card>}<Button variant="ghost" size="sm" align="start" onClick={() => toast("Mock only — no file was read or uploaded.", "info")}>About supported formats <Info /></Button></Stack>
    </Grid>
  </>;
}

export function ExportPage({ fixture, state, openDialog, toast }: ScreenProps) {
  if (state === "loading") return <Loading label="Preparing export" />;
  if (state === "error") return <LibraryError />;
  return <>
    <PageHeader title="Export your library" description="Download portable Netscape bookmark HTML or complete Keeper JSON v1 through an owner-checked, expiring link." />
    <Grid columns="main-side" gap="lg"><Card><CardContent><Stack gap="md"><Field label="Format"><Select defaultValue="html" options={[{ value: "html", label: "Netscape bookmark HTML" }, { value: "json", label: "Keeper JSON v1" }]} /></Field><Field label="Folder"><Select defaultValue="all" options={[{ value: "all", label: "Whole private library" }, ...fixture.folders.map((folder) => ({ value: folder.id, label: folder.name }))]} /></Field><label className="typ-body flex items-start gap-3"><Switch /><span><Text type="body-bold">Include archived rows</Text><Text variant="caption">Recovery data remains separate from ordinary exports.</Text></span></label><Button onClick={() => openDialog("export-running")}><Download /> Prepare export</Button></Stack></CardContent></Card>
    {state === "running" || state === "complete" ? <KeeperTransferStatus kind="export" fileName="keeper-bookmarks.html" state={state === "complete" ? "complete" : "running"} total={248} completed={state === "complete" ? 248 : 164} failed={0} onDownload={() => toast("Mock only — no real library was downloaded.", "info")} /> : <Card><CardContent><Text as="h3" variant="heading">Your data stays yours</Text><Text variant="caption" className="mt-2">Only completed jobs receive a short-lived download link. No permanent export URL is embedded in the page.</Text></CardContent></Card>}</Grid>
  </>;
}

export function SettingsPage({ fixture, state, go, toast }: ScreenProps) {
  if (state === "loading") return <Loading label="Loading Keeper settings" />;
  if (state === "error") return <LibraryError />;
  return <>
    <PageHeader title="Keeper settings" description="Personal workspace · private by default" />
    <StateNotice state={state} />
    <Stack gap="lg">
      <Section title="Saving and link health" description="Defaults for your private library">
        <Card><CardContent><Stack gap="md"><Field label="Default bookmark folder"><Select defaultValue="folder-design" options={fixture.folders.map((folder) => ({ value: folder.id, label: folder.name }))} /></Field><label className="typ-body flex items-start gap-3"><Switch defaultChecked /><span><Text type="body-bold">Fetch page titles and previews</Text><Text variant="caption">Your title and notes remain separate from fetched metadata.</Text></span></label><label className="typ-body flex items-start gap-3"><Switch defaultChecked /><span><Text type="body-bold">Check link health</Text><Text variant="caption">Report stale or unreachable links without deleting them.</Text></span></label><Button className="w-fit" onClick={() => toast("Settings saved in this preview.")}>Save preferences</Button></Stack></CardContent></Card>
      </Section>
      <Section title="Import and export"><Grid columns="auto-lg" gap="md">{[
        { icon: <FileUp />, title: "Import bookmarks", text: "Netscape HTML and Keeper JSON with checked progress.", action: "Import", path: "/keeper/import" },
        { icon: <Download />, title: "Export your library", text: "Owner-checked, expiring downloads in portable formats.", action: "Export", path: "/keeper/export" },
      ].map((item) => <Card key={item.title}><CardContent><span className="typ-body mb-2 block text-ion [&_svg]:size-5">{item.icon}</span><Text as="h3" variant="heading">{item.title}</Text><Text variant="caption" className="mt-1">{item.text}</Text><Button className="mt-3" variant="outline" size="sm" onClick={() => go(item.path)}>{item.action}<ArrowRight /></Button></CardContent></Card>)}</Grid></Section>
      <Section title="Connections and storage"><Card><CardContent><Stack gap="lg">{[
        { icon: <Globe2 />, title: "Chrome synchronization", text: "Selected roots only, explicit conflict choices, revocable limited credentials." },
        { icon: <Images />, title: "Authenticated, short-lived assets", text: "Missing or pending favicons and preview images use neutral placeholders." },
        { icon: <Cloud />, title: "Online web library", text: "No offline web data cache. Native apps keep encrypted local replicas separately." },
        { icon: <LockKeyhole />, title: "Private by default", text: "Only board members see board content. Your bookmark library stays personal." },
      ].map((item) => <div key={item.title} className="flex items-start gap-3"><span className="typ-body mt-0.5 text-ink-muted [&_svg]:size-5">{item.icon}</span><div><Text type="body-bold">{item.title}</Text><Text variant="caption">{item.text}</Text></div></div>)}</Stack></CardContent></Card></Section>
    </Stack>
  </>;
}

