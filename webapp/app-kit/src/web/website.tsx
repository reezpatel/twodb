import { MutationCache, QueryCache, QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, CenteredPage, FormDialog, Text } from "@twodb/blocks";
import { ApiError, ConfirmItIsYou, rpc } from "@twodb/session";
import { LayoutGrid } from "lucide-react";
import { StrictMode, useEffect, useMemo, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, useLocation, useNavigate } from "react-router";
import { OneSpace, type InSpace } from "../OneSpace.tsx";
import { Place } from "../Place.tsx";
import { codeOf, messageOf, type Kernel, type Me, type Space, type SpaceId } from "../lib/index.ts";

/** What the screens of an app are given. */
export interface ScreenProps<H> {
  /** The same object as long as the workspace and the spaces are the same. */
  host: H;
  me: Me;
  /** The selected ones; at least one, unless the app does without them. */
  spaces: Space[];
  /** All of the workspace. */
  allSpaces: Space[];
  /** Above the menu: choosing the workspace and the spaces. */
  above: ReactNode;
  /** At the end of the menu: the way back to the hub. */
  links: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
  /** For what is not read with a query: goes to the sign-in page if this error says that the session is over. */
  ended: (e: unknown) => void;
  /** With `spaces: "one"`: what every address begins with, `/<space>`. Else empty. */
  base: string;
  /** With `spaces: "one"`: looks whether the space is still there, after an error that may mean that it is not. */
  check: () => void;
}
export interface Website<H> {
  /** The website is at `/<id>`. */
  id: string;
  name: string;
  host: (workspace: string, spaces: SpaceId[]) => H;
  /** Begins anew when the workspace or the spaces change, so nothing goes to the wrong place. */
  screen: (props: ScreenProps<H>) => ReactNode;
  /** Whether something was written that is only on this page. */
  unsaved?: () => boolean;
  /** `false`: without a choice of spaces, for an app that is the same in all of them. `"one"`: always exactly one, which its addresses begin with. */
  spaces?: false | "one";
  /** For `spaces: "one"`: saves what is only on this page, before another space is shown. Gives false if that did not work. */
  save?: () => Promise<boolean>;
  /** Pages that belong to no workspace, by their address below `/<id>`. */
  pages?: Record<string, (props: { workspaces: string[] }) => ReactNode>;
}

const code = (e: unknown) => codeOf(e) ?? (e instanceof ApiError ? e.code : undefined);

/** Shows an app as a website of the server: signed in with the cookie of the hub, in one workspace and some spaces. */
export function startWebsite<H>(site: Website<H>) {
  let leaving = false;
  /** Asks first. Set while the page is there. */
  const signedOut: { ask?: () => void } = {};
  /** The session has ended, so sign in and come back. If something is only written here, that is done in another tab. */
  const toSignIn = () => {
    if (leaving) return;
    if (site.unsaved?.() && signedOut.ask) return signedOut.ask();
    leaving = true;
    location.replace("/sign-in?back=" + encodeURIComponent(location.pathname + location.search));
  };
  const ended = (e: unknown) => void (code(e) === "session.ended" && toSignIn());
  /** Everything is only in memory; nothing of it is kept in the browser. */
  const client = new QueryClient({
    queryCache: new QueryCache({ onError: ended }),
    mutationCache: new MutationCache({ onError: ended }),
    defaultOptions: { queries: { retry: (n, e) => n < (code(e) === "too_many_requests" ? 5 : code(e) === "offline" ? 2 : 0), staleTime: 5_000, gcTime: 5 * 60_000, refetchOnWindowFocus: false } },
  });
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <BrowserRouter basename={`/${site.id}`}>
          <App site={site} signedOut={signedOut} ended={ended} />
        </BrowserRouter>
      </QueryClientProvider>
    </StrictMode>,
  );
}

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const keep = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private windows may not allow it.
  }
};
/** What is remembered in this browser: which workspace and spaces were open. Only ids. */
const keys = (id: string) => ({ workspace: `${id}-workspace`, space: (workspace: string) => `${id}-space ${workspace}`, spaces: (workspace: string) => `${id}-spaces ${workspace}` });

function App<H>({ site, signedOut, ended }: { site: Website<H>; signedOut: { ask?: () => void }; ended: (e: unknown) => void }) {
  const account = useQuery({ queryKey: ["account"], queryFn: () => rpc("kernel.account", {}) as Promise<Kernel.AccountInfo>, staleTime: 60_000 });
  const { pathname, search } = useLocation();
  // From the hub: /engage?workspace=.. Otherwise the last one.
  const asked = new URLSearchParams(search).get("workspace");
  const [chosen, setChosen] = useState(asked ?? read(keys(site.id).workspace));
  const navigate = useNavigate();
  if (!account.data) return <Problem name={site.name} of={account.error} again={() => void account.refetch()} />;
  const { user, workspaces } = account.data;
  const here = workspaces.find((w) => w.id === chosen) ?? workspaces.find((w) => w.is_default) ?? workspaces[0];
  const OwnPage = site.pages?.[pathname];
  if (OwnPage) return <OwnPage workspaces={workspaces.map((w) => w.id)} />;
  if (!here) return <CenteredPage title={site.name} description="You are in no workspace." />;
  const change = (id: string) => {
    keep(keys(site.id).workspace, id);
    setChosen(id);
    void navigate("/", { replace: true });
  };
  return (
    <>
      {site.spaces === "one" ? (
        <OneSpace
          name={site.name}
          workspaces={workspaces}
          workspace={here.id}
          onWorkspace={(id) => (keep(keys(site.id).workspace, id), setChosen(id))}
          spacesOf={(id) => rpc("kernel.spaces", {}, { workspace: id }) as Promise<Kernel.Space[]>}
          last={{ get: (w) => read(keys(site.id).space(w)), set: (w, space) => keep(keys(site.id).space(w), space) }}
          unsaved={() => site.unsaved?.() ?? false}
          save={async () => (await site.save?.()) ?? true}
          onManage={(w) => location.assign(`/w/${w}/spaces`)}
        >
          {(at) => <SpaceOf site={site} at={at} ended={ended} />}
        </OneSpace>
      ) : (
        <Workspace key={here.id} site={site} id={here.id} all={workspaces} onChange={change} ended={ended} />
      )}
      <SignedOut asked={signedOut} />
      <ConfirmItIsYou user={user.id} onAnotherWay={() => location.assign("/sign-in?back=" + encodeURIComponent(`/${site.id}${pathname}`))} />
    </>
  );
}

/** Keeps the page, with what is written in it, while the user signs in somewhere else. */
function SignedOut({ asked }: { asked: { ask?: () => void } }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    asked.ask = () => setOpen(true);
    return () => void (asked.ask = undefined);
  }, [asked]);
  return (
    <FormDialog open={open} onOpenChange={setOpen} title="You are signed out" submitLabel="Sign in" onSubmit={() => void window.open("/sign-in", "_blank", "noopener")} cancelLabel="Continue" >
      <Text variant="muted">Sign in in the new tab, then come back here and continue. What you are writing stays on this page.</Text>
      <Button type="button" variant="link" onClick={() => void client.invalidateQueries().then(() => setOpen(false))}>
        I have signed in
      </Button>
    </FormDialog>
  );
}

function Problem({ name, of, again }: { name: string; of: unknown; again: () => void }) {
  if (!of) return null;
  return (
    <CenteredPage title={name}>
      <Alert tone="danger" action={{ label: "Try again", onClick: again }}>
        {messageOf(of)}
      </Alert>
    </CenteredPage>
  );
}

function Workspace<H>({ site, id, all, onChange, ended }: { site: Website<H>; id: string; all: Kernel.Home[]; onChange: (id: string) => void; ended: (e: unknown) => void }) {
  const client = useQueryClient();
  const get = <T,>(method: string) => rpc(method, {}, { workspace: id }) as Promise<T>;
  const me = useQuery({ queryKey: ["me", id], queryFn: () => get<Me>("kernel.me"), staleTime: Infinity });
  const spaces = useQuery({ queryKey: ["spaces", id], queryFn: () => (site.spaces === false ? [] : get<Kernel.Space[]>("kernel.spaces")), staleTime: 60_000 });
  // Without a choice, all of them; also those that are added later.
  const [chosen, setChosen] = useState<SpaceId[]>(() => (read(keys(site.id).spaces(id)) ?? "").split(" ").filter(Boolean));
  const known = spaces.data;
  const some = known?.filter((s) => chosen.includes(s.id)) ?? [];
  const selected = useMemo(() => (some.length ? some : (known ?? [])), [known, some.map((s) => s.id).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = selected.map((s) => s.id).join(" ");
  const host = useMemo(() => site.host(id, key.split(" ").filter(Boolean)), [site, id, key]);
  if (!me.data || !known) return <Problem name={site.name} of={me.error ?? spaces.error} again={() => void Promise.all([me.refetch(), spaces.refetch()])} />;

  const forget = () => client.removeQueries({ predicate: ({ queryKey: [k] }) => !["account", "me", "spaces"].includes(k as string) });
  const choose = (ids: SpaceId[]) => {
    const next = ids.length === known.length ? [] : ids;
    keep(keys(site.id).spaces(id), next.join(" "));
    // What is in memory belongs to the other spaces.
    forget();
    setChosen(next);
  };
  const switchTo = (w: string) => {
    forget();
    onChange(w);
  };
  const above = <Place workspaces={all} workspace={id} onWorkspace={switchTo} spaces={known} selected={selected} onSpaces={choose} />;
  const Screen = site.screen;
  return <Screen key={key} host={host} me={me.data} spaces={selected} allSpaces={known} above={above} ended={ended} base="" check={() => void spaces.refetch()} links={toHub(id)} />;
}
const toHub = (workspace: string) => [{ id: "hub", label: "TwoDB", icon: <LayoutGrid />, onSelect: () => location.assign(`/w/${workspace}`) }];

/** An app in exactly one space. */
function SpaceOf<H>({ site, at: { workspace, space, spaces, base, above, check }, ended }: { site: Website<H>; at: InSpace; ended: (e: unknown) => void }) {
  const me = useQuery({ queryKey: ["me", workspace], queryFn: () => rpc("kernel.me", {}, { workspace }) as Promise<Me>, staleTime: Infinity });
  const host = useMemo(() => site.host(workspace, [space.id]), [site, workspace, space.id]);
  if (!me.data) return <Problem name={site.name} of={me.error} again={() => void me.refetch()} />;
  const Screen = site.screen;
  return <Screen host={host} me={me.data} spaces={[space]} allSpaces={spaces} above={above} ended={ended} base={base} check={check} links={toHub(workspace)} />;
}
