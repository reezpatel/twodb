import { useQuery, useQueryClient } from "@tanstack/react-query";
import { changed, messageOf, Place, useToasts, type Me, type Space, type SpaceId } from "@twodb/app-kit";
import { Alert, CenteredPage, Stack } from "@twodb/blocks";
import { Decode, type SettingsPage, type WorkerPlace } from "@twodb/decode-ui";
import { CircleUser, Laptop } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { AccountPage } from "./Account.tsx";
import { appHost } from "./host.ts";
import { MachinePage, needs, useMachine } from "./Machine.tsx";
import { ask, on, type Device, type Home, type Sync } from "./native.ts";
import { useGiven } from "./Given.tsx";
import { SignIn } from "./SignIn.tsx";

const WHY = { signed_out: "You have signed out.", access_removed: "Your access to this workspace was taken away.", away_too_long: "The server was not reached for 30 days, so the copy on this device was deleted." };
const kept = {
  get: (key: string) => localStorage.getItem(key) ?? "",
  set: (key: string, value: string) => localStorage.setItem(key, value),
};
/** So a page that was loaded again closes what it had open before. */
let started = false;

export function App() {
  const client = useQueryClient();
  const { toast } = useToasts();
  const homes = useQuery({
    queryKey: ["homes"],
    queryFn: async () => {
      const start = !started;
      started = true;
      return ask<Home[]>("homes", { start });
    },
  });
  const device = useQuery({ queryKey: ["device"], queryFn: () => ask<Device>("device"), staleTime: Infinity });
  const [chosen, setChosen] = useState(kept.get("workspace"));
  /** Without TwoDB, only with the worker of this machine. */
  const [alone, setAlone] = useState(kept.get("alone") === "yes");
  const [adding, setAdding] = useState(false);
  const choose = (id: string) => {
    kept.set("workspace", id);
    setChosen(id);
  };
  useEffect(() => {
    const again = () => void client.invalidateQueries({ queryKey: ["homes"] });
    const ends = [
      on("signed-in", ({ home, error }) => {
        if (error) return toast(error.message, { tone: "error" });
        if (home) choose(home);
        setAdding(false);
        again();
      }),
      on("removed", ({ why }) => {
        if (why !== "signed_out") toast(WHY[why], { tone: "error" });
        again();
      }),
      on("changed", (e) => e.areas.includes("workspace") && (again(), void changed(client, "workspace"))),
    ];
    return () => ends.forEach((e) => e());
  }, [client, toast]);

  if (homes.error) return <Problem of={homes.error} again={() => void homes.refetch()} />;
  if (!homes.data || device.data === undefined) return null;
  const here = homes.data.find((h) => h.id === chosen) ?? homes.data[0];
  const stay = (yes: boolean) => {
    kept.set("alone", yes ? "yes" : "");
    setAlone(yes);
  };
  const { phone } = device.data;
  // Without TwoDB, a phone has nothing to show.
  const without = alone && !phone;
  if (adding || (!here && !without)) return <SignIn onBack={here || without ? () => setAdding(false) : undefined} onAlone={here || without || phone ? undefined : () => stay(true)} />;
  const more = { device: device.data, onAdd: () => setAdding(true) };
  return here ? <InWorkspace key={here.id} home={here} all={homes.data} onChange={choose} {...more} /> : <Screens spaces={[]} {...more} />;
}
function Problem({ of, again }: { of: unknown; again: () => void }) {
  return (
    <CenteredPage title="Decode">
      <Alert tone="danger" icon action={{ label: "Try again", onClick: again }}>{messageOf(of)}</Alert>
    </CenteredPage>
  );
}

interface More {
  device: Device;
  onAdd: () => void;
}
function InWorkspace({ home, all, onChange, ...more }: { home: Home; all: Home[]; onChange: (id: string) => void } & More) {
  const client = useQueryClient();
  const get = <T,>(method: string) => ask<T>("call", { home: home.id, method, params: {}, spaces: [] });
  const me = useQuery({ queryKey: ["workspace", home.id, "me"], queryFn: () => get<Me>("kernel.me") });
  const spaces = useQuery({ queryKey: ["workspace", home.id, "spaces"], queryFn: () => get<Space[]>("kernel.spaces") });
  const sync = useSync(home.id);
  // Without a choice, all of them; also those that are added later.
  const [chosen, setChosen] = useState(() => kept.get(`spaces ${home.id}`).split(" ").filter(Boolean));
  if (!me.data || !spaces.data) {
    const e = me.error ?? spaces.error;
    if (!e) return <CenteredPage title="Decode" description={sync?.first ? "Getting everything from the server…" : "Loading…"} />;
    return <Problem of={e} again={() => void changed(client, "workspace")} />;
  }
  const known = spaces.data;
  const some = known.filter((s) => chosen.includes(s.id));
  const selected = some.length ? some : known;
  const choose = (ids: SpaceId[]) => {
    const next: string[] = ids.length === known.length ? [] : ids;
    kept.set(`spaces ${home.id}`, next.join(" "));
    // What is in memory belongs to the other spaces.
    client.removeQueries({ predicate: ({ queryKey: [k] }) => !["homes", "device", "workspace", "machine"].includes(k as string) });
    setChosen(next);
  };
  const above = <Place workspaces={all.map((h) => ({ id: h.id, name: h.workspace || h.server }))} workspace={home.id} onWorkspace={onChange} spaces={known} selected={selected} onSpaces={choose} />;
  return <Screens home={home} me={me.data} spaces={selected} above={above} sync={sync} {...more} />;
}
function useSync(home: string) {
  const [sync, setSync] = useState<Sync>();
  useEffect(() => {
    let live = true;
    void ask<Sync>("sync_state", { home }).then((s) => live && setSync((now) => now ?? s), () => {});
    const end = on("sync", (s) => s.home === home && setSync(s));
    return () => {
      live = false;
      end();
    };
  }, [home]);
  return sync;
}

function Screens({ home, me, spaces, above, sync, device, onAdd }: { home?: Home; me?: Me; spaces: Space[]; above?: React.ReactNode; sync?: Sync } & More) {
  const machine = useMachine(!device.phone);
  useGiven(device.phone);
  useEffect(() => void ask("may_notify").catch(() => {}), []);
  const navigate = useNavigate();
  const s = machine.data?.state;
  // In the list of this workspace it has another id, and must not be there twice.
  const inHub = s?.hub.home && me && s.hub.home.workspace === me.workspace ? s.hub.home.worker : undefined;
  const own = useMemo<WorkerPlace | undefined>(() => (s ? { id: inHub ?? s.info.id, name: s.info.name, commands: s.info.commands } : undefined), [inHub, s?.info.id, s?.info.name, s?.info.commands]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = spaces.map((x) => x.id).join(" ");
  const host = useMemo(() => appHost(home?.id, key.split(" ").filter(Boolean) as SpaceId[], own, device.name), [home?.id, key, own, device.name]);
  const pages: Record<string, SettingsPage> = {
    ...(device.phone ? {} : { machine: { name: "This machine", about: "The worker that belongs to this app", icon: <Laptop />, page: () => <MachinePage home={home} me={me} /> } }),
    account: { name: "Account", about: home ? `${home.user}, ${home.server}` : "Not signed in to TwoDB", icon: <CircleUser />, page: () => <AccountPage home={home} onAdd={onAdd} /> },
  };
  // Until this is known, the worker of this machine would come and go.
  if (machine.isPending && !device.phone) return null;
  const need = needs(machine.data, me);
  return (
    <Decode
      host={host}
      me={me}
      spaces={spaces}
      phone={device.phone}
      pages={pages}
      above={
        <Stack gap="sm">
          {above}
          {sync?.signed_out ? <Alert tone="warning" action={{ label: "Sign in", onClick: onAdd }}>Your sign-in has ended.</Alert> : null}
          {sync?.problem ? <Alert tone="warning">{sync.problem}</Alert> : null}
          {sync?.days_left != null ? <Alert tone="warning">{`Without the server, the copy on this device is deleted in ${sync.days_left} days.`}</Alert> : null}
          {need ? <Alert tone="info" action={{ label: need.action, onClick: () => void navigate("/settings/machine") }}>{need.text}</Alert> : null}
        </Stack>
      }
    />
  );
}
