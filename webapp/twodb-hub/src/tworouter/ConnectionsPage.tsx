import { Badge, Button, EmptyState, Grid, PageHeader, Row, Rows, Section, Stack } from "@twodb/blocks";
import { Plus, RefreshCw, Route } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { call } from "../api/client.ts";
import { useHere, useQuickAction, useRead } from "../parts/data.ts";
import { Loaded } from "../parts/Loaded.tsx";
import { useToast } from "../parts/toasts.tsx";
import { AddConnection } from "./forms.tsx";
import { QuotaMeter, StateBadge } from "./show.tsx";

export function ConnectionsPage() {
  const { me } = useHere();
  const connections = useRead("tworouter.connections.list", {}, me.workspace);
  const providers = useRead("tworouter.providers.list", {}, me.workspace);
  const quotas = useRead("tworouter.quotas.list", {}, me.workspace);
  const [adding, setAdding] = useState(false);
  const [toast, navigate] = [useToast(), useNavigate()];
  const refresh = useQuickAction(() => call("tworouter.quotas.refresh", { connection: null }, me.workspace));
  const add = (
    <Button onClick={() => setAdding(true)} disabled={!providers.data}>
      <Plus /> Add
    </Button>
  );
  return (
    <>
      <PageHeader title="Connections" description="Accounts at AI providers. All members of the workspace can use them." actions={add} />
      <Loaded of={connections}>
        {(all) => {
          const nameOf = (id: string) => all.find((c) => c.id === id);
          const known = quotas.data?.filter((q) => nameOf(q.connection) && (q.quotas.length || q.problem)) ?? [];
          return all.length ? (
            <Stack gap="xl">
              <Rows>
                {all.map((c) => (
                  <Row
                    key={c.id}
                    media={<Route />}
                    title={<Link to={`connections/${c.id}`}>{c.name}</Link>}
                    badges={<StateBadge of={c} />}
                    description={`${providers.data?.find((p) => p.id === c.provider)?.label ?? c.provider} · ${c.models} models`}
                    actions={
                      <Button size="sm" variant="secondary" asChild>
                        <Link to={`connections/${c.id}`} aria-label={`Open ${c.name}`}>
                          Open
                        </Link>
                      </Button>
                    }
                  />
                ))}
              </Rows>
              {known.length ? (
                <Section
                  title="What is left"
                  description="As the providers say, every 30 minutes."
                  actions={
                    <Button size="sm" variant="secondary" disabled={refresh.busy} onClick={() => refresh.run(undefined)}>
                      <RefreshCw /> Check now
                    </Button>
                  }
                >
                  <Rows>
                    {known.map((q) => (
                      <Row
                        key={q.connection}
                        title={nameOf(q.connection)!.name}
                        badges={q.problem ? <Badge size="sm" tone="warning">Could not be checked</Badge> : null}
                        description={q.problem ?? <Grid columns="auto-md" gap="lg">{q.quotas.map((o) => <QuotaMeter key={o.name} of={o} />)}</Grid>}
                      />
                    ))}
                  </Rows>
                </Section>
              ) : null}
            </Stack>
          ) : (
            <EmptyState icon={<Route />} title="No connections yet" description="Add an account with an API key, or sign in with Claude, ChatGPT or Google." />
          );
        }}
      </Loaded>
      {adding && providers.data ? (
        <AddConnection
          workspace={me.workspace}
          onClose={() => setAdding(false)}
          providers={providers.data}
          taken={connections.data?.map((c) => c.name) ?? []}
          done={(saved) => {
            if (saved.warning) toast(saved.warning, "error");
            navigate(`connections/${saved.connection.id}`);
          }}
        />
      ) : null}
    </>
  );
}
