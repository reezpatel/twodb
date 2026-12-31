import { ChevronDown, Paperclip, Send, Trash2, X } from "lucide-react";
import { useState } from "react";
import { Alert, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, FileCard, FilePicker, IconButton, Input, LineField, RichEditor, Select, Spacer, Stack, Text, TokenInput, WorkPanel } from "../../src";
import { contacts } from "./mock";
import type { ScreenProps } from "./types";

export function Writer({ query, state, setQuery, toast }: ScreenProps) {
  const reply = query.get("write") === "reply";
  const forward = query.get("write") === "forward";
  const [to, setTo] = useState<{ label: string; title?: string }[]>(() => reply ? [{ label: "Maya Chen", title: "maya@northstudio.example" }] : query.get("to") ? [{ label: query.get("to")! }] : []);
  const [cc, setCc] = useState<{ label: string; title?: string }[]>(reply ? [{ label: "Theo Martin", title: "theo@northstudio.example" }] : []);
  const [bcc, setBcc] = useState<{ label: string; title?: string }[]>([]);
  const [text, setText] = useState("");
  const [ccShown, setCcShown] = useState(reply);
  const [subject, setSubject] = useState(reply ? "Re: Launch plan — final details" : forward ? "Fwd: Launch plan — final details" : "");
  const suggestions = contacts.map((c) => ({ id: c.id, label: c.name, description: c.email }));
  const add = (set: (value: { label: string; title?: string }[]) => void, value: { label: string; title?: string }[], text: string) => { if (text.trim()) set([...value, { label: text.trim() }]); setText(""); };
  const peopleProps = (value: { label: string; title?: string }[], set: (v: { label: string; title?: string }[]) => void, label: string) => ({ label, tokens: value, onAdd: (s: string) => add(set, value, s), onPick: (id: string) => { const c = contacts.find((x) => x.id === id); if (c) set([...value, { label: c.name, title: c.email }]); setText(""); }, onRemove: (i: number) => set(value.filter((_, n) => n !== i)), suggestions, text, onText: setText });
  const close = () => setQuery({ write: null, to: null });
  return <WorkPanel title={reply ? "Reply to Maya Chen" : forward ? "Forward message" : "New message"} onClose={close} state={state === "save-error" ? <Text variant="danger">Not saved</Text> : "Saved just now"}>
    <Stack gap="none" padding="none" className="shrink-0 border-b border-outline">
      <LineField label="From" end={<Select aria-label="From account" size="sm" value="work" options={[{ value: "work", label: "Alex Morgan · alex@northstudio.example" }, { value: "personal", label: "Alex Morgan · alex@mailbox.example" }]} />}><span /></LineField>
      <LineField label="To" end={<Button size="xs" variant="quiet" onClick={() => setCcShown(!ccShown)}>{ccShown ? "Hide CC/BCC" : "CC / BCC"}</Button>}><TokenInput {...peopleProps(to, setTo, "Recipients")} placeholder="Name or email address" /></LineField>
      {ccShown ? <><LineField label="CC"><TokenInput {...peopleProps(cc, setCc, "CC recipients")} placeholder="Add CC" /></LineField><LineField label="BCC"><TokenInput {...peopleProps(bcc, setBcc, "BCC recipients")} placeholder="Add BCC" /></LineField></> : null}
      <LineField label="Subject"><Input aria-label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="What is this about?" /></LineField>
    </Stack>
    {state === "save-error" ? <Alert tone="danger" layout="banner" icon action={{ label: "Try again", onClick: () => {} }}>This draft isn’t saved. Keep it open while you reconnect.</Alert> : null}
    <RichEditor label="Message" start={reply ? "<p>Thanks Maya — Thursday works well for us.</p><p>I’ll send the final checklist before our readiness call.</p>" : forward ? "<p>Sharing the latest launch details below.</p>" : ""} onChange={() => {}} placeholder="Write your message…" />
    <Stack gap="sm" padding="sm" className="shrink-0 border-t border-outline">
      {query.get("write") === "draft-with-files" || state === "upload" || state === "upload-error" ? <Stack direction="row" gap="sm" wrap><FileCard name="Launch-checklist.pdf" kind="application/pdf" size={284000} progress={state === "upload" ? 0.64 : 1} error={state === "upload-error" ? "Upload interrupted" : undefined} actions={<IconButton label="Remove attachment"><X /></IconButton>} /><FileCard name="Timeline-final.fig" kind="application/octet-stream" size={1_800_000} progress={1} actions={<IconButton label="Remove attachment"><X /></IconButton>} /></Stack> : null}
      <Stack direction="row" gap="sm" align="center" wrap><Button onClick={() => { toast("Message sent in this preview."); close(); }}><Send />Send</Button><DropdownMenu><DropdownMenuTrigger asChild><Button variant="secondary" aria-label="More sending options"><ChevronDown /></Button></DropdownMenuTrigger><DropdownMenuContent align="start"><DropdownMenuItem onSelect={() => setQuery({ dialog: "send-later" })}>Send later…</DropdownMenuItem><DropdownMenuItem onSelect={() => toast("The message will be sent when you reconnect.", "info")}>Send when online</DropdownMenuItem></DropdownMenuContent></DropdownMenu><FilePicker onFiles={() => toast("Attachments added in this preview.")}>{(choose) => <IconButton size="lg" label="Attach files" onClick={choose}><Paperclip /></IconButton>}</FilePicker><Spacer /><Text variant="caption">⌘ Enter to send</Text><IconButton size="lg" label="Delete draft" variant="danger" onClick={() => setQuery({ dialog: "delete-draft" })}><Trash2 /></IconButton></Stack>
    </Stack>
  </WorkPanel>;
}

