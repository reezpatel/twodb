import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { createInkeepClient, createPinWithFiles, type Board, type InkeepClient, type Pin } from "../lib/inkeep-client";
import { hostHref, selectedPinFromRoute, useInkeepRoute, viewFromRoute } from "../lib/route";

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
  createPin: (input: { boardId: string; url?: string | null; note?: string; title?: string; tags?: string[] }) => Promise<unknown>;
  /** Media upload: N × (reserve → presigned PUT) → one pin with all files, then refresh. */
  createPinFromFiles: (input: { boardId: string; title?: string; note?: string; tags?: string[] }, files: File[]) => Promise<unknown>;
  updatePin: (
    id: string,
    patch: { boardId?: string; title?: string | null; description?: string | null; note?: string | null; tags?: string[] },
  ) => Promise<unknown>;
  refreshPin: (id: string) => Promise<unknown>;
  selectedPinId: string | null;
  selectedPin: Pin | null;
  selectedPinLoading: boolean;
  selectedPinError: string | null;
  openPin: (id: string) => void;
  closePin: () => void;
  retrySelectedPin: () => void;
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
  const callRef = useRef(host.call);
  callRef.current = host.call;
  const client = useMemo(() => createInkeepClient({ call: (method, payload) => callRef.current(method, payload) }), []);
  const route = useInkeepRoute(host);
  const selectedPinId = selectedPinFromRoute(route.routePath) ?? null;
  const [view, setView] = useState<ViewKind>(() => viewFromRoute(route.routePath));
  const [boards, setBoards] = useState<Board[]>([]);
  const [boardsLoading, setBoardsLoading] = useState(true);
  const [boardsError, setBoardsError] = useState<string | null>(null);
  const [pins, setPins] = useState<Pin[]>([]);
  const [pinsLoading, setPinsLoading] = useState(true);
  const [pinsError, setPinsError] = useState<string | null>(null);
  const [activeTag, setActiveTag] = useState<string | undefined>(undefined);
  const [createBoardOpen, setCreateBoardOpen] = useState(false);
  const [selectedPin, setSelectedPin] = useState<Pin | null>(null);
  const [selectedPinLoading, setSelectedPinLoading] = useState(false);
  const [selectedPinError, setSelectedPinError] = useState<string | null>(null);
  const [pinRequestVersion, setPinRequestVersion] = useState(0);
  const pinsRequest = useRef(0);
  const currentSelection = useRef<string | null>(null);
  currentSelection.current = selectedPinId;

  const openPin = useCallback((id: string) => route.navigate(boardIdFromView(viewFromRoute(route.routePath)), id), [route.navigate, route.routePath]);
  const closePin = useCallback(() => route.navigate(boardIdFromView(viewFromRoute(route.routePath)), undefined, true), [route.navigate, route.routePath]);
  const retrySelectedPin = useCallback(() => setPinRequestVersion((version) => version + 1), []);

  useEffect(() => {
    const next = viewFromRoute(route.routePath);
    setView(next);
  }, [route.routePath]);

  useEffect(() => {
    let active = true;
    if (!selectedPinId) {
      setSelectedPin(null);
      setSelectedPinError(null);
      setSelectedPinLoading(false);
      return;
    }
    setSelectedPin(null);
    setSelectedPinLoading(true);
    setSelectedPinError(null);
    client
      .getPin(selectedPinId)
      .then((pin) => {
        if (active) setSelectedPin(pin);
      })
      .catch((cause) => {
        if (!active) return;
        setSelectedPin(null);
        setSelectedPinError(cause instanceof Error ? cause.message : "Could not load this pin");
      })
      .finally(() => {
        if (active) setSelectedPinLoading(false);
      });
    return () => {
      active = false;
    };
  }, [client, selectedPinId, pinRequestVersion]);

  const boardId = view.kind === "board" ? view.boardId : undefined;
  const navigateView = useCallback(
    (next: ViewKind) => {
      setActiveTag(undefined);
      if (next.kind === "all" || next.kind === "board") route.navigate(next.kind === "board" ? next.boardId : undefined);
      else host.navigate(hostHref(host.basePath, `/${next.kind}`));
      setView(next);
    },
    [route.navigate, host.navigate, host.basePath],
  );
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
    const request = ++pinsRequest.current;
    setPinsLoading(true);
    try {
      const pins = await client.listPins(boardId, activeTag);
      if (request !== pinsRequest.current) return;
      setPinsError(null);
      setPins(pins);
    } catch (err) {
      if (request === pinsRequest.current) setPinsError((err as Error).message);
    } finally {
      if (request === pinsRequest.current) setPinsLoading(false);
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

  const createPinFromFiles = useCallback(
    async (input: { boardId: string; title?: string; note?: string; tags?: string[] }, files: File[]) => {
      await createPinWithFiles(client, input, files);
      await Promise.all([reloadPins(), reloadBoards()]);
    },
    [client, reloadPins, reloadBoards],
  );

  const updatePin = useCallback(
    async (id: string, patch: Parameters<InkeepClient["updatePin"]>[1]) => {
      const updated = await client.updatePin(id, patch);
      if (currentSelection.current === id) {
        setSelectedPin(updated);
        const currentBoardId = boardIdFromView(viewFromRoute(route.routePath));
        if (patch.boardId && patch.boardId !== currentBoardId) route.navigate(patch.boardId, id);
      }
      await Promise.all([reloadPins(), reloadBoards()]);
    },
    [client, reloadPins, reloadBoards, selectedPinId, route.navigate, route.routePath],
  );

  const refreshPin = useCallback(
    async (id: string) => {
      const updated = await client.refreshPin(id);
      if (currentSelection.current === id) setSelectedPin(updated);
      await reloadPins();
    },
    [client, reloadPins, selectedPinId],
  );

  const deletePin = useCallback(
    async (id: string) => {
      await client.deletePin(id);
      if (currentSelection.current === id) closePin();
      await Promise.all([reloadPins(), reloadBoards()]);
    },
    [client, reloadPins, reloadBoards, selectedPinId, closePin],
  );

  const setViewTag = useCallback(
    (tag: string | undefined) => {
      setActiveTag(tag);
      if (selectedPinId) closePin();
    },
    [selectedPinId, closePin],
  );

  const value = useMemo<InkeepState>(
    () => ({
      client,
      view,
      setView: navigateView,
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
      createPinFromFiles,
      updatePin,
      refreshPin,
      selectedPinId,
      selectedPin,
      selectedPinLoading,
      selectedPinError,
      openPin,
      closePin,
      retrySelectedPin,
      deletePin,
      createBoardOpen,
      setCreateBoardOpen,
    }),
    [
      client,
      view,
      navigateView,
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
      createPinFromFiles,
      updatePin,
      refreshPin,
      selectedPinId,
      selectedPin,
      selectedPinLoading,
      selectedPinError,
      openPin,
      closePin,
      retrySelectedPin,
      deletePin,
      createBoardOpen,
    ],
  );

  return <InkeepContext.Provider value={value}>{children}</InkeepContext.Provider>;
}

function boardIdFromView(view: ViewKind): string | undefined {
  return view.kind === "board" ? view.boardId : undefined;
}
