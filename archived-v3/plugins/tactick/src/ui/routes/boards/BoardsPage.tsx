import { useState } from "react";
import { Link } from "react-router";
import { ArrowRight, Plus } from "lucide-react";
import { Button, EmptyState, PageHeader } from "@twodb/blocks";
import { useBoards, useSpaces } from "../../lib/queries";
import { Spinner } from "../../components/Visuals";
import { CreateBoardDialog } from "./CreateBoardDialog";

export function BoardsPage() {
  const { data: boards = [], isLoading } = useBoards();
  const { data: spaces = [] } = useSpaces();
  const [creating, setCreating] = useState(false);
  if (isLoading) return <Spinner />;
  const groups = spaces.map((space) => ({ space, boards: boards.filter((b) => b.spaceId === space.id) })).filter((g) => g.boards.length);
  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-8">
      <PageHeader
        title="Boards"
        className="mb-6 [&_h2]:text-xl"
        actions={
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus />
            Create board
          </Button>
        }
      />
      {!boards.length ? (
        <EmptyState
          className="px-6 py-16"
          title="Create your first board"
          description="Choose a Space, board name and ticket prefix. Your board is ready for tickets immediately."
          action={
            <Button onClick={() => setCreating(true)}>
              <Plus />
              Create board
            </Button>
          }
        />
      ) : null}
      {groups.map(({ space, boards: items }) => (
        <section key={space.id} className="mb-8">
          <h2 className="mb-2 text-xs font-semibold tracking-wide text-ink-muted uppercase">{space.name}</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((board) => (
              <Link
                key={board.id}
                to={`/b/${board.prefix}`}
                className="group flex min-h-32 flex-col gap-4 rounded-md border border-outline bg-card p-4 transition-colors hover:border-ion-deep"
              >
                <div className="flex items-center gap-2">
                  <span className="rounded-sm bg-paper-grid px-1.5 py-0.5 font-mono text-xs">{board.prefix}</span>
                  <span className="truncate font-medium">{board.name}</span>
                  <ArrowRight className="ml-auto size-4 shrink-0 text-ink-muted transition-transform group-hover:translate-x-0.5" />
                </div>
                <span className="mt-auto text-xs text-ink-muted">
                  {board.openTicketCount ?? 0} open · {board.ticketCount ?? 0} total
                </span>
              </Link>
            ))}
          </div>
        </section>
      ))}
      <CreateBoardDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}
