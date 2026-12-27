import { Ellipsis, Pencil, RefreshCw, Search, Star, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  Alert, Badge, BarChart, Button, Card, CardContent, Chip, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, Fact, Facts, Figure, Figures,
  Grid, IconButton, Input, PageHeader, Section, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text, Tile,
} from "@twodb/blocks";
import { AskDialog, Loaded, useToasts } from "@twodb/app-kit";
import { Link, useNavigate, useParams } from "react-router";
import type { Connection, ConnectionQuotas, ModelInfo, ProviderInfo } from "../api/tworouter.ts";
import { useHost, useQuickAction, useRead } from "../host.ts";
import { KeyForm, SignIn } from "../parts/forms.tsx";
import { useDialog, usePlace } from "../parts/place.tsx";
import { Shell } from "../parts/Shell.tsx";
import { useTest } from "../parts/test.ts";
import { ProviderIcon, QuotaGauges, StateChip, count, date, seconds, soon, total, usd } from "../parts/show.tsx";

export function ConnectionPage() {
  const { base } = usePlace();
  const { connection } = useParams();
  const connections = useRead("connections", "tworouter.connections.list", {});
  const providers = useRead("connections", "tworouter.providers.list", {});
  const c = connections.data?.find((c) => c.id === connection);
  return (
    <Shell active="" below={c?.name ?? (connections.data ? "Not found" : "…")} width="wide">
      <Loaded of={connections}>
        {() => (
          <Loaded of={providers}>
            {(all) =>
              c ? (
                <One key={c.id} of={c} provider={all.find((p) => p.id === c.provider) ?? unknown(c)} />
              ) : (
                <EmptyState title="There is no such connection" action={<Link to={base}>All connections</Link>} />
              )
            }
          </Loaded>
        )}
      </Loaded>
    </Shell>
  );
}
/** One that this server does not support any more. It can still be looked at and deleted. */
const unknown = (c: Connection): ProviderInfo => ({ id: c.provider, label: c.provider, base_url: c.base_url, fields: [], signs_in: false, shows_quota: false, transcribes: false });

function One({ of: c, provider }: { of: Connection; provider: ProviderInfo }) {
  const host = useHost();
  const { base } = usePlace();
  const { toast } = useToasts();
  const navigate = useNavigate();
  const [dialog, setDialog] = useDialog<"edit" | "sign-in" | "delete">();
  const members = useRead("people", "kernel.members", {});
  const test = useTest(c);
  const onClose = () => setDialog(null);
  const form = { onClose, provider, old: c, done: (s: { warning: string | null }) => void (s.warning && toast(s.warning, { tone: "error" })) };
  return (
    <>
      <PageHeader
        media={<Tile name={provider.label} icon={<ProviderIcon id={provider.id} />} size="lg" />}
        title={c.name}
        badges={<StateChip of={c} />}
        description={provider.label}
        actions={
          <>
            <Button variant="secondary" loading={test.busy} onClick={() => test.run()}>
              Test
            </Button>
            <Button variant="secondary" onClick={() => setDialog("edit")}>
              <Pencil /> Edit
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton label="More">
                  <Ellipsis />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete")}>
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
            action={provider.signs_in ? { label: "Sign in again", onClick: () => setDialog("sign-in") } : { label: "Change the key", onClick: () => setDialog("edit") }}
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
              <Fact name="Default model" font={c.default_model ? "mono" : "sans"}>
                {c.default_model ?? "None. Requests have to name a model."}
              </Fact>
              {provider.signs_in ? <Fact name="Access">Signed in with a subscription</Fact> : null}
              {provider.fields.map((f) => (
                <Fact key={f.key} name={f.label}>
                  {f.secret ? (c.secrets.includes(f.key) ? "Saved, never shown" : "None") : (c.fields[f.key] ?? "None")}
                </Fact>
              ))}
              {provider.transcribes ? <Fact name="Can also">Turn speech into text</Fact> : null}
              <Fact name="Added">
                {date(c.created)} by {members.data ? (members.data.find((m) => m.user === c.added_by)?.name ?? "somebody who left") : "…"}
              </Fact>
            </Facts>
          </Section>
        </Grid>
        {/* Last and over the whole width, as it can be very long. */}
        <Models of={c} />
      </Stack>
      {dialog === "edit" ? <KeyForm {...form} name={c.name} /> : null}
      {dialog === "sign-in" && provider.signs_in ? <SignIn {...form} /> : null}
      {dialog === "delete" ? (
        <AskDialog title={`Delete ${c.name}?`} submit="Delete" areas={["connections", "quotas", "models"]} onClose={onClose} leave={() => void navigate(base)} run={() => host.call("tworouter.connections.delete", { id: c.id })}>
          Requests to it fail from now on. Its keys are deleted too. The usage stays.
        </AskDialog>
      ) : null}
    </>
  );
}

function Left({ of: c }: { of: Connection }) {
  const host = useHost();
  const quotas = useRead("quotas", "tworouter.quotas.list", {});
  const quota: ConnectionQuotas | undefined = quotas.data?.find((q) => q.connection === c.id);
  const check = useQuickAction(() => host.call("tworouter.quotas.refresh", { connection: c.id }), ["quotas"]);
  return (
    <Section
      title="What is left"
      description={quota?.checked ? `Checked ${soon(quota.checked)}` : quotas.data ? "Not checked yet" : undefined}
      actions={
        <Button size="sm" variant="secondary" loading={check.busy} onClick={() => check.run()}>
          <RefreshCw /> Check now
        </Button>
      }
    >
      <Card>
        <CardContent>
          {quota?.quotas.length ? (
            <QuotaGauges of={quota.quotas} />
          ) : (
            <Text type="body-muted">{quota?.problem ?? (quotas.isPending ? "Loading…" : "Nothing is known yet.")}</Text>
          )}
        </CardContent>
      </Card>
    </Section>
  );
}

function Used({ of: c, provider }: { of: Connection; provider: ProviderInfo }) {
  const usage = useRead("usage", "tworouter.usage.report", { days: 30, by: "connection", connection: c.id });
  const perDay = useRead("usage", "tworouter.usage.report", { days: 30, by: "day", connection: c.id });
  if (!usage.data || !perDay.data)
    return (
      <Section title="Last 30 days">
        <Loaded of={usage.data ? perDay : usage}>{() => null}</Loaded>
      </Section>
    );
  const sum = usage.data[0];
  const days = perDay.data;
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
function Models({ of: c }: { of: Connection }) {
  const host = useHost();
  const { toast } = useToasts();
  const models = useRead("models", "tworouter.models.list", { connection: c.id });
  const all = models.data ?? [];
  // The default when the page was opened comes first. A new one stays where it was pressed.
  const [first] = useState(c.default_model);
  const [search, setSearch] = useState("");
  const refresh = useQuickAction(
    () => host.call("tworouter.models.refresh", { connection: c.id }),
    ["models", "connections"],
    (r) => void (r.warning ? toast(r.warning, { tone: "error" }) : toast(`${r.models} models.`)),
  );
  const choose = useQuickAction((default_model: string) => host.call("tworouter.connections.update", { id: c.id, default_model, name: null, base_url: null, fields: {} }), ["connections"]);
  const found = all.filter((m) => `${m.id} ${m.name ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()));
  const shown = [...found].sort((a, b) => Number(b.id === first) - Number(a.id === first)).slice(0, SHOWN);
  const price = (n: number | null) => (n === null ? "–" : usd(n));
  const row = (m: ModelInfo) => {
    const is = m.id === c.default_model;
    return (
      <TableRow key={m.id}>
        <TableCell>
          <Stack direction="row" gap="sm" align="center">
            <IconButton size="sm" label={is ? `${m.id} is the default` : `Make ${m.id} the default`} aria-pressed={is} disabled={choose.busy} onClick={() => choose.run(is ? "" : m.id)}>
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
        <Button size="sm" variant="secondary" loading={refresh.busy} onClick={() => refresh.run()}>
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
        ) : !models.data ? (
          <Loaded of={models}>{() => null}</Loaded>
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
