import { Boxes, KeyRound, MoreHorizontal, Pencil, Plug, Plus, Trash2, UserPlus } from "lucide-react";
import { open } from "../particle";
import { useMockCall } from "../parts/loaded";
import { Avatar, Badge, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, Grid, IconButton, ItemCard, PageHeader, Row, Rows, Section, Stack, Switch, Text, Tile } from "../../src";
import { account, enabledPlugins, invitesOf, keysOf, lostOf, membersOf, person, spacesOf, used, date, type Me } from "./mock";
import { appIcons } from "./show";

/** The first page inside a workspace: a card for every app that is on. The rest of the workspace is in the menu. */
export function HomePage({ me }: { me: Me }) {
  const apps = enabledPlugins();
  return (
    <>
      <PageHeader title={me.workspace_name} description={me.is_owner ? "Everything in this workspace." : "Everything in this workspace. You are a member."} badges={me.is_owner ? <Badge size="sm">Owner</Badge> : undefined} />
      {apps.length ? (
        <Grid columns="cards" gap="md">
          {apps.map((a) => (
            <ItemCard
              key={a.id}
              hatched
              href="#/hub/workspaces"
              onOpen={() => open(a.id === "dispatch" ? `/hub/w/${me.workspace}/dispatch` : `/hub/w/${me.workspace}`)}
              media={<Tile name={a.label} icon={appIcons[a.id]} />}
              title={a.label}
              description={a.about}
              footer={
                <Stack direction="row" gap="sm" align="center" justify="between">
                  <Text variant="caption">{a.version}</Text>
                  {a.id === "dispatch" ? <Text variant="caption">Machines and jobs</Text> : null}
                </Stack>
              }
            />
          ))}
        </Grid>
      ) : (
        <EmptyState filled icon={<Plug />} title="No apps yet" description="Apps are part of the server. Update it to get them." />
      )}
    </>
  );
}

export function SpacesPage({ me, state, openDialog }: { me: Me; state?: string; openDialog: (d: string) => void }) {
  const all = state === "empty" ? [] : (spacesOf[me.workspace] ?? []);
  const add = (
    <Button onClick={() => openDialog("new-space")}>
      <Plus /> New space
    </Button>
  );
  return (
    <>
      <PageHeader
        title="Spaces"
        description={me.is_owner ? "Parts of the workspace, such as Work and Private. Apps show what is in the selected ones." : "Only the owner of the workspace can change them."}
        actions={me.is_owner ? add : null}
      />
      {all.length ? (
        <Rows>
          {all.map((s) => (
            <Row
              key={s.id}
              media={<Boxes />}
              title={s.name}
              description={<>{lostOf[s.id]?.length ? <>{lostOf[s.id]!.reduce((n, l) => n + l.rows, 0)} entries only here</> : "No entry is only in this space"}</>}
              actions={
                me.is_owner ? (
                  <>
                    <IconButton label={`Rename ${s.name}`} onClick={() => openDialog("rename-space")}>
                      <Pencil />
                    </IconButton>
                    <IconButton label={`Delete ${s.name}`} variant="danger" onClick={() => openDialog("delete-space")}>
                      <Trash2 />
                    </IconButton>
                  </>
                ) : null
              }
            />
          ))}
        </Rows>
      ) : (
        <EmptyState icon={<Boxes />} title="No spaces yet" description="Spaces sort what is in the workspace. Apps show what is in the selected ones." action={me.is_owner ? add : null} filled />
      )}
    </>
  );
}

export function MembersPage({ me, state, openDialog }: { me: Me; state?: string; openDialog: (d: string) => void }) {
  const all = state === "empty" ? [] : (me.workspace === "w-northwind" ? ["u-jon", "u-priya", "u-reez"] : me.workspace === "w-unpatch" ? ["u-reez", "u-mira", "u-asha", "u-old"] : ["u-reez"]).map((id) => ({ id, ...membersOf[me.workspace]!.find((m) => m.user === id)! }));
  const invites = invitesOf[me.workspace] ?? [];
  const withdraw = useMockCall();
  const self = (m: { user: string }) => m.user === me.user;
  return (
    <>
      <PageHeader
        title="Members"
        description="They see everything in the workspace that is not private."
        actions={
          <>
            {me.is_owner ? (
              <Button variant="secondary" onClick={() => openDialog("add")}>
                Add
              </Button>
            ) : null}
            <Button onClick={() => openDialog("invite")}>
              <UserPlus /> Invite
            </Button>
          </>
        }
      />
      <Section title="People">
        <Rows>
          {all.map((m) => (
            <Row
              key={m.user}
              media={<Avatar name={m.name} size="sm" />}
              title={m.name}
              badges={
                <>
                  {m.is_owner ? <Badge size="sm">Owner</Badge> : null}
                  {self(m) ? <Badge size="sm">You</Badge> : null}
                  {m.disabled ? (
                    <Badge size="sm" tone="warning">
                      Disabled
                    </Badge>
                  ) : null}
                </>
              }
              description={`Joined ${date(m.joined)}`}
              actions={
                self(m) && !m.is_owner ? (
                  <Button size="sm" variant="secondary" onClick={() => openDialog("leave")}>
                    Leave
                  </Button>
                ) : me.is_owner && !m.is_owner ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <IconButton label={`Options for ${m.name}`}>
                        <MoreHorizontal />
                      </IconButton>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => openDialog("make-owner")}>Make owner</DropdownMenuItem>
                      <DropdownMenuItem variant="destructive" onSelect={() => openDialog("remove-member")}>
                        Remove
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null
              }
            />
          ))}
        </Rows>
      </Section>
      {invites.length ? (
        <Section title="Open invites" description="Each works once.">
          <Rows>
            {invites.map((i) => (
              <Row key={i.id} media={<UserPlus />} title={`From ${person(i.by)}`} description={`Ends ${date(i.expires)}`} actions={<Button size="sm" variant="secondary" loading={withdraw.busy} onClick={() => withdraw.run()}>Withdraw</Button>} />
            ))}
          </Rows>
        </Section>
      ) : null}
    </>
  );
}

export function KeysPage({ me, state, openDialog }: { me: Me; state?: string; openDialog: (d: string) => void }) {
  const all = state === "empty" ? [] : (keysOf[me.workspace] ?? []);
  const add = (
    <Button onClick={() => openDialog("new-key")}>
      <Plus /> New key
    </Button>
  );
  return (
    <>
      <PageHeader title="API keys" description="For scripts. Each acts as you, in this workspace only. Nobody else sees yours." actions={add} />
      {all.length ? (
        <Rows>
          {all.map((k) => (
            <Row key={k.id} media={<KeyRound />} title={k.name} description={`${used(k.used)} · ${k.expires === null ? "Does not end" : `Ends ${date(k.expires)}`}`} actions={<Button size="sm" variant="secondary" onClick={() => openDialog("revoke-key")}>Revoke</Button>} />
          ))}
        </Rows>
      ) : (
        <EmptyState icon={<KeyRound />} title="No keys yet" description="A key lets a script act as you in this workspace. Make one for each script, so that it can be revoked alone." action={add} filled />
      )}
    </>
  );
}

export function SettingsPage({ me, openDialog }: { me: Me; openDialog: (d: string) => void }) {
  const isDefault = account.workspaces.find((w) => w.id === me.workspace)?.is_default ?? false;
  const setDefault = useMockCall();
  return (
    <>
      <PageHeader title="Settings" description={me.is_owner ? "The name, and the end of this workspace." : "Only the owner of the workspace can change them."} />
      <Section title="Workspace">
        <Rows>
          <Row
            title="Name"
            description={me.workspace_name}
            actions={
              me.is_owner ? (
                <Button size="sm" variant="secondary" onClick={() => openDialog("rename-workspace")}>
                  Rename
                </Button>
              ) : null
            }
          />
          <Row
            title="Default workspace"
            description="Opens first after signing in, and when an app does not name one."
            actions={<Switch aria-label="Default workspace" checked={isDefault} onCheckedChange={(on) => on && setDefault.run()} />}
          />
          <Row title="Id" description={<Text as="span" variant="mono">{me.workspace}</Text>} />
        </Rows>
      </Section>
      {me.is_owner ? (
        <Section title="Danger zone">
          <Rows>
            <Row
              title="Delete this workspace"
              description="With everything in it, for all members."
              actions={
                <Button size="sm" variant="outlineDanger" onClick={() => openDialog("delete-workspace")}>
                  Delete…
                </Button>
              }
            />
          </Rows>
        </Section>
      ) : null}
    </>
  );
}


