import { Building2, MoreHorizontal, Plug, Users } from "lucide-react";
import { useState } from "react";
import { Avatar, Badge, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, IconButton, PageHeader, Row, Rows, Switch, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text } from "../../src";
import { adminWorkspaces, date, log, people, plugins, time } from "./mock";

/** Everybody with an account on this server. */
export function AdminUsers({ state, openDialog }: { state?: string; openDialog: (d: string, about?: string) => void }) {
  const all = Object.entries(people).map(([id, p]) => ({ id, ...p }));
  const me = "u-reez";
  return (
    <>
      <PageHeader title="Users" description="Everybody with an account on this server. New people come with an invite to a workspace." />
      {state === "empty" ? (
        <EmptyState filled icon={<Users />} title="No users yet" description="People create an account when they open an invite link." />
      ) : (
        <Rows>
          {all.map((u) => (
            <Row
              key={u.id}
              media={<Avatar name={u.name} size="sm" />}
              title={u.name}
              badges={
                <>
                  {u.super_admin ? <Badge size="sm">Super admin</Badge> : null}
                  {u.id === me ? <Badge size="sm">You</Badge> : null}
                  {u.disabled ? (
                    <Badge size="sm" tone="warning">
                      Disabled
                    </Badge>
                  ) : null}
                </>
              }
              description={[u.email, `Since ${date(u.created)}`].filter(Boolean).join(" · ")}
              actions={
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <IconButton label={`Options for ${u.name}`}>
                      <MoreHorizontal />
                    </IconButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => openDialog(u.super_admin ? "no-admin" : "make-admin", u.id)}>{u.super_admin ? "Take away super admin" : "Make super admin"}</DropdownMenuItem>
                    <DropdownMenuItem variant={u.disabled ? undefined : "destructive"} onSelect={() => openDialog(u.disabled ? "enable-user" : "disable-user", u.id)}>
                      {u.disabled ? "Enable" : "Disable"}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              }
            />
          ))}
        </Rows>
      )}
    </>
  );
}

/** All workspaces on the server. Their names are seen, not what is in them. */
export function AdminWorkspaces({ openDialog }: { openDialog: (d: string, about?: string) => void }) {
  return (
    <>
      <PageHeader title="Workspaces" description="All on this server. You see their names, but not what is in them." />
      <Rows>
        {adminWorkspaces.map((w) => {
          const owner = people[w.owner];
          return (
            <Row
              key={w.id}
              media={<Building2 />}
              title={w.name}
              badges={owner?.disabled ? <Badge size="sm" tone="warning">Owner is disabled</Badge> : null}
              description={`Owned by ${owner?.name ?? "…"} · ${w.members} ${w.members === 1 ? "member" : "members"}`}
              actions={
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <IconButton label={`Options for ${w.name}`}>
                      <MoreHorizontal />
                    </IconButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => openDialog("limit", w.id)}>Limit for files</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => openDialog("failed-jobs", w.id)}>Failed jobs</DropdownMenuItem>
                    <DropdownMenuItem disabled={!owner?.disabled} onSelect={() => openDialog("replace-owner", w.id)}>
                      Replace the owner
                    </DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onSelect={() => openDialog("delete-admin-workspace", w.id)}>
                      Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              }
            />
          );
        })}
      </Rows>
    </>
  );
}

/** Every plugin of the server program, and whether it is on. Switching is for everybody. */
export function AdminPlugins({ state, openDialog }: { state?: string; openDialog: (d: string, about?: string) => void }) {
  const all = state === "empty" ? [] : plugins;
  return (
    <>
      <PageHeader title="Plugins" description="They are part of the server program. Switching one off is for everybody." />
      {all.length ? (
        <Rows>
          {all.map((p) => (
            <Row
              key={p.id}
              media={<Plug />}
              title={p.label}
              badges={<Badge size="sm" font="mono">{p.version}</Badge>}
              description={p.enabled ? "On" : "Off. Its data stays."}
              actions={<Switch aria-label={p.id} checked={p.enabled} onCheckedChange={(yes) => (yes ? undefined : openDialog("switch-off", p.id))} />}
            />
          ))}
        </Rows>
      ) : (
        <EmptyState filled icon={<Plug />} title="This server has no plugins yet" description="Plugins are part of the server program. Update it to get them." />
      )}
    </>
  );
}

/** Who gave or took away access, and what super admins did. */
export function AdminLog() {
  const [most, setMost] = useState(6);
  const entries = log;
  const workspaces = adminWorkspaces.map((w) => ({ id: w.id, name: w.name }));
  const named = (text: string) => text.split(" ").map((id) => people[id]?.name ?? workspaces.find((w) => w.id === id)?.name ?? id).join(" ");
  return (
    <>
      <PageHeader title="Log" description="Who gave or took away access, and what super admins did. Kept for a year." />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>When</TableHead>
            <TableHead>Who</TableHead>
            <TableHead>What</TableHead>
            <TableHead>About</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.slice(0, most).map((e, i) => (
            <TableRow key={i}>
              <TableCell className="whitespace-nowrap">{time(e.at)}</TableCell>
              <TableCell>{e.by === null ? "Command line" : named(e.by)}</TableCell>
              <TableCell>
                <Text as="span" variant="mono">{e.what}</Text>
              </TableCell>
              <TableCell>{named(e.about)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {entries.length > most ? (
        <Button variant="quiet" onClick={() => setMost(entries.length)}>
          Show more
        </Button>
      ) : null}
    </>
  );
}

