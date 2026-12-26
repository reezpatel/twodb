import { Loaded, useSettled } from "@twodb/app-kit";
import { Badge, Button, EmptyState, Input, OpenRow, OpenRows, Page, PageHeader, Stack } from "@twodb/blocks";
import { Archive, MessageSquare, Plus, Share2, Workflow } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { BoardMenu } from "./parts/BoardMenu.tsx";
import { useLayers } from "./parts/context.tsx";
import { useRead } from "./parts/data.ts";

/** The boards of the selected spaces, or their archive. */
export function BoardsPage({ archived = false, onNew }: { archived?: boolean; onNew: () => void }) {
  const [words, setWords] = useState("");
  const typed = useSettled(words.trim());
  const { nameOf, shows } = useLayers();
  const navigate = useNavigate();
  const boards = useRead("found", "layers.board.list", { archived, words: typed || null });
  return (
    <Page width="wide">
      <Stack gap="lg">
        <PageHeader
          title={archived ? "Archive" : "Boards"}
          description={archived ? "Nothing changes on these boards, but everybody can read them." : "Agents draw here. You look, comment and undo."}
          actions={
            archived ? undefined : (
              <Button onClick={onNew}>
                <Plus /> New board
              </Button>
            )
          }
        />
        <Input type="search" aria-label="Find a board" placeholder="Find in names, diagrams and texts" value={words} onChange={(e) => setWords(e.target.value)} />
        <Loaded of={boards}>
          {(all) =>
            all.length ? (
              <OpenRows label={archived ? "Boards in the archive" : "Boards"}>
                {all.map((b) => (
                  <OpenRow
                    key={b.id}
                    media={<Workflow />}
                    title={b.name}
                    description={`${b.diagrams} ${b.diagrams === 1 ? "diagram" : "diagrams"} \u00b7 ${nameOf(b.edited_by)}, ${shows.short(b.edited_at)}`}
                    actions={
                      <>
                        {b.shared ? (
                          <Badge size="sm" tone="neutral" icon={<Share2 />}>
                            Shared
                          </Badge>
                        ) : null}
                        {b.open_comments ? (
                          <Badge size="sm" tone="info" icon={<MessageSquare />}>
                            {b.open_comments} open
                          </Badge>
                        ) : null}
                        <BoardMenu board={b} />
                      </>
                    }
                    onOpen={() => void navigate(`/b/${b.id}`)}
                  />
                ))}
              </OpenRows>
            ) : (
              <EmptyState
                icon={archived ? <Archive /> : <Workflow />}
                title={typed ? "Nothing found" : archived ? "The archive is empty" : "No board yet"}
                description={typed ? "Search with fewer words, or in more spaces." : archived ? "Boards you no longer need can go here." : "Make a board, then ask an agent to draw on it."}
                action={typed || archived ? undefined : <Button onClick={onNew}>New board</Button>}
              />
            )
          }
        </Loaded>
      </Stack>
    </Page>
  );
}
