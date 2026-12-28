import type { Methods, SessionInfo } from "@twodb/agent-chat/api";
import { useAnyHost, useToasts, type Me, type Space } from "@twodb/app-kit";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useNavigate } from "react-router";
import type { FolderInfo, Overview } from "../api/decode.ts";
import type { DecodeHost, WorkerPlace } from "../host.ts";
import { nameOf, needsUser, noticeOf, type Placed } from "../lib/order.ts";
import { Worker, type WorkerState } from "../lib/worker.ts";

interface Decode {
  host: DecodeHost;
  me?: Me;
  spaces: Space[];
  /** What the workspace shares. Missing without the hub. */
  shared?: Overview;
  /** Those that can be reached from here. */
  workers: readonly Worker[];
  /** Of the hub, but not reachable from here. */
  others: readonly WorkerPlace[];
  /** All sessions of all workers. */
  sessions: readonly Placed[];
  /** Without those in folders of a space that is not selected. Folders that the hub does not know are always there. */
  shown: readonly Placed[];
  /** Not all workers were tried yet, so there may be more sessions. */
  connecting: boolean;
  /** Workers without a connection at the moment. */
  lost: ReadonlySet<string>;
  /** What all addresses begin with. */
  base: string;
  /** What needs the user. */
  count: number;
}
const Context = createContext<Decode | null>(null);
export const useDecode = () => useContext(Context)!;

/** What the hub knows of a folder, and how it is called. A folder that the hub does not know has the name of the one on the disk. */
export function useFolders() {
  const { shared } = useDecode();
  return useMemo(() => {
    const by = new Map<string, FolderInfo>(shared?.folders.map((f) => [`${f.folder.worker_id} ${f.folder.path}`, f]));
    const of = (worker: string, path: string) => by.get(`${worker} ${path}`);
    return { of, name: (worker: string, path: string) => of(worker, path)?.folder.title ?? nameOf(path) };
  }, [shared?.folders]);
}

/** Goes to a page of Decode, such as `/settings`. */
export function useGo() {
  const { base } = useDecode();
  const navigate = useNavigate();
  return useCallback((path: string, more?: { replace?: boolean }) => void navigate(base + path || "/", more), [base, navigate]);
}
export const sessionPath = (worker: string, session: string, part = "") => `/s/${encodeURIComponent(worker)}/${encodeURIComponent(session)}${part && `/${part}`}`;

export function DecodeProvider({ host, me, spaces, shared, base, children }: Pick<Decode, "host" | "me" | "spaces" | "shared" | "base"> & { children: ReactNode }) {
  const router = useNavigate();
  const navigate = useCallback((path: string) => void router(base + path), [router, base]);
  const all = useMemo(() => {
    const own = host.own.map((w) => ({ place: w, here: true }));
    const known = new Set(host.own.map((w) => w.id));
    const rest = (shared?.workers ?? []).filter((w) => !known.has(w.id) && w.user_id === me?.user).map((w) => ({ place: { id: w.id as string, name: w.name, commands: w.commands }, here: host.reaches({ id: w.id, name: w.name, commands: w.commands, address: w.address }) }));
    return [...own, ...rest];
  }, [host, shared?.workers, me?.user]);

  /** A worker keeps its connection when others come or go. */
  const kept = useRef(new Map<string, Worker>());
  const [workers, setWorkers] = useState<readonly Worker[]>();
  const key = all.filter((w) => w.here).map((w) => `${w.place.id} ${w.place.name} ${w.place.commands}`).join("\n");
  useEffect(() => {
    const old = kept.current;
    const next = new Map<string, Worker>();
    for (const { place } of all.filter((w) => w.here)) {
      const w = old.get(place.id);
      if (w && w.place.name === place.name && w.place.commands === place.commands) next.set(place.id, w);
      else {
        const made = new Worker(place, host);
        made.start();
        next.set(place.id, made);
      }
    }
    for (const [id, w] of old) if (next.get(id) !== w) w.end();
    kept.current = next;
    setWorkers([...next.values()]);
  }, [host, key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => {
    for (const w of kept.current.values()) w.end();
    kept.current = new Map();
  }, []);

  // A phone ends connections soon after the app was left, and says so late. So look at once, and do not wait for the next try.
  useEffect(() => {
    const look = () => {
      if (document.visibilityState === "visible") for (const w of kept.current.values()) w.look();
    };
    document.addEventListener("visibilitychange", look);
    window.addEventListener("online", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("online", look);
    };
  }, []);

  const states = useStates(workers ?? NO_WORKERS);
  const connecting = !workers || states.some((s) => s.link === "connecting");
  const sessions = useMemo(() => (workers ?? NO_WORKERS).flatMap((w, i) => [...(states[i]?.sessions.values() ?? [])].map((session) => ({ worker: w.place.id, session, gone: states[i]!.link !== "open" }))), [workers, states]);

  // Addresses for notifications change, so the server is told again each time.
  useEffect(() => void host.push?.state().catch(() => {}), [host]);
  useEffect(() => host.onOpen?.((path) => navigate(path)), [host, navigate]);

  const shown = useMemo(() => {
    const hidden = new Set(shared?.folders.filter((f) => spaces.length && !spaces.some((s) => s.id === f.space)).map((f) => `${f.folder.worker_id} ${f.folder.path}`));
    return sessions.filter((p) => !hidden.has(`${p.worker} ${p.session.folder}`));
  }, [sessions, shared?.folders, spaces]);
  const lost = useMemo(() => new Set((workers ?? NO_WORKERS).filter((_, i) => states[i]!.link === "lost").map((w) => w.place.id)), [workers, states]);
  const count = needsUser(shown);
  useEffect(() => host.badge?.(count), [host, count]);
  useEffect(() => {
    const ends = (workers ?? NO_WORKERS).map((w) =>
      w.onSession((now, before) => {
        const n = noticeOf(now, before);
        const path = sessionPath(w.place.id, now.id);
        // The one that is open in front is seen anyway.
        if (n && !(document.hasFocus() && decodeURI(location.pathname).includes(decodeURI(path)))) host.notify?.(n.title, n.text, () => navigate(path));
      }),
    );
    return () => ends.forEach((e) => e());
  }, [workers, host, navigate]);

  const value = useMemo<Decode>(() => ({ host, me, spaces, shared, base, count, lost, shown, connecting, workers: workers ?? NO_WORKERS, others: all.filter((w) => !w.here).map((w) => w.place), sessions }), [host, me, spaces, shared, base, count, lost, shown, connecting, workers, all, sessions]);
  return <Context value={value}>{children}</Context>;
}

const NO_WORKERS: readonly Worker[] = [];
function useStates(workers: readonly Worker[]): readonly WorkerState[] {
  const last = useRef<readonly WorkerState[]>([]);
  const watch = useCallback((tell: () => void) => {
    const ends = workers.map((w) => w.watch(tell));
    return () => ends.forEach((e) => e());
  }, [workers]);
  return useSyncExternalStore(watch, () => {
    const now = workers.map((w) => w.now());
    if (now.length !== last.current.length || now.some((s, i) => s !== last.current[i])) last.current = now;
    return last.current;
  });
}
export const useWorkerState = (w: Worker) => useSyncExternalStore(w.watch, w.now);

export function useWorker(id: string | undefined): Worker | undefined {
  return useDecode().workers.find((w) => w.place.id === id);
}
type Result<K extends keyof Methods> = Methods[K] extends { result: infer R } ? R : never;
/** Reads something from a worker. `every`: again after so many milliseconds. */
export function useAsk<K extends keyof Methods>(w: Worker | undefined, method: K, params: Methods[K]["params"], more: { enabled?: boolean; every?: number } = {}): UseQueryResult<Result<K>> {
  const state = useSyncExternalStore(w ? w.watch : NEVER, () => (w ? w.now().link : "lost"));
  return useQuery({ queryKey: ["worker", w?.place.id, method, params], queryFn: () => w!.call(method, params) as Promise<Result<K>>, enabled: !!w && state === "open" && more.enabled !== false, refetchInterval: more.every, staleTime: 0 });
}
const NEVER = () => () => {};
/** Reads this again. */
export function useAgain() {
  const client = useQueryClient();
  return useCallback((w: Worker, ...methods: (keyof Methods)[]) => Promise.all(methods.map((m) => client.invalidateQueries({ queryKey: ["worker", w.place.id, m] }))), [client]);
}
/** Does something at a worker. A problem is shown. */
export function useDo() {
  const { toast } = useToasts();
  return useCallback(
    <T,>(work: Promise<T>, done?: string | ((r: T) => void)) =>
      void work.then(
        (r) => (typeof done === "string" ? void toast(done) : done?.(r)),
        (e) => void toast(e instanceof Error ? e.message : "Something went wrong.", { tone: "error" }),
      ),
    [toast],
  );
}
export const useHub = () => useAnyHost();
export const childrenOf = (sessions: readonly Placed[], worker: string, id: string): SessionInfo[] => sessions.filter((p) => p.worker === worker && p.session.parent === id).map((p) => p.session);
