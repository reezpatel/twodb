import { ArrowRight, CheckCircle2, Download, FileCode2, FileImage, History, PackageCheck, Rocket, RotateCcw, ShieldCheck, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, CopyField, EmptyState, Fact, FormDialog, Facts, Field, Figure, Figures, Grid, Meter, PageHeader, Row, Rows, Section, Select, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text } from "../../src";
import { open } from "../particle";
import { ConfirmDialog } from "../../elements/confirm-dialog";
import { useMockCall } from "../parts/loaded";
import { useToast } from "../parts/toasts";
import { channels, files, preparing, releases } from "./mock";
import { bytes, LoadingScreen, Missing, SourceBadge, StateBadge } from "./show";
import type { Release, ScreenProps } from "./types";

export function ReleasesPage({ state }: ScreenProps) {
  const [filter, setFilter] = useState("");
  if (state === "loading") return <LoadingScreen />;
  const all = state === "preparing" ? [preparing, ...releases] : releases;
  const shown = state === "empty" ? [] : all.filter((release) => !filter || release.state === filter);
  return <>
    <PageHeader title="Releases" description="Every version, exactly as it was shipped. Roll forward or back without rebuilding." actions={<Select aria-label="Filter by release state" value={filter} onValueChange={setFilter} options={[{ value: "", label: "All states" }, { value: "ready", label: "Ready" }, { value: "preparing", label: "Preparing" }, { value: "failed", label: "Failed" }]} />} />
    {state === "error" ? <Alert tone="danger" icon title="Release history could not be loaded" action={{ label: "Try again", onClick: () => {} }}>The live channel is not affected.</Alert> : null}
    {state !== "error" ? shown.length ? <Card><Table><TableHeader><TableRow><TableHead>Release</TableHead><TableHead>Deployment</TableHead><TableHead>Source</TableHead><TableHead>Created</TableHead><TableHead align="end">Files</TableHead><TableHead><span className="sr-only">Open</span></TableHead></TableRow></TableHeader><TableBody>{shown.map((release) => <TableRow key={release.id}><TableCell><Stack direction="row" gap="sm" align="center"><Button variant="link" size="sm" onClick={() => open(`/publish/sites/acme/releases/${release.id}`)}>#{release.number}</Button><StateBadge state={release.state} />{release.channels.includes("Live") ? <Badge tone="success" size="sm">Live</Badge> : null}{release.kept ? <Badge size="sm">Kept</Badge> : null}</Stack></TableCell><TableCell wrap><Text type="body-bold">{release.message}</Text><Text type="caption">{release.author}</Text></TableCell><TableCell><SourceBadge source={release.source} /></TableCell><TableCell>{release.created}</TableCell><TableCell align="end">{release.files}<Text type="caption">{bytes(release.size)}</Text></TableCell><TableCell><Button size="iconSm" variant="ghost" aria-label={`Inspect release ${release.number}`} onClick={() => open(`/publish/sites/acme/releases/${release.id}`)}><ArrowRight /></Button></TableCell></TableRow>)}</TableBody></Table></Card> : <EmptyState icon={<History />} title={filter ? `No ${filter} releases` : "No releases yet"} description={filter ? "Choose another state to see the rest of the history." : "Your first finished build will become immutable release #1."} action={!filter ? <Button asChild><a href="#/publish/sites/acme/deploy">Deploy a build <ArrowRight /></a></Button> : <Button variant="secondary" onClick={() => setFilter("")}>Clear filter</Button>} /> : null}
    <Text type="caption">Retention removes unused old releases over time. A release marked Kept is not collected.</Text>
  </>;
}

export function ReleaseDetailsPage({ id, state, dialog, onDialog }: ScreenProps & { id: string }) {
  const release = [...releases, preparing].find((item) => item.id === id || String(item.number) === id);
  if (state === "loading") return <LoadingScreen />;
  if (!release) return <Missing what="release" />;
  return <Release release={release} state={state} dialog={dialog} onDialog={onDialog} query={new URLSearchParams()} />;
}

function Release({ release, state, dialog, onDialog }: ScreenProps & { release: Release }) {
  const [channel, setChannel] = useState("live");
  const toast = useToast();
  const promote = useMockCall(() => { toast("Mock only: no channel was changed.", "info"); onDialog(null); });
  const current = release.channels.includes("Live");
  return <>
    <PageHeader eyebrow={<Button asChild variant="link" size="sm"><a href="#/publish/sites/acme/releases">Releases</a></Button>} title={`Release #${release.number}`} badges={<StateBadge state={release.state} />} description={release.message || "No deployment note"} actions={<Stack direction="row" gap="sm" wrap><Button variant="secondary" size="sm" onClick={() => onDialog("manifest")}><Download /> Manifest</Button>{release.state === "ready" && !current ? <Button size="sm" onClick={() => onDialog(current ? "rollback" : "promote")}><Rocket /> Promote</Button> : null}{release.state === "failed" ? <Button size="sm" onClick={() => toast("Mock preparation retry started.", "info")}><RotateCcw /> Retry preparation</Button> : null}</Stack>} />
    {state === "error" ? <Alert tone="danger" icon title="The release details could not be refreshed">Files already deployed are unaffected.</Alert> : null}
    {current ? <Alert tone="success" icon={<CheckCircle2 />} title="This release is live">Your production addresses serve this exact set of files and configuration.</Alert> : null}
    {release.state === "failed" ? <Alert tone="danger" icon title="This release never went public">{release.error}</Alert> : null}
    {release.state === "preparing" ? <Card><CardContent><Meter label="Preparing files and compressed variants" part={release.progress} value="126 / 186 files" hint="It can be promoted after every file is ready." /></CardContent></Card> : null}
    <Figures><Figure label="Source" value={<SourceBadge source={release.source} />} hint={release.author} /><Figure label="Files" value={release.files} hint={bytes(release.size)} /><Figure label="Created" value={release.created.split(",")[0]} hint={release.created.includes(",") ? release.created.split(",")[1] : "Today"} /><Figure label="Configuration" value="Frozen" hint="Included in this snapshot" /></Figures>
    <Grid columns="main-side" gap="xl" className="mt-6">
      <Section title="Files in this release" description="Immutable content, identified by SHA-256.">
        <Card><Table><TableHeader><TableRow><TableHead>Path</TableHead><TableHead>Content type</TableHead><TableHead align="end">Original</TableHead><TableHead align="end">Brotli</TableHead></TableRow></TableHeader><TableBody>{files.map((file) => <TableRow key={file.path}><TableCell wrap><Stack direction="row" gap="sm" align="center">{file.kind.startsWith("image") ? <FileImage className="size-4" /> : <FileCode2 className="size-4" />}<code>{file.path}</code></Stack></TableCell><TableCell>{file.kind}</TableCell><TableCell align="end">{bytes(file.size)}</TableCell><TableCell align="end">{bytes(file.compressed)}</TableCell></TableRow>)}</TableBody></Table><CardContent><Text type="caption">6 of {release.files} files · Search and pagination are part of the production workflow.</Text></CardContent></Card>
      </Section>
      <Stack gap="lg">
        <Card><CardHeader><CardTitle>Where it is served</CardTitle></CardHeader><CardContent>{release.channels.length ? <Rows>{release.channels.map((name) => <Row key={name} media={<Rocket />} title={name} badges={<StateBadge state={name === "Live" ? "live" : "preview"} />} description={name === "Live" ? "acme-studio.sites.twodb.io" : `${name.toLowerCase()}--acme-studio.sites.twodb.io`} />)}</Rows> : <EmptyState size="sm" icon={<PackageCheck />} title="Not on a channel" description="Promote it to make this snapshot public." />}</CardContent></Card>
        <Facts label="Immutable release details"><Fact name="Manifest SHA-256" font="mono">b3f4c8d1…a18e42c0</Fact><Fact name="Configuration SHA-256" font="mono">91ca728e…1b8dd905</Fact><Fact name="Retention">{release.kept ? "Kept indefinitely" : "Standard retention"}</Fact></Facts>
      </Stack>
    </Grid>
    {dialog === "manifest" ? <Manifest release={release} onClose={() => onDialog(null)} /> : null}
    {dialog === "promote" || dialog === "rollback" ? <ConfirmDialog open onOpenChange={(open) => !open && onDialog(null)} title={dialog === "rollback" ? `Roll back Live to release #${release.number}?` : `Promote release #${release.number}?`} description={`The chosen channel will point to #${release.number} after confirmation. This release and its configuration are not modified.`} confirmLabel={dialog === "rollback" ? "Roll back Live" : "Promote release"} busy={promote.busy} onConfirm={promote.run}><Field label="Destination"><Select value={channel} onValueChange={setChannel} options={channels.filter((item) => item.kind === "live" || item.expires !== "Expired yesterday").map((item) => ({ value: item.id, label: item.kind === "live" ? "Live · production" : `${item.name} · preview`, description: `Currently release #${item.release ?? "none"}` }))} /></Field><Alert tone={channel === "live" ? "warning" : "neutral"} icon={channel === "live" ? <TriangleAlert /> : <ShieldCheck />}>{channel === "live" ? "Active custom domains serve Live and will change immediately. The previous release stays available." : "Only this preview address changes."}</Alert></ConfirmDialog> : null}
  </>;
}

function Manifest({ release, onClose }: { release: Release; onClose: () => void }) {
  return <FormDialog open size="lg" onOpenChange={(open) => !open && onClose()} title={`Manifest · release #${release.number}`} description="The content inventory that makes this release reproducible and verifiable." submitLabel="Done" onSubmit={onClose}><CopyField label="Manifest SHA-256" value="b3f4c8d1e8a2c04bd0b4ff31f4a1e6d690ea4a71977fc3af84837e8b89a18e42c0" /><div className="overflow-hidden rounded-sm border border-outline bg-elevation-3 p-3"><pre tabIndex={0} role="region" aria-label="Release manifest JSON" className="typ-code overflow-x-auto whitespace-pre-wrap">{JSON.stringify({ version: 1, release: release.number, files: files.map(({ path, size }) => ({ path, sha256: "9b0c…e12a", size })) }, null, 2)}</pre></div></FormDialog>;
}
