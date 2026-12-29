import * as React from "react";
import { ArrowUp, Check, FileCode2, FileText, Globe, Image, MessageSquare, Paperclip, Plus, X } from "lucide-react";
import { BrandIcon } from "../../atoms/brand-icon";
import { ModelPicker, type ModelGroup } from "../../compound/model-picker";
import { ContextMeter } from "../../elements/context-meter";
import { Button } from "../button";
import { IconButton } from "../icon-button";
import { Kbd } from "../primitives";
import { cn } from "../utils";
import { Composer, type ComposerOffer } from "./composer";
import { composerHighlights, findSourceTokens } from "./tokens";
export type ComposerSourceKind = "file" | "doc" | "chat" | "web";
export interface ComposerSource { id: string; label: string; kind: ComposerSourceKind; detail?: string; tokens?: number }
export interface ComposerModel { name: string; description?: string; icon?: React.ReactNode; efforts?: string[] }
export type ComposerStatus = "ready" | "submitted" | "streaming" | "error";
export interface ComposerMessage { text: string; model: string; sources: ComposerSource[]; files: File[] }
export interface ComposerError { code: "max_files" | "max_file_size" | "accept"; message: string }
export interface ComposerUsage { input: number; output: number; context?: number; cost?: number }
export interface ComposerCommand { id: string; name: string; description?: string; insert?: string; icon?: React.ReactNode; onSelect?: () => void }
export interface AIComposerProps extends Omit<React.ComponentProps<"div">, "children" | "onDragLeave" | "onDragOver" | "onDrop" | "defaultValue" | "onSubmit" | "onError"> {
  sources?: ComposerSource[];
  /** Slash commands offered while typing / at the start of a message. */
  commands?: ComposerCommand[];
  models?: ComposerModel[];
  /** Existing provider/model IDs can be used directly instead of deriving groups from display names. */
  modelGroups?: ModelGroup[];
  defaultModel?: string;
  defaultEffort?: string;
  onEffortChange?: (effort: string) => void;
  /** Optional control of the model dialog, for route-driven screens. */
  modelOpen?: boolean;
  onModelOpenChange?: (open: boolean) => void;
  defaultValue?: string;
  /** Files already attached when the composer is first shown. */
  defaultFiles?: File[];
  autoFocus?: boolean;
  placeholder?: string;
  onSubmit?: (message: ComposerMessage, options: { signal: AbortSignal }) => unknown;
  /** Additional host readiness, such as a chosen worker and folder. Content and token limits are always checked too. */
  canSend?: boolean;
  status?: ComposerStatus;
  onStop?: () => void;
  accept?: string;
  maxFiles?: number;
  maxFileSize?: number;
  onError?: (error: ComposerError) => void;
  tokenLimit?: number;
  /** Actual model usage when the host has it. Otherwise input is the current draft estimate and output is zero. */
  usage?: Partial<ComposerUsage>;
  label?: string;
  /** Adds application controls to the composer's bottom row. */
  actions?: React.ReactNode;
}

export const DEFAULT_COMPOSER_SOURCES: ComposerSource[] = [
  { id: "pricing-table", label: "pricing-table.tsx", kind: "file", detail: "app/pricing", tokens: 2400 },
  { id: "checkout", label: "checkout.ts", kind: "file", detail: "lib/billing", tokens: 1800 },
  { id: "launch-plan", label: "Q4 launch plan", kind: "doc", detail: "Doc · edited 2h ago", tokens: 5200 },
  { id: "brand-voice", label: "Brand voice", kind: "doc", detail: "Doc · Marketing", tokens: 1300 },
  { id: "pricing-sync", label: "Pricing sync", kind: "chat", detail: "Chat · Dec 2", tokens: 3100 },
  { id: "stripe-pricing", label: "stripe.com/pricing", kind: "web", detail: "Web page", tokens: 2800 },
];
export const DEFAULT_COMPOSER_MODELS: ComposerModel[] = [
  { name: "Claude Opus 5.6", description: "Most capable, for complex work", efforts: ["low", "medium", "high"] },
  { name: "Claude Sonnet 5.6", description: "Fast and smart for everyday work", efforts: ["low", "medium", "high"] },
  { name: "Claude Haiku 5.5", description: "Fastest, for quick answers", efforts: ["low", "medium"] },
];
const ICONS = { file: FileCode2, doc: FileText, chat: MessageSquare, web: Globe } as const;
const MENTION_QUERY = /(?:^|\s)@([^\s@]*)$/;
const IMAGE_TOKENS = 1600;
const MB = 1024 * 1024;
const NOTICE_MS = 3200;

interface Upload { id: string; file: File }
interface Last { text: string; uploads: Upload[] }
interface QueuedMessage { message: ComposerMessage; controller: AbortController }

export function formatComposerTokens(tokens: number) { return tokens < 1000 ? String(tokens) : `${(tokens / 1000).toFixed(1)}k`; }
function matchesAccept(file: File, accept?: string) {
  if (!accept) return true;
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return accept.split(",").some((raw) => {
    const rule = raw.trim().toLowerCase();
    return rule.startsWith(".") ? name.endsWith(rule) : rule.endsWith("/*") ? type.startsWith(rule.slice(0, -1)) : Boolean(rule && type === rule);
  });
}
function sizeLimit(bytes: number) { return bytes < MB ? `${Math.round(bytes / 1024)} KB` : `${(bytes / MB).toFixed(1)} MB`; }
const hasFiles = (event: React.DragEvent) => [...event.dataTransfer.types].includes("Files");
const waitFor = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => { const timer = window.setTimeout(resolve, ms); signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true }); });

/** High-level agent composer with mentions, uploads, a model, token limits and cancellable runs. */
export function AIComposer({ sources = DEFAULT_COMPOSER_SOURCES, commands = [], models: modelItems = DEFAULT_COMPOSER_MODELS, modelGroups: suppliedModelGroups, defaultModel = "Claude Opus 5.6", defaultEffort = "medium", onEffortChange, modelOpen, onModelOpenChange, defaultValue = "", defaultFiles = [], autoFocus, placeholder = "Ask anything. Type @ to find files or / for commands", onSubmit, canSend: hostCanSend = true, status, onStop, accept, maxFiles = 8, maxFileSize = 20 * MB, onError, tokenLimit, usage, label = "Message your agent", actions, className, ...props }: AIComposerProps) {
  const [value, setValue] = React.useState(defaultValue);
  const [uploads, setUploads] = React.useState<Upload[]>(() => defaultFiles.map((file, index) => ({ id: `upload-initial-${index}`, file })));
  const [cursor, setCursor] = React.useState<number | null>(null);
  const [dismissed, setDismissed] = React.useState(false);
  const modelIds = (suppliedModelGroups?.flatMap((group) => group.models.map((item) => item.id)) ?? modelItems.map((item) => item.name)).join("\u0000");
  const [model, setModel] = React.useState(() => {
    const available = modelIds.split("\u0000").filter(Boolean);
    return available.includes(defaultModel) ? defaultModel : available[0] ?? defaultModel;
  });
  const [effort, setEffort] = React.useState(defaultEffort);
  React.useEffect(() => {
    const available = modelIds.split("\u0000").filter(Boolean);
    setModel((current) => available.includes(current) ? current : available.includes(defaultModel) ? defaultModel : available[0] ?? "");
  }, [modelIds, defaultModel]);
  const [dragging, setDragging] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [notice, setNotice] = React.useState<{ id: number; text: string; error?: boolean } | undefined>(undefined);
  const input = React.useRef<HTMLTextAreaElement>(null);
  const fileInput = React.useRef<HTMLInputElement>(null);
  const abort = React.useRef<AbortController>(undefined);
  const queue = React.useRef<QueuedMessage[]>([]);
  const processing = React.useRef(false);
  const last = React.useRef<Last>(undefined);
  const nextId = React.useRef(0);
  const nextNotice = React.useRef(0);
  const caret = React.useRef<number>(undefined);
  const selection = React.useRef<{ start: number; end: number }>(undefined);
  const box = React.useRef({ value, uploads });
  box.current = { value, uploads };
  const busy = status ? status === "submitted" || status === "streaming" : pending;
  const tokens = findSourceTokens(value, sources);
  const highlights = composerHighlights(value, sources, commands);
  const mentioned = [...new Map(tokens.map((token) => [token.source.id, token.source])).values()];
  const query = cursor === null ? null : MENTION_QUERY.exec(value.slice(0, cursor))?.[1] ?? null;
  const options = query === null ? [] : sources.filter((source) => source.kind === "file" && `${source.label} ${source.detail ?? ""}`.toLowerCase().includes(query.toLowerCase())).slice(0, 6);
  const commandQuery = value.startsWith("/") && !value.slice(1).includes(" ") ? value.slice(1).toLowerCase() : null;
  const commandOptions = commandQuery === null ? [] : commands.filter((command) => `${command.name} ${command.description ?? ""}`.toLowerCase().includes(commandQuery)).slice(0, 6);
  const offers: ComposerOffer[] = commandOptions.map((command) => ({ id: `command-${command.id}`, name: `/${command.name}`, description: command.description, icon: command.icon })).concat(options.map((source) => {
    const Icon = ICONS[source.kind];
    return { id: source.id, name: source.label, description: source.detail, icon: <Icon />, badge: mentioned.some((item) => item.id === source.id) ? <><Check /> Added</> : source.tokens !== undefined ? formatComposerTokens(source.tokens) : undefined };
  }));
  const uploadTokens = uploads.reduce((sum, upload) => sum + (upload.file.type.startsWith("image/") ? IMAGE_TOKENS : Math.ceil(upload.file.size / 4)), 0);
  const totalTokens = mentioned.reduce((sum, source) => sum + (source.tokens ?? 0), 0) + uploadTokens + Math.ceil(value.trim().length / 4);
  const inputTokens = usage?.input ?? totalTokens;
  const outputTokens = usage?.output ?? 0;
  const contextTokens = usage?.context ?? inputTokens + outputTokens;
  const over = tokenLimit !== undefined && totalTokens > tokenLimit ? totalTokens - tokenLimit : 0;
  const canSend = hostCanSend && (value.trim().length > 0 || uploads.length > 0) && over === 0;

  React.useLayoutEffect(() => {
    const selected = selection.current;
    const at = caret.current;
    if (selected) {
      selection.current = undefined;
      caret.current = undefined;
      input.current?.setSelectionRange(selected.start, selected.end);
      setCursor(null);
      return;
    }
    if (at === undefined) return;
    caret.current = undefined;
    input.current?.setSelectionRange(at, at);
    setCursor(at);
  });
  React.useEffect(() => () => { abort.current?.abort(); for (const item of queue.current) item.controller.abort(); }, []);
  React.useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(undefined), NOTICE_MS); return () => clearTimeout(timer); }, [notice]);
  const notify = (text: string, error = false) => setNotice({ id: ++nextNotice.current, text, error });
  const edit = (next: string, at: number) => { caret.current = at; setValue(next); setCursor(at); setDismissed(false); };

  const addFiles = (files: FileList | File[]) => {
    const taken: Upload[] = [];
    let problem: ComposerError | undefined;
    for (const file of Array.from(files)) {
      const count = box.current.uploads.length + taken.length;
      problem = !matchesAccept(file, accept) ? { code: "accept", message: `${file.name} isn't an accepted file type` } : file.size > maxFileSize ? { code: "max_file_size", message: `${file.name} is over ${sizeLimit(maxFileSize)}` } : count >= maxFiles ? { code: "max_files", message: `Up to ${maxFiles} ${maxFiles === 1 ? "file" : "files"} per message` } : undefined;
      if (problem) continue;
      taken.push({ id: `upload-${++nextId.current}`, file });
    }
    if (taken.length) setUploads((current) => [...current, ...taken]);
    if (problem) { onError?.(problem); notify(problem.message, true); }
  };
  const pick = (offer: ComposerOffer) => {
    const command = commandOptions.find((item) => `command-${item.id}` === offer.id);
    if (command) {
    const text = command.insert ?? `/${command.name} `;
    if (commandQuery !== null && cursor !== null) {
      const next = text + value.slice(commandQuery.length + 1);
      edit(next, text.length);
    } else {
      edit(text, text.length);
    }
      command.onSelect?.();
      input.current?.focus();
      return;
    }
    const source = options.find((item) => item.id === offer.id);
    if (query === null || cursor === null || !source) return;
    const start = cursor - query.length - 1;
    const after = value.slice(cursor);
    const insert = `@${source.label}${after.startsWith(" ") ? "" : " "}`;
    edit(value.slice(0, start) + insert + after, start + insert.length);
    input.current?.focus();
  };
  const removeSource = (id: string) => {
    let next = value;
    let at = value.length;
    for (const token of [...tokens].reverse()) {
      if (token.source.id !== id) continue;
      const end = next[token.end] === " " ? token.end + 1 : token.end;
      next = next.slice(0, token.start) + next.slice(end);
      at = token.start;
    }
    edit(next, Math.min(at, next.length));
    input.current?.focus();
  };
  const findSource = (id: string) => {
    const token = tokens.find((item) => item.source.id === id);
    if (!token) return;
    input.current?.focus();
    input.current?.setSelectionRange(token.start, token.end);
    selection.current = { start: token.start, end: token.end };
    setCursor(null);
  };
  const fail = () => {
    const previous = last.current;
    if (box.current.value || box.current.uploads.length) { notify("Your last message didn't go through", true); return; }
    if (previous) { setValue(previous.text); setUploads(previous.uploads); caret.current = previous.text.length; }
    notify("Didn't go through. Press Enter to try again", true);
  };
  const wasBusy = React.useRef(busy);
  React.useEffect(() => {
    const previous = wasBusy.current;
    wasBusy.current = busy;
    if (status && previous && !busy && status === "error") fail();
  }, [busy, status]); // eslint-disable-line react-hooks/exhaustive-deps
  const processQueue = async () => {
    if (processing.current) return;
    processing.current = true;
    setPending(true);
    while (queue.current.length) {
      const item = queue.current.shift()!;
      if (item.controller.signal.aborted) continue;
      abort.current = item.controller;
      try {
        await (onSubmit ? onSubmit(item.message, { signal: item.controller.signal }) : waitFor(1500, item.controller.signal));
      } catch {
        if (!item.controller.signal.aborted) fail();
      } finally { if (abort.current === item.controller) abort.current = undefined; }
    }
    processing.current = false;
    setPending(false);
  };
  const submit = () => {
    if (!canSend) return;
    const controller = new AbortController();
    const message = { text: value, model, sources: mentioned, files: uploads.map((upload) => upload.file) };
    last.current = { text: value, uploads };
    setValue(""); setUploads([]); setCursor(0); setNotice(undefined);
    if (status) { onSubmit?.(message, { signal: controller.signal }); return; }
    queue.current.push({ message, controller });
    void processQueue();
  };
  const stop = () => {
    if (!busy) return;
    abort.current?.abort();
    for (const item of queue.current) item.controller.abort();
    queue.current = [];
    onStop?.(); input.current?.focus();
  };
  const recall = () => {
    const previous = last.current;
    if (!previous || busy) return;
    edit(previous.text, previous.text.length); setUploads(previous.uploads);
  };
  const deleteToken = (at: number, key: "Backspace" | "Delete") => {
    const token = tokens.find((item) => key === "Backspace" ? at > item.start && (at <= item.end || (at === item.end + 1 && value[item.end] === " ")) : at >= item.start && at < item.end);
    if (!token || input.current?.selectionStart !== input.current?.selectionEnd) return false;
    const end = key === "Backspace" && at === token.end + 1 ? token.end + 1 : token.end;
    edit(value.slice(0, token.start) + value.slice(end), token.start);
    return true;
  };
  const context = mentioned.map((source) => ({ id: source.id, label: source.label, icon: ICONS[source.kind] }));
  const provider = (name: string) => {
    if (/^claude\b/i.test(name)) return { id: "claude", label: "Claude", brand: "claude" as const };
    if (/^(gpt|openai|o[1-9])\b/i.test(name)) return { id: "openai", label: "OpenAI", brand: "openai" as const };
    if (/^gemini\b/i.test(name)) return { id: "gemini", label: "Gemini", brand: "gemini" as const };
    return { id: "models", label: "Models", brand: undefined };
  };
  const derivedModelGroups: ModelGroup[] = [...new Map(modelItems.map((item) => [provider(item.name).id, provider(item.name)])).values()].map((group) => ({
    ...group,
    icon: group.brand ? <BrandIcon brand={group.brand} colored /> : undefined,
    models: modelItems.filter((item) => provider(item.name).id === group.id).map((item) => ({ id: item.name, label: item.name, context: item.description, efforts: item.efforts })),
  }));
  const modelGroups = suppliedModelGroups ?? derivedModelGroups;
  return <div data-slot="ai-composer" className={cn("w-full min-w-0", className)} {...props} onDragOver={(event) => { if (hasFiles(event)) { event.preventDefault(); setDragging(true); } }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }} onDrop={(event) => { if (!hasFiles(event)) return; event.preventDefault(); setDragging(false); addFiles(event.dataTransfer.files); }}>
          {context.length || uploads.length ? <div data-slot="composer-context-bar" className="mb-2 flex min-w-0 flex-wrap items-center gap-1">
            {context.map((item) => <div key={item.id} data-slot="composer-context" className="typ-caption flex h-7 shrink-0 items-center gap-1 rounded-md border border-outline bg-elevation-2 pl-2"><button type="button" className="flex h-full min-w-0 items-center gap-1.5 outline-none hover:typ-info focus-visible:outline-2 focus-visible:outline-ion-deep" onClick={() => findSource(item.id)} aria-label={`Find ${item.label} in message`}><item.icon className="size-3.5 shrink-0 text-ion-deep" /><span className="typ-caption max-w-36 truncate">{item.label}</span></button><IconButton label={`Remove ${item.label}`} size="sm" onClick={() => removeSource(item.id)}><X /></IconButton></div>)}
            {uploads.map((upload) => <ComposerUpload key={upload.id} upload={upload} onRemove={() => setUploads((current) => current.filter((item) => item.id !== upload.id))} />)}
          </div> : null}
    <div className="relative">
      <div className={cn("relative", dragging && "rounded-[14px] outline-2 outline-ion-deep") }>
        <Composer label={label} inputRef={input} autoFocus={autoFocus} value={value} onChange={(text, at) => { setValue(text); setCursor(at); setDismissed(false); }} onCursor={setCursor} onSend={submit} onEscape={busy ? stop : undefined} onFiles={addFiles} suggestions={dismissed ? [] : offers} suggestionsLabel={commandOptions.length ? "Commands" : "Search files"} suggestionsNote={offers.length ? <span className="typ-caption flex items-center gap-2"><Kbd>↑</Kbd><Kbd>↓</Kbd> move <Kbd>↵</Kbd> add <Kbd>esc</Kbd> close</span> : undefined} onPick={pick} onCloseSuggestions={() => setDismissed(true)} onDeleteToken={deleteToken} onRecall={recall} tokens={highlights} above={notice?.text ? <p aria-live="polite" className={cn("typ-hint", notice.error && "typ-danger")}>{notice.text}</p> : undefined} placeholder={placeholder} start={<>
          <input ref={fileInput} type="file" accept={accept} multiple className="sr-only" tabIndex={-1} aria-label="Attach files" onChange={(event) => { if (event.target.files?.length) addFiles(event.target.files); event.target.value = ""; }} />
          <IconButton label="Attach files, or drop or paste them" onClick={() => fileInput.current?.click()}><Plus /></IconButton>
          {actions}
        </>} end={<>{busy ? <Button size="compact" variant="secondary" title="Stop" aria-label="Stop" aria-keyshortcuts="Escape" onClick={stop}>Stop <Kbd>esc</Kbd></Button> : null}<Button size="iconMd" variant="primary" className="rounded-full" title="Send message" aria-label="Send message" aria-keyshortcuts="Enter" disabled={!canSend} onClick={submit}><ArrowUp className="size-3.5" /></Button></>} />
        {dragging ? <div className="typ-info pointer-events-none absolute inset-0 flex items-center justify-center rounded-[14px] border border-dashed border-ion-deep bg-popover/90">Drop files to add them as context</div> : null}
      </div>
      <div data-slot="composer-usage" className="typ-caption mt-1.5 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 px-1 tabular-nums">
        <span className="typ-caption" title="Input tokens, including context and attachments">↑ {formatComposerTokens(inputTokens)} in</span>
        <span className="typ-caption" title="Output tokens">↓ {formatComposerTokens(outputTokens)} out</span>
        {tokenLimit !== undefined ? <ContextMeter used={contextTokens} limit={tokenLimit} breakdown={[{ label: "Input", tokens: inputTokens }, { label: "Output", tokens: outputTokens }]} /> : <span className="typ-caption">Context —</span>}
        {usage?.cost !== undefined ? <span className="typ-caption" title="Cost of this conversation">{new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(usage.cost)}</span> : null}
        {modelGroups.length ? <span role="presentation" className="ms-auto max-w-full"><ModelPicker variant="ghost" groups={modelGroups} value={model} onChange={setModel} effort={effort} onEffortChange={(next) => { setEffort(next); onEffortChange?.(next); }} size="sm" span="auto" open={modelOpen} onOpenChange={onModelOpenChange} /></span> : null}
      </div>
    </div>
  </div>;
}

function ComposerUpload({ upload, onRemove }: { upload: Upload; onRemove: () => void }) {
  const image = upload.file.type.startsWith("image/");
  const [url, setUrl] = React.useState<string>();
  React.useEffect(() => {
    if (!image) return;
    const next = URL.createObjectURL(upload.file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [image, upload.file]);
  const Icon = image ? Image : Paperclip;
  return <div data-slot="composer-upload" className="typ-caption flex h-7 shrink-0 items-center gap-1 rounded-md border border-outline bg-elevation-2 pl-2">{url ? <img src={url} alt="" className="size-4 rounded-[3px] object-cover" /> : <Icon className="size-3.5 text-ion-deep" />}<span className="typ-caption max-w-36 truncate" title={upload.file.name}>{upload.file.name}</span><IconButton label={`Remove ${upload.file.name}`} size="sm" onClick={onRemove}><X /></IconButton></div>;
}

