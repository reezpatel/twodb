import { useQueryClient } from "@tanstack/react-query";
import { codeOf, messageOf, newId, useToasts, type Me, type Member, type Space } from "@twodb/app-kit";
import { FormDialog, Text } from "@twodb/blocks";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useNavigate } from "react-router";
import type { DatabaseInfo, LostProperty, Overview, PageInfo } from "../api/folio.ts";
import type { Area, Host } from "../host.ts";
import { compare } from "../lib/order.ts";
import { today } from "../lib/rows.ts";
import { OpenPages, setNow, type PagesState } from "../lib/pages.ts";
import { nameOf, put, Tree, type PageId, type Target } from "../lib/tree.ts";
import { list } from "../lib/words.ts";
import { Uploads } from "../lib/uploads.ts";
import { changedInSpace as changed, scoped, startKey, useHost } from "./data.ts";
import { withSection } from "../hub/routes.ts";

/** What is done to pages from any place. */
export interface PageActions {
  create: (parent: PageId | null, title?: string) => Promise<PageInfo | undefined>;
  /** The same for one that is made in another way, such as a database. `call` gets its place. */
  make: (id: PageId, parent: PageId | null, call: (place: string) => Promise<PageInfo>) => Promise<PageInfo | undefined>;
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
  people: readonly Member[];
  /** The database "All pages". */
  home: string;
  /** Titles of pages that are not in the menu, such as rows, and every page that ever was in it. */
  known: { titles: Map<string, string>; listed: Set<string> };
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
  const readStart = useCallback(() => (changes.open ? void (changes.missed = true) : void client.invalidateQueries({ queryKey: startKey(space.id) })), [client, changes, space.id]);
  const patch = useCallback((edit: (o: Overview) => Overview) => client.setQueryData<Overview>(startKey(space.id), (o) => o && edit(o)), [client, space.id]);
  const change = useCallback(
    async <T,>(edit: ((o: Overview) => Overview) | undefined, call: () => Promise<T>): Promise<T | undefined> => {
      changes.open++;
      await client.cancelQueries({ queryKey: startKey(space.id) });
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
    [changes, client, patch, onError, toast, readStart, space.id],
  );

  const [pages] = useState(
    () =>
      new OpenPages({
        host,
        onNews: (areas: Area[]) => {
          if (areas.includes("start")) readStart();
          const others = areas.filter((a) => a !== "start");
          for (const a of others) void client.invalidateQueries({ queryKey: ["folio-space", space.id, a] });
        },
        onNamed: (p) => patch((o) => ({ ...o, pages: o.pages.map((x) => (x.id === p.id ? p : x)) })),
        onError,
        onNotice: (text, wrong) => toast(text, wrong ? { tone: "error" } : undefined),
        onSavedView: (id, view) => client.setQueryData<DatabaseInfo>(scoped(space.id, ["database", "folio.database.get", { id }]), (d) => d && { ...d, views: d.views.map((v) => (v.id === view.id ? view : v)) }),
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
      // A provider that is closed for good must not keep writes or streams of its old space alive.
      void pages.save().then(() => pages.dispose(), () => pages.dispose());
    };
  }, [pages]);
  const state = useSyncExternalStore(pages.subscribe, pages.get);

  const { named } = state;
  const tree = useMemo(() => new Tree(named.size ? start.pages.map((p) => (named.has(p.id) ? { ...p, ...named.get(p.id) } : p)) : start.pages), [start.pages, named]);
  useEffect(() => pages.read(new Map(start.pages.map((p) => [p.id, p]))), [pages, start.pages]);
  const [known] = useState(() => ({ titles: new Map<string, string>(), listed: new Set<string>() }));
  tree.pages.forEach((p) => known.listed.add(p.id));
  const [losing, setLosing] = useState<Losing>();
  const stars = useMemo(() => start.favorites.toSorted((a, b) => compare(a.place, b.place) || compare(a.page, b.page)).filter((f) => tree.byId.has(f.page)), [start.favorites, tree]);
  const favorites = useMemo(() => stars.map((f) => tree.byId.get(f.page)!), [stars, tree]);

  const go = useCallback((path: string, options?: { replace?: boolean; state?: unknown }) => {
    const section = new URLSearchParams(location.search).get("section");
    void navigate(withSection(base, path, section), options);
  }, [navigate, base]);
  const addressOf = useCallback((page: PageId) => {
    const address = new URL(host.addressOf(`p/${page}`));
    const section = new URLSearchParams(location.search).get("section");
    if (section) address.searchParams.set("section", section);
    return address.toString();
  }, [host]);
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
    const make: PageActions["make"] = async (id, parent, call) => {
      const page = await change(undefined, () => call(put(tree.children(parent), id).get(id)!));
      // Rows of a database are not in the menu.
      if (page && (!parent || tree.byId.get(parent)?.kind !== "database")) patch(with_(page));
      else if (page) known.titles.set(page.id, page.title);
      return page;
    };
    const place = (id: PageId, to: Target, agreed: number) => {
      const places = moves(id, to);
      return change(
        (o) => places.reduce((all, [p, place]) => edited(p, p === id ? { place, parent: to.parent } : { place })(all), o),
        async () => {
          for (const [p, place] of places) await host.call("folio.page.move", { id: p, parent: to.parent, place, agreed: p === id ? agreed : 0 });
        },
      );
    };
    const isDatabase = (id: PageId | null | undefined) => !!id && tree.byId.get(id)?.kind === "database";
    return {
      make,
      create: (parent, title = "") => ((id) => make(id, parent, (place) => host.call("folio.page.create", { id, parent, title, icon: "", place })))(newId<"Page">()),
      async copy(from, to) {
        const id = newId<"Page">();
        const parent = to ? to.parent : tree.parentOf(from);
        const all = tree.children(parent);
        const before = to ? undefined : all[all.findIndex((p) => p.id === from.id) + 1]?.id;
        // What is being written goes along.
        await pages.save();
        const place = put(all, id, before).get(id)!;
        const page = await change(undefined, () => host.call("folio.page.copy", { from: from.id, id, parent, place, rows: true, today: today() }));
        if (!page) return;
        // Rows of a database are not in the menu.
        if (!isDatabase(parent)) patch(with_(page));
        else known.titles.set(page.id, page.title);
        void changed(client, space.id, "start");
        return page;
      },
      move(id, to) {
        const page = tree.byId.get(id);
        // Only there it gets other properties.
        if (!page || page.kind === "database" || page.parent === to.parent || (!isDatabase(to.parent) && !isDatabase(page.parent))) return void place(id, to, 0);
        const ask = async () => {
          const found = await change(undefined, () => host.call("folio.page.preview_move", { id, parent: to.parent }));
          if (!found) return;
          const values = found.lost.reduce((n, l) => n + l.pages, 0);
          if (!found.lost.length) return void place(id, to, 0);
          setLosing({ page, lost: found.lost, run: () => (setLosing(undefined), void place(id, to, values)) });
        };
        void ask();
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
          void client.invalidateQueries({ queryKey: ["folio-space", space.id, "trash"] });
          toast(`“${nameOf(page)}” is in the trash.`, {
            action: {
              label: "Undo",
              run: () =>
                void host.call("folio.page.restore", { ids: [id] }).then(
                  () => changed(client, space.id, "start", "trash"),
                  (e) => toast(messageOf(e), { tone: "error" }),
                ),
            },
          });
        })();
      },
      favorite: (id, on) => (on ? starred(id) : void change((o) => ({ ...o, favorites: o.favorites.filter((f) => f.page !== id) }), () => host.call("folio.favorite.set", { page: id }))),
      moveFavorite: starred,
    };
  }, [host, client, tree, stars, change, patch, pages, toast, known, space.id]);

  const person = useCallback((id: string | undefined) => (id === me.user ? "You" : (people.find((p) => p.user === id)?.name ?? "Somebody")), [people, me.user]);
  const value = useMemo((): Folio => ({ host, me, space, tree, favorites, pages, state, uploads, actions, reading, person, people, home: start.home, known, go, addressOf, openPage }), [host, me, space, tree, favorites, pages, state, uploads, actions, reading, person, people, start.home, known, go, addressOf, openPage]);
  return (
    <Context value={value}>
      {children}
      {losing ? (
        <FormDialog open onOpenChange={() => setLosing(undefined)} title={`Move “${nameOf(losing.page)}”?`} submitLabel="Move it anyway" submitVariant="danger" onSubmit={losing.run}>
          <Text wrap="anywhere">These properties do not exist there, so their values will be lost: {list(losing.lost.map((l) => `“${l.name}”`))}.</Text>
          <Text variant="hint">If the other database has a property with the same name and type, its value goes along.</Text>
        </FormDialog>
      ) : null}
    </Context>
  );
}
interface Losing {
  page: PageInfo;
  lost: LostProperty[];
  run: () => void;
}
/** Whether an error only says that there is no network. */
export const isOffline = (e: unknown) => codeOf(e) === "offline";
