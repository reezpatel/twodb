import { Alert, Badge, Button, CopyField, Field, FormDialog, Input, PageHeader, Row, Rows, Section, Select, Text } from "@twodb/blocks";
import { useQuery } from "@tanstack/react-query";
import { Building2, KeyRound, LifeBuoy, Plus, Smartphone } from "lucide-react";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { auth, call, messageOf, risky } from "../api/client.ts";
import type { Device, Login } from "../api/kernel.ts";
import { createPasskey } from "../api/passkeys.ts";
import { date, useAccount, useAction, useQuickAction, used } from "../parts/data.ts";
import { AskDialog, TextDialog } from "../parts/dialogs.tsx";

type Open = "rename" | "workspace" | "codes" | "pair" | "everywhere" | { login: Login } | { device: Device };

export function AccountPage() {
  const { user, workspaces, logins, devices, recovery_codes } = useAccount();
  const [open, setOpen] = useState<Open>();
  const close = () => setOpen(undefined);
  const navigate = useNavigate();
  const [query, setQuery] = useSearchParams();
  const names = (ids: string[]) => ids.map((id) => workspaces.find((w) => w.id === id)?.name).filter(Boolean).join(", ");
  const setDefault = useQuickAction((workspace: string) => call("kernel.account.set_default_workspace", { workspace }));
  const problem = query.get("problem");
  return (
    <>
      <PageHeader title="Account" description={user.email ?? undefined} />
      {problem ? (
        <Section title="That did not work">
          <Alert tone="danger" action={{ label: "OK", onClick: () => setQuery({}, { replace: true }) }}>
            {problem}
          </Alert>
        </Section>
      ) : null}
      <Section title="You">
        <Rows>
          <Row
            title="Name"
            badges={user.super_admin ? <Badge size="sm">Super admin</Badge> : null}
            description={user.name}
            actions={
              <Button size="sm" variant="secondary" onClick={() => setOpen("rename")}>
                Rename
              </Button>
            }
          />
        </Rows>
      </Section>
      <Section
        title="Workspaces"
        description="You can own 3 and be in 5."
        actions={
          <Button size="sm" variant="secondary" onClick={() => setOpen("workspace")}>
            <Plus /> New workspace
          </Button>
        }
      >
        <Rows>
          {workspaces.map((w) => (
            <Row
              key={w.id}
              media={<Building2 />}
              title={w.name}
              badges={
                <>
                  {w.is_owner ? <Badge size="sm">Owner</Badge> : null}
                  {w.is_default ? <Badge size="sm">Default</Badge> : null}
                </>
              }
              actions={
                <>
                  {w.is_default ? null : (
                    <Button size="sm" variant="quiet" disabled={setDefault.busy} onClick={() => setDefault.run(w.id)}>
                      Make default
                    </Button>
                  )}
                  <Button size="sm" variant="secondary" onClick={() => navigate(`/w/${w.id}/spaces`)}>
                    Open
                  </Button>
                </>
              }
            />
          ))}
        </Rows>
      </Section>
      <Section title="Ways to sign in" description="Have at least two, so that losing one device does not lock you out." actions={<AddLogin logins={logins} />}>
        <Rows>
          {logins.map((l) => (
            <Row
              key={l.provider + l.subject}
              media={<KeyRound />}
              title={l.provider === "passkey" ? "Passkey" : host(l.provider)}
              description={[l.email, `Added ${date(l.created)}`].filter(Boolean).join(" · ")}
              actions={
                logins.length > 1 ? (
                  <Button size="sm" variant="secondary" onClick={() => setOpen({ login: l })}>
                    Remove
                  </Button>
                ) : null
              }
            />
          ))}
          <Row
            media={<LifeBuoy />}
            title="Recovery codes"
            badges={recovery_codes ? null : <Badge size="sm" tone="warning">None</Badge>}
            description={recovery_codes ? `${recovery_codes} left` : "For when you lose your passkeys"}
            actions={
              <Button size="sm" variant="secondary" onClick={() => setOpen("codes")}>
                Make new ones
              </Button>
            }
          />
        </Rows>
      </Section>
      <Section
        title="Devices"
        description="Apps that are signed in."
        actions={
          <Button size="sm" variant="secondary" onClick={() => setOpen("pair")}>
            <Plus /> Enter a code
          </Button>
        }
      >
        <Rows>
          {devices.map((d) => (
            <Row
              key={d.id}
              media={<Smartphone />}
              title={d.name}
              description={[names(d.workspaces), used(d.used)].filter(Boolean).join(" · ")}
              actions={
                <Button size="sm" variant="secondary" onClick={() => setOpen({ device: d })}>
                  Sign out
                </Button>
              }
            />
          ))}
          <Row
            title="Browsers"
            description="This website, wherever you are signed in to it"
            actions={
              <Button size="sm" variant="secondary" onClick={() => setOpen("everywhere")}>
                Sign out everywhere
              </Button>
            }
          />
        </Rows>
      </Section>

      {open === "rename" ? <TextDialog title="Your name" label="Name" submit="Save" start={user.name} onClose={close} run={(name) => call("kernel.account.rename", { name })} /> : null}
      {open === "workspace" ? (
        <TextDialog title="New workspace" label="Name" submit="Create" onClose={close} run={async (name) => navigate(`/w/${await call("kernel.account.create_workspace", { name })}/spaces`)} />
      ) : null}
      {open === "codes" ? <NewCodes onClose={close} had={recovery_codes > 0} /> : null}
      {open === "pair" ? <Pair onClose={close} /> : null}
      {open === "everywhere" ? (
        <AskDialog
          title="Sign out of all browsers?"
          submit="Sign out"
          onClose={close}
          run={async () => {
            await auth("leave", { everywhere: true });
            navigate("/sign-in?new");
          }}
        >
          Also of this one. Apps stay signed in.
        </AskDialog>
      ) : null}
      {typeof open === "object" && "login" in open ? (
        <AskDialog
          title="Remove this way to sign in?"
          submit="Remove"
          onClose={close}
          run={() => call("kernel.account.remove_login", { provider: open.login.provider, subject: open.login.subject })}
        >
          {open.login.provider === "passkey" ? "The passkey no longer works here. You can then delete it on your device too." : `You can no longer sign in with ${host(open.login.provider)}.`}
        </AskDialog>
      ) : null}
      {typeof open === "object" && "device" in open ? (
        <AskDialog title={`Sign out “${open.device.name}”?`} submit="Sign out" onClose={close} run={() => call("kernel.account.revoke_device", { device: open.device.id })}>
          It deletes its copy of your data the next time it is online, also what it has not sent yet.
        </AskDialog>
      ) : null}
    </>
  );
}

function host(provider: string) {
  return URL.parse(provider)?.hostname ?? provider;
}

function AddLogin({ logins }: { logins: Login[] }) {
  const providers = useQuery({
    queryKey: ["providers"],
    staleTime: Infinity,
    queryFn: async () => (await auth("providers")) as { id: string; name: string; issuer: string }[],
  });
  const begin = () => risky(() => auth("begin", { link: true }));
  const passkey = useQuickAction<void>(async () => {
    await begin();
    await createPasskey();
  }, "The passkey was added.");
  const provider = useQuickAction(async (id: string) => {
    await begin();
    sessionStorage.setItem("twodb-back", "/account");
    location.href = (await auth(`provider/${id}`, {})).open;
  });
  const more = (providers.data ?? []).filter((p) => !logins.some((l) => l.provider === p.issuer));
  return (
    <>
      {more.map((p) => (
        <Button key={p.id} size="sm" variant="secondary" disabled={provider.busy} onClick={() => provider.run(p.id)}>
          <Plus /> {p.name}
        </Button>
      ))}
      <Button size="sm" variant="secondary" disabled={passkey.busy} onClick={() => passkey.run()}>
        <Plus /> Passkey
      </Button>
    </>
  );
}

function NewCodes({ onClose, had }: { onClose: () => void; had: boolean }) {
  const create = useAction<void, string[]>(() => call("kernel.account.new_recovery_codes", {}));
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title="Recovery codes"
      submitLabel="Make new codes"
      cancelLabel={create.data ? "Close" : "Cancel"}
      hideSubmit={!!create.data}
      busy={create.isPending}
      error={create.error && messageOf(create.error)}
      onSubmit={() => create.mutate()}
    >
      {create.data ? (
        <>
          <Text variant="muted">Keep these somewhere safe, but not on this device. Each works once. They are not shown again.</Text>
          <CopyField label="Recovery codes" value={create.data.join("\n")} />
        </>
      ) : (
        <Text variant="muted">They let you in when you have lost your passkeys.{had ? " Your current codes stop working." : ""}</Text>
      )}
    </FormDialog>
  );
}

/** For apps that cannot open a browser: they show a code. */
function Pair({ onClose }: { onClose: () => void }) {
  const { workspaces } = useAccount();
  const [code, setCode] = useState("");
  const [workspace, setWorkspace] = useState(workspaces.find((w) => w.is_default)?.id ?? workspaces[0]?.id ?? "");
  const look = useAction<void, string>(() => call("kernel.pairing.preview", { code }, workspace));
  const allow = useAction<void>(() => call("kernel.pairing.approve", { code }, workspace), "The device is signed in.");
  const error = look.error ?? allow.error;
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title="Sign in a device"
      submitLabel={look.data ? "Allow" : "Next"}
      busy={look.isPending || allow.isPending}
      submitDisabled={!code.trim() || !workspace}
      error={error && messageOf(error)}
      onSubmit={() => (look.data ? allow.mutate(undefined, { onSuccess: onClose }) : look.mutate())}
    >
      {look.data ? (
        <Alert tone="warning" icon title={`Give “${look.data}” access to “${workspaces.find((w) => w.id === workspace)?.name}”?`}>
          Only if you see this code on your own device right now. Never type in a code that somebody sent you.
        </Alert>
      ) : (
        <>
          <Field label="Code" hint="Shown by the app on the other device">
            <Input value={code} onChange={(e) => setCode(e.target.value)} font="mono" autoComplete="off" autoFocus />
          </Field>
          <Field label="Workspace">
            <Select value={workspace} onValueChange={setWorkspace} options={workspaces.map((w) => ({ value: w.id, label: w.name }))} />
          </Field>
        </>
      )}
    </FormDialog>
  );
}
