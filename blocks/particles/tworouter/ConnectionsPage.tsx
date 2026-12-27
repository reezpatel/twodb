import { RefreshCw, Route } from "lucide-react";
import { Alert, Button, EmptyState, Grid, IconButton, ItemCard, ItemCardAction, PageHeader, Skeleton, Stack, Text, Tile } from "../../src";
import { useMockCall } from "../parts/loaded";
import { useToast } from "../parts/toasts";
import { AddConnection } from "./forms";
import type { ScreenProps } from "./index";
import { connections, providers, quotas, usageReport } from "./mock";
import { ProviderIcon, QuotaGauges, StateChip, count, total } from "./show";
import type { Connection } from "./types";

export function ConnectionsPage({ state, dialog, onDialog, query }: ScreenProps) {
  const refresh = useMockCall();
  const data = state === "empty" ? [] : state ? undefined : connections;
  const add = (
    <Button size="sm" variant="secondary" onClick={() => onDialog("add")} disabled={!data}>
      Add connection
    </Button>
  );
  return (
    <>
      <PageHeader
        title="Connections"
        description="Accounts at AI providers. All members of the workspace can use them."
        actions={
          data?.length ? (
            <>
              <IconButton label="Check now what is left" disabled={refresh.busy} onClick={refresh.run}>
                <RefreshCw />
              </IconButton>
              {add}
            </>
          ) : null
        }
      />
      {state === "error" ? (
        <Alert tone="danger" icon action={{ label: "Try again", onClick: () => {} }}>
          The connection was lost.
        </Alert>
      ) : !data ? (
        <Grid columns="cards" gap="lg" role="status" aria-label="Loading">
          {[1, 2, 3].map((n) => (
            <Skeleton key={n} className="h-52" />
          ))}
        </Grid>
      ) : data.length ? (
        <Grid columns="cards" gap="lg">
          {/* What needs somebody comes first. */}
          {[...data].sort((a, b) => Number(!!b.problem) - Number(!!a.problem)).map((c) => (
            <ConnectionCard key={c.id} of={c} />
          ))}
        </Grid>
      ) : (
        <EmptyState icon={<Route />} title="No connections yet" description="Add an account with an API key, or sign in with Claude, ChatGPT or Google." action={add} />
      )}
      {dialog === "add" ? (
        <AddConnection
          key={query.toString()}
          onClose={() => onDialog(null)}
          providers={providers}
          taken={data?.map((c) => c.name) ?? []}
          start={query.get("provider") ?? undefined}
          paste={query.get("step") === "paste"}
          error={query.has("refused") ? "Another connection has this name." : undefined}
        />
      ) : null}
    </>
  );
}

function ConnectionCard({ of: c }: { of: Connection }) {
  const toast = useToast();
  const test = useMockCall(() => toast("It works."));
  const provider = providers.find((p) => p.id === c.provider);
  const label = provider?.label ?? c.provider;
  const left = quotas.find((q) => q.connection === c.id);
  const sum = usageReport("connection", 30, c.id)[0];
  const page = `#/tworouter/connections/${c.id}`;
  return (
    <ItemCard
      hatched
      media={<Tile name={label} icon={<ProviderIcon id={c.provider} />} />}
      title={c.name}
      href={page}
      description={label}
      badge={<StateChip of={c} />}
      footer={
        <>
          <span role="presentation">{c.models ? `${count(c.models)} models` : "No list of models"}</span>
          <span role="presentation">{sum ? `${count(sum.requests)} requests${sum.cost ? ` · ${total(sum.cost)}` : ""} in 30 days` : "Not used in 30 days"}</span>
        </>
      }
    >
      {c.problem ? (
        <Stack gap="md">
          <Text type="body-muted">{c.problem}</Text>
          <ItemCardAction>
            <Button asChild size="sm" variant="secondary">
              <a href={`${page}?dialog=${provider?.signs_in ? "sign-in" : "edit"}`}>{provider?.signs_in ? "Sign in again" : "Change the key"}</a>
            </Button>
          </ItemCardAction>
        </Stack>
      ) : c.state === "unknown" ? (
        <Stack gap="md">
          <Text type="body-muted">Nobody has tried it yet.</Text>
          <ItemCardAction>
            <Button size="sm" variant="secondary" loading={test.busy} onClick={test.run}>
              Test
            </Button>
          </ItemCardAction>
        </Stack>
      ) : left?.quotas.length ? (
        <QuotaGauges of={left.quotas} short />
      ) : (
        <Text type="body-muted">{left?.problem ?? "The provider does not say what is left."}</Text>
      )}
    </ItemCard>
  );
}
