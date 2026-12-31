import { messageOf } from "@twodb/app-kit";
import { Alert, Button, Card, CardContent, Chip, EmptyState, Field, Markdown, Page, PageHeader, Section, Stack, Table, TableBody, TableCell, TableRow, Text, Textarea } from "@twodb/blocks";
import { Check, CircleCheckBig, X } from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router";
import type { ApprovalInfo } from "../api/kinetic.ts";
import { runPath } from "../lib/projects.ts";
import { useKinetic } from "../parts/context.tsx";
import { useAction, useHost, useRead } from "../parts/data.ts";
import { useNotices } from "../parts/Notices.tsx";
import { Ready } from "../parts/show.tsx";
import { Link, useNavigate } from "../parts/nav.tsx";

/** What waits for an answer first. Everybody in the workspace may answer, and the first answer counts. */
export function ApprovalsPage() {
  const chosen = useParams()["id"]?.toUpperCase();
  const open = useRead("approvals", "kinetic.approval.list", { open: true, before: null });
  const done = useRead("approvals", "kinetic.approval.list", { open: false, before: null });
  const notices = useNotices();
  return (
    <Page as="div" width="narrow">
      <PageHeader title="Approvals" description="Workflows that wait for a decision. Everybody here may answer, and the first answer counts." actions={notices.button} />
      <Stack gap="xl">
        {notices.refused ? <Alert tone="warning">This browser does not allow notices of this page. Its settings for the page can change that.</Alert> : null}
        <Ready of={open}>
          {(all) =>
            all.length ? (
              <Stack gap="md">
                {[...all].sort((a, b) => Number(b.id === chosen) - Number(a.id === chosen)).map((a) => (
                  <OpenApproval key={a.id} approval={a} chosen={a.id === chosen} />
                ))}
              </Stack>
            ) : (
              <EmptyState icon={<CircleCheckBig />} title="Nothing waits for you" description="A workflow with an approval step asks here before it goes on." />
            )
          }
        </Ready>
        {done.data?.length ? (
          <Section title="Answered" level={2}>
            <Answered all={done.data} />
          </Section>
        ) : null}
      </Stack>
    </Page>
  );
}
function OpenApproval({ approval: a, chosen }: { approval: ApprovalInfo; chosen: boolean }) {
  const host = useHost();
  const { shows } = useKinetic();
  const navigate = useNavigate();
  const [note, setNote] = useState<string>();
  const answer = useAction((yes: boolean) => host.call("kinetic.approval.answer", { id: a.id, yes, note: note?.trim() ?? "" }), ["approvals", "runs"]);
  return (
    <Card aria-label={a.name} ref={(e) => void (chosen && e?.scrollIntoView({ block: "nearest" }))}>
      <CardContent>
        <Stack gap="md">
          <Stack direction="row" gap="sm" align="baseline" justify="between" wrap>
            <Text as="h2" type="heading-5">
              {a.name}
            </Text>
            <Text type="caption">
              Asked {shows.full(a.asked)}
              {a.until ? ` \u00b7 until ${shows.full(a.until)}` : ""}
            </Text>
          </Stack>
          <Markdown>{a.text}</Markdown>
          {note === undefined ? null : (
            <Field label="Note" hint="The workflow can use it.">
              <Textarea rows={2} autoFocus value={note} onChange={(e) => setNote(e.target.value)} maxLength={5000} />
            </Field>
          )}
          {answer.error ? <Alert tone="danger">{messageOf(answer.error)}</Alert> : null}
          <Stack direction="row" gap="sm" align="center" wrap>
            <Button size="sm" disabled={answer.isPending} onClick={() => answer.mutate(true)}>
              <Check /> Approve
            </Button>
            <Button size="sm" variant="outlineDanger" disabled={answer.isPending} onClick={() => answer.mutate(false)}>
              <X /> Reject
            </Button>
            {note === undefined ? (
              <Button size="sm" variant="ghost" onClick={() => setNote("")}>
                Add a note
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" onClick={() => void navigate(runPath({ workflow: a.workflow, id: a.run }))}>
              Show the run
            </Button>
          </Stack>
        </Stack>
      </CardContent>
    </Card>
  );
}
function Answered({ all }: { all: ApprovalInfo[] }) {
  const { nameOf, shows } = useKinetic();
  const navigate = useNavigate();
  return (
    <Card>
      <Table>
        <TableBody>
          {all.map((a) => {
            const run = runPath({ workflow: a.workflow, id: a.run });
            return (
              <TableRow key={a.id} onClick={() => void navigate(run)}>
                <TableCell wrap>
                  <Link to={run} onClick={(e) => e.stopPropagation()}>
                    <Text as="span" type="body">
                      {a.text.split("\n")[0]}
                    </Text>
                  </Link>
                  <Text type="caption">{[a.name, a.by && nameOf(a.by), shows.short(a.at ?? a.asked)].filter(Boolean).join(" \u00b7 ")}</Text>
                  {a.note ? <Text type="body-muted">“{a.note}”</Text> : null}
                </TableCell>
                <TableCell align="end">
                  <Chip readOnly dot size="sm" tone={a.yes ? "success" : a.yes === false ? "danger" : "neutral"}>
                    {a.yes ? "Approved" : a.yes === false ? "Rejected" : "Not answered"}
                  </Chip>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}
