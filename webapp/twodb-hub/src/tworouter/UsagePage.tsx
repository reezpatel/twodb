import { Badge, BarChart, EmptyState, Figure, Figures, PageHeader, Row, Rows, Section, Select, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@twodb/blocks";
import { ChartColumn } from "lucide-react";
import { useState } from "react";
import type { UsageBy, UsageSum } from "../api/tworouter.ts";
import { time, useHere, useRead } from "../parts/data.ts";
import { Loaded } from "../parts/Loaded.tsx";
import { count, seconds, usd } from "./show.tsx";

const ranges = [
  { value: "1", label: "Today" },
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
];
const groups: { value: UsageBy; label: string }[] = [
  { value: "model", label: "By model" },
  { value: "connection", label: "By connection" },
  { value: "user", label: "By person" },
  { value: "api_key", label: "By API key" },
  { value: "plugin", label: "By plugin" },
];

export function UsagePage() {
  const { me } = useHere();
  const [days, setDays] = useState(30);
  const [by, setBy] = useState<UsageBy>("model");
  const perDay = useRead("tworouter.usage.report", { days, by: "day", connection: null }, me.workspace);
  const grouped = useRead("tworouter.usage.report", { days, by, connection: null }, me.workspace);
  const tools = useRead("tworouter.tools.report", { days, connection: null }, me.workspace);
  const latest = useRead("tworouter.usage.latest", { count: 20, connection: null }, me.workspace);
  const members = useRead("kernel.members", {}, me.workspace);
  const keys = useRead("kernel.api_keys", {}, me.workspace);
  const personOf = (id: string | null) => members.data?.find((m) => m.user === id)?.name ?? (id ? "Somebody who left" : "The server");
  const nameOf = (s: UsageSum) => {
    if (by === "user") return personOf(s.key || null);
    if (by === "api_key") return s.key ? (keys.data?.find((k) => k.id === s.key)?.name ?? `Key of somebody else (${s.key.slice(-6)})`) : "Without a key";
    if (by === "plugin") return s.key || "Directly";
    return s.name ?? s.key;
  };
  return (
    <>
      <PageHeader title="Usage" description="Days are in UTC. What was asked and answered is never saved." actions={<Select aria-label="Time" options={ranges} value={String(days)} onValueChange={(d) => setDays(Number(d))} />} />
      <Loaded of={perDay}>
        {(sums) => {
          if (!sums.length) return <EmptyState icon={<ChartColumn />} title="Nothing was used in this time" />;
          const sum = (f: (s: UsageSum) => number) => sums.reduce((n, s) => n + f(s), 0);
          const at = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
          const bars = Array.from({ length: days }, (_, i) => at(days - 1 - i)).map((day) => {
            const value = sums.find((s) => s.key === day)?.requests ?? 0;
            return { label: day, value, title: `${day}: ${value} requests` };
          });
          const unpriced = sum((s) => s.unpriced);
          return (
            <Stack gap="xl">
              <Figures>
                <Figure label="Requests" value={count(sum((s) => s.requests))} hint={`${count(sum((s) => s.failed))} failed`} />
                <Figure label="Tokens in" value={count(sum((s) => s.input))} hint={`${count(sum((s) => s.cached))} from the cache`} />
                <Figure label="Tokens out" value={count(sum((s) => s.output))} />
                <Figure label="Cost" value={usd(sum((s) => s.cost))} hint={`${usd(sum((s) => s.worth))} more with subscriptions${unpriced ? `, ${count(unpriced)} without a price` : ""}`} />
              </Figures>
              {days > 1 ? <BarChart label="Requests per day" bars={bars} /> : null}
              <Section title="Who and what" actions={<Select aria-label="Sort by" options={groups} value={by} onValueChange={(v) => setBy(v as UsageBy)} />}>
                <Loaded of={grouped}>
                  {(all) => (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          {["Name", "Requests", "Failed", "In", "Out", "Cost", "Average", "95% below"].map((h) => (
                            <TableHead key={h}>{h}</TableHead>
                          ))}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {all.map((s) => (
                          <TableRow key={s.key}>
                            <TableCell>{nameOf(s)}</TableCell>
                            <TableCell>{count(s.requests)}</TableCell>
                            <TableCell>{count(s.failed)}</TableCell>
                            <TableCell>{count(s.input)}</TableCell>
                            <TableCell>{count(s.output)}</TableCell>
                            <TableCell>{s.worth && !s.cost ? `(${usd(s.worth)})` : usd(s.cost)}</TableCell>
                            <TableCell>{seconds(s.average_ms)}</TableCell>
                            <TableCell>{seconds(s.p95_ms)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </Loaded>
              </Section>
              {tools.data?.length ? (
                <Section title="Tools" description="How often models asked for them, and how often they ran.">
                  <Rows>
                    {tools.data.slice(0, 20).map((t) => (
                      <Row key={t.tool} title={t.tool} description={`Asked for ${count(t.asked)} times${t.ran ? `, ran ${count(t.ran)} times, ${count(t.failed)} failed, ${seconds(t.average_ms)} on average` : ""}`} />
                    ))}
                  </Rows>
                </Section>
              ) : null}
              <Section title="Latest requests">
                <Loaded of={latest}>
                  {(all) => (
                    <Rows>
                      {all.map((r) => (
                        <Row
                          key={`${r.at} ${r.user} ${r.model} ${r.ms}`}
                          title={`${r.connection_name}/${r.model}`}
                          badges={r.result === "ok" ? null : <Badge size="sm" tone={r.result === "failed" ? "danger" : "neutral"}>{r.result === "failed" ? "Failed" : "Stopped"}</Badge>}
                          description={[time(r.at), r.plugin ?? personOf(r.user), seconds(r.ms), r.input !== null && `${count(r.input)} in, ${count(r.output ?? 0)} out`, r.problem].filter(Boolean).join(" · ")}
                        />
                      ))}
                    </Rows>
                  )}
                </Loaded>
              </Section>
            </Stack>
          );
        }}
      </Loaded>
    </>
  );
}
