import { Badge, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, Field, FormDialog, IconButton, Input, PageHeader, Row, Rows, Button, Section, Select, Text } from "@twodb/blocks";
import { Building2, CircleCheck, MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { call, messageOf } from "../api/client.ts";
import type { User, WorkspaceSummary } from "../api/kernel.ts";
import { time, useAction, useQuickAction, useRead } from "../parts/data.ts";
import { AskDialog } from "../parts/dialogs.tsx";
import { Loaded } from "../parts/Loaded.tsx";

type Open = { what: "limit" | "owner" | "jobs" | "remove"; of: WorkspaceSummary };

export function AdminWorkspaces() {
  const all = useRead("kernel.admin.workspaces", {});
  const users = useRead("kernel.admin.users", {});
  const [open, setOpen] = useState<Open>();
  const close = () => setOpen(undefined);
  const owner = (w: WorkspaceSummary) => users.data?.find((u) => u.id === w.owner);
  return (
    <>
      <PageHeader title="Workspaces" description="All on this server. You see their names, but not what is in them." />
      <Loaded of={all}>
        {(all) => (
          <Rows>
            {all.map((w) => (
              <Row
                key={w.id}
                media={<Building2 />}
                title={w.name}
                badges={owner(w)?.disabled ? <Badge size="sm" tone="warning">Owner is disabled</Badge> : null}
                description={`Owned by ${owner(w)?.name ?? "…"} · ${w.members} ${w.members === 1 ? "member" : "members"}`}
                actions={
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <IconButton label={`Options for ${w.name}`}>
                        <MoreHorizontal />
                      </IconButton>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setOpen({ what: "limit", of: w })}>Limit for files</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setOpen({ what: "jobs", of: w })}>Failed jobs</DropdownMenuItem>
                      <DropdownMenuItem disabled={!owner(w)?.disabled} onSelect={() => setOpen({ what: "owner", of: w })}>
                        Replace the owner
                      </DropdownMenuItem>
                      <DropdownMenuItem variant="destructive" onSelect={() => setOpen({ what: "remove", of: w })}>
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                }
              />
            ))}
          </Rows>
        )}
      </Loaded>
      {open?.what === "limit" ? <Limit of={open.of} onClose={close} /> : null}
      {open?.what === "jobs" ? <Jobs of={open.of} onClose={close} /> : null}
      {open?.what === "owner" ? <Owner of={open.of} users={users.data ?? []} onClose={close} /> : null}
      {open?.what === "remove" ? (
        <AskDialog
          title={`Delete “${open.of.name}”?`}
          submit="Delete workspace"
          type={open.of.name}
          onClose={close}
          run={() => call("kernel.account.delete_workspace", { workspace: open.of.id })}
          done="The workspace is deleted."
        >
          All data of all members in this workspace is deleted. This cannot be undone.
        </AskDialog>
      ) : null}
    </>
  );
}

const GB = 1024 ** 3;
function Limit({ of, onClose }: { of: WorkspaceSummary; onClose: () => void }) {
  const [text, setText] = useState("");
  const size = text.trim() ? Number(text.replace(",", ".")) : null;
  const save = useAction<void>(() => call("kernel.admin.set_file_limit", { workspace: of.id, bytes: size === null ? null : Math.round(size * GB) }), "Saved.");
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={`Limit for files in “${of.name}”`}
      submitLabel="Save"
      busy={save.isPending}
      submitDisabled={size !== null && !(size >= 0 && Number.isFinite(size))}
      error={save.error && messageOf(save.error)}
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
    >
      <Field label="Gigabytes for all files together" hint="Leave it empty for the usual limit of the server. Files that are there already stay.">
        <Input value={text} onChange={(e) => setText(e.target.value)} inputMode="decimal" autoFocus />
      </Field>
    </FormDialog>
  );
}

function Owner({ of, users, onClose }: { of: WorkspaceSummary; users: User[]; onClose: () => void }) {
  const [user, setUser] = useState("");
  const save = useAction<void>(() => call("kernel.admin.replace_owner", { workspace: of.id, user }));
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={`New owner of “${of.name}”`}
      submitLabel="Make owner"
      submitVariant="danger"
      busy={save.isPending}
      submitDisabled={!user}
      error={save.error && messageOf(save.error)}
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
    >
      <Field label="User" hint="They get access to everything in it that is not private.">
        <Select value={user} onValueChange={setUser} searchable options={users.filter((u) => !u.disabled).map((u) => ({ value: u.id, label: u.name, description: u.email ?? undefined }))} />
      </Field>
    </FormDialog>
  );
}

function Jobs({ of, onClose }: { of: WorkspaceSummary; onClose: () => void }) {
  const jobs = useRead("kernel.admin.failed_jobs", { workspace: of.id });
  const retry = useQuickAction((job: number) => call("kernel.admin.retry_job", { workspace: of.id, job }), "It runs again.");
  const drop = useQuickAction((job: number) => call("kernel.admin.drop_job", { workspace: of.id, job }));
  return (
    <FormDialog open onOpenChange={onClose} size="lg" title={`Failed jobs in “${of.name}”`} submitLabel="" hideSubmit cancelLabel="Close" onSubmit={() => {}}>
      <Section title="" description="Background work that was given up after several tries.">
        <Loaded of={jobs}>
          {(all) =>
            all.length ? (
              <Rows>
                {all.map((j) => (
                  <Row
                    key={j.id}
                    title={<Text as="span" variant="mono">{j.name}</Text>}
                    description={`${time(j.ended)}, ${j.tries} tries: ${j.error}`}
                    actions={
                      <>
                        <Button type="button" size="sm" variant="secondary" disabled={retry.busy} onClick={() => retry.run(j.id)}>
                          Try again
                        </Button>
                        <Button type="button" size="sm" variant="quiet" disabled={drop.busy} onClick={() => drop.run(j.id)}>
                          Forget
                        </Button>
                      </>
                    }
                  />
                ))}
              </Rows>
            ) : (
              <EmptyState icon={<CircleCheck />} title="None" />
            )
          }
        </Loaded>
      </Section>
    </FormDialog>
  );
}
