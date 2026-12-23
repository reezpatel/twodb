import type { FormEvent } from "react";
import { Button } from "../design-elements/atoms/button/button";
import { Input } from "../design-elements/atoms/input/input";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card/card";
import { Checkbox } from "../ui/form/checkbox";
import { Field } from "../ui/field/field";
import { Textarea } from "../ui/form/textarea";

export interface ContactDraft {
  name: string;
  email: string;
  phone: string;
  company: string;
  notes: string;
  pinned: boolean;
}
export interface ContactEditorProps {
  value: ContactDraft;
  onChange: (value: ContactDraft) => void;
  onSubmit: () => void;
  onClose: () => void;
  onDelete?: () => void;
  busy?: boolean;
}
/** Local contact create/edit form. It never implies provider synchronization. */
export function ContactEditor({ value, onChange, onSubmit, onClose, onDelete, busy }: ContactEditorProps) {
  const update = <K extends keyof ContactDraft>(key: K, next: ContactDraft[K]) => onChange({ ...value, [key]: next });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };
  return (
    <Card data-slot="contact-editor">
      <CardHeader>
        <CardTitle>Contact · Only in TwoDB</CardTitle>
      </CardHeader>
      <CardContent>
        <form className="grid gap-4" onSubmit={submit}>
          <Field label="Name">
            <Input maxLength={200} value={value.name} onChange={(e) => update("name", e.target.value)} />
          </Field>
          <Field label="Email">
            <Input type="email" required maxLength={320} value={value.email} onChange={(e) => update("email", e.target.value)} />
          </Field>
          <Field label="Phone">
            <Input maxLength={100} value={value.phone} onChange={(e) => update("phone", e.target.value)} />
          </Field>
          <Field label="Company">
            <Input maxLength={200} value={value.company} onChange={(e) => update("company", e.target.value)} />
          </Field>
          <Field label="Notes">
            <Textarea maxLength={20000} value={value.notes} onChange={(e) => update("notes", e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={value.pinned} onCheckedChange={(checked) => update("pinned", checked === true)} />
            Pinned
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>
              Save locally
            </Button>
            <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            {onDelete ? (
              <Button type="button" variant="danger" disabled={busy} onClick={onDelete}>
                Delete local contact
              </Button>
            ) : null}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
