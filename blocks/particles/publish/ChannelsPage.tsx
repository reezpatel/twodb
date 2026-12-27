import { Clock3, Copy, GitBranch, Globe2, Plus, Rocket, Trash2 } from "lucide-react";
import { useState } from "react";
import { Alert, Badge, Button, Card, CardContent, EmptyState, Field, FormDialog, Input, PageHeader, Row, Rows, Select, Stack, Text } from "../../src";
import { open } from "../particle";
import { ConfirmDialog } from "../../elements/confirm-dialog";
import { useMockCall } from "../parts/loaded";
import { useToast } from "../parts/toasts";
import { channels } from "./mock";
import { LoadingScreen, PublicLink, StateBadge } from "./show";
import type { ScreenProps } from "./types";

export function ChannelsPage({ state, dialog, onDialog }: ScreenProps) {
  const toast = useToast();
  const create = useMockCall(() => { toast("Mock preview created. Nothing was deployed.", "info"); onDialog(null); });
  if (state === "loading") return <LoadingScreen />;
  return <>
    <PageHeader title="Channels & previews" description="Try the next version at its own address. Production stays exactly where it is." actions={<Button size="sm" onClick={() => onDialog("new")}><Plus /> New preview</Button>} />
    {state === "error" ? <Alert tone="danger" icon title="Channels could not be loaded" action={{ label: "Try again", onClick: () => {} }}>Public previews continue to work until they expire.</Alert> : null}
    {state === "empty" ? <EmptyState icon={<GitBranch />} title="A safe place to try what comes next" description="Create a preview with an expiry, then deploy a finished build to it. Your live website is untouched." action={<Button onClick={() => onDialog("new")}><Plus /> Create preview</Button>} /> : state !== "error" ? <Stack gap="xl">
      <Card hatched><CardContent><Stack direction="row" align="center" gap="md" wrap><span role="presentation" className="grid size-11 place-items-center rounded-md bg-success/10 text-success"><Rocket /></span><Stack gap="xs" grow="wide"><Stack direction="row" gap="sm" align="center"><Text type="heading-5">Live</Text><StateBadge state="live" /></Stack><PublicLink host="acme-studio.sites.twodb.io" /></Stack><Stack align="end" gap="xs"><Text type="body-bold">Release #24</Text><Text type="caption">18 minutes ago</Text></Stack><Button size="sm" variant="secondary" onClick={() => open("/publish/sites/acme/releases/r24")}>Inspect release</Button></Stack></CardContent></Card>
      <Stack gap="sm"><Stack gap="xs"><Text type="heading-5">Preview channels</Text><Text type="body-muted">Every preview has an expiry. Custom domains always serve Live.</Text></Stack><Rows>{channels.filter((channel) => channel.kind === "preview").map((channel) => <Row key={channel.id} media={<GitBranch />} title={channel.name} badges={<StateBadge state={channel.expires === "Expired yesterday" ? "expired" : "preview"} />} description={<Stack gap="xs"><PublicLink host={channel.host} /><span>Release #{channel.release} · {channel.updated}</span></Stack>} actions={<><Badge size="sm" tone={channel.expires === "Expired yesterday" ? "danger" : "neutral"} icon={<Clock3 />}>{channel.expires}</Badge><Button size="iconSm" variant="ghost" aria-label={`Copy ${channel.name} address`} onClick={() => { void navigator.clipboard?.writeText(`https://${channel.host}`); toast("Preview address copied."); }}><Copy /></Button><Button size="iconSm" variant="ghost" aria-label={`Delete ${channel.name}`} onClick={() => onDialog("delete")}><Trash2 /></Button></>} />)}</Rows></Stack>
      <Alert tone="neutral" icon>Promotion changes one channel pointer. Rolling back later is immediate and does not rebuild files.</Alert>
    </Stack> : null}
    {dialog === "new" ? <FormDialog open onOpenChange={(open) => !open && onDialog(null)} title="Create a preview" description="A separate public address for a release. It must have an expiry." submitLabel="Create preview" busy={create.busy} onSubmit={create.run}><NewPreviewFields /></FormDialog> : null}
    {dialog === "delete" ? <ConfirmDialog open tone="danger" onOpenChange={(open) => !open && onDialog(null)} title="Delete this preview?" description="Its address stops serving. The release and every other channel remain unchanged." confirmLabel="Delete preview" onConfirm={create.run} busy={create.busy} /> : null}
  </>;
}

function NewPreviewFields() {
  const [name, setName] = useState("design-review");
  const [expiry, setExpiry] = useState("7");
  return <><Field label="Preview name" hint="Lowercase letters, numbers, and dashes."><Input autoFocus value={name} onChange={(event) => setName(event.target.value)} /></Field><Field label="Expires after"><Select value={expiry} onValueChange={setExpiry} options={[{ value: "1", label: "1 day" }, { value: "7", label: "7 days" }, { value: "30", label: "30 days" }]} /></Field><Field label="Preview address"><div className="flex items-center gap-2 rounded-sm border border-outline bg-elevation-3 px-3 py-2"><Globe2 className="size-4 shrink-0" /><Text type="code" wrap="anywhere">{name || "preview"}--acme-studio.sites.twodb.io</Text></div></Field></>;
}
