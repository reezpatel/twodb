import { useSettled } from "@twodb/app-kit";
import { EmptyState, Input, SplitView, Stack, Switch, Label } from "@twodb/blocks";
import { Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { TicketList } from "./boards/TicketList.tsx";
import { OPEN } from "./lib/filter.ts";
import { useLists } from "./parts/lists.ts";
import { NO_FILTER } from "./parts/PickTicket.tsx";
import { useDetail } from "./ticket/Beside.tsx";

/** `/search?text=..`: over all boards of the selected spaces. */
export function SearchPage() {
  const [query, setQuery] = useSearchParams();
  const asked = query.get("text") ?? "";
  const closed = query.get("closed") !== "no";
  const [text, setText] = useState(asked);
  const settled = useSettled(text.trim(), 300);
  const put = (name: string, value: string) =>
    setQuery(
      (q) => {
        const next = new URLSearchParams(q);
        if (value) next.set(name, value);
        else next.delete(name);
        return next;
      },
      { replace: true },
    );
  useEffect(() => {
    if (settled !== asked) put("text", settled);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- after typing
  }, [settled]);
  const lists = useLists(asked ? [{ board: null, filter: { ...NO_FILTER, text: asked, kinds: closed ? [] : OPEN }, sort: "edited" }] : []);
  const list = lists[0];
  const parts = useMemo(() => (list ? [{ id: "all", tickets: list.tickets, more: list.more, loadMore: list.loadMore }] : []), [list?.tickets, list?.more, list?.loadMore]); // eslint-disable-line react-hooks/exhaustive-deps
  const detail = useDetail();
  return (
    <SplitView
      width="rest"
      detail={detail}
      list={
        <Stack grow fill>
          <Stack direction="row" gap="md" align="center" padding="sm" divider="bottom" wrap>
            <Stack grow>
              <Input type="search" aria-label="Search all tickets" placeholder="Number, title, description, comments" startIcon={<Search />} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
            </Stack>
            <Stack direction="row" gap="sm" align="center">
              <Switch id="search-closed" size="sm" checked={closed} onCheckedChange={(on) => put("closed", on ? "" : "no")} />
              <Label htmlFor="search-closed">Also closed ones</Label>
            </Stack>
          </Stack>
          {list ? (
            <TicketList label="Found" parts={parts} loading={list.loading} error={list.error} again={list.again} showStatus empty={<EmptyState size="fill" icon={<Search />} title="Nothing found" description="All words have to be in the title and description, or in one comment." />} />
          ) : (
            <EmptyState size="fill" icon={<Search />} title="Search all boards" description="Those of the spaces that are selected in the menu." />
          )}
        </Stack>
      }
    />
  );
}
