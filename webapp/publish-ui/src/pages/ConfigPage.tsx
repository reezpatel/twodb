import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, EmptyState, Field, Grid, Input, Section, Select, Stack, Text, Textarea } from "@twodb/blocks";
import { messageOf, newId } from "@twodb/app-kit";
import { ArrowDown, ArrowUp, Braces, Eye, Plus, Save, Send, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { inspectConfig, newRuleId, sameConfig } from "../config.ts";
import { usePublish } from "../context.tsx";
import { setUnsavedPublishConfig } from "../unsaved.ts";

import { useConfig, useRefresh } from "../hooks.ts";
import { ConfirmDialog, FormGrid, PublishPage, PublishPageHeader } from "../parts/Common.tsx";
import { Loading, Problem } from "../parts/Status.tsx";
import type { HeaderRule, RedirectRule, ReleaseConfig, RewriteRule } from "../types.ts";
import type { SiteScreenProps } from "./props.ts";

const PAGE_LABEL = "Configuration";

export function ConfigPage({ ref }: SiteScreenProps) {
  const { client } = usePublish();
  const configQuery = useConfig(ref);
  const refresh = useRefresh();
  const [draft, setDraft] = useState<ReleaseConfig>();
  const [view, setView] = useState<"draft" | "live">("draft");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [apply, setApply] = useState(false);
  const [appliedRelease, setAppliedRelease] = useState<string>();
  const details = configQuery.data;
  useEffect(() => { if (details && !draft) setDraft(structuredClone(details.draft)); }, [details, draft]);
  const dirty = !!details && !!draft && !sameConfig(draft, details.draft);
  useEffect(() => { setUnsavedPublishConfig(dirty); return () => { setUnsavedPublishConfig(false); }; }, [dirty]);
  useEffect(() => {
    const before = (event: BeforeUnloadEvent) => { if (dirty) event.preventDefault(); };
    window.addEventListener("beforeunload", before);
    return () => window.removeEventListener("beforeunload", before);
  }, [dirty]);
  if (!details || !draft) return configQuery.error ? <Problem error={configQuery.error} retry={() => void configQuery.refetch()} /> : <Loading label="Loading shared configuration…" />;
  const localIssues = inspectConfig(draft);
  const errors = localIssues.filter((i) => i.severity === "error");
  const update = (next: ReleaseConfig) => setDraft(next);
  const save = async () => {
    setBusy(true); setError(undefined);
    try {
      const validation = await client.config.validate({ ...ref, config: draft, release: details.live_release?.id });
      if (!validation.valid) throw new Error("Server validation found errors. Review each highlighted rule before saving.");
      await client.config.saveDraft({ ...ref, config: draft, expected_revision: details.config_revision });
      await configQuery.refetch(); setDraft(undefined); await refresh();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const applyLive = async () => {
    if (!details.live_release || !details.live_channel) return;
    setBusy(true); setError(undefined);
    try {
      const result = await client.config.apply({ ...ref, config: draft, expected_revision: details.config_revision, source_release: details.live_release.id, expected_channel_revision: details.live_channel.revision, operation_id: newId() });
      setAppliedRelease(result.release.id); setApply(false); setDraft(undefined); await refresh();
    } catch (e) { setError(e); setApply(false); } finally { setBusy(false); }
  };
  return <PublishPage label={PAGE_LABEL}>
    <PublishPageHeader title="Configuration" description="Draft changes start later deployments. Apply to live clones the current file manifest into a new immutable release, then prepares and promotes it." actions={<Stack direction="row" gap="sm"><Button variant={view === "draft" ? "selected" : "ghost"} aria-pressed={view === "draft"} onClick={() => setView("draft")}><Braces /> Draft</Button><Button variant={view === "live" ? "selected" : "ghost"} aria-pressed={view === "live"} onClick={() => setView("live")}><Eye /> Live</Button></Stack>} />
      {error ? <Alert tone="danger" icon title="Configuration was not changed">{messageOf(error)} Reload after a revision or live-channel conflict before trying again.</Alert> : null}
      {appliedRelease ? <Alert tone="success" icon title="New configuration release created">Release {appliedRelease} is preparing. It becomes live only after readiness and a successful revision-checked promotion.</Alert> : null}
      <Stack gap="xl">{view === "live" ? <Card className="min-w-0"><CardHeader><Stack direction="row" justify="between"><CardTitle>Exact live configuration</CardTitle>{details.live_release ? <Badge tone="success">Release #{details.live_release.number}</Badge> : <Badge>No live release</Badge>}</Stack></CardHeader><CardContent>{details.live ? <Textarea readOnly value={JSON.stringify(details.live, null, 2)} font="mono" height="lg" aria-label="Live immutable configuration" /> : <EmptyState icon={<Eye />} title="No live configuration" description="Promote a ready release to Live before inspecting its immutable configuration." />}</CardContent></Card> : <>
        <Alert tone={dirty ? "warning" : "neutral"} icon>{dirty ? "You have unsaved draft changes. Only “Save draft” persists them; Apply to live also creates a release." : `Shared draft revision ${details.config_revision}. Revision checks prevent silent overwrites between members.`}</Alert>
        <Section title="URL behavior" description="These controls apply to every public channel when a release using this draft is promoted."><Card><CardContent><FormGrid><Field label="Trailing slash"><Select value={draft.trailing_slash} onValueChange={(value) => update({ ...draft, trailing_slash: value as ReleaseConfig["trailing_slash"] })} options={[{ value: "preserve", label: "Preserve request style" }, { value: "always", label: "Always add trailing slash" }, { value: "never", label: "Never use trailing slash" }]} /></Field><Field label="Clean URLs"><Select value={draft.clean_urls ? "yes" : "no"} onValueChange={(value) => update({ ...draft, clean_urls: value === "yes" })} options={[{ value: "yes", label: "Enabled · /about resolves index content" }, { value: "no", label: "Disabled · exact file paths" }]} /></Field><Field label="SPA fallback" hint="Optional site path, usually /index.html. Check asset behavior carefully."><Input value={draft.spa_fallback ?? ""} onChange={(e) => update({ ...draft, spa_fallback: e.target.value || null })} placeholder="/index.html" font="mono" /></Field><Field label="Custom 404" hint="Optional path to an existing file in each deployed build."><Input value={draft.not_found ?? ""} onChange={(e) => update({ ...draft, not_found: e.target.value || null })} placeholder="/404.html" font="mono" /></Field></FormGrid></CardContent></Card></Section>
        <RedirectEditor rules={draft.redirects} onChange={(redirects) => update({ ...draft, redirects })} />
        <RewriteEditor rules={draft.rewrites} onChange={(rewrites) => update({ ...draft, rewrites })} />
        <HeaderEditor rules={draft.headers} onChange={(headers) => update({ ...draft, headers })} />
        {localIssues.length ? <Card className="min-w-0"><CardHeader><CardTitle>Validation review</CardTitle></CardHeader><CardContent><Stack gap="sm">{localIssues.map((issue, i) => <Alert key={`${issue.path}-${i}`} tone={issue.severity === "error" ? "danger" : "warning"} title={issue.path}>{issue.message}</Alert>)}<Text variant="hint">Local feedback is immediate; server validation is authoritative and uses the same field paths for browser and API callers.</Text></Stack></CardContent></Card> : null}
        <Card><CardContent><Stack direction="row" justify="between" align="center" wrap gap="md"><Stack gap="xs"><Text variant="heading">Two deliberately different actions</Text><Text variant="muted">Save affects later deploys only. Apply creates a new release from the exact current live files.</Text></Stack><Stack direction="row" gap="sm" wrap><Button variant="secondary" onClick={() => void save()} disabled={busy || !dirty || !!errors.length}><Save /> Save draft</Button><Button onClick={() => setApply(true)} disabled={busy || !!errors.length || !details.live_release || !details.live_channel}><Send /> Apply to live</Button></Stack></Stack></CardContent></Card>
      </>}</Stack>
    {apply && details.live_release && details.live_channel ? <ConfirmDialog open onOpenChange={setApply} title="Apply draft as a new live release?" description={`Clone the manifest of current live release #${details.live_release.number}, freeze this configuration, prepare it, then promote it if Live has not moved.`} confirmLabel="Create & apply release" busy={busy} onConfirm={() => void applyLive()}><Alert tone="warning" icon>This never edits the serving release. The previous release stays available for rollback, including its historical configuration.</Alert></ConfirmDialog> : null}
  </PublishPage>;
}

function RuleButtons({ index, count, move, remove }: { index: number; count: number; move: (to: number) => void; remove: () => void }) {
  return <Stack direction="row" gap="xs"><Button variant="ghost" size="sm" aria-label={`Move rule ${index + 1} up`} disabled={index === 0} onClick={() => move(index - 1)}><ArrowUp /></Button><Button variant="ghost" size="sm" aria-label={`Move rule ${index + 1} down`} disabled={index === count - 1} onClick={() => move(index + 1)}><ArrowDown /></Button><Button variant="ghost" size="sm" aria-label={`Delete rule ${index + 1}`} onClick={remove}><Trash2 /></Button></Stack>;
}
function reorder<T>(items: T[], from: number, to: number): T[] { const next = [...items]; const [item] = next.splice(from, 1); if (item !== undefined) next.splice(to, 0, item); return next; }

function RedirectEditor({ rules, onChange }: { rules: RedirectRule[]; onChange: (rules: RedirectRule[]) => void }) {
  const add = () => onChange([...rules, { id: newRuleId(), source: "/old-path", destination: "/new-path", status: 308 }]);
  return <Section title="Ordered redirects" description="First matching rule wins. External targets require HTTPS; status and loop validation is explicit." actions={<Button variant="secondary" size="sm" onClick={add}><Plus /> Add redirect</Button>}><Stack gap="md">{rules.map((rule, index) => <Card key={rule.id}><CardContent><Stack gap="md"><Stack direction="row" justify="between"><Badge size="sm">Redirect {index + 1}</Badge><RuleButtons index={index} count={rules.length} move={(to) => onChange(reorder(rules, index, to))} remove={() => onChange(rules.filter((r) => r.id !== rule.id))} /></Stack><FormGrid columns={3}><Field label="Source path"><Input font="mono" value={rule.source} onChange={(e) => onChange(rules.map((r) => r.id === rule.id ? { ...r, source: e.target.value } : r))} /></Field><Field label="Destination"><Input font="mono" value={rule.destination} onChange={(e) => onChange(rules.map((r) => r.id === rule.id ? { ...r, destination: e.target.value } : r))} /></Field><Field label="HTTP status"><Select value={String(rule.status)} onValueChange={(value) => onChange(rules.map((r) => r.id === rule.id ? { ...r, status: Number(value) as RedirectRule["status"] } : r))} options={[301, 302, 307, 308].map((status) => ({ value: String(status), label: `${status} ${status === 301 || status === 308 ? "Permanent" : "Temporary"}` }))} /></Field></FormGrid></Stack></CardContent></Card>)}{!rules.length ? <Text variant="muted">No redirects. Requests use normal file resolution.</Text> : null}</Stack></Section>;
}

function RewriteEditor({ rules, onChange }: { rules: RewriteRule[]; onChange: (rules: RewriteRule[]) => void }) {
  const add = () => onChange([...rules, { id: newRuleId(), source: "/docs/*", destination: "/documentation/:splat" }]);
  return <Section title="Ordered internal rewrites" description="Rewrite content resolution without redirecting the visitor. External rewrite targets are rejected." actions={<Button variant="secondary" size="sm" onClick={add}><Plus /> Add rewrite</Button>}><Stack gap="md">{rules.map((rule, index) => <Card key={rule.id}><CardContent><Stack gap="md"><Stack direction="row" justify="between"><Badge size="sm">Rewrite {index + 1}</Badge><RuleButtons index={index} count={rules.length} move={(to) => onChange(reorder(rules, index, to))} remove={() => onChange(rules.filter((r) => r.id !== rule.id))} /></Stack><FormGrid><Field label="Source path or pattern"><Input font="mono" value={rule.source} onChange={(e) => onChange(rules.map((r) => r.id === rule.id ? { ...r, source: e.target.value } : r))} /></Field><Field label="Internal destination"><Input font="mono" value={rule.destination} onChange={(e) => onChange(rules.map((r) => r.id === rule.id ? { ...r, destination: e.target.value } : r))} /></Field></FormGrid></Stack></CardContent></Card>)}{!rules.length ? <Text variant="muted">No internal rewrites.</Text> : null}</Stack></Section>;
}

function HeaderEditor({ rules, onChange }: { rules: HeaderRule[]; onChange: (rules: HeaderRule[]) => void }) {
  const add = () => onChange([...rules, { id: newRuleId(), source: "/assets/*", headers: [{ name: "Cache-Control", value: "public, max-age=31536000, immutable" }] }]);
  return <Section title="Path-based response headers" description="Ordered header groups. Header names and values are validated; Publish controls content length and representation headers." actions={<Button variant="secondary" size="sm" onClick={add}><Plus /> Add header group</Button>}><Stack gap="md">{rules.map((rule, index) => <Card key={rule.id}><CardContent><Stack gap="md"><Stack direction="row" justify="between"><Badge size="sm">Header group {index + 1}</Badge><RuleButtons index={index} count={rules.length} move={(to) => onChange(reorder(rules, index, to))} remove={() => onChange(rules.filter((r) => r.id !== rule.id))} /></Stack><Field label="Path or pattern"><Input font="mono" value={rule.source} onChange={(e) => onChange(rules.map((r) => r.id === rule.id ? { ...r, source: e.target.value } : r))} /></Field>{rule.headers.map((header, h) => <Grid key={h} columns={1} gap="md" className="sm:grid-cols-2"><Field label="Header name"><Input font="mono" value={header.name} onChange={(e) => onChange(rules.map((r) => r.id === rule.id ? { ...r, headers: r.headers.map((x, i) => i === h ? { ...x, name: e.target.value } : x) } : r))} /></Field><Field label="Value" action={<Button variant="ghost" size="xs" onClick={() => onChange(rules.map((r) => r.id === rule.id ? { ...r, headers: r.headers.filter((_, i) => i !== h) } : r))}><Trash2 /> Remove</Button>}><Input font="mono" value={header.value} onChange={(e) => onChange(rules.map((r) => r.id === rule.id ? { ...r, headers: r.headers.map((x, i) => i === h ? { ...x, value: e.target.value } : x) } : r))} /></Field></Grid>)}<Button variant="ghost" size="sm" onClick={() => onChange(rules.map((r) => r.id === rule.id ? { ...r, headers: [...r.headers, { name: "X-Content-Type-Options", value: "nosniff" }] } : r))}><Plus /> Add header</Button></Stack></CardContent></Card>)}{!rules.length ? <Text variant="muted">No custom response header groups.</Text> : null}</Stack></Section>;
}
