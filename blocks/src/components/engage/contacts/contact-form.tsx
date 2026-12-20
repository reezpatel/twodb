import { Plus, X } from "lucide-react";
import { Button } from "../../design-elements/atoms/button/button";
import { Field } from "../../ui/field/field";
import { Input } from "../../design-elements/atoms/input/input";
import { Textarea } from "../../ui/form/textarea";
import { IconButton } from "../../ui/icon-button/icon-button";
import { Text } from "../../ui/text/text";
import type { EngageContact } from "../engage-types";

export interface ContactFormProps {
  value: EngageContact;
  onChange: (value: EngageContact) => void;
  onSave?: () => void;
  onCancel?: () => void;
  onDelete?: () => void;
  isNew?: boolean;
}

function Multi({ label, items, onChange, type }: { label: string; items: string[]; onChange: (v: string[]) => void; type: "email" | "tel" }) {
  const list = items.length ? items : [""];
  return (
    <div className="grid gap-1.5">
      <Text variant="label">{label}</Text>
      {list.map((v, i) => (
        <div key={i} className="flex items-center gap-2">
          <Input type={type} aria-label={`${label} ${i + 1}`} value={v} onChange={(e) => onChange(list.map((x, j) => (j === i ? e.target.value : x)))} />
          {list.length > 1 ? <IconButton label={`Remove ${label} ${i + 1}`} onClick={() => onChange(list.filter((_, j) => j !== i))}><X /></IconButton> : null}
        </div>
      ))}
      <Button variant="ghost" size="sm" align="start" onClick={() => onChange([...list, ""])}><Plus />Add {label.toLowerCase()}</Button>
    </div>
  );
}

/** Create or edit an Engage-owned contact. */
export function ContactForm({ value, onChange, onSave, onCancel, onDelete, isNew }: ContactFormProps) {
  const set = <K extends keyof EngageContact>(k: K, v: EngageContact[K]) => onChange({ ...value, [k]: v });
  return (
    <form data-slot="contact-form" className="flex flex-col gap-4 p-4" onSubmit={(e) => { e.preventDefault(); onSave?.(); }}>
      <Field label="Name"><Input value={value.name} onChange={(e) => set("name", e.target.value)} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Company"><Input value={value.org ?? ""} onChange={(e) => set("org", e.target.value)} /></Field>
        <Field label="Job title"><Input value={value.title ?? ""} onChange={(e) => set("title", e.target.value)} /></Field>
      </div>
      <Multi label="Email" type="email" items={value.emails} onChange={(v) => set("emails", v)} />
      <Multi label="Phone" type="tel" items={value.phones} onChange={(v) => set("phones", v)} />
      <Field label="Notes"><Textarea value={value.notes ?? ""} onChange={(e) => set("notes", e.target.value)} /></Field>
      <div className="flex gap-2">
        <Button type="submit">{isNew ? "Add contact" : "Save"}</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        <span className="flex-1" />
        {isNew ? null : <Button type="button" variant="outlineDanger" onClick={onDelete}>Delete</Button>}
      </div>
    </form>
  );
}
