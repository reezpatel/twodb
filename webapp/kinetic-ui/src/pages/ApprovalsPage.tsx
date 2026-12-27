import { Loaded, messageOf } from "@twodb/app-kit";
import { Alert, Badge, Button, Card, CardContent, EmptyState, Field, Markdown, Page, PageHeader, Section, Stack, Text, Textarea } from "@twodb/blocks";
import { Check, CircleCheckBig, X } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import type { ApprovalInfo } from "../api/kinetic.ts";
import { useKinetic } from "../parts/context.tsx";
import { useAction, useHost, useRead } from "../parts/data.ts";
import { Notices } from "../parts/Notices.tsx";

/** What waits for an answer first. Everybody in the workspace may answer, and the first answer counts. */
export function ApprovalsPage() {
  const chosen = useParams()["id"]?.toUpperCase();
  const open = useRead("approvals", "kinetic.approval.list", { open: true, before: null });
  const done = useRead("approvals", "kinetic.approval.list", { open: false, before: null });
  return (
    <Page width="narrow">
      <Stack gap="lg">
        <PageHeader title="Approvals" description="Workflows that wait for a decision. Everybody here may answer, and the first answer counts." actions={<Notices />} />
        <Loaded of={open}>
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
        </Loaded>
        {done.data?.length ? (
          <Section title="Answered" level={2}>
            <Stack gap="sm">
              {done.data.map((a) => (
                <Answered key={a.id} approval={a} />
              ))}
            </Stack>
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
  const [note, setNote] = useState("");
  const answer = useAction((yes: boolean) => host.call("kinetic.approval.answer", { id: a.id, yes, note: note.trim() }), ["approvals", "runs"]);
  return (
    <Card aria-label={a.name} ref={(e) => void (chosen && e?.scrollIntoView({ block: "nearest" }))}>
      <CardContent>
        <Stack gap="md">
          <Stack direction="row" gap="sm" align="center" justify="between" wrap>
            <Text variant="heading">{a.name}</Text>
            <Text variant="muted">
              {shows.full(a.asked)}
              {a.until ? ` \u00b7 until ${shows.full(a.until)}` : ""}
            </Text>
          </Stack>
          <Markdown>{a.text}</Markdown>
          <Field label="Note" hint="Optional. The workflow can use it.">
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={5000} />
          </Field>
          {answer.error ? <Alert tone="danger">{messageOf(answer.error)}</Alert> : null}
          <Stack direction="row" gap="sm" wrap>
            <Button disabled={answer.isPending} onClick={() => answer.mutate(true)}>
              <Check /> Approve
            </Button>
            <Button variant="danger" disabled={answer.isPending} onClick={() => answer.mutate(false)}>
              <X /> Reject
            </Button>
            <Button variant="ghost" onClick={() => void navigate(`/runs/${a.run}`)}>
              Show the run
            </Button>
          </Stack>
        </Stack>
      </CardContent>
    </Card>
  );
}
function Answered({ approval: a }: { approval: ApprovalInfo }) {
  const { nameOf, shows } = useKinetic();
  const navigate = useNavigate();
  const [state, tone] = a.yes === true ? (["Approved", "success"] as const) : a.yes === false ? (["Rejected", "danger"] as const) : (["Not answered", "neutral"] as const);
  return (
    <Card>
      <CardContent>
        <Stack gap="xs">
          <Stack direction="row" gap="sm" align="center" wrap>
            <Badge size="sm" tone={tone}>
              {state}
            </Badge>
            <Text type="body-bold">{a.name}</Text>
            <Text variant="muted">
              {a.by ? `${nameOf(a.by)}, ` : ""}
              {shows.short(a.at ?? a.asked)}
            </Text>
            <Button variant="ghost" size="sm" onClick={() => void navigate(`/runs/${a.run}`)}>
              Show the run
            </Button>
          </Stack>
          <Text variant="muted">{a.text.split("\n")[0]}</Text>
          {a.note ? <Text>“{a.note}”</Text> : null}
        </Stack>
      </CardContent>
    </Card>
  );
}
