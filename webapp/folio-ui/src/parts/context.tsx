import { useQueryClient } from "@tanstack/react-query";
import { codeOf, messageOf, newId, useToasts, type Me, type Member, type Space } from "@twodb/app-kit";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useNavigate } from "react-router";
import type { Overview, PageInfo } from "../api/folio.ts";
import type { Area, Host } from "../host.ts";
import { compare } from "../lib/order.ts";
import { OpenPages, setNow, type PagesState } from "../lib/pages.ts";
import { nameOf, put, Tree, type PageId, type Target } from "../lib/tree.ts";
import { Uploads } from "../lib/uploads.ts";
import { changed, START, useHost } from "./data.ts";

/** What is done to pages from any place. */
export interface PageActions {
  create: (parent: PageId | null, title?: string) => Promise<PageInfo | undefined>;
  /** Everything below it as well. */
  copy: (from: PageInfo, to?: { parent: PageId | null; fromTemplate: true }) => Promise<PageInfo | undefined>;
  move: (id: PageId, to: Target) => void;
  template: (page: PageInfo, on: boolean) => void;
  trash: (page: PageInfo) => void;
  favorite: (id: PageId, on: boolean) => void;
  moveFavorite: (id: PageId, before?: PageId) => void;
}
interface Folio {
  host: Host;
  me: Me;
  space: Space;
  /** With titles that are being written. */
  tree: Tree;
  favorites: readonly PageInfo[];
  pages: OpenPages;
  state: PagesState;
  uploads: Uploads;
  actions: PageActions;
  /** The menu is being read, so a page that is not in it may be new. */
  reading: boolean;
  person: (id: string | undefined) => string;
  /** Goes to an address in this space, such as `/p/<id>`. */
  go: (path: string, options?: { replace?: boolean; state?: unknown }) => void;
  /** The same for a link that can be opened in a new tab. */
  addressOf: (page: PageId) => string;
  openPage: (page: PageId, newTab?: boolean) => void;
}
const Context = createContext<Folio | null>(null);
export const useFolio = () => useContext(Context)!;

export interface FolioProviderProps {
  me: Me;
  space: Space;
  base: string;
  people: Member[];
  start: Overview;
  reading: boolean;
  onError: (e: unknown) => void;
  children: ReactNode;
}
export function FolioProvider({ me, space, base, people, start, reading, onError, children }: FolioProviderProps) {
  const host = useHost();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { toast } = useToasts();

  /** Changes of the menu that are on their way. Until they are there, it is not read again, as they would jump back. */
  const [changes] = useState(() => ({ open: 0, missed: false }));
  const readStart = useCallback(() => (changes.open ? void (changes.missed = true) : void changed(client, "start")), [client, changes]);
  const patch = useCallback((edit: (o: Overview) => Overview) => client.setQueryData<Overview>(START, (o) => o && edit(o)), [client]);
  const change = useCallback(
    async <T,>(edit: ((o: Overview) => Overview) | undefined, call: () => Promise<T>): Promise<T | undefined> => {
      changes.open++;
      await client.cancelQueries({ queryKey: START });
      if (edit) patch(edit);
      try {
        return await call();
      } catch (e) {
        changes.missed = true;
        onError(e);
        toast(messageOf(e), { tone: "error" });
      } finally {
        changes.open--;
        if (!changes.open && changes.missed) (changes.missed = false), readStart();
      }
    },
    [changes, client, patch, onError, toast, readStart],
  );

  const [pages] = useState(
    () =>
      new OpenPages({
        host,
        onNews: (areas: Area[]) => {
          if (areas.includes("start")) readStart();
          const others = areas.filter((a) => a !== "start");
          for (const a of others) void client.invalidateQueries({ queryKey: [a] });
        },
        onNamed: (p) => patch((o) => ({ ...o, pages: o.pages.map((x) => (x.id === p.id ? p : x)) })),
        onError,
        onNotice: (text) => toast(text),
      }),
  );
  const [uploads] = useState(() => new Uploads(host, (on) => pages.setBusy("files", on)));
  useEffect(() => {
    const [end, forget] = [pages.start(), setNow(pages)];
    // The browser then asks whether to leave.
    const leave = (e: BeforeUnloadEvent) => void (pages.hasUnsaved() && e.preventDefault());
    const look = () => void (document.visibilityState === "visible" ? pages.tryNow() : pages.save());
    addEventListener("beforeunload", leave);
    addEventListener("online", pages.tryNow);
    document.addEventListener("visibilitychange", look);
    return () => {
      end();
      forget();
      removeEventListener("beforeunload", leave);
      removeEventListener("online", pages.tryNow);
      document.removeEventListener("visibilitychange", look);
    };
  }, [pages]);
  const state = useSyncExternalStore(pages.subscribe, pages.get);

  const { named } = state;
  const tree = useMemo(() => new Tree(named.size ? start.pages.map((p) => (named.has(p.id) ? { ...p, ...named.get(p.id) } : p)) : start.pages), [start.pages, named]);
  useEffect(() => pages.read(new Map(start.pages.map((p) => [p.id, p]))), [pages, start.pages]);
  const stars = useMemo(() => start.favorites.toSorted((a, b) => compare(a.place, b.place) || compare(a.page, b.page)).filter((f) => tree.byId.has(f.page)), [start.favorites, tree]);
  const favorites = useMemo(() => stars.map((f) => tree.byId.get(f.page)!), [stars, tree]);

  const go = useCallback((path: string, options?: { replace?: boolean; state?: unknown }) => void navigate(base + path, options), [navigate, base]);
  const addressOf = useCallback((page: PageId) => host.addressOf(`p/${page}`), [host]);
  const openPage = useCallback((page: PageId, newTab?: boolean) => (newTab ? void window.open(addressOf(page), "_blank", "noopener") : go(`/p/${page}`)), [addressOf, go]);

  const actions = useMemo((): PageActions => {
    const with_ = (p: PageInfo) => (o: Overview) => ({ ...o, pages: [...o.pages.filter((x) => x.id !== p.id), p] });
    const edited = (id: PageId, part: Partial<PageInfo>) => (o: Overview) => ({ ...o, pages: o.pages.map((p) => (p.id === id ? { ...p, ...part } : p)) });
    /** Usually only the page itself, but equal places next to it have to change too. */
    const moves = (id: PageId, { parent, before }: Target) => [...put(tree.children(parent), id, before)].sort(([a], [b]) => Number(a === id) - Number(b === id));
    const starred = (id: PageId, before?: PageId) => {
      const places = put(stars.map((f) => ({ id: f.page, place: f.place })), id, before);
      void change(
        (o) => ({ ...o, favorites: [...o.favorites.filter((f) => !places.has(f.page)), ...[...places].map(([page, place]) => ({ page, place }))] }),
        async () => {
          for (const [page, place] of places) await host.call("folio.favorite.set", { page, place });
        },
      );
    };
    return {
      async create(parent, title = "") {
        const id = newId<"Page">();
        const page = await change(undefined, () => host.call("folio.page.create", { id, parent, title, icon: "", place: put(tree.children(parent), id).get(id)! }));
        if (page) patch(with_(page));
        return page;
      },
      async copy(from, to) {
        const id = newId<"Page">();
        const parent = to ? to.parent : tree.parentOf(from);
        const all = tree.children(parent);
        const before = to ? undefined : all[all.findIndex((p) => p.id === from.id) + 1]?.id;
        // What is being written goes along.
        await pages.save();
        const place = put(all, id, before).get(id)!;
        const page = await change(undefined, () => host.call("folio.page.copy", { from: from.id, id, parent, place, rows: true }));
        if (!page) return;
        patch(with_(page));
        void changed(client, "start");
        return page;
      },
      move(id, to) {
        const places = moves(id, to);
        void change(
          (o) => places.reduce((all, [p, place]) => edited(p, p === id ? { place, parent: to.parent } : { place })(all), o),
          async () => {
            for (const [p, place] of places) await host.call("folio.page.move", { id: p, parent: to.parent, place, agreed: 0 });
          },
        );
      },
      template: (p, on) => void change(edited(p.id, { template: on }), () => host.call("folio.page.change", { id: p.id, template: on })).then((done) => done && on && toast("“New page” offers it as a template now.")),
      trash(page) {
        const { id } = page;
        void (async () => {
          await pages.find(id)?.flush();
          const done = await change(
            (o) => ({ ...o, pages: o.pages.filter((p) => !tree.isIn(p.id, id)) }),
            () => host.call("folio.page.trash", { ids: [id] }).then(() => true),
          );
          if (!done) return;
          void client.invalidateQueries({ queryKey: ["trash"] });
          toast(`“${nameOf(page)}” is in the trash.`, {
            action: {
              label: "Undo",
              run: () =>
                void host.call("folio.page.restore", { ids: [id] }).then(
                  () => changed(client, "start", "trash"),
                  (e) => toast(messageOf(e), { tone: "error" }),
                ),
            },
          });
        })();
      },
      favorite: (id, on) => (on ? starred(id) : void change((o) => ({ ...o, favorites: o.favorites.filter((f) => f.page !== id) }), () => host.call("folio.favorite.set", { page: id }))),
      moveFavorite: starred,
    };
  }, [host, client, tree, stars, change, patch, pages, toast]);

  const person = useCallback((id: string | undefined) => (id === me.user ? "You" : (people.find((p) => p.user === id)?.name ?? "Somebody")), [people, me.user]);
  const value = useMemo((): Folio => ({ host, me, space, tree, favorites, pages, state, uploads, actions, reading, person, go, addressOf, openPage }), [host, me, space, tree, favorites, pages, state, uploads, actions, reading, person, go, addressOf, openPage]);
  return <Context value={value}>{children}</Context>;
}
/** Whether an error only says that there is no network. */
export const isOffline = (e: unknown) => codeOf(e) === "offline";
