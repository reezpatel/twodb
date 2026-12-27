import { ChartColumn, EyeOff } from "lucide-react";
import { useState } from "react";
import { Alert, BarChart, Card, CardContent, CardHeader, CardTitle, EmptyState, Figure, Figures, Grid, Meter, PageHeader, Section, Select, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text } from "../../src";
import { channels, traffic } from "./mock";
import { bytes, count, LoadingScreen } from "./show";
import type { ScreenProps } from "./types";

export function UsagePage({ state }: ScreenProps) {
  const [days, setDays] = useState("30");
  if (state === "loading") return <LoadingScreen />;
  return <>
    <PageHeader title="Usage & analytics" description="A clear view of traffic and storage, without tracking people around the web." actions={<Select aria-label="Usage time range" value={days} onValueChange={setDays} options={[{ value: "7", label: "Last 7 days" }, { value: "30", label: "Last 30 days" }, { value: "90", label: "Last 90 days" }]} />} />
    {state === "error" ? <Alert tone="danger" icon title="Usage could not be loaded" action={{ label: "Try again", onClick: () => {} }}>Website serving and billing are not affected.</Alert> : state === "empty" ? <EmptyState icon={<ChartColumn />} title="No traffic in this period" description="Aggregate requests and bandwidth appear here as visitors open your public channels." /> : <>
      <Figures><Figure label="Requests" value="1.8M" hint="99.99% successful" /><Figure label="Bandwidth" value="18.4 GB" hint="All public channels" /><Figure label="Cached responses" value="92.4%" hint="Served without origin work" /><Figure label="Current storage" value="384.2 MB" hint="Deduplicated objects" /></Figures>
      <Section title="Requests over time" description="Daily totals in UTC. No visitor profiles or raw access logs."><BarChart label="Daily requests for the last 30 days" bars={days === "7" ? traffic.slice(-7) : traffic} /></Section>
      <Stack gap="xl">
        <Grid columns="split" gap="lg">
          <Card><CardHeader><CardTitle>Traffic by channel</CardTitle></CardHeader><CardContent><Table><TableHeader><TableRow><TableHead>Channel</TableHead><TableHead align="end">Requests</TableHead><TableHead align="end">Bandwidth</TableHead></TableRow></TableHeader><TableBody>{channels.slice(0, 3).map((channel, index) => <TableRow key={channel.id}><TableCell><Text type="body-bold">{channel.name}</Text><Text type="caption">{channel.host}</Text></TableCell><TableCell align="end">{count([1_720_000, 64_200, 18_400][index]!)}</TableCell><TableCell align="end">{bytes([17_800_000_000, 482_000_000, 118_000_000][index]!)}</TableCell></TableRow>)}</TableBody></Table></CardContent></Card>
          <Card><CardHeader><CardTitle>Where space goes</CardTitle></CardHeader><CardContent><Stack gap="lg"><Meter label="Original content" part={0.72} value="276.4 MB" hint="Unique files across retained releases" /><Meter label="Brotli variants" part={0.2} value="74.8 MB" tone="success" hint="Prepared for supporting browsers" /><Meter label="Gzip variants" part={0.08} value="33 MB" hint="A compatible fallback" /></Stack></CardContent></Card>
        </Grid>
        <Alert tone="success" icon={<EyeOff />} title="Analytics without surveillance">Publish keeps aggregate counts only: no visitor IP addresses, requested paths, user agents, or raw access logs. The daily series resets when its retention window ends.</Alert>
      </Stack>
    </>}
  </>;
}
