import { choicesOf, tasksOf } from "@twodb/agent-chat";
import type { QuotaLimit } from "@twodb/agent-chat/api";
import { codeOf, messageOf } from "@twodb/app-kit";
import { Gauge, Grid, Meter, Plan, Stack, Text } from "@twodb/blocks";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useAgain, useAsk, useWorkerState } from "../parts/context.tsx";
import { ago, agentName, amount, time } from "../parts/show.tsx";
import { Panel, type Of, type PanelProps } from "./Panel.tsx";
import { PullRequests } from "./PullRequests.tsx";

/** What one wants to know at a glance. The quota stays at the bottom, the rest scrolls above it. */
export function InfoPanel({ worker, session, log }: PanelProps) {
  const { plan } = useSyncExternalStore(log.watch, log.now);
  const tasks = useMemo(() => tasksOf(plan), [plan]);
  const commands = useWorkerState(worker).info?.commands ?? worker.place.commands;
  return (
    <Stack grow fill>
      <Panel>
        <Plan todos={tasks} emptyText="None yet. The agent makes one for longer tasks." />
        {commands ? <PullRequests worker={worker} session={session} /> : null}
      </Panel>
      <Quota worker={worker} session={session} />
    </Stack>
  );
}

const partOf = (q: QuotaLimit) => (q.used !== null && q.limit ? q.used / q.limit : undefined);
/** What is left of the account that the model of this session uses. */
function Quota({ worker, session }: Of) {
  // Others do not tell which account they use.
  const own = session.agent === "decode";
  const again = useAgain();
  // The provider itself is only asked every five minutes.
  const { data: q, error, isPending } = useAsk(worker, "worker.session.quota", { session: session.id }, { enabled: own, every: 60_000 });
  const model = choicesOf(session.options).model?.value;
  useEffect(() => void (own && again(worker, "worker.session.quota")), [own, worker, model, session.status, again]);
  const gauges = q?.limits.flatMap((l) => ({ l, part: partOf(l) })).filter((x): x is { l: QuotaLimit; part: number } => x.part !== undefined) ?? [];
  const rest = q?.limits.filter((l) => partOf(l) === undefined) ?? [];
  const name = own ? q?.account : agentName(session.agent);
  const text = !own
    ? `${name} does not tell its quota.`
    : error
      ? codeOf(error) === "method_not_found" ? `The worker on ${worker.place.name} is too old for this.` : messageOf(error)
      : q ? (q.problem ?? (q.limits.length ? undefined : "This provider has no quota.")) : isPending ? "Loading…" : "The provider of this model does not tell its quota.";
  return (
    <Stack as="section" aria-label="Agent quota" padding="md" gap="md" divider="top">
      <Stack direction="row" gap="sm" align="baseline" justify="between">
        <Text as="h3" type="heading-6">Agent quota</Text>
        <Text variant="caption" truncate>{[name, q?.checked ? `checked ${ago(q.checked)}` : ""].filter(Boolean).join(" · ")}</Text>
      </Stack>
      {gauges.length ? (
        <Grid columns={3} gap="md">
          {gauges.map(({ l, part }) => (
            <Gauge key={l.name} size="sm" label={l.name} part={part} caption="used" tone={part < 0.7 ? "success" : part < 0.9 ? "warning" : "danger"} hint={l.resets ? <span role="presentation" title={`Starts again ${time(l.resets)}`}>Resets {ago(l.resets)}</span> : undefined} />
          ))}
        </Grid>
      ) : null}
      {rest.map((l) => <Meter key={l.name} label={l.name} value={l.left === null ? `${amount(l.unit, l.used ?? 0)} used` : `${amount(l.unit, l.left)} left`} />)}
      {text ? <Text variant="hint">{text}</Text> : null}
    </Stack>
  );
}
