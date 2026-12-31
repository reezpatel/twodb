import { ArrowRight, ArrowUpRight, Clock3, Globe2, HardDrive, Rocket, ShieldCheck, Zap } from "lucide-react";
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, Figure, Figures, Grid, IconButton, PageHeader, Row, Rows, Section, Stack, Text } from "../../src";
import { open } from "../particle";
import { channels, releases, sites } from "./mock";
import { bytes, LoadingScreen, PublicLink, SiteIcon, SourceBadge, StateBadge } from "./show";
import type { ScreenProps } from "./types";

export function DashboardPage({ state }: ScreenProps) {
  if (state === "loading") return <LoadingScreen />;
  const site = sites[0]!;
  return <>
    <PageHeader media={<SiteIcon name={site.name} />} title={site.name} badges={<StateBadge state="active" />} description={<PublicLink host="www.acme.studio" />} actions={<Button asChild size="sm" variant="secondary"><a href={`#/publish/sites/acme/releases/r24`}>Release #24 <ArrowRight /></a></Button>} />
    {state === "error" ? <Alert tone="danger" icon title="Some details could not be refreshed">The live website is unaffected. Try again in a moment.</Alert> : null}
    <Figures><Figure label="Live release" value="#24" hint="Ready · 18 minutes ago" /><Figure label="Requests this month" value="1.8M" hint="99.99% successful" /><Figure label="Bandwidth" value={bytes(site.bandwidth)} hint="Across all channels" /><Figure label="Stored" value={bytes(site.storage)} hint="Deduplicated and compressed" /></Figures>
    <Grid columns="main-side" gap="xl" className="mt-6">
      <Stack gap="xl">
        <Section title="Your website is live" description="The same immutable release serves every production address.">
          <Card hatched><CardContent><Stack gap="lg">
            <Stack direction="row" gap="md" align="center" wrap><span role="presentation" className="grid size-12 place-items-center rounded-md bg-success/10 text-success"><Rocket /></span><Stack gap="xs" grow="wide"><Text type="heading-5">Everything is up to date</Text><Text type="body-muted">Release #24 · New work, refined typography</Text></Stack><Badge tone="success">Serving now</Badge></Stack>
            <Rows><Row media={<Globe2 />} title="acme-studio.sites.twodb.io" description="Built-in production address" badges={<Badge size="sm">Live</Badge>} actions={<Button asChild aria-label="Manage built-in address" size="iconSm" variant="ghost"><a href="#/publish/sites/acme/domains"><ArrowUpRight /></a></Button>} /><Row media={<ShieldCheck />} title="www.acme.studio" description="Custom domain · certificate active" badges={<Badge size="sm" tone="success">HTTPS</Badge>} actions={<Button asChild aria-label="Manage built-in address" size="iconSm" variant="ghost"><a href="#/publish/sites/acme/domains"><ArrowUpRight /></a></Button>} /></Rows>
          </Stack></CardContent></Card>
        </Section>
        <Section title="Recent releases" description="A complete, unchangeable snapshot of every deployment." actions={<Button asChild variant="ghost" size="sm"><a href="#/publish/sites/acme/releases">All releases <ArrowRight /></a></Button>}>
          <Rows>{releases.slice(0, 4).map((release) => <Row key={release.id} media={<Clock3 />} title={`#${release.number} · ${release.message}`} badges={<StateBadge state={release.state} />} description={<>{release.created} · {release.author}</>} actions={<><SourceBadge source={release.source} /><IconButton label={`Inspect release ${release.number}`} size="sm" variant="ghost" onClick={() => open(`/publish/sites/acme/releases/${release.id}`)}><ArrowRight /></IconButton></>} />)}</Rows>
        </Section>
      </Stack>
      <Stack gap="lg">
        <Card><CardHeader><CardTitle>At a glance</CardTitle></CardHeader><CardContent><Stack gap="md"><Stack direction="row" gap="sm"><Zap className="size-4" /><Text type="body-bold">Precompressed for every visitor</Text></Stack><Text type="body-muted">Gzip and Brotli variants are prepared before a release can go live.</Text><Stack direction="row" gap="sm"><HardDrive className="size-4" /><Text type="body-bold">Only new files are uploaded</Text></Stack><Text type="body-muted">Content hashing makes repeat deployments small and fast.</Text></Stack></CardContent></Card>
        <Card><CardHeader><CardTitle>Active previews</CardTitle></CardHeader><CardContent><Stack gap="md">{channels.filter((channel) => channel.kind === "preview" && channel.expires !== "Expired yesterday").map((channel) => <Stack key={channel.id} gap="xs"><Stack direction="row" justify="between" gap="sm"><Text type="body-bold">{channel.name}</Text><Text type="caption">{channel.expires} left</Text></Stack><Text type="body">Release #{channel.release}</Text></Stack>)}<Button asChild variant="secondary" size="sm"><a href="#/publish/sites/acme/channels">Manage previews <ArrowRight /></a></Button></Stack></CardContent></Card>
      </Stack>
    </Grid>
  </>;
}
