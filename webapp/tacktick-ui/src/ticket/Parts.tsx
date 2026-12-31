import { canShow, FilePreview, isPicture, messageOf, newId } from "@twodb/app-kit";
import {
  Button, CheckRow, CheckRows, ContextMeter, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, FileCard, FilePicker, FormDialog, IconButton, Input, OpenRow, OpenRows, safeLink, Section, Stack, TaskRows,
} from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ChevronDown, Download, Ellipsis, ExternalLink, Pencil, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { useState } from "react";
import type { BoardSetup, ChecklistItemRow, TicketDetails, TicketFileRow, TicketUrlRow } from "../api/tacktick.ts";
import { moved } from "../lib/order.ts";
import { isClosed } from "../lib/words.ts";
import { firstStatus, values } from "../lib/tickets.ts";
import { nameOf, useChange } from "../parts/change.ts";
import { useTacktick } from "../parts/context.tsx";
import { changed, useAction, useQuickAction } from "../parts/data.ts";
import { EditText } from "../parts/edit.tsx";
import { useOpen } from "../parts/nav.ts";
import { PickTicket } from "../parts/PickTicket.tsx";
import { SubTicketRow } from "../parts/SubTicketRow.tsx";
import { again, stop, TABLE, upload, useUploads } from "./uploads.ts";

export interface PartProps {
  of: TicketDetails;
  setup: BoardSetup;
  /** The board is archived, so nothing can be changed. */
  fixed: boolean;
}

/** A line to add something. It stays, so more can follow. */
function AddLine({ label, onAdd }: { label: string; onAdd: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState("");
  const add = async () => {
    const wanted = text.trim();
    if (!wanted) return;
    setText("");
    // What was typed comes back, unless something new is there.
    if (!(await onAdd(wanted))) setText((now) => now || wanted);
  };
  return <Input aria-label={label} placeholder={label} maxLength={500} enterKeyHint="done" startIcon={<Plus />} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void add()} />;
}

export function Checklist({ of: d, fixed }: PartProps) {
  const { host } = useTacktick();
  const client = useQueryClient();
  const { edit } = useChange();
  const [adding, setAdding] = useState<string>();
  const all = async (done: boolean) => {
    const items = d.items.map((i) => ({ ...i, done }));
    await edit(d.info, (now) => ({ ...now, items, info: { ...now.info, items: items.length, items_done: items.filter((i) => i.done).length } }), () => Promise.all(items.filter((i, at) => i.done !== d.items[at]!.done).map((i) => host.call("tacktick.ticket.save_item", { item: i, remove: false }))));
    await changed(client, "tickets", "start");
  };
  const save = (items: ChecklistItemRow[], item: ChecklistItemRow, remove = false) =>
    edit(d.info, (now) => ({ ...now, items, info: { ...now.info, items: items.length, items_done: items.filter((i) => i.done).length } }), () => host.call("tacktick.ticket.save_item", { item, remove }));
  const put = (item: ChecklistItemRow) => void save(d.items.map((i) => (i.id === item.id ? item : i)), item);
  const move = (at: number, by: 1 | -1) => {
    const place = moved(d.items, at, by);
    if (!place) return;
    const item = { ...d.items[at]!, place };
    const rest = d.items.filter((_, i) => i !== at);
    void save([...rest.slice(0, at + by), item, ...rest.slice(at + by)], item);
  };
  if (fixed && !d.items.length) return null;
  return (
    <Section title="Checklist" actions={<ContextMeter
      variant="done"
      used={d.items.filter((i) => i.done).length}
      limit={d.items.length || 1}
      label={`Checklist complete: ${d.items.filter((i) => i.done).length} of ${d.items.length} done`}
      unitLabel="complete"
      onDoneChange={fixed ? undefined : () => void all(d.items.some((i) => !i.done))}
    />}>
      {d.items.length ? (
        <CheckRows label="Checklist">
          {d.items.map((i, at) => (
            <CheckRow
              key={i.id}
              label={i.text}
              done={i.done}
              size="sm"
              disabled={fixed}
              onDone={(done) => put({ ...i, done })}
              actions={
                fixed ? null : (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <IconButton label={`Options for ${i.text}`}>
                        <Ellipsis />
                      </IconButton>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {at ? <DropdownMenuItem onSelect={() => move(at, -1)}><ArrowUp /> Up</DropdownMenuItem> : null}
                      {at < d.items.length - 1 ? <DropdownMenuItem onSelect={() => move(at, 1)}><ArrowDown /> Down</DropdownMenuItem> : null}
                      <DropdownMenuItem variant="destructive" onSelect={() => void save(d.items.filter((x) => x.id !== i.id), i, true)}>
                        <Trash2 /> Remove
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )
              }
            >
              <EditText autoFocus={adding === i.id} onFocus={() => { setAdding(undefined); }} label={`Text of ${i.text}`} size="compact" appearance="bare" emphasis={i.done ? "done" : "normal"} disabled={fixed} required value={i.text} onSave={(text) => put({ ...i, text })} />
            </CheckRow>
          ))}
        </CheckRows>
      ) : null}
      {fixed ? null : (
        <AddLine
          label="Add to the checklist"
          onAdd={(text) => {
            const item: ChecklistItemRow = { id: newId<"ChecklistItemRow">(), ticket_id: d.info.ticket.id, text, done: false, place: "" };
            setAdding(item.id);
            return save([...d.items, item], item);
          }}
        />
      )}
    </Section>
  );
}

export function SubTickets({ of: d, setup, fixed }: PartProps) {
  const { host } = useTacktick();
  const open = useOpen();
  const add = useQuickAction((title: string) => host.call("tacktick.ticket.create", { id: newId<"TicketRow">(), board: setup.board.id, title, items: [], values: values({ parent: d.info.ticket.id }) }), ["tickets", "ticket"]);
  // Only one level.
  if (d.parent || (fixed && !d.subtickets.length)) return null;
  return (
    <Section title="Sub-tickets" actions={<ContextMeter variant="done" used={d.subtickets.filter((t) => isClosed(t.kind)).length} limit={d.subtickets.length || 1} label={`Sub-tickets complete: ${d.subtickets.filter((t) => isClosed(t.kind)).length} of ${d.subtickets.length} done`} unitLabel="complete" />}>
      {d.subtickets.length ? (
        <TaskRows label="Sub-tickets" variant="plain">
          {d.subtickets.map((t) => (
            <SubTicketRow key={t.ticket.id} of={t} onOpen={() => open(nameOf(t))} />
          ))}
        </TaskRows>
      ) : null}
      {fixed || !firstStatus(setup.statuses) ? null : (
        <AddLine
          label="Add a sub-ticket"
          onAdd={(title) =>
            add.start(title).then(
              () => true,
              () => false,
            )
          }
        />
      )}
    </Section>
  );
}

const KINDS: [string, string][] = [["blocks", "Blocks"], ["blocked_by", "Is blocked by"], ["relates", "Relates to"], ["duplicates", "Duplicates"], ["duplicated_by", "Is duplicated by"]];
export function Relations({ of: d, fixed }: PartProps) {
  const { host } = useTacktick();
  const open = useOpen();
  const [kind, setKind] = useState<string>();
  const link = useQuickAction(({ kind, other, remove }: { kind: string; other: string; remove: boolean }) => host.call("tacktick.ticket.link", { ticket: d.info.ticket.id, other, kind, remove }), ["tickets", "ticket"]);
  if (fixed && !d.links.length) return null;
  const name = (k: string) => KINDS.find((x) => x[0] === k)?.[1] ?? k;
  return (
    <Section
      title="Relations"
      actions={
        fixed ? null : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="quiet" size="compact">
                <Plus /> Relation <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {KINDS.map(([id, label]) => (
                <DropdownMenuItem key={id} onSelect={() => setKind(id)}>
                  {label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      }
    >
      {d.links.length ? (
        <OpenRows label="Relations">
          {KINDS.flatMap(([k]) => d.links.filter((l) => l.kind === k)).map((l) => (
            <OpenRow
              key={`${l.kind} ${l.ticket.ticket.id}`}
              title={l.ticket.ticket.title}
              description={`${name(l.kind)} · ${nameOf(l.ticket)} · ${l.ticket.status}`}
              onOpen={() => open(nameOf(l.ticket))}
              actions={
                fixed ? null : (
                  <IconButton label={`Remove the relation with ${nameOf(l.ticket)}`} disabled={link.busy} onClick={() => link.run({ kind: l.kind, other: l.ticket.ticket.id, remove: true })}>
                    <X />
                  </IconButton>
                )
              }
            />
          ))}
        </OpenRows>
      ) : null}
      {kind ? <PickTicket title={name(kind)} about={`${nameOf(d.info)} ${name(kind).toLowerCase()} the ticket you choose.`} fits={(t) => t.ticket.id !== d.info.ticket.id && !d.links.some((l) => l.kind === kind && l.ticket.ticket.id === t.ticket.id)} onPick={(t) => link.run({ kind, other: t.ticket.id, remove: false })} onClose={() => setKind(undefined)} /> : null}
    </Section>
  );
}

export function Links({ of: d, fixed }: PartProps) {
  const { host } = useTacktick();
  const [edit, setEdit] = useState<TicketUrlRow | "new">();
  const remove = useQuickAction((url: TicketUrlRow) => host.call("tacktick.ticket.save_url", { url, remove: true }), ["ticket"], "The link is removed.");
  if (fixed && !d.urls.length) return null;
  return (
    <Section
      title="Links"
      actions={
        fixed ? null : (
          <Button variant="quiet" size="compact" onClick={() => setEdit("new")}>
            <Plus /> Link
          </Button>
        )
      }
    >
      {d.urls.length ? (
        <OpenRows label="Links">
          {d.urls.map((u) => (
            <OpenRow
              key={u.id}
              media={<ExternalLink />}
              title={u.title || u.url}
              description={u.title ? u.url : undefined}
              onOpen={() => ((safe) => safe && host.openPage(safe))(safeLink(u.url))}
              actions={
                fixed ? null : (
                  <>
                    <IconButton label={`Edit the link ${u.title || u.url}`} onClick={() => setEdit(u)}>
                      <Pencil />
                    </IconButton>
                    <IconButton label={`Remove the link ${u.title || u.url}`} variant="danger" disabled={remove.busy} onClick={() => remove.run(u)}>
                      <Trash2 />
                    </IconButton>
                  </>
                )
              }
            />
          ))}
        </OpenRows>
      ) : null}
      {edit ? <EditLink ticket={d.info.ticket.id} of={edit === "new" ? undefined : edit} onClose={() => setEdit(undefined)} /> : null}
    </Section>
  );
}
function EditLink({ ticket, of: u, onClose }: { ticket: string; of?: TicketUrlRow; onClose: () => void }) {
  const { host } = useTacktick();
  const [url, setUrl] = useState(u?.url ?? "");
  const [title, setTitle] = useState(u?.title ?? "");
  const [id] = useState(() => u?.id ?? newId<"TicketUrlRow">());
  const save = useAction(() => {
    const text = url.trim();
    return host.call("tacktick.ticket.save_url", { url: { id, ticket_id: ticket, title: title.trim(), url: /^https?:\/\//i.test(text) ? text : `https://${text}` }, remove: false });
  }, ["ticket"]);
  return (
    <FormDialog open onOpenChange={onClose} title={u ? "Edit link" : "New link"} submitLabel={u ? "Save" : "Add"} submitDisabled={!url.trim()} busy={save.isPending} error={save.error && messageOf(save.error)} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}>
      <Field label="Address">
        <Input value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" placeholder="https://" maxLength={2000} autoFocus />
      </Field>
      <Field label="Title" hint="Without one, the address is shown.">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={500} />
      </Field>
    </FormDialog>
  );
}

export function Files({ of: d, fixed }: PartProps) {
  const { host, me } = useTacktick();
  const client = useQueryClient();
  const sending = useUploads(d.info.ticket.id);
  const [open, setOpen] = useState<TicketFileRow>();
  const link = (f: TicketFileRow, image: "large" | null = null) => host.call("kernel.file.download_link", { table: TABLE, key: [f.ticket_id, f.id], file: f.file!, name: f.name, image });
  const save = useQuickAction(async (f: TicketFileRow) => host.openFile(await link(f)), []);
  const remove = useQuickAction((file: TicketFileRow) => host.call("tacktick.ticket.attach", { file, remove: true }), ["ticket", "tickets"], "The file is removed.");
  const files = d.files.filter((f) => !sending.some((u) => u.row.id === f.id));
  if (fixed && !files.length) return null;
  return (
    <Section
      title="Files"
      actions={
        fixed ? null : (
          <FilePicker onFiles={(all) => void upload(host, client, d.info.ticket.id, me.user, all)}>
            {(choose) => (
              <Button variant="quiet" size="compact" onClick={choose}>
                <Plus /> File
              </Button>
            )}
          </FilePicker>
        )
      }
    >
      {files.length + sending.length ? (
        <Stack direction="row" gap="sm" wrap>
          {files.map((f) => (
            <FileCard
              key={f.id}
              name={f.name}
              kind={f.kind}
              size={f.size}
              onOpen={() => (canShow(f) ? setOpen(f) : save.run(f))}
              actions={
                <>
                  <IconButton label={`Save ${f.name}`} onClick={() => save.run(f)}>
                    <Download />
                  </IconButton>
                  {fixed ? null : (
                    <IconButton label={`Remove ${f.name}`} variant="danger" disabled={remove.busy} onClick={() => remove.run(f)}>
                      <Trash2 />
                    </IconButton>
                  )}
                </>
              }
            />
          ))}
          {sending.map((u) => (
            <FileCard
              key={u.row.id}
              name={u.row.name}
              kind={u.row.kind}
              size={u.row.size}
              progress={u.progress}
              error={u.error}
              actions={
                <>
                  {u.error ? (
                    <IconButton label={`Send ${u.row.name} again`} onClick={() => void again(host, client, u)}>
                      <RefreshCw />
                    </IconButton>
                  ) : null}
                  <IconButton label={`Do not send ${u.row.name}`} onClick={() => void stop(host, client, u)}>
                    <X />
                  </IconButton>
                </>
              }
            />
          ))}
        </Stack>
      ) : null}
      {open ? <FilePreview of={open} read={async () => host.readFile(await link(open, isPicture(open) ? "large" : null))} onSave={() => save.run(open)} onClose={() => setOpen(undefined)} /> : null}
    </Section>
  );
}
