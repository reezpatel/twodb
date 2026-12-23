import { ShieldCheck } from "lucide-react";
import { Alert } from "../../design-elements/atoms/alert/alert";
import { Button } from "../../design-elements/atoms/button/button";
import { Input } from "../../design-elements/atoms/input/input";
import { NativeSelect } from "../../design-elements/atoms/select/native-select";
import { Field } from "../../ui/field/field";
import { Text } from "../../ui/text/text";
import type { ProviderKind } from "../engage-types";
import { ProviderMark, PROVIDER_LABEL } from "./provider-mark";

export interface ConnectValue {
  label: string;
  address: string;
  password: string;
  imapHost: string;
  imapPort: string;
  smtpHost: string;
  smtpPort: string;
  security: "tls" | "starttls";
}

export type ConnectStatus = "idle" | "testing" | "ok" | "error";

export interface ConnectFormProps {
  provider: ProviderKind;
  value: ConnectValue;
  onChange: (v: ConnectValue) => void;
  status?: ConnectStatus;
  error?: string;
  onSubmit?: () => void;
  onBack?: () => void;
}

/** Credentials step. Gmail is a single OAuth button; IMAP and Proton ask for servers. Secrets go to the server only. */
export function ConnectForm({ provider, value, onChange, status = "idle", error, onSubmit, onBack }: ConnectFormProps) {
  const set = <K extends keyof ConnectValue>(k: K, v: ConnectValue[K]) => onChange({ ...value, [k]: v });
  return (
    <div data-slot="connect-form" className="flex flex-col gap-4 p-4">
      <div className="flex items-center gap-3"><ProviderMark provider={provider} /><Text variant="heading">Connect {PROVIDER_LABEL[provider]}</Text></div>
      {provider === "gmail" ? (
        <>
          <Text variant="muted">You will sign in with Google. Engage reads mail, calendar and contacts, and sends mail on your behalf.</Text>
          <Button size="lg" loading={status === "testing"} onClick={onSubmit}>Continue with Google</Button>
        </>
      ) : (
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); onSubmit?.(); }}>
          {provider === "proton" ? <Alert tone="info" icon>Proton needs the Bridge. Use the bridge username and password shown in the Bridge app, not your Proton login.</Alert> : null}
          <Field label="Name"><Input value={value.label} onChange={(e) => set("label", e.target.value)} placeholder="Personal" /></Field>
          <Field label="Email address"><Input type="email" value={value.address} onChange={(e) => set("address", e.target.value)} /></Field>
          <Field label={provider === "proton" ? "Bridge password" : "Password or app password"}><Input type="password" value={value.password} onChange={(e) => set("password", e.target.value)} /></Field>
          <div className="grid grid-cols-[1fr_6rem] gap-3">
            <Field label="IMAP server"><Input value={value.imapHost} onChange={(e) => set("imapHost", e.target.value)} placeholder="imap.example.com" /></Field>
            <Field label="Port"><Input inputMode="numeric" value={value.imapPort} onChange={(e) => set("imapPort", e.target.value)} /></Field>
            <Field label="SMTP server"><Input value={value.smtpHost} onChange={(e) => set("smtpHost", e.target.value)} placeholder="smtp.example.com" /></Field>
            <Field label="Port"><Input inputMode="numeric" value={value.smtpPort} onChange={(e) => set("smtpPort", e.target.value)} /></Field>
          </div>
          <Field label="Security"><NativeSelect value={value.security} onChange={(e) => set("security", e.target.value as ConnectValue["security"])}><option value="tls">SSL / TLS</option><option value="starttls">STARTTLS</option></NativeSelect></Field>
          {status === "error" ? <Alert tone="danger">{error ?? "Could not sign in. Check the server and password."}</Alert> : null}
          {status === "ok" ? <Alert tone="success">Connected. The first sync starts now.</Alert> : null}
          <Text variant="hint" className="flex items-center gap-2"><ShieldCheck className="size-4" />Credentials are encrypted on the Engage server and never stored on your devices.</Text>
          <div className="flex gap-2"><Button type="submit" loading={status === "testing"}>Test and connect</Button><Button type="button" variant="ghost" onClick={onBack}>Back</Button></div>
        </form>
      )}
    </div>
  );
}
