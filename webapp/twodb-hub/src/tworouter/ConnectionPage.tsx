import { Alert, Badge, Button, EmptyState, Figure, Figures, Grid, Input, PageHeader, Section, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text } from "@twodb/blocks";
import { ArrowLeft, Pencil, RefreshCw, Star } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { call, type Id } from "../api/client.ts";
import type { Connection, ModelInfo, ProviderInfo } from "../api/tworouter.ts";
import { time, useHere, useQuickAction, useRead } from "../parts/data.ts";
import { AskDialog } from "../parts/dialogs.tsx";
import { Loaded } from "../parts/Loaded.tsx";
import { useToast } from "../parts/toasts.tsx";
import { KeyForm, SignIn } from "./forms.tsx";
import { QuotaMeter, StateBadge, count, seconds, usd } from "./show.tsx";

export function ConnectionPage() {
  const { me } = useHere();
  const { connection } = useParams();
  const connections = useRead("tworouter.connections.list", {}, me.workspace);
  const providers = useRead("tworouter.providers.list", {}, me.workspace);
  return (
    <Loaded of={connections}>
      {(all) => (
        <Loaded of={providers}>
          {(providers) => {
            const c = all.find((c) => c.id === connection);
            if (!c) return <EmptyState title="There is no such connection" action={<Link to="..">All connections</Link>} />;
            return <One key={c.id} of={c} provider={providers.find((p) => p.id === c.provider)} />;
          }}
        </Loaded>
      )}
    </Loaded>
  );
}

function One({ of: c, provider }: { of: Connection; provider?: ProviderInfo }) {
  const { me } = useHere();
  const [toast, navigate] = [useToast(), useNavigate()];
  const [open, setOpen] = useState<"edit" | "sign-in" | "delete">();
  const close = () => setOpen(undefined);
  const quotas = useRead("tworouter.quotas.list", {}, me.workspace);
  const usage = useRead("tworouter.usage.report", { days: 30, by: "connection", connection: c.id }, me.workspace);
  const quota = quotas.data?.find((q) => q.connection === c.id);
  const sum = usage.data?.[0];
  const list = `/w/${me.workspace}/tworouter`;
  const test = useQuickAction(
    () => call("tworouter.connections.test", { id: c.id }, me.workspace),
    (r) => toast(r.state === "works" ? "It works." : (r.problem ?? "It does not work."), r.state === "works" ? undefined : "error"),
  );
  const check = useQuickAction(() => call("tworouter.quotas.refresh", { connection: c.id }, me.workspace));
  const form = { workspace: me.workspace, onClose: close, provider: provider!, old: c };
  return (
    <>
      <PageHeader
        eyebrow={
          <Button asChild variant="link" size="sm">
            <Link to={list}>
              <ArrowLeft /> Connections
            </Link>
          </Button>
        }
        title={c.name}
        description={`${provider?.label ?? c.provider} · ${c.base_url}`}
        actions={
          <>
            <Button variant="secondary" disabled={test.busy} onClick={() => test.run(undefined)}>
              Test
            </Button>
            {provider ? (
              <Button variant="secondary" onClick={() => setOpen("edit")}>
                <Pencil /> Edit
              </Button>
            ) : null}
          </>
        }
      />
      <Stack gap="lg">
        <Stack direction="row" gap="sm">
          <StateBadge of={c} />
          {provider?.transcribes ? <Badge size="sm">Speech to text</Badge> : null}
        </Stack>
        {provider?.signs_in && (c.state === "needs_sign_in" || c.state === "failed") ? (
          <Alert tone="warning" icon action={{ label: "Sign in", onClick: () => setOpen("sign-in") }}>
            {c.problem}
          </Alert>
        ) : c.problem ? (
          <Alert tone="danger" icon>
            {c.problem}
          </Alert>
        ) : null}
        {provider?.shows_quota ? (
          <Section
            title="What is left"
            description={quota?.problem ?? (quota?.checked ? `Checked ${time(quota.checked)}` : "Not checked yet")}
            actions={
              <Button size="sm" variant="secondary" disabled={check.busy} onClick={() => check.run(undefined)}>
                <RefreshCw /> Check now
              </Button>
            }
          >
            <Grid columns="auto-md" gap="lg">
              {quota?.quotas.map((q) => <QuotaMeter key={q.name} of={q} />)}
            </Grid>
          </Section>
        ) : null}
        <Section title="Last 30 days">
          <Figures>
            <Figure label="Requests" value={count(sum?.requests ?? 0)} hint={sum?.failed ? `${count(sum.failed)} failed` : undefined} />
            <Figure label="Tokens" value={count((sum?.input ?? 0) + (sum?.output ?? 0))} />
            <Figure label={provider?.signs_in ? "Would have cost" : "Cost"} value={usd((provider?.signs_in ? sum?.worth : sum?.cost) ?? 0)} hint={sum?.unpriced ? `${count(sum.unpriced)} without a known price` : undefined} />
            <Figure label="Average time" value={seconds(sum?.average_ms ?? 0)} />
          </Figures>
        </Section>
        <Models of={c} />
        <Section title="Delete" description="Its keys are deleted too. The usage stays." actions={<Button variant="outlineDanger" onClick={() => setOpen("delete")}>Delete connection</Button>} />
      </Stack>
      {open === "edit" && provider ? <KeyForm {...form} name={c.name} done={(s) => s.warning && toast(s.warning, "error")} /> : null}
      {open === "sign-in" && provider ? <SignIn {...form} done={(s) => s.warning && toast(s.warning, "error")} /> : null}
      {open === "delete" ? (
        <AskDialog
          title={`Delete ${c.name}?`}
          submit="Delete"
          onClose={close}
          run={async () => {
            await call("tworouter.connections.delete", { id: c.id }, me.workspace);
            navigate(list);
          }}
        >
          Requests to it fail from now on.
        </AskDialog>
      ) : null}
    </>
  );
}

const SHOWN = 100;
function Models({ of: c }: { of: Connection }) {
  const { me } = useHere();
  const toast = useToast();
  const models = useRead("tworouter.models.list", { connection: c.id as Id<"ConnectionKind"> }, me.workspace);
  const [search, setSearch] = useState("");
  const refresh = useQuickAction(
    () => call("tworouter.models.refresh", { connection: c.id }, me.workspace),
    (r) => toast(r.warning ?? `${r.models} models.`, r.warning ? "error" : undefined),
  );
  const choose = useQuickAction((default_model: string) => call("tworouter.connections.update", { id: c.id, default_model, name: null, base_url: null, fields: {} }, me.workspace));
  const price = (n: number | null) => (n === null ? "–" : usd(n));
  const row = (m: ModelInfo) => (
    <TableRow key={m.id}>
      <TableCell>
        <Button
          size="sm"
          variant="quiet"
          aria-label={m.id === c.default_model ? `${m.id} is the default` : `Make ${m.id} the default`}
          disabled={choose.busy}
          onClick={() => choose.run(m.id === c.default_model ? "" : m.id)}
        >
          <Star fill={m.id === c.default_model ? "currentColor" : "none"} />
        </Button>
      </TableCell>
      <TableCell>
        <Text as="span" variant="mono">
          {m.id}
        </Text>
      </TableCell>
      <TableCell>{m.context === null ? "–" : count(m.context)}</TableCell>
      <TableCell>
        {price(m.price_input)} / {price(m.price_output)}
      </TableCell>
      <TableCell>{[m.thinks && "thinking", m.input.includes("image") && "images", m.input.includes("audio") && "audio"].filter(Boolean).join(", ")}</TableCell>
    </TableRow>
  );
  return (
    <Section
      title="Models"
      description="The one with the star is used if a request names only the connection. Prices are for a million tokens in / out."
      actions={
        <Button size="sm" variant="secondary" disabled={refresh.busy} onClick={() => refresh.run(undefined)}>
          <RefreshCw /> Reload
        </Button>
      }
    >
      <Loaded of={models}>
        {(all) => {
          const found = all.filter((m) => `${m.id} ${m.name ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()));
          if (!all.length) return <Text variant="muted">The provider gave no list. You can still ask for any model by its name.</Text>;
          return (
            <Stack gap="sm">
              {all.length > 10 ? <Input aria-label="Search models" placeholder={`Search ${all.length} models`} value={search} onChange={(e) => setSearch(e.target.value)} /> : null}
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Default</TableHead>
                    <TableHead>Model</TableHead>
                    <TableHead>Context</TableHead>
                    <TableHead>Price</TableHead>
                    <TableHead>Can do</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>{found.slice(0, SHOWN).map(row)}</TableBody>
              </Table>
              {found.length > SHOWN ? <Text variant="hint">And {found.length - SHOWN} more. Search to find them.</Text> : null}
            </Stack>
          );
        }}
      </Loaded>
    </Section>
  );
}
