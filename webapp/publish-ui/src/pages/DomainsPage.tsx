import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, CopyField, EmptyState, Field, Input, Select, Stack, Text } from "@twodb/blocks";
import { messageOf, newId } from "@twodb/app-kit";
import { Check, CheckCircle2, ChevronRight, Circle, ExternalLink, Globe2, Plus, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { usePublish } from "../context.tsx";
import { useDomains, useRefresh } from "../hooks.ts";
import { date, normalizeHostname, relativeTime } from "../presentation.ts";
import { ConfirmDialog, FormGrid, PublishPage, PublishPageHeader } from "../parts/Common.tsx";
import { Loading, Problem, StatusBadge } from "../parts/Status.tsx";
import type { DomainInfo } from "../types.ts";
import type { SiteScreenProps } from "./props.ts";

const PAGE_LABEL = "Domains and HTTPS";

export function DomainsPage({ ref, siteQuery }: SiteScreenProps) {
  const { client, host, me } = usePublish();
  const domains = useDomains(ref);
  const refresh = useRefresh();
  const [adding, setAdding] = useState(false);
  const [hostname, setHostname] = useState("");
  const [wizard, setWizard] = useState<DomainInfo>();
  const [step, setStep] = useState(1);
  const [removing, setRemoving] = useState<DomainInfo>();
  const [routing, setRouting] = useState<DomainInfo>();
  const [redirectTo, setRedirectTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  if (!domains.data || !siteQuery.data) return domains.error ? <Problem error={domains.error} retry={() => void domains.refetch()} /> : <Loading label="Loading public addresses…" />;
  const changed = async () => { await Promise.all([domains.refetch(), refresh()]); };
  const add = async () => {
    setBusy(true); setError(undefined);
    try { const domain = await client.domains.add({ ...ref, hostname: normalizeHostname(hostname), operation_id: newId() }); setWizard(domain); setStep(2); setAdding(false); await changed(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const verify = async (domain: DomainInfo) => {
    setBusy(true); setError(undefined);
    try { const next = await client.domains.verify(ref, domain.id); setWizard(next); setStep(next.status === "active" ? 5 : 4); await changed(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const retry = async (domain: DomainInfo) => {
    setBusy(true); setError(undefined);
    try { await client.domains.retry(ref, domain.id); await changed(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const setPrimary = async () => {
    if (!routing) return;
    setBusy(true); setError(undefined);
    try { await client.domains.setPrimary(ref, routing.id, (redirectTo || null) as never); setRouting(undefined); await changed(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!removing) return;
    setBusy(true); setError(undefined);
    try { await client.domains.remove(ref, removing.id); setRemoving(undefined); if (wizard?.id === removing.id) setWizard(undefined); await changed(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return <PublishPage label={PAGE_LABEL}>
    <PublishPageHeader title="Domains & HTTPS" description="The kernel domains capability owns DNS verification and ACME. Custom domains serve Live only and follow later promotions automatically." actions={me.is_owner ? <Button onClick={() => { setAdding((v) => !v); setWizard(undefined); setStep(1); }}><Plus /> Add domain</Button> : undefined} />
      {!me.is_owner ? <Alert tone="neutral" icon>Only the workspace owner can add, verify, retry or remove custom domains. You can inspect states and open active URLs.</Alert> : null}
      {error ? <Alert tone="danger" icon>{messageOf(error)}</Alert> : null}
      <Card className="min-w-0"><CardHeader><Stack direction="row" justify="between" align="center"><CardTitle>Built-in live address</CardTitle><Badge tone={siteQuery.data.live_release ? "success" : "neutral"} size="sm">{siteQuery.data.live_release ? "Available" : "Waiting for first release"}</Badge></Stack></CardHeader><CardContent><Stack direction="row" justify="between" align="center" wrap gap="md"><Stack gap="xs"><Text>{siteQuery.data.site.default_hostname}</Text><Text variant="hint">Globally claimed at site creation. Slug and hostname are immutable.</Text></Stack><Button variant="secondary" size="sm" disabled={!siteQuery.data.live_release} onClick={() => siteQuery.data?.live && host.openPage(siteQuery.data.live.url)}><ExternalLink /> Open live</Button></Stack></CardContent></Card>
      {adding ? <Card className="min-w-0"><CardHeader><CardTitle>1. Enter a hostname</CardTitle></CardHeader><CardContent><Stack gap="md"><Field label="Apex domain or subdomain" hint="No https://, path, port, wildcard or trailing URL. International names must use their ASCII/punycode form."><Input autoFocus value={hostname} onChange={(e) => setHostname(e.target.value)} placeholder="www.example.com" font="mono" /></Field><Alert tone="info" icon>Adding creates a 24-hour pending claim. The next steps provide exact TXT and routing records from the installation.</Alert><Stack direction="row" gap="sm"><Button onClick={() => void add()} disabled={busy || !hostname}>Create DNS instructions <ChevronRight /></Button><Button variant="ghost" onClick={() => setAdding(false)}>Cancel</Button></Stack></Stack></CardContent></Card> : null}
      {wizard ? <DnsWizard domain={wizard} step={step} setStep={setStep} busy={busy} owner={me.is_owner} onVerify={() => void verify(wizard)} /> : null}
      <Stack gap="md"><Text variant="heading">Custom domains</Text>{domains.data.length ? domains.data.map((domain) => <Card key={domain.id}><CardContent><Stack gap="md"><Stack direction="row" justify="between" align="start" wrap gap="md"><Stack gap="xs"><Stack direction="row" gap="sm" align="center" wrap><Globe2 /><Text variant="heading" wrap="anywhere">{domain.hostname}</Text><StatusBadge status={domain.status} /></Stack><Text variant="hint">Added {date(domain.created_at)} · Live only</Text></Stack><Stack direction="row" gap="sm" wrap>{domain.status === "active" ? <Button variant="secondary" size="sm" onClick={() => host.openPage(domain.url)}><ExternalLink /> Open</Button> : null}{me.is_owner && domain.status === "failed" ? <Button size="sm" onClick={() => void retry(domain)} disabled={busy}><RefreshCw /> Retry</Button> : null}{me.is_owner && domain.status === "active" ? <Button variant="secondary" size="sm" onClick={() => { setRouting(domain); setRedirectTo(domain.redirect_to_domain_id ?? ""); }}>Primary / redirect</Button> : null}{me.is_owner && domain.status !== "active" ? <Button variant="secondary" size="sm" onClick={() => { setWizard(domain); setAdding(false); setStep(domain.verification.ownership_verified ? 3 : 2); }}>DNS wizard</Button> : null}{me.is_owner ? <Button variant="ghost" size="sm" onClick={() => setRemoving(domain)}><Trash2 /> Remove</Button> : null}</Stack></Stack>{domain.last_error ? <Alert tone="danger" icon title="Action needed">{domain.last_error}</Alert> : null}<FormGrid columns={3}><Small label="Ownership" value={domain.verification.ownership_verified ? "Verified" : "TXT proof pending"} ok={domain.verification.ownership_verified} /><Small label="Routing" value={domain.verification.route_verified ? "Verified" : "DNS route pending"} ok={domain.verification.route_verified} /><Small label="Certificate" value={`${domain.certificate_state}${domain.certificate_expires_at ? ` · renews before ${date(domain.certificate_expires_at)}` : ""}`} ok={domain.certificate_state === "active"} /></FormGrid></Stack></CardContent></Card>) : <EmptyState size="md" icon={<ShieldCheck />} title="No custom domains" description="Use the built-in address, or an owner can prove a custom hostname and let the domains capability issue its certificate." />}</Stack>
    {routing ? <ConfirmDialog open onOpenChange={(open) => !open && setRouting(undefined)} title={`Routing for ${routing.hostname}`} description="A primary domain serves Live directly. Another active domain of this same site can permanently redirect to a primary; cross-site targets and cycles are rejected by the server." confirmLabel="Save domain routing" busy={busy} onConfirm={() => void setPrimary()}><Field label="Behavior"><Select value={redirectTo} onValueChange={setRedirectTo} options={[{ value: "", label: "Primary · serve current Live release" }, ...domains.data.filter((item) => item.id !== routing.id && item.status === "active" && !item.redirect_to_domain_id).map((item) => ({ value: item.id, label: `Redirect permanently to ${item.hostname}` }))]} /></Field><Alert tone="info" icon>Changing this advances the route revision. It never changes which release Live points to.</Alert></ConfirmDialog> : null}
    {removing ? <ConfirmDialog open onOpenChange={(open) => !open && setRemoving(undefined)} title={`Remove ${removing.hostname}?`} description="This hostname goes offline, its certificate/order state is cleaned up, and the global claim is released. Built-in site addresses are unaffected." confirmLabel="Remove domain" danger busy={busy} onConfirm={() => void remove()}><Alert tone="danger" icon>Visitors using this custom hostname will no longer reach the current live release.</Alert></ConfirmDialog> : null}
  </PublishPage>;
}

function DnsWizard({ domain, step, setStep, busy, owner, onVerify }: { domain: DomainInfo; step: number; setStep: (step: number) => void; busy: boolean; owner: boolean; onVerify: () => void }) {
  const records = domain.verification;
  return <Card className="min-w-0"><CardHeader><CardTitle>DNS wizard · {domain.hostname}</CardTitle></CardHeader><CardContent><Stack gap="lg">
    <Stack direction="row" gap="sm" wrap>{["Hostname", "Ownership TXT", "Routing record", "Check & issue", "Active"].map((label, i) => <Badge key={label} size="sm" tone={step > i + 1 || domain.status === "active" ? "success" : step === i + 1 ? "solid" : "neutral"} icon={step > i + 1 ? <Check /> : undefined}>{i + 1}. {label}</Badge>)}</Stack>
    {step === 2 ? <Stack gap="md"><Alert tone="warning" icon title="Prove ownership">At your DNS provider, add this exact TXT record. DNS propagation can take time; checking early does not issue a certificate.</Alert><Field label="TXT record name"><CopyField label="DNS TXT name" value={records.txt_name} /></Field><Field label="TXT record value"><CopyField label="DNS TXT proof" value={records.txt_value} /></Field><Button onClick={() => setStep(3)}>TXT added · configure routing <ChevronRight /></Button></Stack> : null}
    {step === 3 ? <Stack gap="md"><Alert tone="info" icon title="Route traffic to Publish">Add the exact installation-provided record. Remove conflicting A/AAAA/CNAME records for this hostname before checking.</Alert>{records.cname_name && records.cname_value ? <><Field label="CNAME name"><CopyField label="CNAME record name" value={records.cname_name} /></Field><Field label="CNAME target"><CopyField label="CNAME target" value={records.cname_value} /></Field></> : null}{records.a_values.length ? <Field label="A record values"><CopyField label="A records" value={records.a_values.join("\n")} /></Field> : null}{records.aaaa_values.length ? <Field label="AAAA record values"><CopyField label="AAAA records" value={records.aaaa_values.join("\n")} /></Field> : null}{!records.cname_value && !records.a_values.length && !records.aaaa_values.length ? <Alert tone="warning">This installation has not supplied apex routing instructions yet. Do not invent records; ask the operator to configure its public base.</Alert> : null}<Stack direction="row" gap="sm"><Button variant="ghost" onClick={() => setStep(2)}>Back</Button><Button onClick={() => setStep(4)}>DNS records added <ChevronRight /></Button></Stack></Stack> : null}
    {step === 4 ? <Stack gap="md"><Alert tone={domain.last_error ? "danger" : "neutral"} icon title="Check ownership and routing separately">{domain.last_error ?? "Publish asks the domains capability for fresh proof. After both checks pass, ACME issuance begins; only an active certificate makes the hostname green."}</Alert><FormGrid><Small label="Ownership TXT" value={records.ownership_verified ? "Verified" : "Not verified yet"} ok={records.ownership_verified} /><Small label="Routing record" value={records.route_verified ? "Verified" : "Not verified yet"} ok={records.route_verified} /></FormGrid><Stack direction="row" gap="sm"><Button variant="ghost" onClick={() => setStep(3)}>Review records</Button>{owner ? <Button onClick={onVerify} disabled={busy}><RefreshCw /> {busy ? "Checking DNS…" : "Check DNS & issue certificate"}</Button> : null}</Stack>{domain.last_checked_at ? <Text variant="hint">Last checked {relativeTime(domain.last_checked_at)} · {date(domain.last_checked_at)}</Text> : null}</Stack> : null}
    {step === 5 || domain.status === "active" ? <Alert tone="success" icon title="Domain is active">{domain.hostname} serves the current Live release over HTTPS. Certificate expiry: {domain.certificate_expires_at ? date(domain.certificate_expires_at) : "managed by the domains capability"}.</Alert> : null}
  </Stack></CardContent></Card>;
}

function Small({ label, value, ok }: { label: string; value: string; ok: boolean }) { return <Stack gap="xs"><Text variant="hint">{label}</Text><Stack direction="row" gap="xs" align="center">{ok ? <CheckCircle2 /> : <Circle />}<Text>{value}</Text></Stack></Stack>; }
