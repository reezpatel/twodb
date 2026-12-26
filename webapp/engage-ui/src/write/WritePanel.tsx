import { codeOf, messageOf, newId, useToasts } from "@twodb/app-kit";
import {
  Alert, Button, ButtonGroup, Disclosure, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropZone, FileCard, FilePicker, FormDialog, HtmlFrame, IconButton, Input, LineField, RichEditor, Select, Spacer,
  Stack, Text, TokenInput, Toolbar, WorkPanel,
} from "@twodb/blocks";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Paperclip, RotateCw, Send, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DraftDetails, DraftFileRow, DraftRow, Person } from "../api/engage.ts";
import { isEmpty, join, split, type Parts } from "../lib/draft-html.ts";
import { isAddress, nameOf, readPeople, suggested, wholeName, withoutDoubles } from "../lib/people.ts";
import { DraftSaver } from "../lib/saver.ts";
import { useEngage } from "../parts/context.tsx";
import { changed, useRead } from "../parts/data.ts";
import { usualTimes, WhenDialog } from "../parts/dialogs.tsx";
import { useWrite, type Fresh } from "./open.tsx";

/** The mail that is being written, over everything else. */
export function WritePanel({ id }: { id: string }) {
  const { host } = useEngage();
  const { fresh, close } = useWrite();
  const mine = fresh.get(id);
  const [version, setVersion] = useState(0);
  const saved = useQuery({
    // Not again by itself: what is on the screen is newer.
    queryKey: ["writing", id, version],
    queryFn: async () => (await host.call("engage.draft.list", {})).find((d) => d.draft.id === id) ?? null,
    enabled: !mine,
    staleTime: Infinity,
    gcTime: 0,
  });
  const again = () => {
    fresh.delete(id);
    setVersion((v) => v + 1);
  };
  if (mine) return <Writer key={id} start={{ draft: mine.saver?.draft ?? mine.draft, files: mine.files ?? [] }} fresh={mine} onReload={again} />;
  if (saved.data) return <Writer key={`${id} ${version}`} start={saved.data} onReload={again} />;
  return (
    <WorkPanel title="Draft" onClose={close}>
      <Stack padding="md">
        {saved.error ? <Alert tone="danger">{messageOf(saved.error)}</Alert> : saved.data === null ? <Alert tone="info">This draft was sent or deleted.</Alert> : <Text variant="muted">Loading…</Text>}
      </Stack>
    </WorkPanel>
  );
}

interface Sending {
  row: DraftFileRow;
  progress: number;
  error?: string;
  stop?: AbortController;
  /** As long as it is not there. */
  data?: File;
}

function Writer({ start, fresh: isFresh, onReload }: { start: DraftDetails; fresh?: Fresh; onReload: () => void }) {
  const { host, start: all, zone, show } = useEngage();
  const { close, open, fresh, busy: unsaved } = useWrite();
  const { toast } = useToasts();
  const client = useQueryClient();
  const [, draw] = useState(0);
  const alive = useRef(true);
  const [saver] = useState(
    () => isFresh?.saver ?? new DraftSaver(start.draft, isFresh ? null : start.draft.edited_at, (draft, read_at) => host.call("engage.draft.save", { draft, read_at }), () => {}),
  );
  const d = saver.draft;
  const parts = useRef<Parts>(undefined);
  parts.current ??= split(d.html);
  const [files, setFiles] = useState<Sending[]>(() => start.files.map((row) => ({ row, progress: 1 })));
  const sending = useRef(files);
  sending.current = files;
  const touched = useRef(!!isFresh?.unsaved || !!isFresh?.saver);
  const signedOut = useRef(false);
  useEffect(() => {
    saver.tell = () => {
      if (saver.state === "saved" && fresh.get(d.id)?.unsaved) keep();
      // Reading something asks the user to sign in again. Once, and not only when the page looks for news.
      const over = saver.state === "failed" && codeOf(saver.problem) === "session.ended";
      if (over && !signedOut.current) void changed(client);
      if (over || saver.state === "saved") signedOut.current = over;
      if (alive.current) draw((n) => n + 1);
    };
    // It could not be saved when it was closed, so try again.
    if (isFresh?.unsaved) saver.change({});
    const here = () => saver.unsaved || sending.current.some((f) => f.progress < 1 && !f.error);
    unsaved.current = here;
    unsaved.save = () => saver.flush();
    return () => {
      if (unsaved.current === here) [unsaved.current, unsaved.save] = [() => false, async () => {}];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once
  }, [saver]);
  const [more, setMore] = useState(d.cc.length + d.bcc.length > 0);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<"when" | { subject: number | null }>();
  // An address that was typed but not yet finished.
  const typed = useRef<Record<"recipients" | "cc" | "bcc", string>>({ recipients: "", cc: "", bcc: "" });

  const change = useCallback(
    (part: Partial<DraftRow>) => {
      touched.current = true;
      setProblem(undefined);
      saver.change(part);
    },
    [saver],
  );
  const write = (part: Partial<Parts>) => {
    parts.current = { ...parts.current!, ...part };
    change({ html: join(parts.current) });
  };

  // While this is closed, or was closed once without being saved, the others find it here.
  const keep = (why?: string) => {
    const files = sending.current.filter((f) => !f.error && f.progress === 1).map((f) => f.row);
    fresh.set(d.id, { draft: saver.draft, copies: [], files, saver, unsaved: why === undefined ? undefined : { why } });
  };
  // Whatever way this goes away, nothing that was written is lost.
  const later = useRef<() => void>(() => {});
  later.current = () => {
    if (saver.ended) return;
    for (const [name, text] of Object.entries(typed.current)) {
      const people = readPeople(text).filter((p) => isAddress(p.address));
      if (people.length) saver.change({ [name]: withoutDoubles([...saver.draft[name as "cc"], ...people]) });
    }
    // Opened again before it is saved, it goes on with this one and not with what the server still has.
    if (saver.unsaved) keep();
    void saver
      .flush()
      .then(async () => {
        if (saver.open || saver.ended) return;
        // Opened by "forward" and closed without a word.
        if (isFresh && saver.exists && !touched.current) {
          saver.end();
          await host.call("engage.draft.delete", { id: d.id });
        }
        if (saver.exists) fresh.delete(d.id);
        await changed(client, "mail");
      })
      .catch((e) => {
        if (saver.open || saver.ended) return;
        keep(messageOf(e));
        // It goes on trying.
        saver.tell = () => {
          if (saver.state !== "saved") return;
          fresh.delete(d.id);
          void changed(client, "mail");
        };
        toast(`The draft was not saved: ${messageOf(e)}`, { tone: "error", action: { label: "Open", run: () => open(d.id) } });
      });
  };
  useEffect(() => {
    alive.current = saver.open = true;
    const hide = () => document.visibilityState === "hidden" && void saver.flush().catch(() => {});
    document.addEventListener("visibilitychange", hide);
    return () => {
      alive.current = saver.open = false;
      document.removeEventListener("visibilitychange", hide);
      // Not when React only tries whether this can be repeated.
      queueMicrotask(() => alive.current || later.current());
    };
  }, [saver]);

  const put = (id: string, part: Partial<Sending>) => setFiles((f) => f.map((x) => (x.row.id === id ? { ...x, ...part } : x)));
  const table = { table: "engage__draft_file" };
  const attach = async (chosen: File[]) => {
    touched.current = true;
    const rows = chosen.map((f): Sending => ({
      row: { draft_id: d.id, id: newId(), name: f.name, kind: f.type || "application/octet-stream", size: f.size, content_id: null, file: newId(), copy_of: null },
      progress: 0,
      stop: new AbortController(),
      data: f,
    }));
    setFiles((f) => [...f, ...rows]);
    for (const r of rows) await sendOne(r);
  };
  const sendOne = async ({ row, data, stop }: Sending) => {
    try {
      // A file belongs to a draft that exists.
      await saver.flush(true);
      await host.call("engage.draft.attach", { file: row, remove: false });
      const place = { ...table, key: [row.draft_id, row.id], file: row.file! };
      const link = await host.call("kernel.file.upload_link", { ...place, size: row.size, kind: row.kind });
      await host.sendFile(link, data!, (progress) => put(row.id, { progress: Math.min(progress, 0.99) }), stop!.signal);
      await host.call("kernel.file.finish", place);
      put(row.id, { progress: 1, data: undefined });
    } catch (e) {
      if (!stop!.signal.aborted) put(row.id, { error: messageOf(e) });
    }
  };
  /** With a new id, as half of the first one may be there. */
  const again = async (old: Sending) => {
    const next: Sending = { row: { ...old.row, id: newId(), file: old.data ? newId() : null }, progress: 0, data: old.data, stop: new AbortController() };
    setFiles((f) => f.map((x) => (x.row.id === old.row.id ? next : x)));
    await host.call("engage.draft.attach", { file: old.row, remove: true }).catch(() => {}); // it may not have got that far
    await (old.data ? sendOne(next) : copyOne(next.row));
  };
  const copyOne = async (row: DraftFileRow) => {
    try {
      await saver.flush(true);
      await host.call("engage.draft.attach", { file: row, remove: false });
      put(row.id, { progress: 1 });
    } catch (e) {
      put(row.id, { error: messageOf(e) });
    }
  };
  const remove = async ({ row, stop }: Sending) => {
    touched.current = true;
    stop?.abort();
    setFiles((f) => f.filter((x) => x.row.id !== row.id));
    await host.call("engage.draft.attach", { file: row, remove: true }).catch(() => {}); // it may not have got that far
  };

  // Files of the mail that is forwarded.
  const copied = useRef(false);
  useEffect(() => {
    if (!isFresh?.copies.length || copied.current) return;
    copied.current = true;
    const rows = isFresh.copies.map(({ of: a, inside }): DraftFileRow => ({
      draft_id: d.id, id: newId(), name: a.name, kind: a.kind, size: a.size, content_id: inside ? a.content_id : null, file: null, copy_of: a.id,
    }));
    isFresh.copies = [];
    setFiles((f) => [...f, ...rows.map((row) => ({ row, progress: 0 }))]);
    void (async () => {
      for (const row of rows) await copyOne(row);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once
  }, []);

  // Files that are dropped beside it.
  const take = useRef(attach);
  take.current = attach;
  const canTake = ["draft", "failed", "unsure"].includes(d.state);
  useEffect(() => {
    if (!canTake) return;
    const mine = (files: File[]) => void take.current(files);
    unsaved.attach = mine;
    return () => {
      if (unsaved.attach === mine) unsaved.attach = undefined;
    };
  }, [unsaved, canTake]);
  // Files that were dropped where no draft was open.
  useEffect(() => {
    const files = isFresh?.attach;
    if (!files?.length) return;
    isFresh!.attach = undefined;
    void attach(files);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once
  }, []);

  const send = async (at: number | null, withoutSubject = false) => {
    if (busy) return;
    touched.current = true; // or an answer without a word would be deleted when this closes
    for (const [name, text] of Object.entries(typed.current)) {
      if (text.trim()) saver.change({ [name]: withoutDoubles([...saver.draft[name as "cc"], ...readPeople(text)]) });
    }
    typed.current = { recipients: "", cc: "", bcc: "" };
    const now = saver.draft;
    const people = [...now.recipients, ...now.cc, ...now.bcc];
    const wrong = people.find((p) => !isAddress(p.address));
    if (!people.length) return setProblem("Add somebody who gets it.");
    if (wrong) return setProblem(`“${wrong.address}” is no address.`);
    if (sending.current.some((f) => f.error)) return setProblem("Remove the file that could not be attached, or try it again.");
    if (sending.current.some((f) => f.progress < 1)) return setProblem("Wait until all files are attached.");
    if (!now.subject.trim() && !withoutSubject) return setAsk({ subject: at });
    setBusy(true);
    try {
      await saver.flush(true);
      const queued = await host.call("engage.draft.send", { id: now.id, at });
      saver.end();
      const seconds = all.preference?.undo_seconds ?? 10;
      const undo = async () => {
        try {
          await host.call("engage.draft.undo", { id: now.id });
          // A reading that began before must not answer that it waits to be sent.
          client.removeQueries({ queryKey: ["writing", now.id] });
          open(now.id);
          await changed(client, "mail");
        } catch (e) {
          toast(messageOf(e), { tone: "error" });
        }
      };
      toast(at ? `It is sent ${show.full(queued.send_at ?? at)}.` : "The mail is being sent.", { action: at || seconds ? { label: "Undo", run: () => void undo() } : undefined, for: at ? 8000 : Math.max(seconds, 4) * 1000 });
      setTimeout(() => void changed(client, "mail"), at ? 0 : seconds * 1000 + 1500);
      void changed(client, "mail");
      fresh.delete(now.id);
      if (alive.current) close();
    } catch (e) {
      if (!alive.current) toast(`The mail was not sent: ${messageOf(e)}`, { tone: "error", action: { label: "Open", run: () => open(now.id) } });
      else if (saver.state !== "changed_elsewhere") setProblem(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const discard = async () => {
    saver.end();
    fresh.delete(d.id);
    for (const f of sending.current) f.stop?.abort();
    close();
    await saver.settled();
    const { html, recipients, cc, bcc, subject } = saver.draft;
    // The old one is gone with its files, so this is a new one with the same text.
    const back = () => {
      const draft: DraftRow = { ...saver.draft, id: newId(), state: "draft", send_at: null, problem: null, edited_at: 0 };
      fresh.set(draft.id, { draft, copies: [], unsaved: { why: "" } });
      open(draft.id);
      if (sending.current.length) toast("The files have to be attached again.");
    };
    const empty = isEmpty(split(html).text) && !subject && !recipients.length && !cc.length && !bcc.length;
    try {
      if (saver.exists) await host.call("engage.draft.delete", { id: d.id });
      if (saver.exists || !empty) toast("The draft was deleted.", { action: empty ? undefined : { label: "Undo", run: back } });
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    }
    await changed(client, "mail");
  };
  const keepMine = async () => {
    try {
      const theirs = (await host.call("engage.draft.list", {})).find((x) => x.draft.id === d.id);
      if (!theirs || !["draft", "failed", "unsure"].includes(theirs.draft.state)) {
        // Nothing to go on with, so the text goes into a new one.
        const draft: DraftRow = { ...saver.draft, id: newId(), state: "draft", send_at: null, problem: null, edited_at: 0 };
        fresh.set(draft.id, { draft, copies: [], unsaved: { why: "" } });
        saver.end();
        fresh.delete(d.id);
        toast(sending.current.length ? "This is a new draft now. Attach the files again." : "This is a new draft now.");
        return open(draft.id);
      }
      await saver.keepMine(theirs.draft.edited_at);
    } catch (e) {
      setProblem(messageOf(e));
    }
  };

  const senders = all.accounts.flatMap((a) => [
    { value: a.id, label: wholeName(a), signature: a.signature },
    ...all.identities.filter((i) => i.account_id === a.id).map((i) => ({ value: `${a.id} ${i.id}`, label: wholeName(i), signature: i.signature ?? a.signature })),
  ]);
  const locked = !["draft", "failed", "unsure"].includes(d.state);
  const state = { same: "", waiting: "", saving: "Saving…", saved: "Saved", changed_elsewhere: "Not saved", failed: codeOf(saver.problem) === "offline" ? "Offline, not saved" : "Not saved" }[saver.state];
  const quote = parts.current.quote;
  const people = (field: "recipients" | "cc" | "bcc", label: string, focus = false) => (
    <People label={label} people={d[field]} onChange={(p) => change({ [field]: p })} onTyped={(t) => (typed.current[field] = t)} autoFocus={focus} />
  );
  const undo = async () => {
    try {
      await host.call("engage.draft.undo", { id: d.id });
      await changed(client, "mail");
      onReload();
    } catch (e) {
      setProblem(messageOf(e));
    }
  };

  return (
    <WorkPanel title={d.subject || "New mail"} onClose={close} state={state} onSubmit={locked ? undefined : () => void send(null)}>
      {locked ? (
        <Stack padding="md">
          <Alert tone="info" action={d.state === "queued" ? { label: "Change it", onClick: () => void undo() } : undefined}>
            {d.state === "queued" ? `It is sent ${d.send_at ? show.full(d.send_at) : "soon"}.` : d.state === "sending" ? "It is being sent right now." : "It was sent."}
          </Alert>
        </Stack>
      ) : (
        <DropZone onFiles={(f) => void attach(f)}>
          <Stack grow scroll="y">
            {d.problem && saver.state === "same" ? <Alert tone="danger" layout="banner">{d.state === "unsure" ? "It is not known whether this was sent. " : ""}{d.problem}</Alert> : null}
            {senders.length > 1 ? (
              <LineField label="From">
                <Select
                  aria-label="From"
                  value={d.identity_id ? `${d.account_id} ${d.identity_id}` : d.account_id}
                  options={senders}
                  onValueChange={(v) => {
                    const [account_id = "", identity_id = null] = v.split(" ");
                    parts.current = { ...parts.current!, signature: senders.find((s) => s.value === v)?.signature ?? "" };
                    change({ account_id, identity_id, html: join(parts.current) });
                  }}
                />
              </LineField>
            ) : null}
            <LineField
              label="To"
              end={
                more ? null : (
                  <Button size="xs" variant="quiet" onClick={() => setMore(true)}>
                    Cc, Bcc
                  </Button>
                )
              }
            >
              {people("recipients", "To", !d.recipients.length)}
            </LineField>
            {more ? <LineField label="Cc">{people("cc", "Cc")}</LineField> : null}
            {more ? <LineField label="Bcc">{people("bcc", "Bcc")}</LineField> : null}
            <LineField label="Subject">
              <Input appearance="bare" aria-label="Subject" value={d.subject} onChange={(e) => change({ subject: e.target.value })} />
            </LineField>
            <RichEditor label="Text" start={parts.current.text} onChange={(text) => write({ text })} placeholder="Write something" autoFocus={d.recipients.length > 0} onSubmit={() => void send(null)} onFiles={(f) => void attach(f)} />
            <Stack gap="md" padding="md">
              {parts.current.signature && !isEmpty(parts.current.signature) ? <HtmlFrame title="Signature" html={parts.current.signature} /> : null}
              {quote ? (
                <Disclosure label={d.kind === "forward" ? "The mail that is forwarded" : "The mail that is answered"} defaultOpen={d.kind === "forward"}>
                  <HtmlFrame title="Earlier mail" html={quote} />
                  <Stack direction="row">
                    <Button size="xs" variant="soft" onClick={() => write({ quote: "" })}>
                      <X /> Leave it out
                    </Button>
                  </Stack>
                </Disclosure>
              ) : null}
              <Stack direction="row" gap="sm" wrap>
                {files.filter((f) => !f.row.content_id || f.error).map((f) => (
                  <FileCard
                    key={f.row.id}
                    name={f.row.name}
                    kind={f.row.kind}
                    size={f.row.size}
                    progress={f.progress}
                    error={f.error}
                    actions={
                      <>
                        {f.error ? (
                          <IconButton label={`Try ${f.row.name} again`} onClick={() => void again(f)}>
                            <RotateCw />
                          </IconButton>
                        ) : null}
                        <IconButton label={`Remove ${f.row.name}`} onClick={() => void remove(f)}>
                          <X />
                        </IconButton>
                      </>
                    }
                  />
                ))}
              </Stack>
            </Stack>
          </Stack>
          {saver.state === "changed_elsewhere" ? (
            <Alert tone="warning" title={codeOf(saver.problem) === "engage.draft_changed" ? "This draft was changed on another device" : "This draft was sent or deleted on another device"}>
              <Stack direction="row" gap="sm" wrap>
                <Button size="sm" variant="secondary" onClick={() => void keepMine()}>
                  Keep what is here
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    saver.end();
                    onReload();
                  }}
                >
                  Take the other one
                </Button>
              </Stack>
            </Alert>
          ) : null}
          {problem ? <Alert tone="danger">{problem}</Alert> : null}
          <Toolbar label="This mail">
            <ButtonGroup>
              <Button loading={busy} disabled={saver.state === "changed_elsewhere"} onClick={() => void send(null)}>
                <Send /> Send
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="iconMd" aria-label="Send later" disabled={busy || saver.state === "changed_elsewhere"}>
                    <ChevronDown />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {usualTimes(zone).map((t) => (
                    <DropdownMenuItem key={t.label} onSelect={() => void send(t.at)}>
                      {t.label}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuItem onSelect={() => setAsk("when")}>Another time…</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </ButtonGroup>
            <FilePicker onFiles={(f) => void attach(f)}>
              {(choose) => (
                <IconButton label="Attach files" size="lg" onClick={choose}>
                  <Paperclip />
                </IconButton>
              )}
            </FilePicker>
            <Spacer />
            <IconButton label="Delete the draft" size="lg" variant="danger" onClick={() => void discard()}>
              <Trash2 />
            </IconButton>
          </Toolbar>
        </DropZone>
      )}
      {locked && problem ? <Alert tone="danger">{problem}</Alert> : null}
      {ask === "when" ? <WhenDialog title="Send later" submit="Send then" onPick={(at) => void send(at)} onClose={() => setAsk(undefined)} /> : null}
      {typeof ask === "object" ? (
        <FormDialog
          open
          onOpenChange={() => setAsk(undefined)}
          title="Send it without a subject?"
          submitLabel="Send"
          onSubmit={() => {
            setAsk(undefined);
            void send(ask.subject, true);
          }}
        >
          <Text variant="muted">People may not notice it.</Text>
        </FormDialog>
      ) : null}
    </WorkPanel>
  );
}

/** The people a mail goes to, with suggestions while typing. */
export function People({ label, people, onChange, onTyped, autoFocus, appearance }: { label: string; people: Person[]; onChange: (people: Person[]) => void; onTyped?: (text: string) => void; autoFocus?: boolean; appearance?: "box" | "bare" }) {
  const [text, setText] = useState("");
  const [asked, setAsked] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setAsked(text.trim()), 150);
    return () => clearTimeout(t);
  }, [text]);
  const found = useRead("contacts", "engage.sender.suggest", { text: asked }, asked.length > 0);
  const typed = (t: string) => {
    setText(t);
    onTyped?.(t);
  };
  const add = (more: Person[]) => {
    onChange(withoutDoubles([...people, ...more]));
    typed("");
  };
  const suggestions = suggested(found.data ?? [], asked, text, people);
  return (
    <TokenInput
      label={label}
      appearance={appearance}
      autoFocus={autoFocus}
      tokens={people.map((p) => ({ label: nameOf(p), title: wholeName(p), invalid: !isAddress(p.address) }))}
      text={text}
      onText={typed}
      onAdd={(t) => add(readPeople(t))}
      onPick={(id) => {
        const p = suggestions.find((s) => s.address === id);
        if (p) add([p]);
      }}
      onRemove={(i) => onChange(people.filter((_, n) => n !== i))}
      suggestions={suggestions.map((s) => ({ id: s.address, label: nameOf(s), description: s.name ? s.address : undefined }))}
    />
  );
}
