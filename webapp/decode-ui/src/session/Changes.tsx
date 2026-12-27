import { diffLines } from "@twodb/agent-chat";
import type { BothSides, ChangedFile, PullRequestInfo } from "@twodb/agent-chat/api";
import { messageOf } from "@twodb/app-kit";
import { Alert, Button, Checkbox, Chip, DiffView, EmptyState, Field, FormDialog, IconButton, Input, LineCount, Row, Rows, Section, Spacer, Stack, Text, Textarea } from "@twodb/blocks";
import { ExternalLink, GitCompare, GitPullRequest, Plus, RefreshCw, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Worker } from "../lib/worker.ts";
import { nameOf } from "../lib/order.ts";
import { useAgain, useAsk, useDecode, useDo, useWorkerState } from "../parts/context.tsx";
import { Panel, type PanelProps } from "./Panel.tsx";

const STATES: Record<ChangedFile["state"], [string, "success" | "neutral" | "danger" | "info" | "warning"]> = { new: ["New", "info"], changed: ["Changed", "neutral"], deleted: ["Deleted", "danger"], moved: ["Moved", "neutral"], conflict: ["Conflict", "warning"] };
const count = (f: ChangedFile) => (f.added === null || f.removed === null ? undefined : { added: f.added, removed: f.removed });

export function FileRows({ files }: { files: readonly ChangedFile[] }) {
  return (
    <Rows>
      {files.map((f) => {
        const n = count(f);
        return <Row key={f.path} title={f.path} badges={<Chip readOnly size="sm" tone={STATES[f.state]?.[1]}>{STATES[f.state]?.[0] ?? f.state}</Chip>} description={f.from ? `Before: ${f.from}` : undefined} actions={n ? <LineCount {...n} /> : null} />;
      })}
    </Rows>
  );
}

/** What was changed in the folder, by whomever. */
export function ChangesPanel({ worker, session }: PanelProps) {
  const { folder } = session;
  const commands = useWorkerState(worker).info?.commands ?? worker.place.commands;
  const changes = useAsk(worker, "worker.git.changes", { folder }, { every: 10_000 });
  const again = useAgain();
  const doIt = useDo();
  const [open, setOpen] = useState<string>();
  /** Those that are not to be committed. */
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());
  const [commit, setCommit] = useState(false);
  const [pushing, setPushing] = useState(false);
  const refresh = () => again(worker, "worker.git.changes", "worker.git.file");
  // An agent that has finished has probably changed something.
  const { status, last } = session;
  useEffect(() => void refresh(), [status]); // eslint-disable-line react-hooks/exhaustive-deps
  void last;
  const d = changes.data;
  if (!d) return <Stack padding="md">{changes.error ? <Alert tone="info">{messageOf(changes.error)}</Alert> : <Text variant="muted">Loading…</Text>}</Stack>;
  const chosen = d.files.filter((f) => !out.has(f.path));
  return (
    <Panel title="Changes">
      <Stack direction="row" gap="sm" align="center">
        <Text variant="mono" truncate>{d.branch ?? "No branch"}</Text>
        {d.ahead ? <Chip readOnly size="sm">{d.ahead === 1 ? "1 commit" : `${d.ahead} commits`} not pushed</Chip> : null}
        {d.behind ? <Chip readOnly size="sm" tone="warning">{d.behind} behind</Chip> : null}
        <Spacer />
        <IconButton label="Read again" onClick={() => void refresh()}>
          <RefreshCw />
        </IconButton>
      </Stack>
      {d.cut ? <Alert tone="info">There are more changed files than are shown here.</Alert> : null}
      {d.files.length ? (
        <Stack gap="xs">
          {d.files.map((f) => (
            <Stack key={f.path} gap="xs">
              <Stack direction="row" gap="sm" align="center">
                {commands ? <Checkbox aria-label={`Commit ${f.path}`} checked={!out.has(f.path)} onCheckedChange={(on) => setOut((o) => { const n = new Set(o); if (on) n.delete(f.path); else n.add(f.path); return n; })} /> : null}
                <Stack grow>
                  <Button variant="subtle" size="field" width="full" align="start" title={f.path} aria-label={f.path} aria-expanded={open === f.path} onClick={() => setOpen(open === f.path ? undefined : f.path)}>
                    <Text as="span" variant="mono" truncate>{nameOf(f.path)}</Text>
                    <Text as="span" variant="hint" truncate>{f.from ? `before ${f.from}` : f.path.split("/").slice(0, -1).join("/")}</Text>
                  </Button>
                </Stack>
                {f.state === "changed" ? null : <Chip readOnly size="sm" tone={STATES[f.state]?.[1]}>{STATES[f.state]?.[0] ?? f.state}</Chip>}
                {count(f) ? <LineCount {...count(f)!} /> : null}
              </Stack>
              {open === f.path ? <OneFile worker={worker} folder={folder} path={f.path} /> : null}
            </Stack>
          ))}
        </Stack>
      ) : (
        <EmptyState size="sm" icon={<GitCompare />} title="Nothing has changed since the last commit" />
      )}
      {commands ? (
        <Stack direction="row" gap="sm">
          <Button size="sm" disabled={!chosen.length} onClick={() => setCommit(true)}>
            {chosen.length === d.files.length ? "Commit all" : `Commit ${chosen.length}`}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={pushing}
            disabled={d.ahead === 0 || !d.branch}
            onClick={() => {
              setPushing(true);
              doIt(worker.call("worker.git.push", { folder }).finally(() => (setPushing(false), void refresh())), "Pushed");
            }}
          >
            Push
          </Button>
        </Stack>
      ) : (
        <Text variant="hint">Commands are switched off on this worker, so nothing can be committed here.</Text>
      )}
      {commands ? <PullRequests worker={worker} session={session} /> : null}
      {commit ? <CommitDialog worker={worker} folder={folder} files={chosen} onClose={() => setCommit(false)} onDone={() => (setCommit(false), setOut(new Set()), void refresh())} /> : null}
    </Panel>
  );
}

function OneFile({ worker, folder, path }: { worker: Worker; folder: string; path: string }) {
  const f = useAsk(worker, "worker.git.file", { folder, path });
  return f.data ? <Sides of={f.data} name={path} /> : <Text variant="muted">{f.error ? messageOf(f.error) : "Loading…"}</Text>;
}
function Sides({ of, name }: { of: BothSides; name: string }) {
  const lines = useMemo(() => diffLines(of.before, of.after), [of]);
  if (!of.text) return <Text variant="muted">This is not a text.</Text>;
  return (
    <Stack gap="xs">
      <DiffView name={name} lines={lines} height="page" />
      {of.cut ? <Text variant="hint">The file is long. Only its start was compared.</Text> : null}
    </Stack>
  );
}

function CommitDialog({ worker, folder, files, onClose, onDone }: { worker: Worker; folder: string; files: ChangedFile[]; onClose: () => void; onDone: () => void }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const doIt = useDo();
  const run = async () => {
    setBusy(true);
    try {
      const id = await worker.call("worker.git.commit", { folder, files: files.flatMap((f) => (f.from ? [f.from, f.path] : [f.path])), message: message.trim() });
      doIt(Promise.resolve(), `Committed as ${id.slice(0, 8)}`);
      onDone();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <FormDialog open onOpenChange={onClose} title={files.length === 1 ? "Commit one file" : `Commit ${files.length} files`} submitLabel="Commit" busy={busy} submitDisabled={!message.trim()} error={error} onSubmit={() => void run()}>
      <Field label="Message">
        <Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={4} autoFocus />
      </Field>
    </FormDialog>
  );
}

const CHECKS: Record<string, "success" | "danger" | "warning"> = { passed: "success", failed: "danger", running: "warning" };
const REVIEWS: Record<string, string> = { approved: "Approved", changes_requested: "Changes wanted", required: "Needs a review" };
function PullRequests({ worker, session }: PanelProps) {
  const { host } = useDecode();
  const all = useAsk(worker, "worker.git.pull_requests", { session: session.id }, { every: 60_000 });
  const again = useAgain();
  const doIt = useDo();
  const [url, setUrl] = useState<string>();
  const link = (url: string, linked: boolean) => doIt(worker.call("worker.git.link_pull_request", { session: session.id, url, linked }), () => void again(worker, "worker.git.pull_requests"));
  const about = (p: PullRequestInfo) => [p.review && REVIEWS[p.review], p.comments ? `${p.comments} comments` : null, p.can_merge ? "Can be merged" : null, p.problem].filter(Boolean).join(" · ");
  return (
    <Section title="Pull requests" actions={<IconButton label="Add a pull request" onClick={() => setUrl("")}><Plus /></IconButton>}>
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
