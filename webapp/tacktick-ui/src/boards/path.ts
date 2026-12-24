import type { BoardRow } from "../api/tacktick.ts";

/** Where a board opens. */
export const boardPath = (b: Pick<BoardRow, "prefix" | "mode">, view = b.mode === "todo" ? "list" : "columns") => `/board/${b.prefix}/${view}`;
