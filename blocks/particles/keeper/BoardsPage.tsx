import { FolderPlus } from "lucide-react";
import { Button, Grid, KeeperBoardCard, PageHeader } from "../../src";
import { Empty, Loading, LibraryError } from "./show";
import type { ScreenProps } from "./types";

export function BoardsPage({ fixture, state, openDialog, go }: ScreenProps) {
  if (state === "loading") return <Loading label="Loading boards" />;
  if (state === "error") return <LibraryError />;
  const boards = state === "empty" ? [] : fixture.boards;
  return <>
    <PageHeader title="Boards with a point of view" description="One simple list per board. Private means only the owner; shared means explicit full-access members." actions={<Button onClick={() => openDialog("board")}><FolderPlus /> New board</Button>} />
    {boards.length ? <Grid data-slot="keeper-board-grid" columns="responsive-cards" gap="md">{boards.map((board) => <KeeperBoardCard key={board.id} name={board.name} icon={board.icon} shared={board.kind === "shared"} members={board.members.length} pins={fixture.pins.filter((pin) => pin.board === board.id).length} sections={board.sections.length} hatched onOpen={() => go(`/keeper/boards/${board.id}`)} />)}</Grid> : <Empty title="Make room for a collection" text="Start with a reading list, research thread, or a shared set of references." action={<Button onClick={() => openDialog("board")}><FolderPlus /> Create your first board</Button>} />}
  </>;
}
