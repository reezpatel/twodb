import { createContext, useContext, type ReactNode } from "react";
import type { Board, BoardConfig } from "./types";

export interface BoardCtx {
  board: Board;
  config: BoardConfig;
  status: (id: string | null | undefined) => BoardConfig["statuses"][number] | undefined;
  type: (id: string | null | undefined) => BoardConfig["ticketTypes"][number] | undefined;
  label: (id: string) => BoardConfig["labels"][number] | undefined;
}
const Ctx = createContext<BoardCtx | null>(null);

export function BoardProvider({ board, config, children }: { board: Board; config: BoardConfig; children: ReactNode }) {
  const value: BoardCtx = {
    board,
    config,
    status: (id) => config.statuses.find((s) => s.id === id),
    type: (id) => config.ticketTypes.find((s) => s.id === id),
    label: (id) => config.labels.find((l) => l.id === id),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useBoardCtx(): BoardCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useBoardCtx outside BoardProvider");
  return v;
}
