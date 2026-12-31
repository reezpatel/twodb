import {
  ArrowUp,
  Info,
  LayoutDashboard,
  Maximize2,
  Search,
  Square,
  UsersRound,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  AgentLog,
  Badge,
  Button,
  ChoiceChips,
  Composer,
  ComposerPlace,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Fact,
  Facts,
  Figure,
  Figures,
  IconButton,
  Input,
  OpenRow,
  OpenRows,
  Page,
  PageHeader,
  PaneHead,
  Skeleton,
  Stack,
  StateDot,
  Text,
  WorkingLine,
  useLargeViewport,
} from "../../src";
import { formatCount, root } from "./mock";
import { AskForm, LogEntries, modelLabel, StatusBadge, statusMeta } from "./show";
import { niriPath, surfacePath, useMembrain } from "./store";
import type { Niri } from "./types";

type NiriFilter = "current" | "waiting" | "working" | "archived";

export function NirisDirectoryPage() {
  const { niris, state, query, go, setQuery } = useMembrain();
  const initialFilter = (query.get("filter") as NiriFilter | null) ?? "current";
  const [filter, setFilter] = useState<NiriFilter>(initialFilter);
  const [search, setSearch] = useState(query.get("q") ?? "");

  const all = state === "empty" ? [] : niris;
  const counts = useMemo(
    () => ({
      waiting: all.filter((n) => !n.archived && n.status === "waiting").length,
      working: all.filter((n) => !n.archived && n.status === "working").length,
      done: all.filter((n) => !n.archived && n.status === "done").length,
      failed: all.filter((n) => !n.archived && n.status === "failed").length,
    }),
    [all],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter((n) => {
      if (filter === "archived") {
        if (!n.archived) return false;
      } else {
        if (n.archived) return false;
        if (filter === "waiting" && n.status !== "waiting") return false;
        if (filter === "working" && n.status !== "working") return false;
      }
      if (!q) return true;
      return `${n.name} ${n.task} ${n.about ?? ""} ${n.result ?? ""} ${n.template ?? ""}`.toLowerCase().includes(q);
    });
  }, [all, filter, search]);

  const setTab = (next: NiriFilter) => {
    setFilter(next);
    setQuery({ filter: next === "current" ? null : next });
  };

  return (
    <Page as="div" width="wide">
      <PageHeader
        title="Niris"
        description="Background workers started by Nora for multi-step tasks. Answer questions, steer them, or inspect their work anytime."
      />

      {state === "loading" ? (
        <Stack gap="md">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </Stack>
      ) : (
        <Stack gap="lg">
          {all.length ? (
            <Figures>
              <Figure label="Needs input" value={String(counts.waiting)} hint="Waiting on your answer" />
              <Figure label="Working" value={String(counts.working)} hint="Running now" />
              <Figure label="Finished" value={String(counts.done)} hint="Ready to inspect" />
              <Figure label="Failed" value={String(counts.failed)} hint="Needs attention" />
            </Figures>
          ) : null}

          <Stack direction="row" gap="sm" align="center" wrap justify="between">
            <ChoiceChips<NiriFilter>
              label="Filter Niris"
              value={filter}
              onChange={setTab}
              options={[
                { value: "current", label: "Current" },
                { value: "waiting", label: counts.waiting ? `Needs input (${counts.waiting})` : "Needs input" },
                { value: "working", label: counts.working ? `Working (${counts.working})` : "Working" },
                { value: "archived", label: "Archived" },
              ]}
            />
            <div className="w-full sm:w-72">
              <Input
                aria-label="Search Niris"
                placeholder="Search Niris…"
                startIcon={<Search />}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </Stack>

          {filtered.length ? (
            <OpenRows label="Niris">
              {filtered.map((n) => {
                const meta = statusMeta(n.status);
                const summary =
                  n.status === "working" || n.status === "waiting" || n.status === "failed"
                    ? (n.about ?? n.task)
                    : (n.result ?? n.task);
                return (
                  <OpenRow
                    key={n.id}
                    title={n.name}
                    description={summary}
                    lines={2}
                    media={<StateDot state={meta.dot} label={meta.label} />}
                    time={n.used}
                    unread={n.unread}
                    actions={
                      <Stack direction="row" gap="xs" align="center">
                        {n.template ? <Badge size="sm">{n.template}</Badge> : null}
                        {n.status === "waiting" ? (
                          <Badge size="sm" tone="warning">Asks you</Badge>
                        ) : !n.reply ? (
                          <Badge size="sm">On its own</Badge>
                        ) : null}
                      </Stack>
                    }
                    onOpen={() => go(niriPath(n.id))}
                  />
                );
              })}
            </OpenRows>
          ) : (
            <EmptyState
              icon={<UsersRound />}
              title={search ? "No matching Niris" : filter === "archived" ? "Nothing archived" : "No Niri yet"}
              description={
                search
                  ? "Try a different search term or clear filters."
                  : filter === "archived"
                    ? "Finished Niris move here after 14 quiet days. Sending a message brings one back."
                    : "Only Nora starts Niris. Ask her for a larger audit, triage, or report to launch one."
              }
              action={
                !search && filter !== "archived" ? (
                  <Button variant="secondary" onClick={() => go(root)}>
                    Ask Nora
                  </Button>
                ) : undefined
              }
            />
          )}

          <Text type="caption">
            Only Nora starts Niris. You can inspect every step, answer questions, clarify mid-run, or stop them at any time.
          </Text>
        </Stack>
      )}
    </Page>
  );
}

export function NiriHeaderActions({ niri }: { niri: Niri }) {
  const { stopNiri, setQuery } = useMembrain();
  const large = useLargeViewport();
  const active = niri.status === "working" || niri.status === "waiting";
  return (
    <>
      <StatusBadge status={niri.status} />
      {active ? (
        <Button size="xs" variant="outlineDanger" onClick={() => stopNiri(niri.id)}>
          <Square /> Stop
        </Button>
      ) : null}
      <Button size="xs" variant="secondary" onClick={() => setQuery({ dialog: "details" })}>
        <Info /> {large ? "Details" : ""}
      </Button>
    </>
  );
}

export function NiriDetailPane({
  id,
  inSide = false,
  onClose,
}: {
  id: string;
  inSide?: boolean;
  onClose?: () => void;
}) {
  const { niris, dialog, setQuery, go, openBeside, clarifyNiri, answerNiri, stopNiri, sendNiriQueueNow, removeNiriQueue } = useMembrain();
  const [text, setText] = useState("");
  const [localDetails, setLocalDetails] = useState(false);

  const niri = niris.find((n) => n.id === id);
  if (!niri) {
    return (
      <Stack fill grow>
        {inSide ? <PaneHead title="Niri" onBack={onClose} onClose={onClose} /> : null}
        <EmptyState
          size="fill"
          icon={<UsersRound />}
          title="This Niri does not exist"
          description="It may have been removed or belongs to another workspace."
          action={<Button variant="secondary" onClick={() => (inSide ? onClose?.() : go(`${root}/niris`))}>Back to Niris</Button>}
        />
      </Stack>
    );
  }

  const busy = niri.status === "working";
  const waiting = niri.status === "waiting" && !!niri.question;
  const detailsOpen = inSide ? localDetails : dialog === "details";
  const closeDetails = () => (inSide ? setLocalDetails(false) : setQuery({ dialog: null }));

  const send = () => {
    if (!text.trim()) return;
    clarifyNiri(niri.id, text);
    setText("");
  };

  return (
    <Stack fill grow>
      {inSide ? (
        <PaneHead
          title={niri.name}
          about={`${statusMeta(niri.status).label}${niri.template ? ` · ${niri.template}` : ""}`}
          onBack={onClose}
          onClose={onClose}
        >
          {busy || waiting ? (
            <IconButton label="Stop this Niri" size="lg" onClick={() => stopNiri(niri.id)}>
              <Square />
            </IconButton>
          ) : null}
          <IconButton label="Niri details" size="lg" onClick={() => setLocalDetails(true)}>
            <Info />
          </IconButton>
          <IconButton
            label="Open full page"
            size="lg"
            onClick={() => {
              openBeside(undefined);
              go(niriPath(niri.id));
            }}
          >
            <Maximize2 />
          </IconButton>
        </PaneHead>
      ) : null}

      <AgentLog label={`Log of ${niri.name}`}>
        {niri.log.length ? (
          <LogEntries entries={niri.log} />
        ) : (
          <EmptyState title="Starting in a moment" description={niri.task} />
        )}
        {busy && niri.about ? <WorkingLine>{niri.about}</WorkingLine> : null}
      </AgentLog>

      <ComposerPlace>
        {waiting && niri.question ? (
          <AskForm
            card={niri.question}
            onSubmit={(answers) => answerNiri(niri.id, answers)}
            onStop={() => stopNiri(niri.id)}
          />
        ) : (
          <Stack gap="sm">
            {niri.queue?.map((q) => (
              <Stack key={q.id} direction="row" gap="sm" align="center">
                <Badge size="sm">Waits</Badge>
                <Text type="body-muted" truncate grow>{q.text}</Text>
                <Button variant="link" size="xs" onClick={() => sendNiriQueueNow(niri.id)}>Send now</Button>
                <IconButton label="Remove queued message" onClick={() => removeNiriQueue(niri.id, q.id)}>
                  <X />
                </IconButton>
              </Stack>
            ))}
            <Composer
              layout="line"
              label={`Message to ${niri.name}`}
              placeholder={
                busy
                  ? "Write a follow-up (it waits until the current step finishes)…"
                  : niri.archived
                    ? "Write a message to bring this Niri out of the archive…"
                    : "Clarify, follow up, or ask this Niri to continue…"
              }
              value={text}
              onChange={(val) => setText(val)}
              onSend={send}
              end={
                busy && !text.trim() ? (
                  <IconButton label="Stop Niri" size="lg" shape="circle" variant="outline" onClick={() => stopNiri(niri.id)}>
                    <Square />
                  </IconButton>
                ) : (
                  <IconButton label="Send to Niri" size="lg" shape="circle" variant="solid" disabled={!text.trim()} onClick={send}>
                    <ArrowUp />
                  </IconButton>
                )
              }
            />
          </Stack>
        )}
      </ComposerPlace>

      {detailsOpen ? <NiriDetailsDialog niri={niri} onClose={closeDetails} /> : null}
    </Stack>
  );
}

function NiriDetailsDialog({ niri, onClose }: { niri: Niri; onClose: () => void }) {
  const { go, openBeside } = useMembrain();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="lg" scroll="body">
        <DialogHeader>
          <DialogTitle>{niri.name}</DialogTitle>
          <DialogDescription>Keeps the configuration it started with, even if your Membrain settings change later.</DialogDescription>
        </DialogHeader>
        <Stack gap="lg">
          <Facts label="Niri details">
            <Fact name="Task">{niri.task}</Fact>
            <Fact name="Status"><StatusBadge status={niri.status} /></Fact>
            <Fact name="Result">{niri.reply ? "Reports back to Nora" : "On its own — Nora only hears if it fails"}</Fact>
            <Fact name="Started">{niri.began}</Fact>
            <Fact name="Template">{niri.template ?? "None"}</Fact>
            <Fact name="Model">{modelLabel(niri.model)}{niri.effort ? ` · ${niri.effort} thinking` : ""}</Fact>
            <Fact name="Spaces">{niri.spaces.join(", ") || "None"}</Fact>
            <Fact name="Tools">{niri.tools.length ? niri.tools.join(", ") : "All tools enabled for Nora"}</Fact>
            <Fact name="Commands">
              {niri.machine ? (
                <>
                  {niri.machine} · <Text as="code" type="code">{niri.folder}</Text>
                </>
              ) : (
                "Off"
              )}
            </Fact>
            <Fact name="Tokens">{formatCount(niri.input)} read · {formatCount(niri.output)} written</Fact>
            {niri.instructions ? <Fact name="Instructions">{niri.instructions}</Fact> : null}
          </Facts>

          {niri.surfaces.length ? (
            <Stack direction="row" gap="sm" wrap align="center">
              <Badge tone="info">Glance surfaces</Badge>
              {niri.surfaces.map((s) => (
                <Button
                  key={s.id}
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    onClose();
                    openBeside(undefined);
                    go(surfacePath(s.id));
                  }}
                >
                  <LayoutDashboard /> {s.name}
                </Button>
              ))}
            </Stack>
          ) : null}
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
