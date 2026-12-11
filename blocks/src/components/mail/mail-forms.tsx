import * as React from "react";
import { Button } from "../ui/button/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card/card";
import { Field } from "../ui/field/field";
import { Input } from "../ui/form/input";
import { Textarea } from "../ui/form/textarea";
import { Select } from "../ui/select/select";

function FormCard({
  title,
  description,
  busy,
  onSubmit,
  children,
  footer,
}: {
  title: string;
  description?: React.ReactNode;
  busy?: boolean;
  onSubmit: () => void;
  children: React.ReactNode;
  footer: React.ReactNode;
}) {
  return (
    <Card className="max-w-3xl self-start">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </CardHeader>
        <CardContent>
          <fieldset disabled={busy} className="grid min-w-0 gap-4 border-0 p-0">
            {children}
            <div className="flex items-center gap-2">{footer}</div>
          </fieldset>
        </CardContent>
      </form>
    </Card>
  );
}

export interface MailAccountFormValue {
  spaceId: string;
  name: string;
  address: string;
  username: string;
  password: string;
  imapHost: string;
  smtpHost: string;
  smtpSecure: boolean;
  smtpPort: number;
}

export interface MailAccountFormProps<V extends MailAccountFormValue> {
  value: V;
  onChange: (value: V) => void;
  spaces: { id: string; name: string }[];
  busy?: boolean;
  onSubmit: () => void;
  onClose: () => void;
}

const ACCOUNT_FIELDS = [
  ["name", "Account name"],
  ["address", "Email address"],
  ["username", "Login username"],
  ["password", "Password"],
  ["imapHost", "IMAP host"],
  ["smtpHost", "SMTP host"],
] as const;

/** Connect an IMAP/SMTP account. */
function MailAccountForm<V extends MailAccountFormValue>({ value, onChange, spaces, busy, onSubmit, onClose }: MailAccountFormProps<V>) {
  return (
    <FormCard
      title="Connect IMAP / SMTP"
      description="Hosts must be approved by the operator. IMAP uses TLS on port 993. Use an app password where required."
      busy={busy}
      onSubmit={onSubmit}
      footer={
        <>
          <Button type="submit" disabled={!value.spaceId}>
            {busy ? "Verifying…" : "Verify and connect"}
          </Button>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
        </>
      }
    >
      <Field label="Space">
        <Select required value={value.spaceId} onChange={(e) => onChange({ ...value, spaceId: e.target.value })}>
          {spaces.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </Field>
      {ACCOUNT_FIELDS.map(([key, label]) => (
        <Field key={key} label={label}>
          <Input
            required
            type={key === "password" ? "password" : key === "address" ? "email" : "text"}
            autoComplete={key === "password" ? "new-password" : "off"}
            value={value[key]}
            onChange={(e) => onChange({ ...value, [key]: e.target.value })}
          />
        </Field>
      ))}
      <Field label="SMTP mode">
        <Select
          value={value.smtpSecure ? "465" : "587"}
          onChange={(e) => onChange({ ...value, smtpSecure: e.target.value === "465", smtpPort: Number(e.target.value) })}
        >
          <option value="465">TLS · port 465</option>
          <option value="587">Required STARTTLS · port 587</option>
        </Select>
      </Field>
    </FormCard>
  );
}

export interface MailComposeValue {
  to: string;
  subject: string;
  text: string;
}

export interface MailComposeFormProps<V extends MailComposeValue> {
  value: V;
  onChange: (value: V) => void;
  from: string;
  busy?: boolean;
  onSend: () => void;
  onClose: () => void;
}

/** Plain-text compose form. */
function MailComposeForm<V extends MailComposeValue>({ value, onChange, from, busy, onSend, onClose }: MailComposeFormProps<V>) {
  return (
    <FormCard
      title="New message"
      description={`From ${from}`}
      busy={busy}
      onSubmit={onSend}
      footer={
        <>
          <Button type="submit">{busy ? "Sending…" : "Send"}</Button>
          <Button type="button" variant="secondary" onClick={onClose}>
            Discard
          </Button>
        </>
      }
    >
      <Field label="To">
        <Input required type="email" value={value.to} onChange={(e) => onChange({ ...value, to: e.target.value })} />
      </Field>
      <Field label="Subject">
        <Input maxLength={998} value={value.subject} onChange={(e) => onChange({ ...value, subject: e.target.value })} />
      </Field>
      <Field label="Message" hint="Plain text only. This draft is not saved when the page closes.">
        <Textarea required rows={12} maxLength={100000} value={value.text} onChange={(e) => onChange({ ...value, text: e.target.value })} />
      </Field>
    </FormCard>
  );
}

export interface MailSettingsFormProps {
  value: string;
  onChange: (value: string) => void;
  busy?: boolean;
  onSubmit: () => void;
  onClose: () => void;
}

/** Operator allow-list of IMAP/SMTP hosts. */
function MailSettingsForm({ value, onChange, busy, onSubmit, onClose }: MailSettingsFormProps) {
  return (
    <FormCard
      title="Mail settings"
      description="Allow outbound IMAP and SMTP connections only to these exact hostnames. Use one hostname per line or separate them with commas."
      busy={busy}
      onSubmit={onSubmit}
      footer={
        <>
          <Button type="submit">{busy ? "Saving…" : "Save settings"}</Button>
          <Button type="button" variant="secondary" onClick={onClose}>
            Back to mail
          </Button>
        </>
      }
    >
      <Field
        label="Allowed IMAP / SMTP hosts"
        hint="An empty list disables all new IMAP and SMTP connections. Changes apply immediately and affect every TwoMail account in this installation."
      >
        <Textarea
          rows={10}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={"imap.example.com\nsmtp.example.com"}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
      </Field>
    </FormCard>
  );
}

export { MailAccountForm, MailComposeForm, MailSettingsForm };
