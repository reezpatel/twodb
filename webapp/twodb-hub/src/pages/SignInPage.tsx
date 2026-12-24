import { useQueryClient } from "@tanstack/react-query";
import { Alert, Button, CenteredPage, Checkbox, Disclosure, Field, Input, Label, Stack, Text } from "@twodb/blocks";
import { KeyRound } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { auth, codeOf, messageOf } from "../api/client.ts";
import { isSite } from "../parts/places.tsx";
import { createPasskey, usePasskey } from "@twodb/session";

interface State {
  /** The name of the app or device that wants to sign in. */
  app: string | null;
  /** Adding a way to sign in to an account. */
  link: boolean;
  message: { message: string } | null;
  new_server: boolean;
  providers: { id: string; name: string }[];
  invite?: { workspace: string; by: string };
  user?: { id: string; name: string; workspaces: { id: string; name: string; open: boolean }[] };
}
/** Kept while a login provider is open in this tab. */
const BACK = "twodb-back";

/** Only addresses of this website, and never this page again. */
function safe(path: string | null) {
  return path && /^\/(?![/\\])/.test(path) && !path.startsWith("/sign-in") ? path : "/";
}

/** Reads the address once and starts the page on the server. */
async function start(): Promise<State> {
  const query = new URLSearchParams(location.search);
  const invite = new URLSearchParams(location.hash.slice(1)).get("invite");
  const returned = !location.search && !invite; // from a login provider, or the page was loaded again
  if (!returned) sessionStorage.setItem(BACK, safe(query.get("back")));
  // So that loading the page again goes on, and the invite is not in the history.
  history.replaceState(history.state, "", "/sign-in");
  let state = returned ? ((await auth("state").catch(() => undefined)) as State | undefined) : undefined;
  if (state) return state;
  const app = query.get("app");
  await auth("begin", app === null ? {} : { app, ...Object.fromEntries(["challenge", "state", "name", "device"].flatMap((k) => (query.has(k) ? [[k, query.get(k)]] : []))) });
  let problem: unknown;
  if (invite) await auth("ticket", { invite }).catch((e) => (problem = e));
  state = (await auth("state")) as State;
  return problem ? { ...state, message: { message: messageOf(problem) } } : state;
}
// Once per visit, although React may ask twice.
let started: Promise<State> | undefined;

export function SignInPage() {
  const [state, setState] = useState<State>();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const client = useQueryClient();

  useEffect(() => {
    started ??= start();
    started.then(setState, setError);
    // An invite opened in this tab changes only the end of the address, which loads nothing.
    const again = () => location.hash && location.reload();
    addEventListener("hashchange", again);
    return () => {
      removeEventListener("hashchange", again);
      queueMicrotask(() => (started = undefined));
    };
  }, []);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await work();
      setState((await auth("state")) as State);
    } catch (e) {
      setError(e);
    }
    setBusy(false);
  };
  /** Without an app, whoever is signed in goes on into the hub. */
  const enter = state?.user && !state.app;
  const entering = useRef(false);
  useEffect(() => {
    if (!enter || entering.current) return;
    entering.current = true;
    const to = safe(sessionStorage.getItem(BACK));
    // Adding a way to sign in did not sign anybody in.
    (state.link ? Promise.resolve() : auth("enter", {})).then(
      () => {
        client.clear();
        // Another website, such as Engage, which the hub cannot show.
        if (!state.message && isSite(to)) return location.replace(to);
        navigate(state.message ? "/account?problem=" + encodeURIComponent(state.message.message) : to, { replace: true });
      },
      (e) => {
        entering.current = false;
        setError(e);
      },
    );
  }, [enter, state, client, navigate]);

  const problem = error ? messageOf(error) : state?.message?.message;
  const shown = problem ? (
    <Alert tone="danger" action={codeOf(error) === "page.ended" || !state ? { label: "Start again", href: "/sign-in?again" } : undefined}>
      {problem}
    </Alert>
  ) : null;
  if (!state || enter) return <CenteredPage title="TwoDB">{shown ?? <Text variant="muted">One moment…</Text>}</CenteredPage>;
  if (state.user) return <ForApp user={state.user} app={state.app!} run={run} busy={busy} problem={shown} />;
  return <SignIn state={state} run={run} busy={busy} problem={shown} />;
}

interface Step {
  run: (work: () => Promise<unknown>) => Promise<void>;
  busy: boolean;
  problem: React.ReactNode;
}

function SignIn({ state, run, busy, problem }: Step & { state: State }) {
  const [name, setName] = useState("");
  const [setup, setSetup] = useState("");
  const [recovery, setRecovery] = useState("");
  const ready = async () => void (state.new_server && (await auth("ticket", { setup })));
  const submit = (work: () => Promise<unknown>) => (e: FormEvent) => {
    e.preventDefault();
    void run(work);
  };
  const providers = state.providers.map((p) => (
    <Button
      key={p.id}
      type="button"
      width="full"
      size="lg"
      variant="secondary"
      disabled={busy}
      onClick={() =>
        run(async () => {
          await ready();
          location.href = (await auth(`provider/${p.id}`, {})).open;
          await new Promise(() => {}); // the page goes away
        })
      }
    >
      Continue with {p.name}
    </Button>
  ));
  const create = (
    <Stack
      as="form"
      gap="md"
      onSubmit={submit(async () => {
        await ready();
        await createPasskey(name);
      })}
    >
      {state.new_server ? (
        <Field label="Setup code" hint="From the log of the server">
          <Input value={setup} onChange={(e) => setSetup(e.target.value)} autoComplete="off" font="mono" required />
        </Field>
      ) : null}
      <Field label="Your name">
        <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} required />
      </Field>
      <Button type="submit" size="lg" width="full" disabled={busy} variant={state.new_server || state.invite ? "primary" : "secondary"}>
        <KeyRound /> Create account with a passkey
      </Button>
    </Stack>
  );
  if (state.new_server)
    return (
      <CenteredPage title="Set up this server" description="You are the first user, and will be its super admin.">
        <Stack gap="lg">
          {problem}
          {create}
          {providers}
        </Stack>
      </CenteredPage>
    );
  const use = (
    <Button type="button" size="lg" width="full" disabled={busy} variant={state.invite ? "secondary" : "primary"} onClick={() => run(usePasskey)}>
      <KeyRound /> Use a passkey
    </Button>
  );
  return (
    <CenteredPage
      title={state.invite ? `Join “${state.invite.workspace}”` : "Sign in to TwoDB"}
      description={state.invite ? `${state.invite.by} invites you.` : state.app ? `For “${state.app}”` : undefined}
    >
      <Stack gap="lg">
        {problem}
        {state.invite ? create : use}
        {providers}
        {state.invite ? <Disclosure label="I have an account">{use}</Disclosure> : <Disclosure label="New here?">{create}</Disclosure>}
        <Disclosure label="Lost your passkey?">
          <Stack as="form" gap="md" onSubmit={submit(() => auth("recover", { code: recovery }))}>
            <Field label="Recovery code" hint="Afterwards, add a new passkey in your account.">
              <Input value={recovery} onChange={(e) => setRecovery(e.target.value)} autoComplete="off" font="mono" required />
            </Field>
            <Button type="submit" variant="secondary" disabled={busy}>
              Use the recovery code
            </Button>
          </Stack>
        </Disclosure>
      </Stack>
    </CenteredPage>
  );
}

/** Which workspaces the app gets. */
function ForApp({ user, app, run, busy, problem }: Step & { user: NonNullable<State["user"]>; app: string }) {
  const only = user.workspaces.length === 1;
  const [chosen, setChosen] = useState(() => new Set(user.workspaces.filter((w) => w.open || only).map((w) => w.id)));
  const [open, setOpen] = useState<string>();
  if (open)
    return (
      <CenteredPage title="Done" description="You can close this page.">
        <Button asChild variant="secondary">
          <a href={open}>Open the app again</a>
        </Button>
      </CenteredPage>
    );
  return (
    <CenteredPage title={`Hello, ${user.name}`} description={`Which workspaces should “${app}” have?`}>
      <Stack gap="lg">
        {problem}
        <Stack gap="md">
          {user.workspaces.map((w) => (
            <Stack key={w.id} direction="row" gap="sm" align="center">
              <Checkbox
                id={w.id}
                checked={chosen.has(w.id)}
                onCheckedChange={(on) => setChosen((old) => new Set(on === true ? [...old, w.id] : [...old].filter((x) => x !== w.id)))}
              />
              <Label htmlFor={w.id}>{w.name}</Label>
            </Stack>
          ))}
        </Stack>
        <Button
          size="lg"
          width="full"
          disabled={busy || !chosen.size}
          onClick={() =>
            run(async () => {
              const to: string = (await auth("finish", { workspaces: [...chosen] })).open;
              setOpen(to);
              location.href = to;
              await new Promise(() => {}); // this page is over
            })
          }
        >
          Continue
        </Button>
      </Stack>
    </CenteredPage>
  );
}
