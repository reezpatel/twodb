import { Checkbox, ColorDot, EmptyState, INBOX_ROW_HEIGHT, InboxRow, Switch, Tag, Text, Toolbar, VirtualList } from "@twodb/blocks";
import { BellOff, Clock, Inbox, Paperclip } from "lucide-react";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import type { ThreadInfo } from "../api/engage.ts";
import { nameOf } from "../lib/people.ts";
import { useEngage } from "../parts/context.tsx";
import { useKeys } from "../parts/keys.ts";
import { Loaded } from "../parts/Loaded.tsx";
import { ActionBar } from "./ActionBar.tsx";
import { useThreadActions, useThreads, type ListQuery } from "./data.ts";

/** One conversation as a line of a list. */
export function ThreadLine({ of: t, active, current, selected, onOpen, onSelect, onStar }: { of: ThreadInfo; active?: boolean; current?: boolean; selected?: boolean; onOpen: () => void; onSelect?: (on: boolean, range: boolean) => void; onStar?: () => void }) {
  const { start, show } = useEngage();
  const h = t.thread;
  const snoozed = (h.snoozed_until ?? 0) > Date.now();
  const account = start.accounts.length > 1 ? start.accounts.find((a) => a.id === h.account_id) : undefined;
  const labels = start.labels.filter((l) => t.labels.includes(l.id));
  return (
    <InboxRow
      title={h.people.map(nameOf).join(", ") || "Nobody"}
      subject={h.subject || "No subject"}
      snippet={h.snippet}
      count={h.messages}
      time={show.short(snoozed ? h.snoozed_until! : h.last_at)}
      unread={t.unread}
      active={active}
      current={current}
      onOpen={onOpen}
      selected={selected}
      onSelect={onSelect}
      starred={h.starred}
      onStar={onStar}
      marks={
        <>
          {h.has_files ? <Paperclip aria-label="With files" /> : null}
          {h.muted ? <BellOff aria-label="Muted" /> : null}
          {snoozed ? <Clock aria-label="Snoozed until" /> : null}
          {account ? <ColorDot color={account.color} size="sm" /> : null}
        </>
      }
      tags={
        labels.length ? (
          <>
            {labels.slice(0, 2).map((l) => (
              <Tag key={l.id} color={l.color}>
                {l.name}
              </Tag>
            ))}
          </>
        ) : null
      }
    />
  );
}

export interface ThreadListProps {
  query: ListQuery;
  title: string;
  open?: string;
  onOpen: (id: string | undefined) => void;
  onUnreadOnly: (on: boolean) => void;
  /** Warnings above the list. */
  children?: ReactNode;
}

export function ThreadList({ query, title, open, onOpen, onUnreadOnly, children }: ThreadListProps) {
  const { list, more, problem } = useThreads(query);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [at, setAt] = useState<string>();
  const from = useRef<string>(undefined);
  const threads = list.data?.threads;
  const chosen = useMemo(() => threads?.filter((t) => picked.has(t.thread.id)) ?? [], [threads, picked]);

  const index = threads?.findIndex((t) => t.thread.id === (at ?? open)) ?? -1;
  const moved = useCallback(
    (gone: ThreadInfo[]) => {
      setPicked(new Set());
      const ids = new Set(gone.map((t) => t.thread.id));
      const all = threads ?? [];
      const last = all.findLastIndex((t) => ids.has(t.thread.id));
      const next = all.slice(last + 1).find((t) => !ids.has(t.thread.id)) ?? all.slice(0, Math.max(last, 0)).findLast((t) => !ids.has(t.thread.id));
      setAt(next?.thread.id);
      if (open && ids.has(open)) onOpen(undefined);
    },
    [threads, open, onOpen],
  );
  const actions = useThreadActions(moved);
  const select = (t: ThreadInfo, on: boolean, range: boolean) => {
    const all = threads ?? [];
    const [a, b] = [all.findIndex((x) => x.thread.id === from.current), all.indexOf(t)];
    const which = range && a >= 0 ? all.slice(Math.min(a, b), Math.max(a, b) + 1) : [t];
    from.current = t.thread.id;
    setAt(t.thread.id);
    setPicked((now) => {
      const next = new Set(now);
      for (const x of which) if (on) next.add(x.thread.id); else next.delete(x.thread.id);
      return next;
    });
  };

  const here = threads?.[index];
  const target = chosen.length ? chosen : here ? [here] : [];
  const step = (n: number) => {
    const next = threads?.[index < 0 ? 0 : Math.min(threads.length - 1, Math.max(0, index + n))];
    if (!next) return false;
    setAt(next.thread.id);
    if (open) onOpen(next.thread.id);
  };
  const act = (f: (all: ThreadInfo[]) => void) => () => (target.length ? f(target) : false);
  useKeys({
    j: () => step(1),
    k: () => step(-1),
    ArrowDown: () => step(1),
    ArrowUp: () => step(-1),
    Enter: () => (here ? onOpen(here.thread.id) : false),
    o: () => (here ? onOpen(here.thread.id) : false),
    x: () => (here ? select(here, !picked.has(here.thread.id), false) : false),
    e: act(actions.archive),
    "#": act(actions.trash),
    "!": act(actions.spam),
    s: act(actions.star),
    U: act((all) => {
      actions.read(all, false);
      onOpen(undefined);
    }),
    Escape: () => (picked.size ? setPicked(new Set()) : open ? onOpen(undefined) : false),
  });

  const keyOf = useCallback((i: number) => threads![i]!.thread.id, [threads]);
  return (
    <>
      <Toolbar label="Conversations">
        <Checkbox
          aria-label={chosen.length ? "Select nothing" : "Select all that are shown"}
          checked={chosen.length === 0 ? false : chosen.length === threads?.length ? true : "indeterminate"}
          disabled={!threads?.length}
          onCheckedChange={() => setPicked(chosen.length ? new Set() : new Set(threads?.map((t) => t.thread.id)))}
        />
        {chosen.length ? (
          <>
            <Text as="span" variant="muted" truncate grow>
              {chosen.length} selected
            </Text>
            <ActionBar threads={chosen} actions={actions} />
          </>
        ) : (
          <>
            <Text as="h1" variant="heading" truncate grow>
              {title}
            </Text>
            <Text as="span" variant="caption">
              Unread
            </Text>
            <Switch size="sm" aria-label="Only unread" checked={query.unread_only} onCheckedChange={onUnreadOnly} />
          </>
        )}
      </Toolbar>
      {children}
      <Loaded of={list}>
        {({ threads, next }) =>
          threads.length === 0 && !next ? (
            <EmptyState size="fill" icon={<Inbox />} title={query.unread_only ? "Nothing unread" : "Nothing here"} />
          ) : (
            <VirtualList
              label={title}
              count={threads.length}
              rowHeight={INBOX_ROW_HEIGHT}
              keyOf={keyOf}
              onNearEnd={more}
              current={index}
              footer={
                problem ? (
                  <Text variant="danger">{problem}</Text>
                ) : next ? (
                  <Text variant="muted">Loading…</Text>
                ) : null
              }
            >
              {(i) => {
                const t = threads[i]!;
                return (
                  <ThreadLine
                    of={t}
                    active={t.thread.id === open}
                    current={i === index}
                    selected={picked.has(t.thread.id)}
                    onOpen={() => {
                      setAt(t.thread.id);
                      onOpen(t.thread.id);
                    }}
                    onSelect={(on, range) => select(t, on, range)}
                    onStar={() => actions.star([t])}
                  />
                );
              }}
            </VirtualList>
          )
        }
      </Loaded>
    </>
  );
}
