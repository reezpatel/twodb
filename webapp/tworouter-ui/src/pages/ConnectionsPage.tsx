import { RefreshCw, Route } from "lucide-react";
import { Alert, Button, EmptyState, Grid, IconButton, ItemCard, ItemCardAction, PageHeader, Skeleton, Stack, Text, Tile } from "@twodb/blocks";
import { messageOf, useToasts } from "@twodb/app-kit";
import { Link, useNavigate } from "react-router";
import type { Connection, ConnectionQuotas, ProviderInfo, UsageSum } from "../api/tworouter.ts";
import { useHost, useQuickAction, useRead } from "../host.ts";
import { AddConnection } from "../parts/forms.tsx";
import { useDialog, usePlace } from "../parts/place.tsx";
import { Shell } from "../parts/Shell.tsx";
import { useTest } from "../parts/test.ts";
import { ProviderIcon, QuotaGauges, StateChip, count, total } from "../parts/show.tsx";

export function ConnectionsPage() {
  const host = useHost();
  const { base } = usePlace();
  const { toast } = useToasts();
  const navigate = useNavigate();
  const [dialog, setDialog] = useDialog<"add">();
  const connections = useRead("connections", "tworouter.connections.list", {});
  const providers = useRead("connections", "tworouter.providers.list", {});
  const quotas = useRead("quotas", "tworouter.quotas.list", {});
  const usage = useRead("usage", "tworouter.usage.report", { days: 30, by: "connection", connection: null });
  const refresh = useQuickAction(() => host.call("tworouter.quotas.refresh", { connection: null }), ["quotas"]);
  const data = connections.data;
  const problem = connections.error ?? providers.error;
  const add = (
    <Button size="sm" variant="secondary" onClick={() => setDialog("add")} disabled={!providers.data}>
      Add connection
    </Button>
  );
  return (
    <Shell active="" width="wide">
      <PageHeader
        title="Connections"
        description="Accounts at AI providers. All members of the workspace can use them."
        actions={
          data?.length ? (
            <>
              <IconButton label="Check now what is left" disabled={refresh.busy} onClick={() => refresh.run()}>
                <RefreshCw />
              </IconButton>
              {add}
            </>
          ) : null
        }
      />
      {(!data || !providers.data) && problem ? (
        <Alert tone="danger" icon action={{ label: "Try again", onClick: () => (void connections.refetch(), void providers.refetch()) }}>
          {messageOf(problem)}
        </Alert>
      ) : !data || !providers.data ? (
        <Grid columns="cards" gap="lg" role="status" aria-label="Loading">
          {[1, 2, 3].map((n) => (
            <Skeleton key={n} className="h-52" />
          ))}
        </Grid>
      ) : data.length ? (
        <Grid columns="cards" gap="lg">
          {/* What needs somebody comes first. */}
          {[...data].sort((a, b) => Number(!!b.problem) - Number(!!a.problem)).map((c) => (
            <ConnectionCard
              key={c.id}
              of={c}
              provider={providers.data.find((p) => p.id === c.provider)}
              quota={{ known: !quotas.isPending, left: quotas.data?.find((q) => q.connection === c.id) }}
              used={usage.data && (usage.data.find((s) => s.key === c.id) ?? null)}
            />
          ))}
        </Grid>
      ) : (
        <EmptyState icon={<Route />} title="No connections yet" description="Add an account with an API key, or sign in with Claude, ChatGPT or Google." action={add} />
      )}
      {dialog === "add" && providers.data ? (
        <AddConnection
          onClose={() => setDialog(null)}
          providers={providers.data}
          taken={data?.map((c) => c.name) ?? []}
          done={(saved) => {
            if (saved.warning) toast(saved.warning, { tone: "error" });
            navigate(`${base}/connections/${saved.connection.id}`);
          }}
        />
      ) : null}
    </Shell>
  );
}

interface CardProps {
  of: Connection;
  provider?: ProviderInfo;
  quota: { known: boolean; left?: ConnectionQuotas };
  /** `null` if nobody has used it, and nothing while that is not known. */
  used?: UsageSum | null;
}
function ConnectionCard({ of: c, provider, quota: { known, left }, used: sum }: CardProps) {
  const { base } = usePlace();
  const navigate = useNavigate();
  const test = useTest(c);
  const label = provider?.label ?? c.provider;
  const page = `${base}/connections/${c.id}`;
  return (
    <ItemCard
      hatched
      media={<Tile name={label} icon={<ProviderIcon id={c.provider} />} />}
      title={c.name}
      href={page}
      onOpen={() => void navigate(page)}
      description={label}
      badge={<StateChip of={c} />}
      footer={
        <>
          <span role="presentation">{c.models ? `${count(c.models)} models` : "No list of models"}</span>
          <span role="presentation">{sum ? `${count(sum.requests)} requests${sum.cost ? ` · ${total(sum.cost)}` : ""} in 30 days` : sum === null ? "Not used in 30 days" : null}</span>
        </>
      }
    >
      {c.problem ? (
        <Stack gap="md">
          <Text type="body-muted">{c.problem}</Text>
          <ItemCardAction>
            <Button asChild size="sm" variant="secondary">
              <Link to={`${page}?dialog=${provider?.signs_in ? "sign-in" : "edit"}`}>{provider?.signs_in ? "Sign in again" : "Change the key"}</Link>
            </Button>
          </ItemCardAction>
        </Stack>
      ) : c.state === "unknown" ? (
        <Stack gap="md">
          <Text type="body-muted">Nobody has tried it yet.</Text>
          <ItemCardAction>
            <Button size="sm" variant="secondary" loading={test.busy} onClick={() => test.run()}>
              Test
            </Button>
          </ItemCardAction>
        </Stack>
      ) : left?.quotas.length ? (
        <QuotaGauges of={left.quotas} short />
      ) : (
        <Text type="body-muted">{left?.problem ?? (!provider?.shows_quota ? "The provider does not say what is left." : known ? "Not checked yet." : "")}</Text>
      )}
    </ItemCard>
  );
}
