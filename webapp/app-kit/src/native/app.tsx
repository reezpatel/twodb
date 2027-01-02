import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, CenteredPage, FormDialog, Stack, Text } from "@twodb/blocks";
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { changed } from "../data.ts";
import { messageOf, type Me, type Space, type SpaceId } from "../lib/index.ts";
import { Place } from "../Place.tsx";
import { ToastProvider, useToasts } from "../toasts.tsx";
import { AccountDialog, RefusedDialog } from "./Account.tsx";
import { ask, hear, startHearing, type Home, type News, type Refused, type Sync } from "./bridge.ts";
import type { NativeHostOptions } from "./host.ts";
import { kept } from "./kept.ts";
import { SignIn } from "./SignIn.tsx";
import { notesOf, removedText, type Note } from "./texts.ts";
import { applyAndroidZoom } from "./zoom.ts";

/** What the screens of an app are given. */
export interface NativeScreenProps<H> {
  /** The same object as long as the workspace and the spaces are the same. */
  host: H;
  me: Me;
  /** The selected ones; at least one. */
  spaces: Space[];
  /** Above the menu: choosing the spaces for apps that use them. */
  above: ReactNode;
  /** What the user should know about the sync, above the screens. */
  notice: ReactNode;
  offline: boolean;
  openAccount: () => void;
}
export interface NativeApp<H> {
  name: string;
  /** What signing in is good for. */
  about: string;
  host: (home: string, spaces: SpaceId[], o: NativeHostOptions) => H;
  /** Begins anew when the workspace or the spaces change, so nothing goes to the wrong place. */
  screen: (props: NativeScreenProps<H>) => ReactNode;
  /** Whether something was written that is only on this page. */
  usesSpaces?: boolean;
  unsaved: () => boolean;
  /** Saves it, before the app is quit. */
  save: () => Promise<void>;
  /** An entry of the menu, or a link that another program has opened. The screens may not be there yet. */
  onMenu: (id: string) => void;
  onLink: (link: string) => void;
  /** App-specific native controls, e.g. Keeper's consent-based Android screenshot. */
  accountTools?: ReactNode;
  /** What a refused change was about, e.g. `The draft “Lunch”`. */
  describe?: (r: Refused) => string | undefined;
  /** Page scale on Android WebView (defaults to 1.15). */
  androidZoom?: number;
}

/** What belongs to the app and not to what it shows. */
const OWN = ["homes", "about", "workspace", "refused"];
/** The page may take so long to save before the user is asked. */
const SAVE = 8_000;

export async function startApp<H>(app: NativeApp<H>) {
  applyAndroidZoom(app.androidZoom ?? 1.15);
  await startHearing();
  // The menu of the web view offers to load the page again, which only makes sense for a website.
  window.addEventListener("contextmenu", (e) => {
    const t = e.target as Element | null;
    if (!t?.closest?.("input, textarea, [contenteditable=true]") && !getSelection()?.toString()) e.preventDefault();
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 5_000, gcTime: 5 * 60_000, refetchOnWindowFocus: false, networkMode: "always" }, mutations: { networkMode: "always" } },
  });
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <ToastProvider>
          <BrowserRouter>
            <App app={app} />
          </BrowserRouter>
        </ToastProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}

function App<H>({ app }: { app: NativeApp<H> }) {
  const client = useQueryClient();
  const { toast } = useToasts();
  const homes = useQuery({ queryKey: ["homes"], queryFn: () => ask<Home[]>("homes") });
  const about = useQuery({ queryKey: ["about"], queryFn: () => ask<{ version: string }>("about"), staleTime: Infinity });
  const [chosen, setChosen] = useState(kept.get("workspace"));
  const [adding, setAdding] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [account, setAccount] = useState(false);
  /** Stays until it was read, as it can say that something was lost. */
  const [gone, setGone] = useState<string[]>([]);
  const choose = useCallback((id: string) => {
    setAccount(false);
    kept.set("workspace", id);
    setChosen(id);
    if (import.meta.env.TAURI_ENV_PLATFORM === "android") void ask("remember_workspace", { home: id }).catch(() => {});
  }, []);

  useEffect(() => {
    const again = () => void client.invalidateQueries({ queryKey: ["homes"] });
    const one = (n: News) => {
      if (n.is === "link") return app.onLink(n.link);
      again();
      if (n.is === "removed") {
        client.removeQueries({ queryKey: ["workspace", n.home] });
        const text = removedText(n);
        if (text) setGone((all) => [...all, `${n.server}: ${text}`]);
        return;
      }
      if (n.error) return setFailed(n.error.message);
      if (n.home) {
        choose(n.home);
        // It may have failed before, for want of a key.
        void client.invalidateQueries({ queryKey: ["workspace", n.home] });
      }
      setFailed(undefined);
      setAdding(false);
      toast("You are signed in.");
    };
    // Taken one after the other; what comes meanwhile is told again.
    const take = () => void ask<News[]>("take_news").then((all) => all.forEach(one), () => {});
    take();
    return hear((e) => {
      if (e.is === "news") take();
      else if (e.is === "menu") e.id === "account" ? setAccount(true) : app.onMenu(e.id);
      else if (e.is === "changed" && e.areas.includes("workspace")) {
        again();
        void client.invalidateQueries({ queryKey: ["workspace", e.home] });
      }
    });
  }, [app, client, toast, choose]);

  const all = homes.data;
  const here = all?.find((h) => h.id === chosen) ?? all?.[0];
  useEffect(() => {
    if (here && import.meta.env.TAURI_ENV_PLATFORM === "android") void ask("remember_workspace", { home: here.id }).catch(() => {});
  }, [here?.id]);
  const add = () => {
    setAccount(false);
    setFailed(undefined);
    setAdding(true);
  };
  let page: ReactNode = null;
  if (homes.error && !all) page = <Problem name={app.name} of={homes.error} again={() => void homes.refetch()} />;
  else if (all && (adding || !here)) page = <SignIn about={app.about} problem={failed} onBack={here ? () => setAdding(false) : undefined} />;
  else if (all && here) page = <Workspace key={here.id} app={app} home={here} onSignIn={add} onAccount={() => setAccount(true)} />;
  return (
    <>
      {page}
      {all && here && account ? <Account homes={all} home={here} version={about.data?.version ?? ""} onWorkspace={choose} onAdd={add} onClose={() => setAccount(false)} tools={app.accountTools} /> : null}
      {gone.length ? (
        <FormDialog open onOpenChange={() => setGone([])} title="A workspace is no longer on this device" submitLabel="" hideSubmit cancelLabel="Close" onSubmit={() => {}}>
          {gone.map((text) => (
            <Text key={text}>{text}</Text>
          ))}
        </FormDialog>
      ) : null}
      <Quit unsaved={app.unsaved} save={app.save} />
    </>
  );
}

function Account(p: { homes: Home[]; home: Home; version: string; onWorkspace: (id: string) => void; onAdd: () => void; onClose: () => void; tools?: ReactNode }) {
  return <AccountDialog {...p} sync={useSync(p.home.id)} />;
}

/** Before the app ends, everything is saved. What cannot be saved is not lost without asking. */
function Quit({ unsaved, save }: { unsaved: () => boolean; save: () => Promise<void> }) {
  const [asks, setAsks] = useState(false);
  useEffect(
    () =>
      hear((e) => {
        if (e.is !== "quit") return;
        const end = () => void ask("quit", { now: true });
        if (!unsaved()) return end();
        void (async () => {
          // The app waits from here on.
          await ask("quit", { now: false });
          await Promise.race([save().catch(() => {}), new Promise((ok) => setTimeout(ok, SAVE))]);
          if (unsaved()) setAsks(true);
          else end();
        })();
      }),
    [unsaved, save],
  );
  return (
    <FormDialog open={asks} onOpenChange={setAsks} title="Quit and lose what you wrote?" submitLabel="Quit anyway" submitVariant="danger" cancelLabel="Go on writing" onSubmit={() => void ask("quit", { now: true })}>
      <Text>Something you wrote could not be saved.</Text>
    </FormDialog>
  );
}

function Problem({ name, of, again, children }: { name: string; of: unknown; again: () => void; children?: ReactNode }) {
  return (
    <CenteredPage title={name}>
      <Stack>
        <Alert tone="danger" icon action={{ label: "Try again", onClick: again }}>
          {messageOf(of)}
        </Alert>
        {children}
      </Stack>
    </CenteredPage>
  );
}

function useSync(home: string) {
  const [sync, setSync] = useState<Sync>();
  useEffect(() => {
    let live = true;
    // What was heard meanwhile is newer.
    void ask<Sync>("sync_state", { home }).then((s) => live && setSync((now) => now ?? s), () => {});
    const end = hear((e) => e.is === "sync" && e.home === home && setSync(e));
    return () => {
      live = false;
      end();
    };
  }, [home]);
  return sync;
}

interface WorkspaceProps<H> {
  app: NativeApp<H>;
  home: Home;
  onSignIn: () => void;
  onAccount: () => void;
}
function Workspace<H>({ app, home, onSignIn, onAccount }: WorkspaceProps<H>) {
  const client = useQueryClient();
  const { toast } = useToasts();
  const sync = useSync(home.id);
  const get = <T,>(method: string) => ask<T>("call", { home: home.id, method, params: {}, spaces: [] });
  const me = useQuery({ queryKey: ["workspace", home.id, "me"], queryFn: () => get<Me>("kernel.me") });
  const spaces = useQuery({ queryKey: ["workspace", home.id, "spaces"], queryFn: () => get<Space[]>("kernel.spaces"), enabled: app.usesSpaces !== false });
  // Without a choice, all of them; also those that are added later.
  const [chosen, setChosen] = useState<SpaceId[]>(() => kept.get(`spaces ${home.id}`).split(" ").filter(Boolean));
  const [refused, setRefused] = useState(false);
  // It failed for want of a network, and now everything is here.
  const first = sync?.first;
  useEffect(() => {
    if (first === false) void client.invalidateQueries({ queryKey: ["workspace", home.id] });
  }, [first, client, home.id]);

  const known = app.usesSpaces === false ? [] : spaces.data;
  const some = known?.filter((s) => chosen.includes(s.id)) ?? [];
  const selected = useMemo(() => (app.usesSpaces === false ? [] : some.length ? some : (known ?? [])), [app.usesSpaces, known, some.map((s) => s.id).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = selected.map((s) => s.id).join(" ");
  const say = useRef(toast);
  say.current = toast;
  const host = useMemo(() => {
    const options: NativeHostOptions = {
      onSaved: (name) => say.current(`“${name}” is in your downloads.`, { action: { label: "Show", undoes: false, run: () => void ask("show_file", { name }).catch(() => {}) } }),
      onProblem: (e) => say.current(messageOf(e), { tone: "error" }),
      server: home.server,
    };
    return app.host(home.id, key.split(" ").filter(Boolean), options);
  }, [app, home.id, home.server, key]);

  // What is in memory belongs to the other workspace or spaces.
  const forget = () => client.removeQueries({ predicate: ({ queryKey: [k] }) => !OWN.includes(k as string) });
  const choose = (ids: SpaceId[]) => {
    const next = ids.length === known?.length ? [] : ids;
    kept.set(`spaces ${home.id}`, next.join(" "));
    forget();
    setChosen(next);
  };
  const above = app.usesSpaces === false ? null : <Place spaces={known ?? []} selected={selected} onSpaces={choose} />;

  if (!me.data || (app.usesSpaces !== false && !known?.length)) {
    const wrong = home.problem ?? me.error ?? spaces.error;
    if (!wrong && !(known && !known.length)) return <CenteredPage title={app.name} description={sync?.first ? `Getting everything from the server…${sync.rows ? ` ${sync.rows.toLocaleString()} so far.` : ""}` : "Loading…"} />;
    return (
      <Problem
        name={app.name}
        of={wrong ? new Error(wrong.message) : new Error("You are in no space of this workspace.")}
        again={() => void Promise.all(["homes", "workspace"].map((k) => client.invalidateQueries({ queryKey: [k] })))}
      >
        {above}
        {sync?.signed_out ? <Button onClick={onSignIn}>Sign in again</Button> : null}
        <Button variant="quiet" onClick={onAccount}>
          Account
        </Button>
      </Problem>
    );
  }

  const act = (n: Note) => {
    if (n.id === "signed_out") onSignIn();
    else if (n.id === "refused") setRefused(true);
    else if (n.id === "files") void ask("send_files_again", { home: home.id }).catch((e: unknown) => toast(messageOf(e), { tone: "error" }));
  };
  const notes = sync ? notesOf(sync) : [];
  const notice = notes.length ? (
    <>
      {notes.map((n) => (
        <Alert key={n.id} tone={n.tone} layout="banner" icon action={n.action ? { label: n.action, onClick: () => act(n) } : undefined}>
          {n.text}
        </Alert>
      ))}
    </>
  ) : null;
  const Screen = app.screen;
  return (
    <>
      <Screen key={key} host={host} me={me.data} spaces={selected} above={above} notice={notice} offline={!!sync?.offline} openAccount={onAccount} />
      {refused ? <RefusedDialog home={home.id} describe={app.describe} onClose={() => (setRefused(false), void changed(client, "refused"))} /> : null}
    </>
  );
}
