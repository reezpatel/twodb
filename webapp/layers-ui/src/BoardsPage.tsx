import { messageOf, useSettled } from "@twodb/app-kit";
import { Alert, Avatar, Badge, Button, Card, EmptyState, Grid, Input, ItemCard, Page, PageHeader, Pagination, Section, Skeleton, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text, Tile, useLargeViewport } from "@twodb/blocks";
import { Archive, MessageSquare, Plus, Search, Share2, Workflow } from "lucide-react";
import { useState } from "react";
import type { BoardInfo } from "./api/layers.ts";
import { useLayers } from "./parts/context.tsx";
import { useHost, useRead } from "./parts/data.ts";
import { useNavigate } from "./parts/nav.tsx";

const PAGE = 10;
const RECENT = 3;

const diagramsOf = (b: BoardInfo) => `${b.diagrams} ${b.diagrams === 1 ? "diagram" : "diagrams"}`;

/** The boards, or their archive: the last changed ones as cards, and all of them in a table. */
export function BoardsPage({ archived = false, onNew }: { archived?: boolean; onNew: () => void }) {
  const [words, setWords] = useState("");
  const [page, setPage] = useState(1);
  const typed = useSettled(words.trim());
  const { nameOf, shows } = useLayers();
  const host = useHost();
  const large = useLargeViewport();
  const navigate = useNavigate();
  const boards = useRead("found", "layers.board.list", { archived, words: typed || null });
  // While other words are looked for, what was found stays, and with it the field that is typed in.
  const [last, setLast] = useState(boards.data);
  if (boards.data && boards.data !== last) setLast(boards.data);
  const all = boards.data ?? (boards.error ? undefined : last);
  const open = (b: BoardInfo) => navigate(`/b/${b.id}`);
  const search = (
    <Input type="search" aria-label="Find a board" placeholder="Find in names, diagrams and texts" startIcon={<Search />} value={words} onChange={(e) => (setWords(e.target.value), setPage(1))} />
  );

  const add = (
    <Button size="sm" onClick={onNew}>
      <Plus /> New board
    </Button>
  );

  const table = (all: BoardInfo[]) => {
    if (!all.length) return <EmptyState icon={<Search />} title="Nothing found" description="Search with fewer words." />;
    const now = Math.min(page, Math.ceil(all.length / PAGE));
    return (
      <Stack gap="md">
        <Card>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Board</TableHead>
                {large ? <TableHead align="end">Diagrams</TableHead> : null}
                <TableHead align={large ? undefined : "end"}>Changed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {all.slice((now - 1) * PAGE, now * PAGE).map((b) => (
                <TableRow key={b.id} onClick={() => open(b)}>
                  <TableCell wrap>
                    <Stack direction="row" gap="sm" align="center">
                      <Avatar size="sm" name={nameOf(b.edited_by)} title={`Changed by ${nameOf(b.edited_by)}`} />
                      <Stack grow>
                        {/* For the keyboard; the whole row can be clicked. */}
                        <a href={host.addressOf(`b/${b.id}`)} onClick={(e) => (e.preventDefault(), e.stopPropagation(), open(b))}>
                          <Text as="span" type="body">
                            {b.name}
                          </Text>
                        </a>
                        {large ? null : <Text type="caption">{diagramsOf(b)}</Text>}
                      </Stack>
                    </Stack>
                  </TableCell>
                  {large ? <TableCell align="end">{b.diagrams}</TableCell> : null}
                  <TableCell align={large ? undefined : "end"}>
                    <Text as="span" type="caption">
                      {shows.short(b.edited_at)}
                    </Text>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
        <Pagination page={now} pageSize={PAGE} total={all.length} onPageChange={setPage} label="Pages of boards" />
      </Stack>
    );
  };

  return (
    <Page as="div" width="wide">
      <Stack gap="lg">
        <PageHeader
          title={archived ? "Archive" : "Boards"}
          description={archived ? "Nothing changes on these boards, but everybody can read them." : "Diagrams that agents draw. You look, ask, comment and undo."}
          actions={archived ? undefined : add}
        />
        {!all && boards.error ? (
          <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void boards.refetch() }}>
            {messageOf(boards.error)}
          </Alert>
        ) : !all ? (
          <Stack gap="lg" role="status" aria-label="Loading">
            {archived ? null : (
              <Grid columns="up-to-3" gap="lg">
                {[1, 2, 3].map((n) => (
                  <Skeleton key={n} className="h-36" />
                ))}
              </Grid>
            )}
            <Skeleton className="h-80" />
          </Stack>
        ) : !all.length && !typed ? (
              <EmptyState
                icon={archived ? <Archive /> : <Workflow />}
                title={archived ? "The archive is empty" : "No board yet"}
                description={archived ? "Boards you no longer need can go here." : "Make a board, then ask its agent to draw."}
                action={archived ? undefined : add}
              />
            ) : archived ? (
              <Stack gap="md">
                {search}
                {table(all)}
              </Stack>
            ) : (
              <div>
                {words.trim() || typed ? null : (
                  <Section title="Changed last" level={2}>
                    <Grid columns="up-to-3" gap="lg">
                      {all.slice(0, RECENT).map((b) => (
                        <ItemCard
                          key={b.id}
                          hatched
                          media={<Tile name={b.name} icon={<Workflow />} />}
                          title={b.name}
                          description={diagramsOf(b)}
                          href={host.addressOf(`b/${b.id}`)}
                          onOpen={() => open(b)}
                          badge={
                            b.open_comments ? (
                              <Badge size="sm" tone="info" icon={<MessageSquare />}>
                                {b.open_comments} open
                              </Badge>
                            ) : null
                          }
                          footer={
                            <>
                              <span>
                                {nameOf(b.edited_by)}, {shows.short(b.edited_at)}
                              </span>
                              {b.shared ? (
                                <Badge size="sm" tone="neutral" icon={<Share2 />}>
                                  Shared
                                </Badge>
                              ) : null}
                            </>
                          }
                        />
                      ))}
                    </Grid>
                  </Section>
                )}
                <Section title="All boards" level={2}>
                  {search}
                  {table(all)}
                </Section>
              </div>
            )
        }
      </Stack>
    </Page>
  );
}
