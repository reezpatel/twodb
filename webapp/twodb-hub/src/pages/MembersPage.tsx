import { Avatar, Badge, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, IconButton, PageHeader, Row, Rows, Section } from "@twodb/blocks";
import { Mail, MoreHorizontal, UserPlus } from "lucide-react";
import { useState } from "react";
import { call } from "../api/client.ts";
import type { Member } from "../api/kernel.ts";
import { date, useHere, useQuickAction, useRead } from "../parts/data.ts";
import { useSettings } from "../parts/settings.tsx";
import { AskDialog } from "../parts/dialogs.tsx";
import { Loaded } from "../parts/Loaded.tsx";
import { AddPerson, Invite } from "../parts/people.tsx";

export function MembersPage() {
  const { me } = useHere();
  const members = useRead("kernel.members", {}, me.workspace);
  const invites = useRead("kernel.invites", {}, me.workspace);
  const [open, setOpen] = useState<"invite" | "add" | { remove: Member } | { owner: Member }>();
  const close = () => setOpen(undefined);
  const settings = useSettings();
  const withdraw = useQuickAction((invite: string) => call("kernel.invite.withdraw", { invite }, me.workspace), "The invite no longer works.");
  const nameOf = (id: string) => members.data?.find((m) => m.user === id)?.name ?? "somebody";
  const workspace = { id: me.workspace, name: me.workspace_name };
  const self = (m: Member) => m.user === me.user;
  return (
    <>
      <PageHeader
        title="Members"
        description="They see everything in the workspace that is not private."
        actions={
          <>
            {me.is_owner ? (
              <Button variant="secondary" onClick={() => setOpen("add")}>
                Add
              </Button>
            ) : null}
            <Button onClick={() => setOpen("invite")}>
              <UserPlus /> Invite
            </Button>
          </>
        }
      />
      <Section title="People">
        <Loaded of={members}>
          {(all) => (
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
                      {m.disabled ? <Badge size="sm" tone="warning">Disabled</Badge> : null}
                    </>
                  }
                  description={`Joined ${date(m.joined)}`}
                  actions={
                    self(m) && !m.is_owner ? (
                      <Button size="sm" variant="secondary" onClick={() => setOpen({ remove: m })}>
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
                          <DropdownMenuItem onSelect={() => setOpen({ owner: m })}>Make owner</DropdownMenuItem>
                          <DropdownMenuItem variant="destructive" onSelect={() => setOpen({ remove: m })}>
                            Remove
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : null
                  }
                />
              ))}
            </Rows>
          )}
        </Loaded>
      </Section>
      {invites.data?.length ? (
        <Section title="Open invites" description="Each works once.">
          <Rows>
            {invites.data.map((i) => (
              <Row
                key={i.id}
                media={<Mail />}
                title={`From ${nameOf(i.by)}`}
                description={`Ends ${date(i.expires)}`}
                actions={
                  me.is_owner || i.by === me.user ? (
                    <Button size="sm" variant="secondary" disabled={withdraw.busy} onClick={() => withdraw.run(i.id)}>
                      Withdraw
                    </Button>
                  ) : null
                }
              />
            ))}
          </Rows>
        </Section>
      ) : null}
      {open === "invite" ? <Invite workspace={workspace} onClose={close} /> : null}
      {open === "add" ? <AddPerson workspace={workspace} onClose={close} /> : null}
      {typeof open === "object" && "owner" in open ? (
        <AskDialog
          title={`Make ${open.owner.name} the owner?`}
          submit="Make owner"
          onClose={close}
          run={() => call("kernel.workspace.hand_over", { user: open.owner.user }, me.workspace)}
        >
          A workspace has one owner. You stay a member, and only {open.owner.name} can change this back.
        </AskDialog>
      ) : null}
      {typeof open === "object" && "remove" in open ? (
        <AskDialog
          title={self(open.remove) ? `Leave “${me.workspace_name}”?` : `Remove ${open.remove.name}?`}
          submit={self(open.remove) ? "Leave" : "Remove"}
          onClose={close}
          run={async () => {
            await call("kernel.member.remove", { user: open.remove.user }, me.workspace);
            if (self(open.remove)) settings.open(null); // back to the Home, of the workspace that opens first
          }}
        >
          Access ends right away, and apps delete their copy of this workspace. What was added stays.
        </AskDialog>
      ) : null}
    </>
  );
}
