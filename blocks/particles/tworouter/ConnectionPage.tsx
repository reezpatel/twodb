import { Ellipsis, Pencil, RefreshCw, Search, Star, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  Alert, Badge, BarChart, Button, Card, CardContent, Chip, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, Fact, Facts, Figure, Figures,
  Grid, IconButton, Input, PageHeader, Section, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text, Tile,
} from "../../src";
import { useMockCall } from "../parts/loaded";
import { useToast } from "../parts/toasts";
import { DeleteConnection, KeyForm, SignIn } from "./forms";
import type { ScreenProps } from "./index";
import { connections, members, models, providers, quotas, usageReport } from "./mock";
import { ProviderIcon, QuotaGauges, StateChip, count, date, seconds, soon, total, usd } from "./show";
import type { Connection, ModelInfo, ProviderInfo } from "./types";

export function ConnectionPage({ id, ...props }: ScreenProps & { id: string }) {
  const c = connections.find((c) => c.id === id);
  if (!c) return <EmptyState title="There is no such connection" action={<a href="#/tworouter">All connections</a>} />;
  return <One of={c} {...props} />;
}

function One({ of: c, dialog, onDialog }: ScreenProps & { of: Connection }) {
  const toast = useToast();
  const provider = providers.find((p) => p.id === c.provider)!;
  const [chosen, setChosen] = useState(c.default_model);
  const test = useMockCall(() => toast(c.problem ?? "It works.", c.problem ? "error" : undefined));
  const form = { onClose: () => onDialog(null), provider, old: c };
  return (
    <>
      <PageHeader
        media={<Tile name={provider.label} icon={<ProviderIcon id={provider.id} />} size="lg" />}
        title={c.name}
        badges={<StateChip of={c} />}
        description={provider.label}
        actions={
          <>
            <Button variant="secondary" loading={test.busy} onClick={test.run}>
              Test
            </Button>
            <Button variant="secondary" onClick={() => onDialog("edit")}>
              <Pencil /> Edit
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton label="More">
                  <Ellipsis />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem variant="destructive" onSelect={() => onDialog("delete")}>
                  <Trash2 /> Delete connection
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />
      <Stack gap="xl">
        {c.problem ? (
          <Alert
            tone={provider.signs_in ? "warning" : "danger"}
            icon
            title="Requests to it fail"
            action={provider.signs_in ? { label: "Sign in again", onClick: () => onDialog("sign-in") } : { label: "Change the key", onClick: () => onDialog("edit") }}
          >
            {c.problem}
          </Alert>
        ) : null}
        <Grid columns="main-side" gap="xl" align="start">
          <div>
            {provider.shows_quota ? <Left of={c} /> : null}
            <Used of={c} provider={provider} />
          </div>
          <Section title="Details">
            <Facts label="Details">
              <Fact name="Address" font="mono">
                {c.base_url}
              </Fact>
              <Fact name="Default model" font={chosen ? "mono" : "sans"}>
                {chosen ?? "None. Requests have to name a model."}
              </Fact>
              {provider.signs_in ? <Fact name="Access">Signed in with a subscription</Fact> : null}
              {provider.fields.map((f) => (
                <Fact key={f.key} name={f.label}>
                  {f.secret ? (c.secrets.includes(f.key) ? "Saved, never shown" : "None") : (c.fields[f.key] ?? "None")}
                </Fact>
              ))}
              {provider.transcribes ? <Fact name="Can also">Turn speech into text</Fact> : null}
              <Fact name="Added">
                {date(c.created)} by {members.find((m) => m.user === c.added_by)?.name ?? "somebody who left"}
              </Fact>
            </Facts>
          </Section>
        </Grid>
        {/* Last and over the whole width, as it can be very long. */}
        <Models of={c} chosen={chosen} onChoose={setChosen} />
      </Stack>
      {dialog === "edit" ? <KeyForm {...form} name={c.name} /> : null}
      {dialog === "sign-in" ? <SignIn {...form} /> : null}
      {dialog === "delete" ? <DeleteConnection of={c} onClose={form.onClose} /> : null}
    </>
  );
}

function Left({ of: c }: { of: Connection }) {
  const quota = quotas.find((q) => q.connection === c.id);
  const check = useMockCall();
  return (
    <Section
      title="What is left"
      description={quota?.checked ? `Checked ${soon(quota.checked)}` : "Not checked yet"}
      actions={
        <Button size="sm" variant="secondary" loading={check.busy} onClick={check.run}>
          <RefreshCw /> Check now
        </Button>
      }
    >
      <Card>
        <CardContent>
          {quota?.quotas.length ? (
            <QuotaGauges of={quota.quotas} />
          ) : (
            <Text type="body-muted">{quota?.problem ? "It could not be checked, because requests fail." : "Nothing is known yet."}</Text>
          )}
        </CardContent>
      </Card>
    </Section>
  );
}

function Used({ of: c, provider }: { of: Connection; provider: ProviderInfo }) {
  const sum = usageReport("connection", 30, c.id)[0];
  const days = usageReport("day", 30, c.id);
  if (!sum)
    return (
      <Section title="Last 30 days">
        <Card>
          <CardContent>
            <Text type="body-muted">Nobody has used it in this time.</Text>
          </CardContent>
        </Card>
      </Section>
    );
  const bars = Array.from({ length: 30 }, (_, i) => new Date(Date.now() - (29 - i) * 86_400_000).toISOString().slice(0, 10)).map((day) => {
    const value = days.find((d) => d.key === day)?.requests ?? 0;
    return { label: date(Date.parse(day)), value, title: `${date(Date.parse(day))}: ${value} requests` };
  });
  return (
    <Section title="Last 30 days">
      <Figures>
        <Figure label="Requests" value={count(sum.requests)} hint={sum.failed ? `${count(sum.failed)} failed` : "None failed"} />
        <Figure label="Tokens" value={count(sum.input + sum.output)} hint={`${count(sum.output)} of them out`} />
        <Figure label={provider.signs_in ? "Would have cost" : "Cost"} value={total(provider.signs_in ? sum.worth : sum.cost)} hint={sum.unpriced ? `${count(sum.unpriced)} without a known price` : provider.signs_in ? "Paid by the subscription" : undefined} />
        <Figure label="Average time" value={seconds(sum.average_ms)} hint={`95% below ${seconds(sum.p95_ms)}`} />
      </Figures>
      <BarChart label="Requests per day" bars={bars} />
    </Section>
  );
}

const SHOWN = 100;
function Models({ of: c, chosen, onChoose }: { of: Connection; chosen: string | null; onChoose: (id: string | null) => void }) {
  const toast = useToast();
  const all = models[c.id]!;
  const [search, setSearch] = useState("");
  const refresh = useMockCall(() => toast(`${all.length} models.`));
  const found = all.filter((m) => `${m.id} ${m.name ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()));
  // The saved default comes first. A new one stays where it was pressed.
  const shown = [...found].sort((a, b) => Number(b.id === c.default_model) - Number(a.id === c.default_model)).slice(0, SHOWN);
  const price = (n: number | null) => (n === null ? "–" : usd(n));
  const row = (m: ModelInfo) => {
    const is = m.id === chosen;
    return (
      <TableRow key={m.id}>
        <TableCell>
          <Stack direction="row" gap="sm" align="center">
            <IconButton size="sm" label={is ? `${m.id} is the default` : `Make ${m.id} the default`} aria-pressed={is} onClick={() => onChoose(is ? null : m.id)}>
              <Star fill={is ? "currentColor" : "none"} />
            </IconButton>
            <Text as="span" type="code">
              {m.id}
            </Text>
            {is ? <Badge size="sm" tone="neutral">Default</Badge> : null}
          </Stack>
        </TableCell>
        <TableCell align="end">{m.context === null ? "–" : count(m.context)}</TableCell>
        <TableCell align="end">{price(m.price_input)}</TableCell>
        <TableCell align="end">{price(m.price_output)}</TableCell>
        <TableCell>
          <Stack direction="row" gap="xs">
            {[m.thinks && "Thinks", m.input.includes("image") && "Images", m.input.includes("audio") && "Audio"].filter(Boolean).map((can) => (
              <Chip key={String(can)} readOnly size="sm">
                {can}
              </Chip>
            ))}
          </Stack>
        </TableCell>
      </TableRow>
    );
  };
  return (
    <Section
      title={all.length ? `Models (${all.length})` : "Models"}
      description="The star marks the default, for requests that name only the connection. Prices are for a million tokens."
      actions={
        <Button size="sm" variant="secondary" loading={refresh.busy} onClick={refresh.run}>
          <RefreshCw /> Reload
        </Button>
      }
    >
      {all.length > 10 ? <Input startIcon={<Search />} aria-label="Search models" placeholder="Search models" value={search} onChange={(e) => setSearch(e.target.value)} /> : null}
      <Card>
        {shown.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Model</TableHead>
                <TableHead align="end">Context</TableHead>
                <TableHead align="end">In</TableHead>
                <TableHead align="end">Out</TableHead>
                <TableHead>Can do</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>{shown.map(row)}</TableBody>
          </Table>
        ) : all.length ? (
          <EmptyState size="sm" title="No model has this name" />
        ) : (
          <EmptyState size="sm" title="The provider gave no list" description="You can still ask for any model by its name." />
        )}
      </Card>
      {found.length > SHOWN ? <Text type="hint">And {found.length - SHOWN} more. Search to find them.</Text> : null}
    </Section>
  );
}
