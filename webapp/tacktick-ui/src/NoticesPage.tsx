import { useNavigate } from "./parts/router.ts";
import { useInfiniteQuery } from "@tanstack/react-query";
import { messageOf } from "@twodb/app-kit";
import { Alert, Avatar, Button, EmptyState, OpenRow, OpenRows, Page, PageHeader, SplitView, Stack, Text } from "@twodb/blocks";
import { Bell, CalendarDays, CheckCheck, Repeat } from "lucide-react";
import { useSearchParams } from "react-router";
import type { NoticeRow } from "./api/tacktick.ts";
import { withNames } from "./lib/mentions.ts";
import { useTacktick } from "./parts/context.tsx";
import { useQuickAction } from "./parts/data.ts";
import { useBeside } from "./parts/nav.ts";
import { useDetail } from "./ticket/Beside.tsx";

const ONCE = 50;

/** `/notices`, `/notices?new=yes` */
export function NoticesPage() {
  const { host, nameOf, people, show, start } = useTacktick();
  const navigate = useNavigate();
  const { ticket, open } = useBeside();
  const [query, setQuery] = useSearchParams();
  const unseen_only = query.get("new") === "yes";
  const detail = useDetail();
  const all = useInfiniteQuery({
    queryKey: ["notices", unseen_only],
    queryFn: ({ pageParam }) => host.call("tacktick.notice.list", { after: pageParam, count: ONCE, unseen_only }),
    initialPageParam: null as string | null,
    getNextPageParam: (p) => p.next,
  });
  const seen = useQuickAction((ids: string[]) => host.call("tacktick.notice.seen", { ids }), ["notices"]);
  const notices = all.data?.pages.flatMap((p) => p.notices) ?? [];
  const go = (n: NoticeRow) => {
    if (!n.seen) seen.run([n.id]);
    if (n.ticket_id) open(n.ticket_id);
    else if (n.habit_id) void navigate(`/habits/${n.habit_id}`);
    else if (n.kind === "due") void navigate("/today");
  };
  const icon = (n: NoticeRow) => (n.by_user ? <Avatar size="sm" name={nameOf(n.by_user)} /> : n.kind === "habit" ? <Repeat /> : <CalendarDays />);
  const only = (on: boolean) =>
    setQuery(
      (q) => {
        const next = new URLSearchParams(q);
        if (on) next.set("new", "yes");
        else next.delete("new");
        return next;
      },
      { replace: true },
    );
  return (
    <SplitView
      width="rest"
      detail={detail}
      list={
        <Page as="div" padding="md">
          <PageHeader
            title="Notices"
            actions={
              <>
                <Button variant={unseen_only ? "selectedHighlight" : "quiet"} size="compact" aria-pressed={unseen_only} onClick={() => only(!unseen_only)}>
                  Only new
                </Button>
                <Button variant="secondary" size="compact" disabled={!start.unseen || seen.busy} onClick={() => seen.run([])}>
                  <CheckCheck /> All seen
                </Button>
              </>
            }
          />
          {all.error && !all.data ? (
            <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void all.refetch() }}>
              {messageOf(all.error)}
            </Alert>
          ) : all.isPending ? (
            <Text variant="muted">Loading…</Text>
          ) : notices.length ? (
            <Stack gap="md">
              <OpenRows label="Notices">
                {notices.map((n) => (
                  <OpenRow key={n.id} title={withNames(n.text, people)} time={show.short(n.at)} media={icon(n)} unread={!n.seen} active={!!ticket && n.ticket_id === ticket} onOpen={() => go(n)} />
                ))}
              </OpenRows>
              {all.hasNextPage ? (
                <Stack direction="row" justify="center">
                  <Button variant="quiet" loading={all.isFetchingNextPage} onClick={() => void all.fetchNextPage()}>
                    Show older
                  </Button>
                </Stack>
              ) : null}
            </Stack>
          ) : (
            <EmptyState icon={<Bell />} title={unseen_only ? "Nothing new" : "No notices yet"} description="You are told when somebody assigns you a ticket, mentions you, or comments on a ticket you watch." />
          )}
        </Page>
      }
    />
  );
}
