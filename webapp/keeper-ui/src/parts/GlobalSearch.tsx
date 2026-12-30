import { GlobalSearch, type GlobalSearchItem } from "@twodb/blocks";
import { useNavigate } from "react-router";
import { displayTitle, hostOf } from "../domain.ts";
import { useGlobalSearch } from "../hooks.ts";

export function KeeperGlobalSearch() {
  const snapshot = useGlobalSearch();
  const navigate = useNavigate();
  const items: GlobalSearchItem[] = snapshot.data?.boards.filter(({ summary }) => !summary.board.archived).flatMap(({ summary, items }) => items.filter((pin) => !pin.archived).map((pin) => ({
    id: pin.id,
    title: displayTitle(pin),
    detail: summary.board.name,
    kind: pin.kind === "note" ? "Note pin" : "Pin",
    keywords: `${pin.url} ${pin.note} ${pin.resolved_title}`,
    onOpen: () => void navigate(`/boards/${summary.board.id}/pins/${pin.id}`),
  }))) ?? [];
  for (const bookmark of snapshot.data?.bookmarks.filter((bookmark) => !bookmark.archived) ?? []) items.push({
    id: bookmark.id,
    title: displayTitle(bookmark),
    detail: hostOf(bookmark.url),
    kind: "Bookmark",
    keywords: `${bookmark.url} ${bookmark.note} ${bookmark.resolved_title}`,
    onOpen: () => void navigate(`/bookmarks/${bookmark.id}`),
  });
  return <GlobalSearch items={items} />;
}
