import { AlertTriangle, ArrowRight, Check, Clock3, Globe2, LockKeyhole, Plus, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, CopyField, EmptyState, Field, FormDialog, Grid, Input, PageHeader, Stack, Text } from "../../src";
import { ConfirmDialog } from "../../elements/confirm-dialog";
import { useMockCall } from "../parts/loaded";
import { useToast } from "../parts/toasts";
import { domains } from "./mock";
import { LoadingScreen, StateBadge } from "./show";
import type { Domain, ScreenProps } from "./types";

export function DomainsPage({ state, dialog, onDialog }: ScreenProps) {
  const toast = useToast();
  const check = useMockCall(() => toast("Mock check complete. DNS records were not actually queried.", "info"));
  if (state === "loading") return <LoadingScreen />;
  const shown = state === "empty" ? [] : domains;
  return <>
    <PageHeader title="Custom domains" description="Your name, your website. Publish checks ownership and routing before requesting a certificate." actions={<Button size="sm" onClick={() => onDialog("add")}><Plus /> Add domain</Button>} />
    {state === "error" ? <Alert tone="danger" icon title="Domain status could not be loaded">Existing certificates and routing continue without interruption.</Alert> : null}
    {state !== "error" ? shown.length ? <Stack gap="lg">{shown.map((domain) => <DomainCard key={domain.id} domain={domain} checking={check.busy} onCheck={check.run} onDialog={onDialog} />)}</Stack> : <EmptyState icon={<Globe2 />} title="Use your own address" description="Add a custom domain, verify a TXT record, then point its DNS at this site. Built-in addresses keep working." action={<Button onClick={() => onDialog("add")}><Plus /> Add a domain</Button>} /> : null}
    <Card><CardContent><Stack direction="row" gap="sm" align="start"><LockKeyhole className="mt-0.5 size-4 shrink-0" /><Stack gap="xs"><Text type="body-bold">HTTPS, taken care of</Text><Text type="caption">Certificates are requested after ownership and routing pass. Renewal and retries happen automatically. Private keys stay encrypted on the server.</Text></Stack></Stack></CardContent></Card>
    {dialog === "add" ? <AddDomain onClose={() => onDialog(null)} error={state === "invalid"} /> : null}
    {dialog === "dns" ? <DnsDialog onClose={() => onDialog(null)} failed={state === "failed"} /> : null}
    {dialog === "remove" ? <ConfirmDialog open tone="danger" onOpenChange={(open) => !open && onDialog(null)} title="Remove studio.acme.site?" description="This address will stop serving your website. Your built-in address and other custom domains are not changed." confirmLabel="Remove domain" onConfirm={() => { toast("Mock only: the domain remains.", "info"); onDialog(null); }} /> : null}
  </>;
}

function DomainCard({ domain, checking, onCheck, onDialog }: { domain: Domain; checking: boolean; onCheck: () => void; onDialog: (dialog: string) => void }) {
  const working = domain.state === "active";
  return <Card hatched={!working}><CardHeader><Stack direction="row" gap="md" align="center" wrap><Globe2 className="size-5" /><Stack gap="xs" grow="wide"><Stack direction="row" gap="sm" align="center" wrap><CardTitle>{domain.hostname}</CardTitle><StateBadge state={domain.state} /></Stack><Text type="caption">Serves Live · release #24</Text></Stack><Button size="sm" variant="secondary" loading={checking} onClick={onCheck}><RefreshCw /> Check DNS</Button><Button size="iconSm" variant="ghost" aria-label={`Remove ${domain.hostname}`} onClick={() => onDialog("remove")}><Trash2 /></Button></Stack></CardHeader><CardContent><Stack gap="lg">
    {domain.error ? <Alert tone="danger" icon title="This domain is not serving traffic">{domain.error}</Alert> : null}
    <Grid columns={3} gap="md"><DnsStep title="Ownership" done={working} active={!working} text={working ? "TXT record verified" : "TXT record found"} /><DnsStep title="DNS route" done={working} text={working ? "Points to Publish" : "CNAME needs updating"} /><DnsStep title="Certificate" done={working} text={working ? "Active · renews automatically" : "Waiting for DNS route"} /></Grid>
    {working ? <Stack direction="row" gap="sm" align="center" wrap><Badge tone="success" size="sm" icon={<ShieldCheck />}>HTTPS active</Badge><Text type="caption">Checked {domain.checked} · Certificate valid for 78 days</Text></Stack> : <Button variant="secondary" size="sm" onClick={() => onDialog("dns")}>Show DNS records <ArrowRight /></Button>}
  </Stack></CardContent></Card>;
}

function DnsStep({ title, text, done, active }: { title: string; text: string; done: boolean; active?: boolean }) {
  return <Stack direction="row" gap="sm" align="start"><span className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full ${done ? "bg-success typ-inverse" : active ? "bg-warning typ-inverse" : "bg-elevation-3"}`}>{done ? <Check className="size-3" /> : active ? <AlertTriangle className="size-3" /> : <Clock3 className="size-3" />}</span><Stack gap="xs"><Text type="body-bold">{title}</Text><Text type="caption">{text}</Text></Stack></Stack>;
}

function AddDomain({ onClose, error }: { onClose: () => void; error: boolean }) {
  const toast = useToast();
  const [hostname, setHostname] = useState("");
  const save = useMockCall(() => { toast("Mock domain added. No DNS lookup was made.", "info"); onClose(); });
  return <FormDialog open onOpenChange={(open) => !open && onClose()} title="Add a custom domain" description="Start with the hostname. Publish will give you the exact DNS records to add." submitLabel="Continue to DNS setup" submitDisabled={!hostname.trim()} busy={save.busy} error={error ? "Enter a valid hostname without a protocol or path." : undefined} onSubmit={save.run}><Field label="Domain" hint="For example, www.example.com. Only the live channel is served."><Input autoFocus font="mono" value={hostname} onChange={(event) => setHostname(event.target.value)} placeholder="www.example.com" /></Field><Alert tone="neutral" icon>You will prove ownership before this domain can receive traffic.</Alert></FormDialog>;
}

function DnsDialog({ onClose, failed }: { onClose: () => void; failed: boolean }) {
  const check = useMockCall(onClose);
  return <FormDialog open size="lg" onOpenChange={(open) => !open && onClose()} title="Connect studio.acme.site" description="Add both records at your DNS provider. Ownership is checked separately from routing." submitLabel="Check DNS again" onSubmit={check.run} busy={check.busy} error={failed ? "Ownership passed, but the CNAME still points elsewhere. No certificate was requested." : undefined}><Stack gap="lg"><Stack gap="sm"><Text type="label">1. Prove that you own this domain</Text><CopyField label="TXT record name" value="_twodb-publish.studio.acme.site" /><CopyField label="TXT record value" value="twodb-site-verification=acme_9f4a72c81e" /></Stack><Stack gap="sm"><Text type="label">2. Route visitors to this website</Text><CopyField label="CNAME record name" value="studio.acme.site" /><CopyField label="CNAME record value" value="acme-studio.sites.twodb.io" /></Stack><Alert tone="neutral" icon>DNS changes can take time to appear. Publish retries safely; you do not need to keep this dialog open.</Alert></Stack></FormDialog>;
}
