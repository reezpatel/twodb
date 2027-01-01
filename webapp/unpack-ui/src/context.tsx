import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { HostProvider, ToastProvider, newId, codeOf } from "@twodb/app-kit";
import { UNSAFE_LocationContext, useLocation, useNavigate } from "react-router";
import { inventoryData, prepareBin, prepareItem, prepareLocation, detailsOf } from "./data.ts";
import { wedgeKey, type ScanMode } from "./domain.ts";
import type { BinRow, InventoryData, InventoryRows, ItemRow, LocationRow, Me, UnpackProps } from "./types.ts";

export interface ScanRequest { key?: number; mode?: ScanMode; target?: LocationRow; pick?: (code: string | null) => void; title?: string; hint?: string }
export interface RouterLike { path: string; search: string; go(to: string, replace?: boolean): void }
export interface UnpackContextValue {
  host: UnpackProps["host"]; data: InventoryData; me: Me; base: string; rows: InventoryRows | undefined;
  above?: React.ReactNode; notice?: React.ReactNode; links?: UnpackProps["links"]; offline?: boolean; openAccount?: () => void;
  path: string; query: URLSearchParams; href(to: string): string; go(to: string, replace?: boolean): void;
  refresh(): Promise<void>; error: unknown; retry(): void;
  saveItem(item: ItemRow): Promise<ItemRow>; saveLocation(location: LocationRow): Promise<LocationRow>; saveBin(bin: BinRow): Promise<BinRow>;
  adjust(item: ItemRow, deltaMilli: number, reason: string): Promise<ItemRow>;
  newLabel(note: string): Promise<string>;
  newLabels(count: number, note: string): Promise<import("./types.ts").LabelBatch>;
  scan(mode?: ScanMode, target?: LocationRow): void; pick(title: string, hint?: string): Promise<string | null>;
}
function normalizeInventory(rows: InventoryRows): InventoryRows {
  return { ...rows, bins: rows.bins ?? [], bin_items: rows.bin_items ?? [], items: rows.items.map((item) => ({ ...item, quantity_milli: item.quantity_milli ?? 0, details: detailsOf(item) })), locations: rows.locations.map((location) => ({ ...location, photo: location.photo ?? location.details?.photo ?? null, details: { ...(location.details ?? {}), description: location.details?.description ?? "", color: location.details?.color ?? null, code: location.details?.code ?? null } })) };
}
export const UnpackContext = createContext<UnpackContextValue | null>(null);
export const useUnpack = () => { const value = useContext(UnpackContext); if (!value) throw new Error("useUnpack outside Unpack"); return value };
export const read = (key: string) => { try { return localStorage.getItem(key) } catch { return null } };
export const write = (key: string, value: string) => { try { localStorage.setItem(key, value) } catch { /* disabled storage */ } };

function Inner({ router, ...props }: UnpackProps & { router: RouterLike; children: ReactNode }) {
  const { host, me, base = "" } = props, data = useMemo(() => inventoryData(host), [host]);
  const client = useQueryClient();
  const snapshot = useQuery({ queryKey: ["unpack", "inventory"], queryFn: async () => normalizeInventory(await data.inventory()), refetchOnWindowFocus: false });
  const [request, setRequest] = useState<ScanRequest | null>(null);
  const refresh = useCallback(async () => { await client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] === "unpack" }) }, [client]);
  useEffect(() => host.onChange(() => void refresh()), [host, refresh]);
  useEffect(() => {
    if (request) return;
    let buffer = "", last = 0;
    const key = (event: KeyboardEvent) => {
      const target = document.activeElement;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target as HTMLElement | null)?.isContentEditable || event.ctrlKey || event.metaKey || event.altKey) return;
      const now = performance.now(), result = wedgeKey(buffer, event.key, now - last); buffer = result.buffer; last = now;
      if (result.scan) { event.preventDefault(); router.go(`/c/${encodeURIComponent(result.scan)}`) }
    };
    window.addEventListener("keydown", key, true); return () => window.removeEventListener("keydown", key, true);
  }, [request, router]);
  const saveItem = useCallback(async (input: ItemRow) => {
    const previous = snapshot.data?.items.find((i) => i.id === input.id), item = prepareItem(input, me.user);
    if (previous && (previous.quantity !== item.quantity || previous.quantity_milli !== item.quantity_milli)) await data.changeQuantity(item.id, item.quantity * 1000 + item.quantity_milli - previous.quantity * 1000 - previous.quantity_milli, "editor");
    await data.saveItem({ ...item, edited_at: Date.now() });
    await refresh();
    return snapshot.data?.items.find((i) => i.id === item.id) ?? item;
  }, [data, me.user, refresh, snapshot.data]);
  const saveLocation = useCallback(async (input: LocationRow) => { const saved = await data.saveLocation(prepareLocation(input)); await refresh(); return saved }, [data, refresh]);
  const saveBin = useCallback(async (input: BinRow) => { const saved = await data.saveBin(prepareBin(input, me.user)); await refresh(); return saved }, [data, me.user, refresh]);
  const adjust = useCallback(async (item: ItemRow, deltaMilli: number, reason: string) => { const next = await data.changeQuantity(item.id, deltaMilli, reason); await refresh(); return next }, [data, refresh]);
  const newLabels = useCallback(async (count: number, note: string) => {
    const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ", wanted = Math.max(1, Math.min(1000, Math.trunc(count)));
    for (let attempt = 0; attempt < 20; attempt++) {
      const random = crypto.getRandomValues(new Uint8Array(wanted * 12)); let codes: string[] = [];
      let at = 0;
      for (let i = 0; i < wanted; i++) {
        let code = "";
        while (code.length < 6 && at < random.length) { const n = random[at++]!; if (n < 224) code += alphabet[n % 32] }
        if (code.length !== 6) { codes = []; break }
        codes.push(code);
      }
      if (codes.length !== wanted || new Set(codes).size !== wanted) continue;
      try { return await data.generateLabels(newId<"LabelBatchRow">(), codes, wanted, note) }
      catch (error) { if (codeOf(error) !== "unpack.code_in_use") throw error }
    }
    throw new Error("Could not reserve unique labels. Try a smaller batch.");
  }, [data]);
  const newLabel = useCallback(async (note: string) => (await newLabels(1, note)).codes[0]!, [newLabels]);
  const value: UnpackContextValue = {
    host, data, me, base, rows: snapshot.data, above: props.above, notice: props.notice, links: props.links, offline: props.offline, openAccount: props.openAccount, path: router.path, query: useMemo(() => new URLSearchParams(router.search), [router.search]),
    href: (to) => `${base.replace(/\/$/, "")}${to === "/" ? "" : to}`,
    go: router.go, refresh, error: snapshot.error, retry: () => void snapshot.refetch(), saveItem, saveLocation, saveBin, adjust, newLabel, newLabels,
    scan: (mode, target) => setRequest({ mode, target, key: Date.now() + Math.random() }), pick: (title, hint) => new Promise((pick) => setRequest({ title, hint, pick, key: Date.now() + Math.random() })),
  };
  return <UnpackContext value={value}>{props.children}<ScanHost request={request} close={() => setRequest(null)} /></UnpackContext>;
}
function ScanHost({ request, close }: { request: ScanRequest | null; close(): void }) {
  const [Scanner, setScanner] = useState<React.ComponentType<{ request: ScanRequest; close(): void }> | null>(null);
  useEffect(() => { if (request) { setScanner(null); void import("./Scanner.tsx").then((m) => setScanner(() => m.Scanner)) } }, [request?.key]);
  return request && Scanner ? <Scanner request={request} close={close} /> : null;
}
/** Only this isolated mode writes history. Hub/native host integrations can provide their own router. */
function RootRouter({ base, initial, children }: { base: string; initial?: string; children(router: RouterLike): ReactNode }) {
  const readUrl = () => { const url = new URL(initial ?? window.location.href, window.location.origin), prefix = base.replace(/\/$/, ""); return { path: url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) || "/" : "/", search: url.search } };
  const [at, setAt] = useState(readUrl);
  const go = useCallback((to: string, replace = false) => {
    const url = new URL(to, `https://unpack.invalid${base.replace(/\/$/, "")}/`), prefix = base.replace(/\/$/, "");
    const path = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) || "/" : url.pathname;
    setAt({ path, search: url.search }); window.history[replace ? "replaceState" : "pushState"]({}, "", `${prefix}${path === "/" ? "" : path}${url.search}`);
  }, [base]);
  useEffect(() => { const pop = () => setAt(readUrl()); window.addEventListener("popstate", pop); return () => window.removeEventListener("popstate", pop) }, [base, initial]);
  return <>{children({ ...at, go })}</>;
}
function WithOuter({ base, children }: { base: string; children(router: RouterLike): ReactNode }) {
  const location = useLocation(), navigate = useNavigate(), prefix = base.replace(/\/$/, "");
  const path = location.pathname.startsWith(prefix) ? location.pathname.slice(prefix.length) || "/" : "/";
  return <>{children(useMemo(() => ({ path, search: location.search, go: (to, replace = false) => void navigate(prefix + (to === "/" ? "" : to), { replace }) }), [path, location.search, navigate, prefix]))}</>;
}
function RouterSwitch({ base, initial, children }: { base: string; initial?: string; children(router: RouterLike): ReactNode }) {
  const outer = useContext(UNSAFE_LocationContext);
  return outer ? <WithOuter base={base}>{children}</WithOuter> : <RootRouter key={initial} base={base} initial={initial}>{children}</RootRouter>;
}
export function Unpack({ base = "", ...props }: UnpackProps) {
  return <HostProvider host={props.host}><ToastProvider><RouterSwitch base={base} initial={props.url}>{(router) => <Inner {...props} base={base} router={router}><Shell /></Inner>}</RouterSwitch></ToastProvider></HostProvider>;
}
import { Shell } from "./Shell.tsx";
