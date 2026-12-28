import { useMemo, useState } from "react";
import { Button, Stack } from "@twodb/blocks/atoms";
import { ActivityHeatmap, type HeatmapDay } from "@twodb/blocks/elements";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const END = "2026-12-28";
function makeActivity(): HeatmapDay[] {
 const end = new Date(2026, 11, 28);
 return Array.from({ length: 371 }, (_, index) => {
  const date = new Date(end.getFullYear(), end.getMonth(), end.getDate() - (370 - index));
  const weekday = date.getDay();
  const count = weekday === 0 || weekday === 6 ? (index * 11) % 5 : (index * 17 + index % 9 * 3) % 19;
  return { date: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`, count };
 });
}
const activity = makeActivity();

export function ActivityHeatmapExample() {
 const [activeDate, setActiveDate] = useState<string | null>(null);
 const [weeks, setWeeks] = useState(53);
 const [locale, setLocale] = useState("en-US");
 const total = useMemo(() => activity.reduce((sum, day) => sum + day.count, 0), []);
 return <AtomShowcase category="elements" title="Activity heatmap" description="A year of daily activity, with a responsive week grid and a small, explorable summary of each day.">
  <AtomSection id="heatmap-year" title="A year of activity" description="Hover or touch a day. Focus the grid and use Arrow keys to move by day or week, Home and End for the range, and Escape to clear the highlight.">
   <Stack gap="md" className="px-4 py-5">
    <ActivityHeatmap data={activity} to={END} label="Deployment activity" formatCount={(count) => `${count} ${count === 1 ? "deploy" : "deploys"}`} summary={`${total.toLocaleString()} deploys in the last year`} activeDate={activeDate} onActiveDateChange={setActiveDate} />
    <p className="typ-caption">Selected day: {activeDate ?? "none"}</p>
   </Stack>
  </AtomSection>
  <AtomSection id="heatmap-responsive" title="Narrow container" description="Cells retain at least a 9px size; only the most recent weeks that fit are shown. Resize the page to see the range adapt.">
   <div className="max-w-md px-4 py-5"><ActivityHeatmap data={activity} to={END} label="Recent deployment activity" formatCount={(count) => `${count} deploys`} summary="Most recent weeks" /></div>
  </AtomSection>
  <AtomSection id="heatmap-options" title="Range and locale" description="Data is grouped by local calendar day, so multiple entries for one day are added together.">
   <Stack gap="md" className="px-4 py-5">
    <Stack direction="row" gap="xs" wrap>{[12, 26, 53].map((value) => <Button key={value} size="sm" variant={weeks === value ? "selected" : "outline"} onClick={() => setWeeks(value)}>{value} weeks</Button>)}<Button size="sm" variant="ghost" onClick={() => setLocale((current) => current === "en-US" ? "de-DE" : "en-US")}>{locale === "en-US" ? "Use German dates" : "Use English dates"}</Button></Stack>
    <ActivityHeatmap data={activity} to={END} weeks={weeks} locale={locale} label="Contribution activity" summary="Contributions" formatCount={(count) => `${count} contributions`} />
   </Stack>
  </AtomSection>
  <AtomSection id="heatmap-minimal" title="Without a legend"><div className="max-w-xl px-4 py-5"><ActivityHeatmap data={activity.slice(-91)} to={END} weeks={13} legend={false} label="Quiet activity" summary="A compact activity overview" /></div></AtomSection>
  <AtomUsage label="ActivityHeatmap" code={`<ActivityHeatmap\n  data={[\n    { date: "2026-12-24", count: 8 },\n    { date: "2026-12-25", count: 3 },\n    { date: new Date(), count: 12 },\n  ]}\n  weeks={53}\n  label="Deployment activity"\n  formatCount={(count) => \`\${count} deploys\`}\n  summary="2,481 deploys in the last year"\n  onActiveDateChange={setActiveDate}\n/>`} />
 </AtomShowcase>;
}

