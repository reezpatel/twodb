import { AlertTriangle, ArrowRight, Check, Globe2, HardDrive, Plus, Rocket, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Alert, Badge, Button, EmptyState, Field, Figure, Figures, FormDialog, Grid, Input, ItemCard, ItemCardAction, PageHeader, Select, Stack, Text } from "../../src";
import { useMockCall } from "../parts/loaded";
import { useToast } from "../parts/toasts";
import { sites, spaces } from "./mock";
import { bytes, SiteIcon, StateBadge } from "./show";
import type { ScreenProps, Site } from "./types";

export function OverviewPage({ state, dialog, onDialog }: ScreenProps) {
  const [query, setQuery] = useState("");
  const [space, setSpace] = useState("");
  const [health, setHealth] = useState("");
  const filtered = useMemo(() => sites.filter((site) => (!query || `${site.name} ${site.domain ?? site.host}`.toLowerCase().includes(query.toLowerCase())) && (!space || site.space === space) && (health !== "attention" || site.domainProblem) && (health !== "active" || site.state === "active") && (health !== "disabled" || site.state === "disabled")), [query, space, health]);
  const empty = state === "empty";
  const shown = empty ? [] : filtered;
  const action = <Button size="sm" onClick={() => onDialog("new")}><Plus /> New site</Button>;
  if (state === "loading") return <><PageHeader title="Websites" description="Your static sites, all in one place." actions={action} /><Grid columns="cards" gap="lg">{[1, 2, 3].map((item) => <div role="status" aria-label="Loading websites" key={item} className="h-64 animate-pulse rounded-[10px] bg-elevation-3" />)}</Grid></>;
  return <>
    <PageHeader title="Websites" description="Ship a folder. Get a fast, reliable home on the web." actions={action} />
    {!empty ? <Figures><Figure label="Websites" value={sites.length} hint={`${sites.filter((site) => site.state === "active").length} active · 1 paused`} /><Figure label="Deployments" value="149" hint="Across your selected spaces" /><Figure label="Bandwidth this month" value={bytes(sites.reduce((total, site) => total + site.bandwidth, 0))} hint="Aggregate traffic only" /><Figure label="Needs attention" value="1" hint="A custom domain needs DNS" /></Figures> : null}
    {!empty ? <Grid columns="up-to-3" gap="md" align="stretch" className="my-6"><Field label="Find a website"><Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name or address" startIcon={<Search />} /></Field><Field label="Space"><Select aria-label="Space" value={space} onValueChange={setSpace} options={[{ value: "", label: "All spaces" }, ...spaces.map((item) => ({ value: item.id, label: item.name }))]} /></Field><Field label="Health"><Select aria-label="Health" value={health} onValueChange={setHealth} options={[{ value: "", label: "Every website" }, { value: "active", label: "Active" }, { value: "attention", label: "Needs attention" }, { value: "disabled", label: "Paused" }]} /></Field></Grid> : null}
    {state === "error" ? <Alert tone="danger" icon title="Websites could not be loaded" action={{ label: "Try again", onClick: () => {} }}>The server did not answer. Your sites are still running.</Alert> : shown.length ? <Grid columns="cards" gap="lg">{shown.map((site) => <WebsiteCard key={site.id} site={site} />)}</Grid> : <EmptyState icon={<Globe2 />} title={query || space || health ? "No websites match" : "Give your next idea a home"} description={query || space || health ? "Try another search or clear the filters." : "Choose a finished folder or ZIP. Publish takes care of releases, previews, compression, and serving."} action={query || space || health ? <Button variant="secondary" onClick={() => { setQuery(""); setSpace(""); setHealth(""); }}>Clear filters</Button> : action} />}
    {dialog === "new" ? <NewSite onClose={() => onDialog(null)} /> : null}
  </>;
}

function WebsiteCard({ site }: { site: Site }) {
  return <ItemCard hatched media={<SiteIcon name={site.name} />} title={site.name} href={`#/publish/sites/${site.id}`} description={site.domain ?? site.host} badge={<StateBadge state={site.state} />}>
    {site.domainProblem ? <Alert tone="warning" icon>Domain DNS needs your attention.</Alert> : site.live === null ? <Text variant="body-muted">Ready for its first deployment.</Text> : <Stack gap="xs"><Stack direction="row" align="center" gap="sm"><Rocket className="size-4" /><Text type="body-bold">Release #{site.live}</Text><Badge tone="success" size="sm">Live</Badge></Stack><Text type="caption">Deployed {site.lastDeploy.toLowerCase()}</Text></Stack>}
    <ItemCardAction><Button asChild size="sm" variant="secondary"><a href={`#/publish/sites/${site.id}/deploy`}><CloudUploadIcon /> Deploy</a></Button><Button asChild size="sm" variant="ghost"><a href={`#/publish/sites/${site.id}`}>Manage <ArrowRight /></a></Button></ItemCardAction>
  </ItemCard>;
}

function CloudUploadIcon() { return <Rocket />; }

function NewSite({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [space, setSpace] = useState("studio");
  const save = useMockCall(() => { toast("This is a mock, so no website was created.", "info"); onClose(); });
  const slug = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "your-site";
  return <FormDialog open onOpenChange={(open) => !open && onClose()} title="Create a website" description="One home for every version of your static build." submitLabel="Create website" busy={save.busy} submitDisabled={!name.trim()} onSubmit={save.run}>
    <Field label="Website name" hint="You can change this later."><Input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="My new website" /></Field>
    <Field label="Space" hint="Every website belongs to exactly one space."><Select value={space} onValueChange={setSpace} options={spaces.map((item) => ({ value: item.id, label: item.name }))} /></Field>
    <Field label="Built-in address"><div className="flex items-center gap-2 rounded-sm border border-outline bg-elevation-3 px-3 py-2"><Globe2 className="size-4 shrink-0" /><Text type="body" wrap="anywhere">{slug}.sites.twodb.io</Text><Check className="ml-auto size-4 shrink-0" /></div></Field>
    <Alert tone="neutral" icon={<HardDrive />}>Nothing goes public until you deploy and promote a release.</Alert>
    {name.toLowerCase() === "acme" ? <Alert tone="danger" icon={<AlertTriangle />}>This built-in address is already taken. Try another name.</Alert> : null}
  </FormDialog>;
}
