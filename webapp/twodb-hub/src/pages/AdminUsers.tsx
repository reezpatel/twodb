import { Avatar, Badge, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, IconButton, PageHeader, Row, Rows } from "@twodb/blocks";
import { MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { call } from "../api/client.ts";
import type { User } from "../api/kernel.ts";
import { date, useAccount, useRead } from "../parts/data.ts";
import { AskDialog } from "../parts/dialogs.tsx";
import { Loaded } from "../parts/Loaded.tsx";

const actions = {
  admin: { title: "Make NAME a super admin?", submit: "Make super admin", text: "They can manage all users, workspaces and plugins of this server, but do not see what is in other workspaces." },
  noAdmin: { title: "Is NAME no longer a super admin?", submit: "Take it away", text: "They keep their account and workspaces." },
  disable: { title: "Disable NAME?", submit: "Disable", text: "They can no longer sign in, and their apps and API keys stop working. Nothing is deleted, and you can enable them again." },
  enable: { title: "Enable NAME again?", submit: "Enable", text: "Their apps and API keys work again." },
};

export function AdminUsers() {
  const me = useAccount().user.id;
  const users = useRead("kernel.admin.users", {});
  const [ask, setAsk] = useState<{ user: User; what: keyof typeof actions }>();
  const run = ({ id }: User, what: keyof typeof actions) =>
    what === "admin" || what === "noAdmin"
      ? call("kernel.admin.set_super_admin", { user: id, on: what === "admin" })
      : call("kernel.admin.set_user_disabled", { user: id, on: what === "disable" });
  return (
    <>
      <PageHeader title="Users" description="Everybody with an account on this server. New people come with an invite to a workspace." />
      <Loaded of={users}>
        {(all) => (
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
                    {u.disabled ? <Badge size="sm" tone="warning">Disabled</Badge> : null}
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
                      <DropdownMenuItem onSelect={() => setAsk({ user: u, what: u.super_admin ? "noAdmin" : "admin" })}>{u.super_admin ? "Take away super admin" : "Make super admin"}</DropdownMenuItem>
                      <DropdownMenuItem variant={u.disabled ? undefined : "destructive"} onSelect={() => setAsk({ user: u, what: u.disabled ? "enable" : "disable" })}>
                        {u.disabled ? "Enable" : "Disable"}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                }
              />
            ))}
          </Rows>
        )}
      </Loaded>
      {ask ? (
        <AskDialog
          title={actions[ask.what].title.replace("NAME", () => ask.user.name)}
          submit={actions[ask.what].submit}
          danger={ask.what === "disable" || ask.what === "noAdmin"}
          onClose={() => setAsk(undefined)}
          run={() => run(ask.user, ask.what)}
        >
          {actions[ask.what].text}
        </AskDialog>
      ) : null}
    </>
  );
}
