import { dayAt, Loaded, useSettled } from "@twodb/app-kit";
import { Button, ButtonGroup, Disclosure, EmptyState, INBOX_ROW_HEIGHT, InboxRow, Input, Row, Rows, Stack, Text, Toolbar, VirtualList } from "@twodb/blocks";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router";
import { useEngage } from "../parts/context.tsx";
import { useGo } from "../parts/nav.tsx";
import { useThreadActions } from "./data.ts";
import { ThreadLine } from "./ThreadList.tsx";

const KINDS = [["mail", "Mail"], ["events", "Events"], ["contacts", "Contacts"], ["sms", "SMS"]] as const;
const HELP = [["from:asha", "From somebody"], ["to:asha", "To somebody"], ["subject:plan", "In the subject"], ["label:invoices", "With a label"], ["has:file", "With files"], ["before:2026-01-31", "Before a day"], ["after:2026-01-01", "After a day"], ["in:trash", "Also in the trash"]];

export function SearchPage() {
  const { host, show, start, zone } = useEngage();
  // Only once a phone has sent its messages here.
  const kinds = KINDS.filter(([k]) => k !== "sms" || start.lines.length);
  const { search } = useLocation();
  const go = useGo();
  const q = new URLSearchParams(search);
  const asked = q.get("q") ?? "";
  const kind = kinds.find((k) => k[0] === q.get("in"))?.[0] ?? "mail";
  const [text, setText] = useState(asked);
  const settled = useSettled(text.trim(), 300);
  const to = (words: string, k: string, replace = false) => go(`/search?q=${encodeURIComponent(words)}${k === "mail" ? "" : `&in=${k}`}`, { replace });
  useEffect(() => {
    if (settled !== asked) to(settled, kind, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only after typing
  }, [settled]);
  const found = useInfiniteQuery({
    queryKey: ["mail", "search", asked, kind],
    enabled: asked !== "",
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => host.call("engage.search", { text: asked, kinds: [kind], after: pageParam, count: 50 }),
    getNextPageParam: (p) => p.next,
  });
  const actions = useThreadActions();
  const pages = found.data?.pages;
  const all = useMemo(() => ({ threads: pages?.flatMap((p) => p.threads) ?? [], events: pages?.flatMap((p) => p.events) ?? [], contacts: pages?.flatMap((p) => p.contacts) ?? [], sms: pages?.flatMap((p) => p.sms) ?? [] }), [pages]);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = found;
  const more = () => void (hasNextPage && !isFetchingNextPage && fetchNextPage());
  const nothing = <EmptyState size="fill" icon={<Search />} title="Nothing found" />;
  const list = (count: number, keyOf: (i: number) => string, row: (i: number) => React.ReactNode) =>
    count ? (
      <VirtualList label="Results" count={count} rowHeight={INBOX_ROW_HEIGHT} keyOf={keyOf} onNearEnd={more} footer={isFetchingNextPage ? <Text variant="muted">Loading…</Text> : null}>
        {row}
      </VirtualList>
    ) : (
      nothing
    );
  return (
    <>
      <Toolbar label="Search" wrap>
        <Input type="search" aria-label="Search" placeholder="Search" size="lg" startIcon={<Search />} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
        <ButtonGroup aria-label="Search in">
          {kinds.map(([value, label]) => (
            <Button key={value} size="sm" variant="secondary" active={kind === value} aria-pressed={kind === value} onClick={() => to(text.trim(), value)}>
              {label}
            </Button>
          ))}
        </ButtonGroup>
      </Toolbar>
      {asked === "" ? (
        <Stack padding="lg" gap="md">
          <Text variant="muted">Type words that should all be there. Trash and spam are left out.</Text>
          <Disclosure label="More exactly" defaultOpen>
            <Rows>
              {HELP.map(([word, about]) => (
                <Row key={word} title={about} description={word} />
              ))}
            </Rows>
          </Disclosure>
        </Stack>
      ) : (
        <Loaded of={found}>
          {() =>
            kind === "mail"
              ? list(all.threads.length, (i) => all.threads[i]!.thread.id, (i) => {
                  const t = all.threads[i]!;
                  return <ThreadLine of={t} onOpen={() => go(`/mail/all/${t.thread.id}`)} onStar={() => actions.star([t])} />;
                })
              : kind === "events"
                ? list(all.events.length, (i) => all.events[i]!.id, (i) => {
                    const e = all.events[i]!;
                    return <InboxRow title={e.title} snippet={e.location || e.description} time={show.short(e.starts_at)} onOpen={() => go(`/calendar/day/${dayAt(e.starts_at, e.all_day ? "UTC" : zone)}`)} />;
                  })
                : kind === "contacts"
                  ? list(all.contacts.length, (i) => all.contacts[i]!.id, (i) => {
                      const c = all.contacts[i]!;
                      return <InboxRow title={c.name} snippet={[c.job, c.company].filter(Boolean).join(", ")} time="" onOpen={() => go(`/contacts/${c.id}`)} />;
                    })
                  : list(all.sms.length, (i) => all.sms[i]!.id, (i) => {
                      const m = all.sms[i]!;
                      return <InboxRow title={m.number} snippet={m.body} time={show.short(m.at)} onOpen={() => go(`/sms/${m.thread_id}`)} />;
                    })
          }
        </Loaded>
      )}
    </>
  );
}
