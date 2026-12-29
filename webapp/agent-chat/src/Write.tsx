import { codeOf, messageOf, newId } from "@twodb/app-kit/lib";
import { Alert, Button, Composer, FileCard, ContextMeter, FilePicker, IconButton, ModelPicker, Select, Stack, Text, useTouch, type ComposerOffer } from "@twodb/blocks";
import { ArrowUp, Camera, File, Folder, GitCompare, MessageSquareText, Paperclip, Pencil, Square, SquareSlash, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CommandInfo, Found } from "./api/worker.ts";
import { addFiles, changeDraft, commandOf, DIFF, draftOf, filter, mentionOf, offers, partsOf, typing, writtenOf, type AppAction, type ChatHost, type ChatInfo, type Draft, type NewFile, choicesOf, groupsOf, USUAL } from "./lib/index.ts";
import { PromptText } from "./Rows.tsx";
import { ProviderIcon } from "./ProviderIcon.tsx";
import { contextText, reached } from "./words.ts";

export interface WriteProps {
  chat: ChatInfo;
  host: ChatHost;
  draft: Draft;
  /** What the app itself offers after `/`. */
  actions: readonly AppAction[];
  offline: boolean;
  onStop: () => void;
  /** Instead of the usual words. */
  placeholder?: string;
  sendLabel?: string;
  /** Not yet, such as while something else has to be chosen first. */
  blocked?: boolean;
  autoFocus?: boolean;
}

export function Write({ chat, host, draft, actions, offline, onStop, placeholder, sendLabel, blocked = false, autoFocus }: WriteProps) {
  const { id } = chat;
  const { text, mentions, files } = draft;
  const field = useRef<HTMLTextAreaElement>(null);
  const [cursor, setCursor] = useState(text.length);
  const [closed, setClosed] = useState<string>();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const [commands, setCommands] = useState<CommandInfo[]>([]);
  const busy = chat.status === "working" || chat.status === "sleeping";

  const now = typing(text, cursor);
  // Closed with Escape, until something else is typed.
  const word = now && `${now.sign}${now.from} ${now.text}` !== closed ? now : undefined;

  const wantsCommands = text.startsWith("/");
  useEffect(() => {
    if (!wantsCommands) return;
    let gone = false;
    host.commands().then((c) => gone || setCommands(c), () => {});
    return () => void (gone = true);
  }, [host, wantsCommands, chat.status]);
  const all = useMemo(() => offers(commands, actions), [commands, actions]);

  const found = useFound(host, word?.sign === "@" ? word.text : undefined);
  const list: (ComposerOffer & { pick: () => void })[] = [];
  /** Puts it where the word was. */
  const put = (from: number, instead: string, mention?: Draft["mentions"][number]) => {
    const rest = text.slice(cursor);
    const next = text.slice(0, from) + instead + rest;
    changeDraft(id, (d) => ({ text: next, mentions: mention && !d.mentions.some((m) => m.written === mention.written) ? [...d.mentions, mention] : d.mentions }));
    const at = from + instead.length;
    setCursor(at);
    requestAnimationFrame(() => field.current?.setSelectionRange(at, at));
  };
  if (word?.sign === "/") {
    for (const o of filter(all, word.text).slice(0, 50))
      list.push({
        id: `${o.group} ${o.name}`,
        name: `/${o.name}`,
        description: o.description,
        badge: { agent: undefined, prompt: "Saved prompt", app: "Decode" }[o.group],
        icon: o.group === "app" ? <SquareSlash /> : o.group === "prompt" ? <MessageSquareText /> : undefined,
        pick: () => {
          if (!o.run) return put(0, `/${o.name} `);
          changeDraft(id, { text: "", mentions: [] });
          o.run();
        },
      });
  } else if (word?.sign === "@") {
    if (host.machine !== false && "diff".startsWith(word.text.toLowerCase())) list.push({ id: "diff", name: "diff", description: "All changes in git", icon: <GitCompare />, pick: () => put(word.from, "@diff ", DIFF) });
    for (const f of found?.files ?? []) {
      const folder = f.path.endsWith("/");
      list.push({
        id: f.path,
        name: f.path,
        matched: f.matched,
        badge: f.ignored ? "Ignored by git" : f.outside ? "Outside of the folder" : undefined,
        icon: host.machine === false ? undefined : folder ? <Folder /> : <File />,
        pick: () => {
          const m = mentionOf(f);
          put(word.from, `${m.written} `, m);
        },
      });
    }
  }
  const hint = all.find((o) => o.hint && text === `/${o.name} `)?.hint ?? undefined;

  const touch = useTouch();
  const add = (chosen: globalThis.File[]) => addFiles(id, host, chosen);
  const drop = (file: NewFile) => changeDraft(id, (d) => ({ files: d.files.filter((f) => f.id !== file.id) }));

  /** The same id as long as the message is the same, so sending it again after a lost connection does not send it twice. */
  const message = useRef<{ of: string; id: string }>(undefined);
  const ready = !blocked && files.every((f) => f.part) && (text.trim() !== "" || files.length > 0);
  const send = async () => {
    if (sending || !ready) return;
    const own = commandOf(text) && all.find((o) => o.group === "app" && `/${o.name}` === text.trim());
    if (own && !commands.some((c) => c.name === own.name)) {
      changeDraft(id, { text: "", mentions: [] });
      return own.run!();
    }
    const parts = partsOf(text, mentions, files.map((f) => f.part!));
    if (!parts.length) return;
    const same = JSON.stringify(parts);
    if (message.current?.of !== same) message.current = { of: same, id: newId() };
    setSending(true);
    setError(undefined);
    try {
      if (draft.changing) await host.changeQueue(draft.changing, parts);
      else await host.prompt(message.current.id, parts);
      message.current = undefined;
      // Something may have been added meanwhile.
      if (draftOf(id).text === text) changeDraft(id, { text: "", mentions: [], files: [], changing: undefined });
    } catch (e) {
      setError(codeOf(e) === "offline" ? `${reached(host)} cannot be reached. The message was kept; send it again later.` : messageOf(e));
    } finally {
      setSending(false);
    }
  };
  const act = (work: Promise<unknown>) => void work.then(() => setError(undefined), (e) => setError(messageOf(e)));
  const { model, thinking, others } = choicesOf(chat.options);

  return (
    <Stack gap="sm">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {chat.queue.length ? (
        <Stack gap="xs" as="ul">
          {chat.queue.map((q) => (
            <Stack key={q.id} as="li" direction="row" gap="sm" align="center">
              <Text variant="caption">Waits</Text>
              <Text variant="muted" truncate grow>
                <PromptText parts={q.parts} />
              </Text>
              <IconButton
                label="Change this message"
                disabled={!!text || !!files.length}
                onClick={() => {
                  const w = writtenOf(q.parts);
                  changeDraft(id, { text: w.text, mentions: w.mentions, changing: q.id, files: w.files.map((p) => ({ id: newId(), name: p.type === "upload" ? p.name : "", kind: p.type === "upload" ? p.kind : "", size: 0, part: p })) });
                  field.current?.focus();
                }}
              >
                <Pencil />
              </IconButton>
              <IconButton label="Remove this message" onClick={() => act(host.changeQueue(q.id, []))}>
                <X />
              </IconButton>
            </Stack>
          ))}
          <Stack direction="row" as="li">
            <Button variant="link" size="xs" onClick={() => act(host.sendNow())}>
              {busy ? "Interrupt the agent and send now" : "Send now"}
            </Button>
          </Stack>
        </Stack>
      ) : null}
      <Composer
        inputRef={field}
        label="Message"
        autoFocus={autoFocus}
        placeholder={placeholder ?? (busy ? "Write the next message. It waits until the agent is done" : `Write a message, / for commands${host.find ? ", @ for files" : ""}`)}
        value={text}
        onChange={(t, at) => {
          changeDraft(id, { text: t });
          setCursor(at);
          setClosed(undefined);
        }}
        onCursor={(at) => { if (at !== null) setCursor(at); }}
        onSend={() => void send()}
        onEscape={draft.changing ? () => changeDraft(id, { text: "", mentions: [], files: [], changing: undefined }) : undefined}
        onFiles={host.upload ? add : undefined}
        suggestions={list}
        suggestionsLabel={word?.sign === "/" ? "Commands" : "Files"}
        suggestionsNote={word?.sign === "@" && found?.cut ? "This folder is very large. Not all of it was searched." : undefined}
        onPick={(s) => list.find((o) => o.id === s.id)?.pick()}
        onCloseSuggestions={() => now && setClosed(`${now.sign}${now.from} ${now.text}`)}
        hint={hint}
        above={
          files.length || draft.changing ? (
            <>
              {draft.changing ? <Text variant="caption">You are changing a message that waits. Escape leaves it as it was.</Text> : null}
              {files.length ? (
                <Stack direction="row" gap="sm" wrap>
                  {files.map((f) => (
                    <FileCard
                      key={f.id}
                      name={f.name}
                      kind={f.kind}
                      size={f.size}
                      error={f.error}
                      progress={f.part || f.error ? undefined : 0}
                      actions={
                        <IconButton label={`Remove ${f.name}`} onClick={() => drop(f)}>
                          <X />
                        </IconButton>
                      }
                    />
                  ))}
                </Stack>
              ) : null}
            </>
          ) : undefined
        }
        start={
          <>
            {host.upload ? (
              <FilePicker onFiles={add}>
                {(open) => (
                  <IconButton label="Add files" size="lg" onClick={open}>
                    <Paperclip />
                  </IconButton>
                )}
              </FilePicker>
            ) : null}
            {host.upload && touch ? (
              <FilePicker camera onFiles={add}>
                {(open) => (
                  <IconButton label="Take a picture" size="lg" onClick={open}>
                    <Camera />
                  </IconButton>
                )}
              </FilePicker>
            ) : null}
            {model ? (
              <ModelPicker
                size="sm"
                span="auto"
                groups={groupsOf(model, thinking).map((g) => ({ ...g, icon: <ProviderIcon name={g.id} /> }))}
                value={model.value}
                onChange={(v) => act(host.setOption(model.id, v))}
                effort={thinking?.value === USUAL ? "" : thinking?.choices.find((c) => c.value === thinking.value)?.name}
                onEffortChange={thinking && ((name) => act(host.setOption(thinking.id, thinking.choices.find((c) => c.name === name)?.value ?? USUAL)))}
              />
            ) : null}
            {others.map((o) => (
              <Select key={o.id} aria-label={o.name} size="compact" span="auto" contentWidth="auto" searchable={o.choices.length > 8} value={o.value} onValueChange={(v) => act(host.setOption(o.id, v))} options={o.choices.map((c) => ({ value: c.value, label: c.name }))} />
            ))}
            {chat.context?.size ? <ContextMeter used={chat.context.used} limit={chat.context.size} /> : null}
            {chat.context && contextText(chat.context) ? (
              <Text as="span" variant="caption" title={chat.context.size ? "What this session has cost" : "How much the model reads each time"}>
                {contextText(chat.context)}
              </Text>
            ) : null}
          </>
        }
        end={
          <>
            {busy ? (
              <IconButton label="Stop" size="lg" onClick={onStop}>
                <Square />
              </IconButton>
            ) : null}
            <Button aria-label={sendLabel ?? (draft.changing ? "Save the message" : busy ? "Send after this" : "Send")} size="iconMd" disabled={!ready || offline} loading={sending} onClick={() => void send()}>
              <ArrowUp />
            </Button>
          </>
        }
      />
    </Stack>
  );
}

/** Asks the worker while typing. A late reply never replaces a newer one. */
function useFound(host: ChatHost, text: string | undefined): Found | undefined {
  const [found, setFound] = useState<Found>();
  const n = useRef(0);
  const shown = useRef(0);
  const look = useCallback(
    (text: string) => {
      const mine = ++n.current;
      host.find?.(text).then(
        (f) => {
          if (mine <= shown.current) return;
          shown.current = mine;
          setFound(f);
        },
        () => {},
      );
    },
    [host],
  );
  useEffect(() => {
    if (text === undefined) {
      shown.current = n.current;
      return setFound(undefined);
    }
    const t = setTimeout(() => look(text), 30);
    return () => clearTimeout(t);
  }, [text, look]);
  return found;
}
