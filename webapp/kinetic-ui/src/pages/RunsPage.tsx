import { messageOf } from "@twodb/app-kit";
import { Card, EmptyState, Button, Page, PageHeader, Pagination, Select, Skeleton, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text, useLargeViewport } from "@twodb/blocks";
import { keepPreviousData, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { History, SearchX } from "lucide-react";
import { useSearchParams } from "react-router";
import type { Overview, RunState } from "../api/kinetic.ts";
import { byProject, runPath } from "../lib/projects.ts";
import { duration, startedBy, STATES } from "../lib/words.ts";
import { useKinetic } from "../parts/context.tsx";
import { useHost, useRead } from "../parts/data.ts";
import { Ready, RunChip } from "../parts/show.tsx";
import { Link, Navigate, useNavigate } from "../parts/nav.tsx";

const COUNT = 25;
export const ANY_STATE = [{ value: "all", label: "Any state" }, ...Object.entries(STATES).map(([value, s]) => ({ value, label: s.label }))];

/** Everything that the workflows of all projects did. */
export function RunsPage({ start }: { start: UseQueryResult<Overview> }) {
  const host = useHost();
  const large = useLargeViewport();
  const navigate = useNavigate();
  const { nameOf, shows } = useKinetic();
  const [search, setSearch] = useSearchParams();
  const [workflow, state] = [search.get("workflow"), search.get("state") as RunState | null];
  const page = Math.max(1, Math.round(Number(search.get("page"))) || 1);
  const runs = useQuery({
    queryKey: ["runs", "page", workflow, state, page],
    queryFn: () => host.call("kinetic.run.page", { workflow: workflow as never, states: state && state in STATES ? [state] : [], page, count: COUNT }),
    placeholderData: keepPreviousData,
  });
  const change = (name: string, v: string | null) =>
    setSearch((s) => {
      if (name !== "page") s.delete("page");
      if (v === null || v === "all") s.delete(name);
      else s.set(name, v);
      return s;
    });
  const name = (id: string) => start.data?.workflows.find((w) => w.id === id)?.name ?? "A workflow";
  return (
    <Page as="div" width="wide">
      <PageHeader title="Runs" description="What the workflows of all projects did. Tests are only seen by whoever started them." />
      <Stack gap="md">
        <Stack direction="row" gap="sm" wrap>
          <Select aria-label="Workflow" span="lg" searchable value={workflow ?? "all"} onValueChange={(v) => change("workflow", v)} options={[{ value: "all", label: "All workflows" }, ...(start.data ? byProject(start.data) : [])]} />
          <Select aria-label="State" span="sm" value={state ?? "all"} onValueChange={(v) => change("state", v)} options={ANY_STATE} />
        </Stack>
        <Ready of={runs}>
          {({ runs: all, total }) =>
            total ? (
              <>
                <Card>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Workflow</TableHead>
                        <TableHead>State</TableHead>
                        {large ? (
                          <>
                            <TableHead align="end">Took</TableHead>
                            <TableHead>Started</TableHead>
                          </>
                        ) : null}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {all.map((r) => (
                        <TableRow key={r.id} onClick={() => void navigate(runPath(r))}>
                          <TableCell wrap>
                            <Link to={runPath(r)} onClick={(e) => e.stopPropagation()}>
                              <Text as="span" type="body">
                                {name(r.workflow)}
                              </Text>
                            </Link>
                            <Text type="caption">{[startedBy(r, nameOf), large ? null : shows.short(r.created), r.about].filter(Boolean).join(" \u00b7 ")}</Text>
                          </TableCell>
                          <TableCell>
                            <RunChip state={r.state} />
                          </TableCell>
                          {large ? (
                            <>
                              <TableCell align="end">
                                <Text as="span" type="caption">
                                  {r.started && r.ended ? duration(r.ended - r.started) : "\u2013"}
                                </Text>
                              </TableCell>
                              <TableCell>
                                <Text as="span" type="caption">
                                  {shows.short(r.created)}
                                </Text>
                              </TableCell>
                            </>
                          ) : null}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Card>
                <Pagination page={page} pageSize={COUNT} total={total} onPageChange={(n) => change("page", n === 1 ? null : String(n))} label="Pages of runs" />
              </>
            ) : (
              <EmptyState icon={<History />} title="No runs" description={workflow || state ? "None of these. Look at all workflows, or at any state." : "Start a workflow, or wait for its trigger."} />
            )
          }
        </Ready>
      </Stack>
    </Page>
  );
}

/** Goes to a run whose workflow is not known. */
export function FindRun({ id }: { id: string }) {
  const navigate = useNavigate();
  const run = useRead("run", "kinetic.run.get", { id: id as never });
  if (run.data) return <Navigate to={runPath(run.data.info)} replace />;
  if (run.error) return <NoRun why={messageOf(run.error)} action={<Button onClick={() => void navigate("/runs")}>All runs</Button>} />;
  return (
    <Stack grow padding="md" role="status" aria-label="Loading">
      <Skeleton className="h-full" />
    </Stack>
  );
}
export const NoRun = ({ why, action }: { why: string; action: React.ReactNode }) => <EmptyState size="fill" icon={<SearchX />} title="This run cannot be shown" description={`${why} Runs are deleted after some time, which each workflow decides for itself.`} action={action} />;
