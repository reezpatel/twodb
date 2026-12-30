import { Archive, MessageSquare, Plus, Search, Share2, Workflow } from "lucide-react";
import { useState } from "react";
import { Alert, Avatar, Badge, Button, Card, EmptyState, Grid, Input, ItemCard, Page, PageHeader, Pagination, Section, Skeleton, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text, Tile, useLargeViewport } from "../../src";
import { open } from "../particle";
import { boards } from "./mock";
import { root } from "./Shell";
import type { Board, ScreenProps } from "./types";

const PAGE = 10;
const RECENT = 3;

const diagramsOf = (b: Board) => `${b.diagrams} ${b.diagrams === 1 ? "diagram" : "diagrams"}`;
const Comments = ({ board }: { board: Board }) =>
  board.comments ? (
    <Badge size="sm" tone="info" icon={<MessageSquare />}>
      {board.comments} open
    </Badge>
  ) : null;
const Shared = ({ board }: { board: Board }) =>
  board.shared ? (
    <Badge size="sm" tone="neutral" icon={<Share2 />}>
      Shared
    </Badge>
  ) : null;

/** The boards of the selected spaces, or their archive. `item` is the page of the table. */
export function BoardsPage({ archived = false, state, item, go }: ScreenProps & { archived?: boolean }) {
  const [words, setWords] = useState(state === "nothing" ? "invoices" : "");
  const large = useLargeViewport();
  const typed = words.trim().toLowerCase();
  // The mock is in the order of the last change.
  const mine = state === "empty" ? [] : boards.filter((b) => !!b.archived === archived);
  const found = mine.filter((b) => b.name.toLowerCase().includes(typed));
  const page = Math.min(Math.max(Number(item) || 1, 1), Math.max(Math.ceil(found.length / PAGE), 1));
  const add = (
    <Button size="sm" onClick={() => go({ dialog: "new" })}>
      <Plus /> New board
    </Button>
  );
  const search = (
    <Input
      type="search"
      aria-label="Find a board"
      placeholder="Find in names, diagrams and texts"
      startIcon={<Search />}
      value={words}
      onChange={(e) => {
        setWords(e.target.value);
        if (item) go({ item: null });
      }}
    />
  );

  const table = found.length ? (
    <Stack gap="md">
      <Card>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Board</TableHead>
              {large ? (
                <>
                  <TableHead align="end">Diagrams</TableHead>
                  <TableHead>Changed</TableHead>
                </>
              ) : (
                <TableHead align="end">Changed</TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {found.slice((page - 1) * PAGE, page * PAGE).map((b) => (
              <TableRow key={b.id} onClick={() => open(`${root}/b/${b.id}`)}>
                <TableCell wrap>
                  <Stack direction="row" gap="sm" align="center">
                    <Avatar size="sm" name={b.by} title={`Changed by ${b.by}`} />
                    <Stack grow>
                        <a href={`#${root}/b/${b.id}`} onClick={(e) => e.stopPropagation()}>
                          <Text as="span" type="body">
                            {b.name}
                          </Text>
                        </a>
                        {large ? null : (
                          <Text type="caption">
                            {diagramsOf(b)}
                          </Text>
                        )}
                    </Stack>
                  </Stack>
                </TableCell>
                {large ? (
                  <>
                    <TableCell align="end">{b.diagrams}</TableCell>
                    <TableCell>
                      <Text as="span" type="caption">
                        {b.when}
                      </Text>
                    </TableCell>
                  </>
                ) : (
                  <TableCell align="end">
                    <Text as="span" type="caption">
                      {b.when}
                    </Text>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      <Pagination page={page} pageSize={PAGE} total={found.length} onPageChange={(n) => go({ item: n === 1 ? null : String(n) })} label="Pages of boards" />
    </Stack>
  ) : (
    <EmptyState icon={<Search />} title="Nothing found" description="Search with fewer words, or in more spaces." />
  );

  return (
    <Page as="div" width="wide">
      <Stack gap="lg">
        <PageHeader
          title={archived ? "Archive" : "Boards"}
          description={archived ? "Nothing changes on these boards, but everybody can read them." : "Diagrams that agents draw. You look, ask, comment and undo."}
          actions={archived ? undefined : add}
        />
        {state === "error" ? (
          <Alert tone="danger" icon action={{ label: "Try again", onClick: () => go({ state: null }) }}>
            The connection was lost.
          </Alert>
        ) : state === "loading" ? (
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
        ) : !mine.length ? (
          <EmptyState
            icon={archived ? <Archive /> : <Workflow />}
            title={archived ? "The archive is empty" : "No board yet"}
            description={archived ? "Boards you no longer need can go here." : "Make a board, then ask its agent to draw."}
            action={archived ? undefined : add}
          />
        ) : archived ? (
          <Stack gap="md">
            {search}
            {table}
          </Stack>
        ) : (
          <div>
            {typed ? null : (
              <Section title="Changed last" level={2}>
                <Grid columns="up-to-3" gap="lg">
                  {mine.slice(0, RECENT).map((b) => (
                    <ItemCard
                      key={b.id}
                      hatched
                      media={<Tile name={b.name} icon={<Workflow />} />}
                      title={b.name}
                      description={diagramsOf(b)}
                      href={`#${root}/b/${b.id}`}
                      onOpen={() => open(`${root}/b/${b.id}`)}
                      badge={<Comments board={b} />}
                      footer={
                        <>
                          <span>
                            {b.by}, {b.when}
                          </span>
                          <Shared board={b} />
                        </>
                      }
                    />
                  ))}
                </Grid>
              </Section>
            )}
            <Section title="All boards" level={2}>
              {search}
              {table}
            </Section>
          </div>
        )}
      </Stack>
    </Page>
  );
}
