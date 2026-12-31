import { Badge } from "@twodb/blocks/atoms";
import { Check } from "lucide-react";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const tones = ["neutral", "info", "success", "warning", "danger", "solid"] as const;

export function BadgesExample() {
 return (
  <AtomShowcase title="Badges" description="Small labels for status, metadata, and compact annotations.">
   <AtomSection id="badge-outline" title="Outline badge" description="The only bordered treatment; use it when a fill is too loud.">
    <div className="flex flex-wrap items-center gap-3 px-4 py-5"><Badge variant="outline">Neutral</Badge><Badge variant="outline" tone="info">Information</Badge><Badge variant="outline" tone="success">Verified</Badge></div>
   </AtomSection>
   <AtomSection id="badge-tones" title="Badge tones" count={tones.length}>
    <div className="grid grid-cols-2 md:grid-cols-3">{tones.map((tone) => <div key={tone} className="flex items-center justify-between gap-3 border-b border-outline px-4 py-4"><code className="typ-code">{tone}</code><Badge tone={tone}>{tone === "neutral" ? "Neutral" : tone === "success" ? "Active" : tone === "warning" ? "Draft" : tone === "danger" ? "Failed" : tone === "info" ? "Info" : "Solid"}</Badge></div>)}</div>
   </AtomSection>

   <div className="grid gap-6 lg:grid-cols-2">
    <AtomSection id="badge-variations" title="Badge variations" count={4}>
     <div className="flex flex-wrap items-center gap-3 px-4 py-5"><Badge shape="pill" icon={<Check />} tone="success">Verified</Badge><Badge size="sm" shape="pill">Compact</Badge><Badge casing="upper" tone="info">Release</Badge><Badge font="mono">v2.0.57</Badge></div>
    </AtomSection>
    <AtomSection id="badge-sizes" title="Badge sizes" count={4}>
     <div className="flex flex-wrap items-center gap-4 px-4 py-5"><Badge size="xs">XS</Badge><Badge size="sm">Small</Badge><Badge size="md">Medium</Badge><Badge size="lg">Large</Badge></div>
    </AtomSection>
   </div>

   <AtomUsage label="Badges" code={`<Badge tone="success">Active</Badge>\n<Badge shape="pill" icon={<Check />}>Verified</Badge>\n<Badge font="mono">v2.0.57</Badge>`} />
  </AtomShowcase>
 );
}

