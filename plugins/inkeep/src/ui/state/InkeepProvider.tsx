import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { createInkeepClient, createPinWithFile, type Board, type InkeepClient, type Pin } from "../lib/inkeep-client";

/**
 * Shared Inkeep state (ported from the webapp's TwoPinProvider, adapted to the console plugin
 * host: no own router/auth — the view is a small state machine driven by the sidebar, and all
 * data goes through the RPC client.
 */

export type ViewKind = { kind: "all" } | { kind: "board"; boardId: string } | { kind: "bookmarks" } | { kind: "settings" } | { kind: "deleted" };

interface InkeepState {
  client: InkeepClient;
  view: ViewKind;
  setView: (v: ViewKind) => void;
  boards: Board[];
  boardsLoading: boolean;
  boardsError: string | null;
  reloadBoards: () => Promise<void>;
  createBoard: (name: string, description?: string) => Promise<void>;
  deleteBoard: (id: string) => Promise<void>;
  selectedBoard: Board | undefined;
  pins: Pin[];
  pinsLoading: boolean;
  pinsError: string | null;
  activeTag: string | undefined;
  setActiveTag: (tag: string | undefined) => void;
  reloadPins: () => Promise<void>;
  createPin: (input: {
    boardId: string;
    url?: string | null;
    note?: string;
    title?: string;
    mediaBase64?: string;
    mediaContentType?: string;
    tags?: string[];
  }) => Promise<unknown>;
  /** Media upload: reserve → presigned PUT (or base64 fallback) → pin, then refresh. */
  createPinFromFile: (input: { boardId: string; title?: string; note?: string; tags?: string[] }, file: File) => Promise<unknown>;
  updatePin: (id: string, patch: { boardId?: string; title?: string | null; description?: string | null; note?: string | null; tags?: string[] }) => Promise<unknown>;
  refreshPin: (id: string) => Promise<unknown>;
  deletePin: (id: string) => Promise<unknown>;
  createBoardOpen: boolean;
  setCreateBoardOpen: (open: boolean) => void;
}

const InkeepContext = createContext<InkeepState | null>(null);

export function useInkeep(): InkeepState {
  const ctx = useContext(InkeepContext);
  if (!ctx) throw new Error("useInkeep must be used inside <InkeepProvider>");
  return ctx;
}

export function InkeepProvider({ host, children }: { host: ConsolePluginContext; children: ReactNode }) {
  const client = useMemo(() => createInkeepClient(host), [host]);
  const [view, setView] = useState<ViewKind>({ kind: "all" });
  const [boards, setBoards] = useState<Board[]>([]);
  const [boardsLoading, setBoardsLoading] = useState(true);
  const [boardsError, setBoardsError] = useState<string | null>(null);
  const [pins, setPins] = useState<Pin[]>([]);
  const [pinsLoading, setPinsLoading] = useState(true);
  const [pinsError, setPinsError] = useState<string | null>(null);
  const [activeTag, setActiveTag] = useState<string | undefined>(undefined);
  const [createBoardOpen, setCreateBoardOpen] = useState(false);

  const boardId = view.kind === "board" ? view.boardId : undefined;
  const selectedBoard = useMemo(() => boards.find((b) => b.id === boardId), [boards, boardId]);

  const reloadBoards = useCallback(async () => {
    try {
      setBoardsError(null);
      setBoards(await client.listBoards());
    } catch (err) {
      setBoardsError((err as Error).message);
    } finally {
      setBoardsLoading(false);
    }
  }, [client]);

  const reloadPins = useCallback(async () => {
    setPinsLoading(true);
    try {
      setPinsError(null);
      setPins(await client.listPins(boardId, activeTag));
    } catch (err) {
      setPinsError((err as Error).message);
    } finally {
      setPinsLoading(false);
    }
  }, [client, boardId, activeTag]);

  useEffect(() => {
    void reloadBoards();
  }, [reloadBoards]);

  useEffect(() => {
    void reloadPins();
  }, [reloadPins]);

  const createBoard = useCallback(
    async (name: string, description?: string) => {
      const board = await client.createBoard({ name, description });
      setBoards((prev) => [...prev, board]);
    },
    [client],
  );

  const deleteBoard = useCallback(
    async (id: string) => {
      await client.deleteBoard(id);
      setBoards((prev) => prev.filter((b) => b.id !== id));
      setView((v) => (v.kind === "board" && v.boardId === id ? { kind: "all" } : v));
    },
    [client],
  );

  const createPin = useCallback(
    async (input: Parameters<InkeepClient["createPin"]>[0]) => {
      await client.createPin(input);
      await Promise.all([reloadPins(), reloadBoards()]);
    },
    [client, reloadPins, reloadBoards],
  );

  const createPinFromFile = useCallback(
    async (input: { boardId: string; title?: string; note?: string; tags?: string[] }, file: File) => {
      await createPinWithFile(client, input, file);
      await Promise.all([reloadPins(), reloadBoards()]);
    },
    [client, reloadPins, reloadBoards],
  );

  const updatePin = useCallback(
    async (id: string, patch: Parameters<InkeepClient["updatePin"]>[1]) => {
      await client.updatePin(id, patch);
      await reloadPins();
    },
    [client, reloadPins],
  );

  const refreshPin = useCallback(
    async (id: string) => {
      await client.refreshPin(id);
      await reloadPins();
    },
    [client, reloadPins],
  );

  const deletePin = useCallback(
    async (id: string) => {
      await client.deletePin(id);
      await Promise.all([reloadPins(), reloadBoards()]);
    },
    [client, reloadPins, reloadBoards],
  );

  const setViewTag = useCallback((tag: string | undefined) => {
    setActiveTag(tag);
  }, []);

  const value = useMemo<InkeepState>(
    () => ({
      client,
      view,
      setView,
      boards,
      boardsLoading,
      boardsError,
      reloadBoards,
      createBoard,
      deleteBoard,
      selectedBoard,
      pins,
      pinsLoading,
      pinsError,
      activeTag,
      setActiveTag: setViewTag,
      reloadPins,
      createPin,
      createPinFromFile,
      updatePin,
      refreshPin,
      deletePin,
      createBoardOpen,
      setCreateBoardOpen,
    }),
    [
      client,
      view,
      boards,
      boardsLoading,
      boardsError,
      reloadBoards,
      createBoard,
      deleteBoard,
      selectedBoard,
      pins,
      pinsLoading,
      pinsError,
      activeTag,
      setViewTag,
      reloadPins,
      createPin,
      createPinFromFile,
      updatePin,
      refreshPin,
      deletePin,
      createBoardOpen,
    ],
  );

  return <InkeepContext.Provider value={value}>{children}</InkeepContext.Provider>;
}
