import { GlobalSearch, type GlobalSearchItem } from "../../src";
import { open } from "../particle";
import type { Fixture } from "./types";

export function KeeperSearch({ fixture }: { fixture: Fixture }) {
  const items: GlobalSearchItem[] = fixture.boards.flatMap((board) => fixture.pins.filter((pin) => pin.board === board.id).map((pin) => ({
    id: pin.id,
    title: pin.title,
    detail: board.name,
    kind: pin.kind === "note" ? "Note pin" : "Pin",
    keywords: `${pin.url} ${pin.note} ${pin.tags.join(" ")}`,
    onOpen: () => open(`/keeper/boards/${board.id}/pins/${pin.id}`),
  })));
  for (const bookmark of fixture.bookmarks.filter((bookmark) => !bookmark.archived)) items.push({
    id: bookmark.id,
    title: bookmark.title,
    detail: bookmark.url,
    kind: "Bookmark",
    keywords: `${bookmark.url} ${bookmark.note}`,
    onOpen: () => open(`/keeper/bookmarks/${bookmark.id}`),
  });
  return <GlobalSearch items={items} />;
}
