import { AskDialog, messageOf, newId } from "@twodb/app-kit";
import { Alert, Button, Card, EmptyState, Field, FormDialog, IconButton, Input, Page, PageHeader, Select, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text, useLargeViewport } from "@twodb/blocks";
import type { UseQueryResult } from "@tanstack/react-query";
import { KeyRound, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import type { CredentialInfo, How, Overview } from "../api/kinetic.ts";
import { useKinetic } from "../parts/context.tsx";
import { useAction, useHost, useRead } from "../parts/data.ts";
import { Ready } from "../parts/show.tsx";

export const KINDS: Record<How["kind"], { label: string; about: string }> = {
  bearer: { label: "Bearer token", about: "Sent as `Authorization: Bearer \u2026`. Most services want this." },
  basic: { label: "User and password", about: "Sent as `Authorization: Basic \u2026`." },
  header: { label: "Own header", about: "Such as `X-Api-Key`." },
  plain: { label: "Plain", about: "For signatures of webhooks, code and commands." },
};
export function CredentialsPage({ start }: { start: UseQueryResult<Overview> }) {
  const { nameOf, shows } = useKinetic();
  const host = useHost();
  const large = useLargeViewport();
  const all = useRead("credentials", "kinetic.credential.list", {});
  const [open, setOpen] = useState<CredentialInfo | "new">();
  const [gone, setGone] = useState<CredentialInfo>();
  const used = (c: CredentialInfo) => c.used_by.map((id) => start.data?.workflows.find((w) => w.id === id)?.name ?? "a workflow of another space");
  const about = (c: CredentialInfo) => [KINDS[c.how.kind].label, ...(large ? [] : [c.hosts.join(", "), used(c).length ? `used by ${used(c).join(", ")}` : "not used"])].filter(Boolean).join(" \u00b7 ");
  const add = (
    <Button size="sm" onClick={() => setOpen("new")}>
      <Plus /> New credential
    </Button>
  );
  return (
    <Page as="div" width="wide">
      <PageHeader title="Credentials" description="Keys for other services. All members can use them in workflows, but nobody can read them again." actions={add} />
      <Ready of={all}>
        {(list) =>
          list.length ? (
            <Card>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Credential</TableHead>
                    {large ? (
                      <>
                        <TableHead>Only for</TableHead>
                        <TableHead>Used by</TableHead>
                        <TableHead>Changed</TableHead>
                      </>
                    ) : null}
                    <TableHead align="end">
                      <span className="sr-only">Delete</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.map((c) => (
                    <TableRow key={c.id} onClick={() => setOpen(c)}>
                      <TableCell wrap>
                        <Button variant="link" size="xs" onClick={(e) => (e.stopPropagation(), setOpen(c))}>
                          {c.name}
                        </Button>
                        <Text type="caption">{about(c)}</Text>
                      </TableCell>
                      {large ? (
                        <>
                          <TableCell wrap>
                            <Text as="span" type={c.hosts.length ? "code" : "caption"}>
                              {c.hosts.join(", ") || "Never sent"}
                            </Text>
                          </TableCell>
                          <TableCell wrap>
                            <Text as="span" type="caption">
                              {used(c).join(", ") || "Not used"}
                            </Text>
                          </TableCell>
                          <TableCell>
                            <Text as="span" type="caption">
                              {nameOf(c.by)}, {shows.short(c.at)}
                            </Text>
                          </TableCell>
                        </>
                      ) : null}
                      <TableCell align="end" onClick={(e) => e.stopPropagation()}>
                        <IconButton label={`Delete ${c.name}`} variant="danger" onClick={() => setGone(c)}>
                          <Trash2 />
                        </IconButton>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          ) : (
            <EmptyState icon={<KeyRound />} title="No credentials yet" description="Add the key of a service, and use it in a request." />
          )
        }
      </Ready>
      {open ? <CredentialDialog credential={open === "new" ? undefined : open} onClose={() => setOpen(undefined)} /> : null}
      {gone ? (
        <AskDialog title={`Delete “${gone.name}”?`} submit="Delete" areas={["credentials"]} run={() => host.call("kinetic.credential.delete", { id: gone.id })} done="The credential was deleted." onClose={() => setGone(undefined)}>
          {used(gone).length ? `It is used by ${used(gone).join(", ")}. Their steps will fail.` : "No workflow uses it."}
        </AskDialog>
      ) : null}
    </Page>
  );
}
export function CredentialDialog({ credential: c, kind = "bearer", onDone, onClose }: { credential?: CredentialInfo; kind?: How["kind"]; onDone?: (c: CredentialInfo) => void; onClose: () => void }) {
  const host = useHost();
  const [id] = useState(() => c?.id ?? newId<"Credential">());
  const [name, setName] = useState(c?.name ?? "");
  const [how, setHow] = useState<How>(c?.how ?? ({ kind, name: "X-Api-Key", user: "" } as How));
  const [hosts, setHosts] = useState(c?.hosts.join(", ") ?? "");
  const [secret, setSecret] = useState("");
  const list = hosts.split(/[\s,]+/).filter(Boolean);
  const clean: How = how.kind === "header" ? { kind: "header", name: how.name.trim() } : how.kind === "basic" ? { kind: "basic", user: how.user } : { kind: how.kind };
  // The server wants it again then, so that nobody can send a key they do not know to a server of their own.
  const needed = !c || JSON.stringify(clean) !== JSON.stringify(c.how) || list.join() !== c.hosts.join();
  const save = useAction(() => host.call("kinetic.credential.save", { id: id as never, name: name.trim(), how: clean, hosts: how.kind === "plain" ? [] : list, secret: secret || null }), ["credentials"], (r) => onDone?.(r));
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={c ? c.name : "New credential"}
      submitLabel="Save"
      busy={save.isPending}
      submitDisabled={!name.trim() || (needed && !secret)}
      error={save.error && messageOf(save.error)}
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
    >
      <Field label="Name">
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus />
      </Field>
      <Field label="Kind" hint={KINDS[how.kind].about.replaceAll("`", "")}>
        <Select value={how.kind} onValueChange={(k) => setHow({ kind: k, name: "X-Api-Key", user: "" } as How)} options={Object.entries(KINDS).map(([value, k]) => ({ value, label: k.label }))} />
      </Field>
      {how.kind === "header" ? (
        <Field label="Name of the header">
          <Input value={how.name} onChange={(e) => setHow({ kind: "header", name: e.target.value })} />
        </Field>
      ) : null}
      {how.kind === "basic" ? (
        <Field label="User">
          <Input value={how.user} onChange={(e) => setHow({ kind: "basic", user: e.target.value })} autoComplete="off" />
        </Field>
      ) : null}
      {how.kind === "plain" ? (
        <Alert tone="warning" icon>
          Everybody who can write the code of a step can read this value.
        </Alert>
      ) : (
        <Field label="Servers that may get it" hint="Such as api.github.com. It is never sent anywhere else.">
          <Input value={hosts} onChange={(e) => setHosts(e.target.value)} placeholder="api.example.com" />
        </Field>
      )}
      <Field label={how.kind === "basic" ? "Password" : "Secret"} hint={c ? (needed ? "Enter it again, as something else changed." : "Leave it empty to keep the old one.") : undefined}>
        <Input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="new-password" />
      </Field>
    </FormDialog>
  );
}
