import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, CenteredPage, Checkbox, FormDialog, Label, Popover, PopoverContent, PopoverTrigger, Select, Stack, Text } from "@twodb/blocks";
import { Engage, hasUnsaved, messageOf, type Kernel, type SpaceId } from "@twodb/engage-ui";
import { ConfirmItIsYou, rpc } from "@twodb/session";
import { Boxes, ChevronDown, LayoutGrid } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { Connected } from "./Connected.tsx";
import { webHost } from "./host.ts";

let leaving = false;
let signedOut: (() => void) | undefined;
/** The session has ended, so sign in and come back. If something is only written here, that is done in another tab. */
export function toSignIn() {
  if (leaving) return;
  if (hasUnsaved() && signedOut) return signedOut();
  leaving = true;
  location.replace("/sign-in?back=" + encodeURIComponent(location.pathname + location.search));
}

/** What is remembered in this browser: which workspace and spaces were open. Only ids, never mail. */
const WORKSPACE = "engage-workspace";
const SPACES = "engage-spaces ";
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

export function App() {
  const account = useQuery({ queryKey: ["account"], queryFn: () => rpc("kernel.account", {}) as Promise<Kernel.AccountInfo>, staleTime: 60_000 });
  const { pathname, search } = useLocation();
  // From the hub: /engage?workspace=.. Otherwise the last one.
  const asked = new URLSearchParams(search).get("workspace");
  const [chosen, setChosen] = useState(asked ?? read(WORKSPACE));
  const navigate = useNavigate();
  if (!account.data) return <Problem of={account.error} again={() => void account.refetch()} />;
  const { user, workspaces } = account.data;
  const here = workspaces.find((w) => w.id === chosen) ?? workspaces.find((w) => w.is_default) ?? workspaces[0];
  if (pathname === "/connected") return <Connected workspaces={workspaces.map((w) => w.id)} />;
  if (!here) return <CenteredPage title="Engage" description="You are in no workspace." />;
  const change = (id: string) => {
    keep(WORKSPACE, id);
    setChosen(id);
    void navigate("/", { replace: true });
  };
  return (
    <>
      <Workspace key={here.id} id={here.id} all={workspaces} onChange={change} />
      <SignedOut />
      <ConfirmItIsYou user={user.id} onAnotherWay={() => location.assign("/sign-in?back=" + encodeURIComponent("/engage" + pathname))} />
    </>
  );
}

/** Keeps the page, with what is written in it, while the user signs in somewhere else. */
function SignedOut() {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    signedOut = () => setOpen(true);
    return () => void (signedOut = undefined);
  }, []);
  return (
    <FormDialog open={open} onOpenChange={setOpen} title="You are signed out" submitLabel="Sign in" onSubmit={() => void window.open("/sign-in", "_blank", "noopener")} cancelLabel="Continue" >
      <Text variant="muted">Sign in in the new tab, then come back here and continue. What you are writing stays on this page.</Text>
      <Button type="button" variant="link" onClick={() => void client.invalidateQueries().then(() => setOpen(false))}>
        I have signed in
      </Button>
    </FormDialog>
  );
}

function Problem({ of, again }: { of: unknown; again: () => void }) {
  if (!of) return null;
  return (
    <CenteredPage title="Engage">
      <Alert tone="danger" action={{ label: "Try again", onClick: again }}>
        {messageOf(of)}
      </Alert>
    </CenteredPage>
  );
}

function Workspace({ id, all, onChange }: { id: string; all: Kernel.Home[]; onChange: (id: string) => void }) {
  const client = useQueryClient();
  const get = <T,>(method: string) => rpc(method, {}, { workspace: id }) as Promise<T>;
  const me = useQuery({ queryKey: ["me", id], queryFn: () => get<Kernel.MeInfo>("kernel.me"), staleTime: Infinity });
  const spaces = useQuery({ queryKey: ["spaces", id], queryFn: () => get<Kernel.Space[]>("kernel.spaces"), staleTime: 60_000 });
  // Without a choice, all of them; also those that are added later.
  const [chosen, setChosen] = useState<SpaceId[]>(() => (read(SPACES + id) ?? "").split(" ").filter(Boolean));
  const known = spaces.data;
  const some = known?.filter((s) => chosen.includes(s.id)) ?? [];
  const selected = useMemo(() => (some.length ? some : (known ?? [])), [known, some.map((s) => s.id).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = selected.map((s) => s.id).join(" ");
  const host = useMemo(() => webHost(id, key.split(" ").filter(Boolean)), [id, key]);
  if (!me.data || !known) return <Problem of={me.error ?? spaces.error} again={() => void Promise.all([me.refetch(), spaces.refetch()])} />;

  const forget = () => client.removeQueries({ predicate: ({ queryKey: [k] }) => !["account", "me", "spaces"].includes(k as string) });
  const choose = (ids: SpaceId[]) => {
    const next = ids.length === known.length ? [] : ids;
    keep(SPACES + id, next.join(" "));
    // What is in memory belongs to the other spaces.
    forget();
    setChosen(next);
  };
  const above = (
    <Stack gap="sm">
      <Select
        aria-label="Workspace"
        value={id}
        onValueChange={(w) => {
          forget();
          onChange(w);
        }}
        options={all.map((w) => ({ value: w.id, label: w.name }))}
        searchable={all.length > 8}
      />
      {known.length > 1 ? (
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="control" size="compact" width="full" align="start" aria-label="Spaces">
              <Boxes />
              <Text as="span" truncate grow>
                {selected.length === known.length ? "All spaces" : selected.map((s) => s.name).join(", ")}
              </Text>
              <ChevronDown />
            </Button>
          </PopoverTrigger>
          <PopoverContent>
            <Stack gap="sm">
              {known.map((s) => {
                const on = selected.some((x) => x.id === s.id);
                return (
                  <Stack key={s.id} direction="row" gap="sm" align="center">
                    <Checkbox id={`space-${s.id}`} checked={on} disabled={on && selected.length === 1} onCheckedChange={() => choose(on ? selected.filter((x) => x.id !== s.id).map((x) => x.id) : [...selected, s].map((x) => x.id))} />
                    <Label htmlFor={`space-${s.id}`}>{s.name}</Label>
                  </Stack>
                );
              })}
            </Stack>
          </PopoverContent>
        </Popover>
      ) : null}
    </Stack>
  );
  return <Engage key={key} host={host} me={me.data} spaces={selected} above={above} links={[{ id: "hub", label: "TwoDB", icon: <LayoutGrid />, onSelect: () => location.assign(`/w/${id}`) }]} />;
}
