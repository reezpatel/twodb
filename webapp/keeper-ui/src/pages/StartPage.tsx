import { Badge, Button, Card, CardContent, Grid, KeeperBoardCard, KeeperLinkRow, Page, Stack, Text } from "@twodb/blocks";
import { ArrowRight, Bookmark, Globe2, FolderHeart, Plus, Sparkles } from "lucide-react";
import { useNavigate } from "react-router";
import { displayTitle, relativeTime } from "../domain.ts";
import { useStart } from "../hooks.ts";
import { ProblemPage, QueryState } from "../parts/Status.tsx";

export function StartPage({ onAdd }: { onAdd: () => void }) {
  const start = useStart();
  const navigate = useNavigate();
  if (start.error && !start.data) return <ProblemPage error={start.error} retry={() => void start.refetch()} />;
  const overview = start.data;
  return (
    <Page width="wide" padding="lg" className="mx-auto">
      <Stack gap="xl">
        <section className="overflow-hidden rounded-[12px] border border-outline bg-card">
          <div className="grid gap-6 p-6 sm:p-8 lg:grid-cols-[minmax(0,1.5fr)_minmax(240px,0.7fr)] lg:items-end">
            <Stack gap="md">
              <Badge size="sm" className="w-fit" icon={<Sparkles />}>Your private corner of the web</Badge>
              <div><Text as="h2" variant="title" className="max-w-xl text-2xl leading-tight sm:text-3xl">Save the link. Keep the context. Find your way back.</Text><Text variant="muted" className="mt-3 max-w-xl leading-6">Build a private bookmark library and thoughtful, ordered boards—without turning your collection into another feed.</Text></div>
              <Stack direction="row" gap="sm" wrap><Button size="lg" onClick={onAdd}><Plus /> Save a link</Button><Button size="lg" variant="outline" onClick={() => navigate("/bookmarks")}><Bookmark /> Open library</Button></Stack>
            </Stack>
            <div className="grid grid-cols-3 gap-3 lg:grid-cols-1 lg:gap-2">
              <Stat value={overview?.recent_bookmarks.length ?? "—"} label="recent bookmarks" />
              <Stat value={overview?.boards.filter((b) => !b.board.archived).length ?? "—"} label="active boards" />
              <Stat value={overview?.open_browser_issues ?? "—"} label="open Chrome issues" />
            </div>
          </div>
        </section>
        <QueryState pending={start.isPending} error={start.error} retry={() => void start.refetch()}>
          {overview ? <>
            <section aria-labelledby="recent-title">
              <Stack direction="row" align="center" justify="between" gap="md" className="mb-3"><div><Text as="h2" id="recent-title" variant="heading">Recently saved</Text><Text variant="caption">Your latest private bookmarks</Text></div><Button variant="link" size="sm" onClick={() => navigate("/bookmarks")}>View library <ArrowRight /></Button></Stack>
              {overview.recent_bookmarks.length ? <Card><CardContent className="p-1"><ul className="divide-y divide-outline">{overview.recent_bookmarks.map((bookmark) => <KeeperLinkRow key={bookmark.id} title={displayTitle(bookmark)} url={bookmark.url} note={bookmark.note} badges={<Badge size="sm">{relativeTime(bookmark.created_at)}</Badge>} onOpen={() => navigate(`/bookmarks/${bookmark.id}`)} />)}</ul></CardContent></Card> : <Card><CardContent><Text variant="muted">Your next saved link will appear here.</Text></CardContent></Card>}
            </section>
            <section aria-labelledby="boards-title">
              <Stack direction="row" align="center" justify="between" gap="md" className="mb-3"><div><Text as="h2" id="boards-title" variant="heading">Boards to return to</Text><Text variant="caption">Simple lists for links and notes you want to share or arrange</Text></div><Button variant="link" size="sm" onClick={() => navigate("/boards")}>All boards <ArrowRight /></Button></Stack>
              <Grid columns="auto-lg" gap="md">{overview.boards.filter((item) => !item.board.archived).slice(0, 4).map((item) => <KeeperBoardCard key={item.board.id} name={item.board.name} icon={item.board.icon} color={item.board.color} shared={item.board.kind === "shared"} members={item.members.length} pins={item.pins} sections={item.sections.filter((s) => !s.archived).length} onOpen={() => navigate(`/boards/${item.board.id}`)} />)}</Grid>
            </section>
            <Card className="border-info/30 bg-info/[0.04]"><CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center"><span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-[10px] border border-info/25 bg-paper text-info [&_svg]:size-5"><Globe2 /></span><div className="min-w-0 flex-1"><Text as="h2" variant="heading">Chrome, reconciled—not overwritten</Text><Text variant="caption" className="mt-1 leading-5">{overview.open_browser_issues ? `${overview.open_browser_issues} open ${overview.open_browser_issues === 1 ? "issue needs" : "issues need"} attention. Both retained versions are shown before a destructive choice.` : "No open Chrome issues. Select the roots you want to mirror and review sync state per profile."}</Text></div><Button variant="outline" onClick={() => navigate("/profiles")}>Browser sync <ArrowRight /></Button></CardContent></Card>
            <Text variant="caption" className="inline-flex items-center gap-2"><FolderHeart className="size-4" />Bookmarks are always private. Shared links live only on boards with explicit members.</Text>
          </> : null}
        </QueryState>
      </Stack>
    </Page>
  );
}
function Stat({ value, label }: { value: number | string; label: string }) { return <div className="rounded-md border border-outline bg-paper p-3"><Text as="div" variant="title">{value}</Text><Text variant="tiny" className="mt-1 leading-4">{label}</Text></div>; }
