import type { PullRequestInfo } from "@twodb/agent-chat/api";
import { messageOf } from "@twodb/app-kit";
import { Chip, Field, FormDialog, IconButton, Input, Row, Rows, Section, Text } from "@twodb/blocks";
import { ExternalLink, GitPullRequest, Plus, X } from "lucide-react";
import { useState } from "react";
import { useAgain, useAsk, useDecode, useDo } from "../parts/context.tsx";
import { Small, type Of } from "./Panel.tsx";

const CHECKS: Record<string, "success" | "danger" | "warning"> = { passed: "success", failed: "danger", running: "warning" };
const REVIEWS: Record<string, string> = { approved: "Approved", changes_requested: "Changes wanted", required: "Needs a review" };
export function PullRequests({ worker, session }: Of) {
  const { host } = useDecode();
  const all = useAsk(worker, "worker.git.pull_requests", { session: session.id }, { every: 60_000 });
  const again = useAgain();
  const doIt = useDo();
  const [url, setUrl] = useState<string>();
  const link = (url: string, linked: boolean) => doIt(worker.call("worker.git.link_pull_request", { session: session.id, url, linked }), () => void again(worker, "worker.git.pull_requests"));
  const about = (p: PullRequestInfo) => [p.review && REVIEWS[p.review], p.comments ? `${p.comments} comments` : null, p.can_merge ? "Can be merged" : null, p.problem].filter(Boolean).join(" · ");
  return (
    <Section title={<Small>Pull requests</Small>} actions={<IconButton label="Add a pull request" onClick={() => setUrl("")}><Plus /></IconButton>}>
      {all.data?.length ? (
        <Rows>
          {all.data.map((p) => (
            <Row
              key={p.url}
              media={<GitPullRequest />}
              title={p.title ?? p.url}
              badges={
                <>
                  {p.state ? <Chip readOnly size="sm">{p.state}</Chip> : null}
                  {p.checks ? <Chip readOnly size="sm" tone={CHECKS[p.checks]}>Checks {p.checks}</Chip> : null}
                </>
              }
              description={about(p)}
              actions={
                <>
                  <IconButton label="Open" onClick={() => host.openPage(p.url)}><ExternalLink /></IconButton>
                  <IconButton label="Remove from this session" onClick={() => link(p.url, false)}><X /></IconButton>
                </>
              }
            />
          ))}
        </Rows>
      ) : (
        <Text variant="hint">{all.error ? messageOf(all.error) : "None yet. The agent adds those that it makes."}</Text>
      )}
      {url !== undefined ? (
        <FormDialog open onOpenChange={() => setUrl(undefined)} title="Add a pull request" submitLabel="Add" submitDisabled={!url.trim().startsWith("https://")} onSubmit={() => (link(url.trim(), true), setUrl(undefined))}>
          <Field label="Address">
            <Input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/…/pull/1" autoFocus />
          </Field>
        </FormDialog>
      ) : null}
    </Section>
  );
}
