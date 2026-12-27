import { Badge, BrandIcon, Button, Gauge, Grid, Stack, Tile } from "@twodb/blocks";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";
import { Fact, Facts, ItemCard, ItemCardAction } from "@twodb/blocks/elements";
import { Text } from "@twodb/blocks/photons";
import { Globe } from "lucide-react";

export function TileExample() {
 return <AtomShowcase title="Tile" description="Stands for a service or resource, with an icon or its first letters."><AtomSection id="tile-sizes" title="Sizes" count={3}><div className="flex flex-wrap items-end gap-6 px-4 py-5">{(["sm", "md", "lg"] as const).map((size) => <Stack key={size} gap="sm" align="center"><Tile name="Kilo Code" size={size} /><code className="typ-code">{size}</code></Stack>)}</div></AtomSection><AtomSection id="tile-variants" title="Variants" count={2} description="A tile with an icon is ghost by default, one with initials is outline."><div className="flex flex-wrap items-end gap-6 px-4 py-5">{(["ghost", "outline"] as const).map((variant) => <Stack key={variant} gap="sm" align="center"><Stack direction="row" gap="sm" align="center">{(["sm", "md", "lg"] as const).map((size) => <Tile key={size} name="Claude" variant={variant} size={size} icon={<BrandIcon brand="claude" colored />} />)}</Stack><code className="typ-code">{variant}</code></Stack>)}</div></AtomSection><AtomSection id="tile-content" title="Icons and initials" description="Initials are derived from the name; text in brackets is excluded."><div className="flex flex-wrap items-center gap-6 px-4 py-5"><Stack direction="row" gap="sm" align="center"><Tile name="Kilo Code" /><span className="typ-body">Kilo Code</span></Stack><Stack direction="row" gap="sm" align="center"><Tile name="Codex (ChatGPT)" /><span className="typ-body">Codex</span></Stack><Stack direction="row" gap="sm" align="center"><Tile name="Website" icon={<Globe />} /><span className="typ-body">Website</span></Stack></div></AtomSection><AtomUsage label="Tile" code={`<Tile name="Kilo Code" />\n<Tile name="Website" icon={<Globe />} size="lg" />`} /></AtomShowcase>;
}

export function GaugeExample() {
 return (
  <AtomShowcase title="Gauge" description="How much of something is used, as a half circle.">
   <AtomSection id="gauge-default" title="Usage limits">
    <div className="px-4 py-5"><Grid columns="auto-sm" gap="xl"><Gauge label="5 hours" part={0.42} caption="used" tone="success" hint="Starts again in 3 hours" /><Gauge label="Week" part={0.78} caption="used" tone="warning" hint="Starts again in 4 days" /><Gauge label="Week, Opus" part={0.93} caption="used" tone="danger" hint="Starts again in 4 days" /></Grid></div>
   </AtomSection>
   <AtomSection id="gauge-sizes" title="Sizes" count={3}>
    <div className="flex flex-wrap items-end gap-8 px-4 py-5">{([["sm", "w-24"], ["md", "w-40"], ["lg", "w-56"]] as const).map(([size, width]) => <div key={size} className={width}><Gauge size={size} label={size} part={0.64} caption="used" tone="info" /></div>)}</div>
   </AtomSection>
   <AtomSection id="gauge-tones" title="Tones" count={5}>
    <div className="px-4 py-5"><Grid columns="auto-sm" gap="xl">{(["neutral", "info", "success", "warning", "danger"] as const).map((tone) => <Gauge key={tone} label={tone} part={0.64} tone={tone} />)}</Grid></div>
   </AtomSection>
   <AtomSection id="gauge-values" title="Empty, full, and own value" description="The value has to be short. If the limit is not known, use Meter.">
    <div className="px-4 py-5"><Grid columns="auto-sm" gap="xl"><Gauge label="Not used" part={0} caption="used" /><Gauge label="Full" part={1} caption="used" tone="danger" /><Gauge label="Budget" part={0.6} value="$12" caption="of $20" tone="success" /></Grid></div>
   </AtomSection>
   <AtomUsage label="Gauge" code={`<Gauge label="Week" part={0.78} caption="used" tone="warning" hint="Starts again in 4 days" />\n<Gauge label="Budget" part={0.6} value="$12" caption="of $20" size="sm" />`} />
  </AtomShowcase>
 );
}

export function ItemCardExample() {
 return (
  <Grid columns="cards" gap="lg">
   <ItemCard href="#item-card" media={<Tile name="Kilo Code" />} title="kilo" description="Kilo Code" badge={<Badge size="sm" tone="success">Works</Badge>} footer={<span className="typ-caption">132 models</span>} />
   <ItemCard href="#item-card" media={<Tile name="OpenAI" />} hatched title="openai" description="OpenAI" badge={<Badge size="sm" tone="danger">Does not work</Badge>}>
    <Text type="body-muted">The key is not right.</Text>
    <ItemCardAction><Button size="sm" variant="secondary">Change the key</Button></ItemCardAction>
   </ItemCard>
  </Grid>
 );
}

export function FactsExample() {
 return <div className="max-w-xs"><Facts label="Details"><Fact name="Address" font="mono">https://api.example.com/v1</Fact><Fact name="Added">27 Dec 2026 by Ada Lovelace</Fact></Facts></div>;
}
