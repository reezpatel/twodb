import { ChartColumn } from "lucide-react";
import { useState } from "react";
import { BarChart, EmptyState, Figure, Figures, PageHeader, Section, Select, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../src";
import { Loaded } from "../parts/loaded";
import type { ScreenProps } from "./index";
import { apiKeys, members, usageReport } from "./mock";
import { count, seconds, usd } from "./show";
import type { UsageBy, UsageSum } from "./types";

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

export function UsagePage({ state }: ScreenProps) {
  const [days, setDays] = useState(30);
  const [by, setBy] = useState<UsageBy>("model");
  const perDay = state === "loading" ? undefined : state === "empty" ? [] : usageReport("day", days);
  const grouped = usageReport(by, days);
  const personOf = (id: string | null) => members.find((m) => m.user === id)?.name ?? (id ? "Somebody who left" : "The server");
  const nameOf = (s: UsageSum) => {
    if (by === "user") return personOf(s.key || null);
    if (by === "api_key") return s.key ? (apiKeys.find((k) => k.id === s.key)?.name ?? `Key of somebody else (${s.key.slice(-6)})`) : "Without a key";
    if (by === "plugin") return s.key || "Directly";
    return s.name ?? s.key;
  };
  return (
    <>
      <PageHeader title="Usage" description="Days are in UTC. What was asked and answered is never saved." actions={<Select aria-label="Time" options={ranges} value={String(days)} onValueChange={(d) => setDays(Number(d))} />} />
      <Loaded of={{ data: perDay }}>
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
                <Table>
                  <TableHeader>
                    <TableRow>
                      {["Name", "Requests", "Failed", "In", "Out", "Cost", "Average", "95% below"].map((h) => (
                        <TableHead key={h}>{h}</TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {grouped.map((s) => (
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
              </Section>
            </Stack>
          );
        }}
      </Loaded>
    </>
  );
}
