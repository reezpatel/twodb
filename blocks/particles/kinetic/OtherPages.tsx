import { Bell, Check, CircleCheckBig, History, KeyRound, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { Alert, Button, Card, CardContent, Chip, duration, EmptyState, Field, IconButton, Markdown, Page, PageHeader, Pagination, Section, Select, Skeleton, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text, Textarea, useLargeViewport } from "../../src";
import { open } from "../particle";
import { useToast } from "../parts/toasts";
import { answers, approvals, credentials, kindsOfCredential, projects, runs, workflows } from "./mock";
import { runPath } from "./Shell";
import { RunChip, runStates } from "./show";
import type { Approval, Run, ScreenProps } from "./types";

const Waiting = () => (
  <Stack gap="md" role="status" aria-label="Loading">
    <Skeleton className="h-8" />
    <Skeleton className="h-80" />
  </Stack>
);
const Lost = ({ go }: Pick<ScreenProps, "go">) => (
  <Alert tone="danger" icon action={{ label: "Try again", onClick: () => go({ state: null }) }}>
    The connection was lost.
  </Alert>
);
const nameOf = (id: string) => workflows.find((w) => w.id === id)?.name ?? "A workflow";
const PAGE = 12;

/** Everything that workflows did. `item` is the page of the table. */
export function RunsPage({ state, item, go }: ScreenProps) {
  const large = useLargeViewport();
  const [workflow, setWorkflow] = useState("all");
  const [only, setOnly] = useState(state === "nothing" ? "queued" : "all");
  const found = state === "empty" ? [] : runs.filter((r) => (workflow === "all" || r.workflow === workflow) && (only === "all" || r.state === only) && !(state === "nothing" && r.state === "queued"));
  const page = Math.min(Math.max(Number(item) || 1, 1), Math.max(Math.ceil(found.length / PAGE), 1));
  const filter = (set: (v: string) => void) => (v: string) => {
    set(v);
    if (item) go({ item: null });
  };
  const more = (r: Run) => [r.by, large ? null : r.when, r.about].filter(Boolean).join(" · ");
  return (
    <Page as="div" width="wide">
      <PageHeader title="Runs" description="What the workflows of all projects did. Tests are only seen by whoever started them." />
      {state === "loading" ? (
        <Waiting />
      ) : state === "error" ? (
        <Lost go={go} />
      ) : (
        <Stack gap="md">
          <Stack direction="row" gap="sm" wrap>
            <Select aria-label="Workflow" span="lg" searchable value={workflow} onValueChange={filter(setWorkflow)} options={[{ value: "all", label: "All workflows" }, ...projects.map((p) => ({ label: p.name, options: workflows.filter((w) => w.project === p.id).map((w) => ({ value: w.id, label: w.name })) })).filter((g) => g.options.length)]} />
            <Select aria-label="State" span="sm" value={only} onValueChange={filter(setOnly)} options={[{ value: "all", label: "Any state" }, ...runStates]} />
          </Stack>
          {found.length ? (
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
                    {found.slice((page - 1) * PAGE, page * PAGE).map((r) => (
                      <TableRow key={r.id} onClick={() => open(runPath(r.id))}>
                        <TableCell wrap>
                          <a href={`#${runPath(r.id)}`} onClick={(e) => e.stopPropagation()}>
                            <Text as="span" type="body">
                              {nameOf(r.workflow)}
                            </Text>
                          </a>
                          <Text type="caption">{more(r)}</Text>
                        </TableCell>
                        <TableCell>
                          <RunChip state={r.state} />
                        </TableCell>
                        {large ? (
                          <>
                            <TableCell align="end">
                              <Text as="span" type="caption">
                                {r.took ? duration(r.took) : "–"}
                              </Text>
                            </TableCell>
                            <TableCell>
                              <Text as="span" type="caption">
                                {r.when}
                              </Text>
                            </TableCell>
                          </>
                        ) : null}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Card>
              <Pagination page={page} pageSize={PAGE} total={found.length} onPageChange={(n) => go({ item: n === 1 ? null : String(n) })} label="Pages of runs" />
            </>
          ) : (
            <EmptyState icon={<History />} title="No runs" description="Start a workflow, or wait for its trigger." />
          )}
        </Stack>
      )}
    </Page>
  );
}

function OpenApproval({ approval: a, onAnswer }: { approval: Approval; onAnswer: () => void }) {
  const [noting, setNoting] = useState(false);
  return (
    <Card aria-label={a.name}>
      <CardContent>
        <Stack gap="md">
          <Stack direction="row" gap="sm" align="baseline" justify="between" wrap>
            <Text as="h2" type="heading-5">
              {a.name}
            </Text>
            <Text type="caption">
              Asked {a.asked}
              {a.until ? ` · until ${a.until}` : ""}
            </Text>
          </Stack>
          <Markdown>{a.text}</Markdown>
          {noting ? (
            <Field label="Note" hint="The workflow can use it.">
              <Textarea rows={2} autoFocus />
            </Field>
          ) : null}
          <Stack direction="row" gap="sm" align="center" wrap>
            <Button size="sm" onClick={onAnswer}>
              <Check /> Approve
            </Button>
            <Button size="sm" variant="outlineDanger" onClick={onAnswer}>
              <X /> Reject
            </Button>
            {noting ? null : (
              <Button size="sm" variant="ghost" onClick={() => setNoting(true)}>
                Add a note
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => open(runPath(a.run))}>
              Show the run
            </Button>
          </Stack>
        </Stack>
      </CardContent>
    </Card>
  );
}
/** What waits for an answer first. */
export function ApprovalsPage({ state, go }: ScreenProps) {
  const toast = useToast();
  const [gone, setGone] = useState<string[]>([]);
  const waiting = state === "empty" || state === "none" ? [] : approvals.filter((a) => !gone.includes(a.id));
  return (
    <Page as="div" width="narrow">
      <PageHeader
        title="Approvals"
        description="Workflows that wait for a decision. Everybody here may answer, and the first answer counts."
        actions={
          state === "refused" ? null : (
            <Button size="sm" variant="secondary" onClick={() => toast("This is a mock, there are no notices.")}>
              <Bell /> Notices in this browser
            </Button>
          )
        }
      />
      {state === "loading" ? (
        <Waiting />
      ) : state === "error" ? (
        <Lost go={go} />
      ) : (
        <Stack gap="xl">
          {state === "refused" ? <Alert tone="warning">This browser does not allow notices of this page. Its settings for the page can change that.</Alert> : null}
          {waiting.length ? (
            <Stack gap="md">
              {waiting.map((a) => (
                <OpenApproval key={a.id} approval={a} onAnswer={() => (setGone([...gone, a.id]), toast("Answered. The workflow goes on."))} />
              ))}
            </Stack>
          ) : (
            <EmptyState icon={<CircleCheckBig />} title="Nothing waits for you" description="A workflow with an approval step asks here before it goes on." />
          )}
          {state === "empty" ? null : (
            <Section title="Answered" level={2}>
              <Card>
                <Table>
                  <TableBody>
                    {answers.map(({ id, name, run, text, answer: a }) => (
                      <TableRow key={id} onClick={() => open(runPath(run))}>
                        <TableCell wrap>
                          <a href={`#${runPath(run)}`} onClick={(e) => e.stopPropagation()}>
                            <Text as="span" type="body">
                              {text}
                            </Text>
                          </a>
                          <Text type="caption">{[name, a?.by, a?.at].filter(Boolean).join(" · ")}</Text>
                          {a?.note ? <Text type="body-muted">“{a.note}”</Text> : null}
                        </TableCell>
                        <TableCell align="end">
                          <Chip readOnly dot size="sm" tone={a?.yes ? "success" : a?.yes === false ? "danger" : "neutral"}>
                            {a?.yes ? "Approved" : a?.yes === false ? "Rejected" : "Not answered"}
                          </Chip>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Card>
            </Section>
          )}
        </Stack>
      )}
    </Page>
  );
}

export function CredentialsPage({ state, go }: ScreenProps) {
  const large = useLargeViewport();
  const add = (
    <Button size="sm" onClick={() => go({ dialog: "new-credential" })}>
      <Plus /> New credential
    </Button>
  );
  return (
    <Page as="div" width="wide">
      <PageHeader title="Credentials" description="Keys for other services. All members can use them in workflows, but nobody can read them again." actions={add} />
      {state === "loading" ? (
        <Waiting />
      ) : state === "error" ? (
        <Lost go={go} />
      ) : state === "empty" ? (
        <EmptyState icon={<KeyRound />} title="No credentials yet" description="Add the key of a service, and use it in a request." action={add} />
      ) : (
        <Card>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Credential</TableHead>
                {large ? (
                  <>
                    <TableHead>Only for</TableHead>
                    <TableHead>Used by</TableHead>
                    <TableHead>Changed</TableHead>
                  </>
                ) : null}
                <TableHead align="end">
                  <span className="sr-only">Delete</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {credentials.map((c) => (
                <TableRow key={c.id} onClick={() => go({ dialog: "credential", item: c.id })}>
                  <TableCell wrap>
                    <Button variant="link" size="xs" onClick={(e) => (e.stopPropagation(), go({ dialog: "credential", item: c.id }))}>
                      {c.name}
                    </Button>
                    <Text type="caption">{[kindsOfCredential[c.kind].label, ...(large ? [] : [c.hosts.join(", "), c.usedBy.length ? `used by ${c.usedBy.join(", ")}` : "not used"])].filter(Boolean).join(" · ")}</Text>
                  </TableCell>
                  {large ? (
                    <>
                      <TableCell wrap>
                        <Text as="span" type={c.hosts.length ? "code" : "caption"}>
                          {c.hosts.join(", ") || "Never sent"}
                        </Text>
                      </TableCell>
                      <TableCell wrap>
                        <Text as="span" type="caption">
                          {c.usedBy.join(", ") || "Not used"}
                        </Text>
                      </TableCell>
                      <TableCell>
                        <Text as="span" type="caption">
                          {c.by}, {c.when}
                        </Text>
                      </TableCell>
                    </>
                  ) : null}
                  <TableCell align="end">
                    <IconButton label={`Delete ${c.name}`} variant="danger" onClick={(e) => (e.stopPropagation(), go({ dialog: "delete-credential", item: c.id }))}>
                      <Trash2 />
                    </IconButton>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </Page>
  );
}

