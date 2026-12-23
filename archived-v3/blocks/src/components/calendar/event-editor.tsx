import * as React from "react";
import { Button } from "../design-elements/atoms/button/button";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card/card";
import { Field } from "../ui/field/field";
import { Checkbox } from "../ui/form/checkbox";
import { Input } from "../design-elements/atoms/input/input";
import { Label } from "../ui/form/label";
import { Textarea } from "../ui/form/textarea";

export interface EventDraft {
  id?: string;
  title: string;
  description: string;
  location: string;
  allDay: boolean;
  start: string;
  end: string;
}

export interface EventEditorProps<D extends EventDraft> {
  draft: D;
  onChange: (draft: D) => void;
  onAllDay: (allDay: boolean) => void;
  onSave: () => void;
  onDelete: () => void;
  onClose: () => void;
  busy?: boolean;
}

/** Create/edit form for a calendar event. */
function EventEditor<D extends EventDraft>({ draft, onChange, onAllDay, onSave, onDelete, onClose, busy }: EventEditorProps<D>) {
  const allDayId = React.useId();
  const dateType = draft.allDay ? "date" : "datetime-local";
  return (
    <Card data-slot="event-editor" className="max-w-xl self-start">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave();
        }}
      >
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>{draft.id ? "Edit event" : "New event"}</CardTitle>
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={onClose}>
            Close
          </Button>
        </CardHeader>
        <CardContent>
          <fieldset disabled={busy} className="grid min-w-0 gap-4 border-0 p-0">
            <Field label="Title">
              <Input required maxLength={300} value={draft.title} onChange={(e) => onChange({ ...draft, title: e.target.value })} />
            </Field>
            <div className="flex items-center gap-2">
              <Checkbox id={allDayId} checked={draft.allDay} onCheckedChange={(v) => onAllDay(v === true)} />
              <Label htmlFor={allDayId}>All day</Label>
            </div>
            <Field label="Start">
              <Input required type={dateType} value={draft.start} onChange={(e) => onChange({ ...draft, start: e.target.value })} />
            </Field>
            <Field
              label={draft.allDay ? "End date (exclusive)" : "End"}
              hint={draft.allDay ? "A one-day event ends on the following date." : "Times use your browser’s local timezone."}
            >
              <Input required type={dateType} value={draft.end} onChange={(e) => onChange({ ...draft, end: e.target.value })} />
            </Field>
            <Field label="Location">
              <Input maxLength={1000} value={draft.location} onChange={(e) => onChange({ ...draft, location: e.target.value })} />
            </Field>
            <Field label="Description">
              <Textarea rows={5} maxLength={20000} value={draft.description} onChange={(e) => onChange({ ...draft, description: e.target.value })} />
            </Field>
            <div className="flex items-center gap-2">
              <Button type="submit">{busy ? "Saving…" : "Save event"}</Button>
              {draft.id ? (
                <Button type="button" variant="danger" onClick={onDelete}>
                  Delete
                </Button>
              ) : null}
            </div>
          </fieldset>
        </CardContent>
      </form>
    </Card>
  );
}

export { EventEditor };
