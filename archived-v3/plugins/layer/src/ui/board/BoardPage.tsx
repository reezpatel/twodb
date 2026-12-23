import { lazy, Suspense } from "react";
import { buildHref } from "../lib/host-router";
import { useLayer } from "../lib/layer-context";
import { useBoardPage } from "./hooks/useBoardPage";

// Each editor is a big dependency tree (SVG canvas / CodeMirror + Mermaid): load only the one this board needs.
const BoardDiagram = lazy(() => import("../board-diagram/BoardDiagram").then((m) => ({ default: m.BoardDiagram })));
const BoardDoc = lazy(() => import("../board-doc/BoardDoc").then((m) => ({ default: m.BoardDoc })));

export function BoardPage(props: { boardId: string; sidebar?: { open: boolean; onToggle(): void } }) {
  const { api, host } = useLayer();
  const { board, error, rename } = useBoardPage(api, props.boardId);
  const back = (
    <a href={buildHref(host.basePath, "/")} className="underline">
      Back to boards
    </a>
  );
  if (error)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-ink-muted">
        <div>{error === "board_not_found" || error === "404" ? "This board doesn't exist, or isn't in your workspace." : error}</div>
        {back}
      </div>
    );
  if (!board) return <div className="p-6 text-ink-muted">Loading…</div>;
  const editorProps = { boardId: board.id, name: board.name, sidebar: props.sidebar, onRename: (n: string) => void rename(n) };
  return (
    <Suspense fallback={<div className="p-6 text-ink-muted">Loading editor…</div>}>
      {board.kind === "doc" ? <BoardDoc key={board.id} {...editorProps} /> : <BoardDiagram key={board.id} {...editorProps} />}
    </Suspense>
  );
}

