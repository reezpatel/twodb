import { Loaded, messageOf } from "@twodb/app-kit";
import { Alert, Badge, Button, EmptyState, OpenRow, OpenRows, Page, PageHeader, Select, Stack } from "@twodb/blocks";
import { useInfiniteQuery, type UseQueryResult } from "@tanstack/react-query";
import { History } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router";
import type { Overview, RunInfo, RunState } from "../api/kinetic.ts";
import { duration, startedBy, STATES } from "../lib/words.ts";
import { useKinetic } from "../parts/context.tsx";
import { useHost } from "../parts/data.ts";

const COUNT = 50;
/** Newest first. Reads more on demand. */
export function useRuns(workflow: string | null, states: RunState[]) {
  const host = useHost();
  return useInfiniteQuery({
    queryKey: ["runs", workflow, states],
    queryFn: ({ pageParam }) => host.call("kinetic.run.list", { workflow: workflow as never, states, before: pageParam as never, count: COUNT }),
    initialPageParam: null as string | null,
    getNextPageParam: (last: RunInfo[]) => (last.length === COUNT ? last[last.length - 1]!.id : undefined),
  });
}
export function RunsPage({ start }: { start: UseQueryResult<Overview> }) {
  const [search, setSearch] = useSearchParams();
  const [workflow, state] = [search.get("workflow"), search.get("state") as RunState | null];
  const change = (name: string, v: string) =>
    setSearch((s) => {
      if (v === "all") s.delete(name);
      else s.set(name, v);
      return s;
    });
  return (
    <Page width="wide">
      <Stack gap="lg">
        <PageHeader title="Runs" description="Everything that workflows did. Tests are only seen by whoever started them." />
        <Stack direction="row" gap="sm" wrap>
          <Select aria-label="Workflow" span="lg" searchable value={workflow ?? "all"} onValueChange={(v) => change("workflow", v)} options={[{ value: "all", label: "All workflows" }, ...(start.data?.workflows ?? []).map((w) => ({ value: w.id as string, label: w.name }))]} />
          <Select aria-label="State" span="md" value={state ?? "all"} onValueChange={(v) => change("state", v)} options={[{ value: "all", label: "Any state" }, ...Object.entries(STATES).map(([value, s]) => ({ value, label: s.label }))]} />
        </Stack>
        <Loaded of={start}>{(s) => <RunRows workflow={workflow} states={state ? [state] : []} nameOfWorkflow={(id) => s.workflows.find((w) => w.id === id)?.name ?? "A workflow"} />}</Loaded>
      </Stack>
    </Page>
  );
}
export function RunRows({ workflow, states, nameOfWorkflow, onOpen, active }: { workflow: string | null; states: RunState[]; nameOfWorkflow?: (id: string) => string; onOpen?: (run: RunInfo) => void; active?: string }) {
  const { nameOf, shows } = useKinetic();
  const navigate = useNavigate();
  const runs = useRuns(workflow, states);
  if (runs.error && !runs.data)
    return (
      <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void runs.refetch() }}>
        {messageOf(runs.error)}
      </Alert>
    );
  const all = runs.data?.pages.flat() ?? [];
  if (runs.data && !all.length) return <EmptyState icon={<History />} title="No runs" description="Start a workflow, or wait for its trigger." />;
  return (
    <Stack gap="md">
      <OpenRows label="Runs">
        {all.map((r) => (
          <OpenRow
            key={r.id}
            active={r.id === active}
            title={nameOfWorkflow ? nameOfWorkflow(r.workflow) : startedBy(r, nameOf)}
            description={[nameOfWorkflow && startedBy(r, nameOf), r.started && r.ended ? duration(r.ended - r.started) : null, r.about].filter(Boolean).join(" \u00b7 ")}
            time={shows.short(r.created)}
            actions={
              <Badge size="sm" tone={STATES[r.state].tone}>
                {STATES[r.state].label}
              </Badge>
            }
            onOpen={() => (onOpen ? onOpen(r) : void navigate(`/runs/${r.id}`))}
          />
        ))}
      </OpenRows>
      {runs.hasNextPage ? (
        <Button variant="secondary" disabled={runs.isFetchingNextPage} onClick={() => void runs.fetchNextPage()}>
          Show more
        </Button>
      ) : null}
    </Stack>
  );
}
