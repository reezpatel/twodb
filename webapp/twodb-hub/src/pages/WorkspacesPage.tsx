import {
  Badge, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, IconButton, PageHeader, Row, Rows, Section,
} from "@twodb/blocks";
import { Boxes, MoreHorizontal, Pencil, Plus, Trash2, UserPlus, Users } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { call } from "../api/client.ts";
import type { Home, Space } from "../api/kernel.ts";
import { useAccount, useQuickAction, useRead } from "../parts/data.ts";
import { TextDialog } from "../parts/dialogs.tsx";
import { Loaded } from "../parts/Loaded.tsx";
import { appsOf, isSite, placeIn } from "../parts/places.tsx";
import { AddPerson, Invite } from "../parts/people.tsx";
import { DeleteSpace, NewSpace, RenameSpace } from "../parts/spaces.tsx";

/** All workspaces of the user with their spaces. The first page after signing in. */
export function WorkspacesPage() {
  const { workspaces } = useAccount();
  const [create, setCreate] = useState(false);
  return (
    <>
      <PageHeader
        title="Your workspaces"
        description="Each has its own data and members. You can own 3 and be in 5."
        actions={
          <Button onClick={() => setCreate(true)}>
            <Plus /> New workspace
          </Button>
        }
      />
      {workspaces.map((w) => (
        <OneWorkspace key={w.id} of={w} />
      ))}
      {create ? (
        <TextDialog title="New workspace" label="Name" submit="Create" onClose={() => setCreate(false)} run={(name) => call("kernel.account.create_workspace", { name })} done="The workspace was created." />
      ) : null}
    </>
  );
}

type Open = "invite" | "add" | "space" | "rename" | { rename: Space } | { remove: Space };

function OneWorkspace({ of: w }: { of: Home }) {
  const spaces = useRead("kernel.spaces", {}, w.id);
  const plugins = useRead("kernel.plugins", {}, w.id);
  const members = useRead("kernel.members", {}, w.id);
  const [open, setOpen] = useState<Open>();
  const close = () => setOpen(undefined);
  const navigate = useNavigate();
  const setDefault = useQuickAction<void>(() => call("kernel.account.set_default_workspace", { workspace: w.id }));
  const names = members.data?.map((m) => m.name);
  return (
    <Section
      title={
        <>
          <Link to={`/w/${w.id}`}>{w.name}</Link> {w.is_owner ? <Badge size="sm">Owner</Badge> : null} {w.is_default ? <Badge size="sm">Default</Badge> : null}
        </>
      }
      actions={
        <>
          {w.is_owner ? (
            <Button size="sm" variant="secondary" aria-label={`New space in ${w.name}`} onClick={() => setOpen("space")}>
              <Plus /> New space
            </Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label={`Options for ${w.name}`}>
                <MoreHorizontal />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {w.is_owner ? <DropdownMenuItem onSelect={() => setOpen("rename")}>Rename</DropdownMenuItem> : null}
              <DropdownMenuItem disabled={w.is_default} onSelect={() => setDefault.run()}>
                Make default
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => navigate(`/w/${w.id}/keys`)}>API keys</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => navigate(`/w/${w.id}/settings`)}>Settings</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    >
      <Loaded of={spaces}>
        {(all) => (
          <Rows>
            {appsOf(plugins.data).map((a) => (
              <Row
                key={a.id}
                media={a.icon}
                title={<Link to={placeIn(w.id, a.pages[0]!)} reloadDocument={isSite(placeIn(w.id, a.pages[0]!))}>{a.label}</Link>}
                description={a.about}
                actions={
                  <Button size="sm" asChild>
                    <Link to={placeIn(w.id, a.pages[0]!)} reloadDocument={isSite(placeIn(w.id, a.pages[0]!))} aria-label={`Open ${a.label} in ${w.name}`}>
                      Open
                    </Link>
                  </Button>
                }
              />
            ))}
            <Row
              media={<Users />}
              title={names ? `${names.length} ${names.length === 1 ? "member" : "members"}` : "Members"}
              description={names ? names.slice(0, 5).join(", ") + (names.length > 5 ? ", …" : "") : undefined}
              actions={
                <>
                  {w.is_owner ? (
                    <Button size="sm" variant="quiet" aria-label={`Add somebody to ${w.name}`} onClick={() => setOpen("add")}>
                      Add
                    </Button>
                  ) : null}
                  <Button size="sm" variant="secondary" aria-label={`Invite to ${w.name}`} onClick={() => setOpen("invite")}>
                    <UserPlus /> Invite
                  </Button>
                  <Button size="sm" variant="secondary" aria-label={`Members of ${w.name}`} onClick={() => navigate(`/w/${w.id}/members`)}>
                    Manage
                  </Button>
                </>
              }
            />
            {all.map((s) => (
              <Row
                key={s.id}
                media={<Boxes />}
                title={s.name}
                description="Space"
                actions={
                  w.is_owner ? (
                    <>
                      <IconButton label={`Rename ${s.name} in ${w.name}`} onClick={() => setOpen({ rename: s })}>
                        <Pencil />
                      </IconButton>
                      <IconButton label={`Delete ${s.name} in ${w.name}`} variant="danger" onClick={() => setOpen({ remove: s })}>
                        <Trash2 />
                      </IconButton>
                    </>
                  ) : null
                }
              />
            ))}
          </Rows>
        )}
      </Loaded>
      {open === "invite" ? <Invite workspace={w} onClose={close} /> : null}
      {open === "add" ? <AddPerson workspace={w} onClose={close} /> : null}
      {open === "space" ? <NewSpace workspace={w.id} onClose={close} /> : null}
      {open === "rename" ? (
        <TextDialog title="Rename workspace" label="Name" submit="Save" start={w.name} onClose={close} run={(name) => call("kernel.workspace.rename", { name }, w.id)} />
      ) : null}
      {typeof open === "object" && "rename" in open ? <RenameSpace workspace={w.id} space={open.rename} onClose={close} /> : null}
      {typeof open === "object" && "remove" in open ? <DeleteSpace workspace={w.id} space={open.remove} onClose={close} /> : null}
    </Section>
  );
}
