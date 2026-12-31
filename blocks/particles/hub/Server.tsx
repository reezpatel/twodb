import { Building2, KeyRound, LifeBuoy, Mail, Plus, Smartphone } from "lucide-react";
import { Alert, Badge, Button, EmptyState, PageHeader, Row, Rows, Section, Stack } from "../../src";
import { account, date, used } from "./mock";

/** Somebody without a workspace: the first one is made here, as the Home of the hub shows it. */
export function NoWorkspace({ openDialog }: { openDialog: (d: string) => void }) {
  return (
    <>
      <PageHeader title="TwoDB" description="Your workspaces, and the apps in them." />
      <EmptyState
        filled
        icon={<Building2 />}
        title="No workspace yet"
        description="A workspace holds the apps and the people who work with them. Make one to begin."
        action={
          <Button onClick={() => openDialog("new-workspace")}>
            <Building2 /> New workspace
          </Button>
        }
      />
    </>
  );
}

/** Name, ways to sign in, recovery codes, devices. */
export function AccountPage({ state, openDialog }: { state?: string; openDialog: (d: string) => void }) {
  const { user, workspaces, logins, devices, recovery_codes } = account;
  const names = (ids: string[]) => ids.map((id) => workspaces.find((w) => w.id === id)?.name).filter(Boolean).join(", ");
  const host = (provider: string) => URL.parse(provider)?.hostname ?? provider;
  return (
    <>
      <PageHeader title="Account" description={user.email ?? undefined} />
      {state === "problem" ? (
        <Section title="That did not work">
          <Alert tone="danger" action={{ label: "OK", onClick: () => undefined }}>
            The login provider did not answer. Try again.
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
              <Button size="sm" variant="secondary" onClick={() => openDialog("rename")}>
                Rename
              </Button>
            }
          />
        </Rows>
      </Section>
      <Section title="Ways to sign in" description="Have at least two, so that losing one device does not lock you out." actions={<AddLogin />}>
        <Rows>
          {logins.map((l) => (
            <Row
              key={l.provider + l.subject}
              media={l.provider === "passkey" ? <KeyRound /> : <Mail />}
              title={l.provider === "passkey" ? "Passkey" : host(l.provider)}
              description={[l.email, `Added ${date(l.created)}`].filter(Boolean).join(" · ")}
              actions={
                logins.length > 1 ? (
                  <Button size="sm" variant="secondary" onClick={() => openDialog("remove-login")}>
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
              <Button size="sm" variant="secondary" onClick={() => openDialog("codes")}>
                Make new ones
              </Button>
            }
          />
        </Rows>
      </Section>
      <Section title="Devices" description="Apps that are signed in." actions={
        <Button size="sm" variant="secondary" onClick={() => openDialog("pair")}>
          <Plus /> Enter a code
        </Button>
      }>
        <Rows>
          {devices.map((d) => (
            <Row
              key={d.id}
              media={<Smartphone />}
              title={d.name}
              description={[names(d.workspaces), used(d.used)].filter(Boolean).join(" · ")}
              actions={
                <Button size="sm" variant="secondary" onClick={() => openDialog("sign-out-device")}>
                  Sign out
                </Button>
              }
            />
          ))}
          <Row title="Browsers" description="Every browser you are signed in to, this one included" actions={<Button size="sm" variant="secondary" onClick={() => openDialog("sign-out-everywhere")}>Sign out everywhere</Button>} />
        </Rows>
      </Section>
    </>
  );
}

function AddLogin() {
  return (
    <Stack direction="row" gap="sm">
      <Button size="sm" variant="secondary">
        <Plus /> Google
      </Button>
      <Button size="sm" variant="secondary">
        <Plus /> Passkey
      </Button>
    </Stack>
  );
}

