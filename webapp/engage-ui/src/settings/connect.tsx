import { Alert, Button, Disclosure, Field, FormDialog, Input, Select, Stack, Text } from "@twodb/blocks";
import { useState } from "react";
import type { AccountRow, ImapPreset, MailServer, Security } from "../api/engage.ts";
import { messageOf, type SpaceId } from "../host.ts";
import { DAY } from "../lib/time.ts";
import { useEngage } from "../parts/context.tsx";
import { useAction, useQuickAction } from "../parts/data.ts";

/** Asks for a space, if more than one is selected. */
export function SpaceField({ value, onChange }: { value: string; onChange: (id: SpaceId) => void }) {
  const { spaces } = useEngage();
  if (spaces.length < 2) return null;
  return (
    <Field label="Space" hint="It stays there.">
      <Select value={value} onValueChange={onChange} options={spaces.map((s) => ({ value: s.id, label: s.name }))} />
    </Field>
  );
}
export function useFirstSpace() {
  return useState<SpaceId>(useEngage().spaces[0]?.id ?? "");
}

/** Goes to Google to sign in, for a new account or an old one. */
export function useGoogle() {
  const { host } = useEngage();
  return useQuickAction(async ({ account, space }: { account?: AccountRow; space?: SpaceId }) => {
    const begun = await host.call("engage.account.begin", { provider: "gmail", account: account?.id ?? null, from_app: false }, space);
    host.openPage(begun.url, true);
  }, []);
}

export function AddAccount({ onClose }: { onClose: () => void }) {
  const { start } = useEngage();
  const [space, setSpace] = useFirstSpace();
  const google = useGoogle();
  const gmail = start.providers.find((p) => p.id === "gmail" && p.ready);
  const presets = start.providers.flatMap((p) => p.presets);
  const [imap, setImap] = useState<ImapPreset | "other">();
  if (imap) return <ImapDialog preset={imap === "other" ? undefined : imap} space={space} onClose={onClose} />;
  return (
    <FormDialog open onOpenChange={onClose} title="Add an account" submitLabel="" hideSubmit onSubmit={() => {}}>
      <SpaceField value={space} onChange={setSpace} />
      <Stack gap="sm">
        {gmail ? (
          <Button type="button" variant="secondary" size="lg" width="full" loading={google.busy} onClick={() => google.run({ space })}>
            Gmail
          </Button>
        ) : null}
        {presets.map((p) => (
          <Button key={p.id} type="button" variant="secondary" size="lg" width="full" onClick={() => setImap(p)}>
            {p.label}
          </Button>
        ))}
        <Button type="button" variant="secondary" size="lg" width="full" onClick={() => setImap("other")}>
          Another mail server
        </Button>
      </Stack>
      {gmail ? null : <Text variant="caption">Gmail is missing until a super admin has registered this server at Google, under “Server” in the settings.</Text>}
    </FormDialog>
  );
}

/** A mail account with a password. With `account`, only to change its password. */
export function ImapDialog({ preset, account, space, onClose }: { preset?: ImapPreset; account?: AccountRow; space?: SpaceId; onClose: () => void }) {
  const { host, start } = useEngage();
  // The same provider as before, as far as the address tells.
  const known = preset ?? (account ? start.providers.flatMap((p) => p.presets).find((p) => account.address.toLowerCase().split("@")[1]?.startsWith(p.id + ".")) : undefined);
  const [address, setAddress] = useState(account?.address ?? "");
  const [name, setName] = useState(account?.name ?? "");
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [imap, setIn] = useState<MailServer>(known?.imap ?? { host: "", port: 993, security: "Tls" });
  const [smtp, setOut] = useState<MailServer>(known?.smtp ?? { host: "", port: 465, security: "Tls" });
  const add = useAction(
    () => host.call("engage.account.add_imap", { account: account?.id ?? null, address: address.trim(), name: name.trim() || address.trim(), user: user.trim() || address.trim(), password, imap, smtp }, space),
    ["mail", "settings"],
    account ? "The account is connected again." : "The account was added. Its mail is being read.",
  );
  const servers = (
    <>
      <Server label="Incoming (IMAP)" value={imap} onChange={setIn} />
      <Server label="Outgoing (SMTP)" value={smtp} onChange={setOut} />
      <Field label="User name" hint="Only if it is not the address.">
        <Input value={user} onChange={(e) => setUser(e.target.value)} autoComplete="off" />
      </Field>
    </>
  );
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={account ? `Connect ${account.address} again` : `Add ${preset?.label ?? "a mail account"}`}
      submitLabel={account ? "Connect" : "Add"}
      busy={add.isPending}
      submitDisabled={!address.trim() || !password || !imap.host.trim() || !smtp.host.trim()}
      error={add.error && messageOf(add.error)}
      onSubmit={() => add.mutate(undefined, { onSuccess: onClose })}
    >
      {known?.hint ? <Alert tone="info">{known.hint}</Alert> : null}
      <Field label="Address">
        <Input type="email" value={address} disabled={!!account} onChange={(e) => setAddress(e.target.value)} autoComplete="off" autoFocus />
      </Field>
      {account ? null : (
        <Field label="Your name" hint="People you write to see it.">
          <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
        </Field>
      )}
      <Field label="Password">
        <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
      </Field>
      {known ? <Disclosure label="Servers">{servers}</Disclosure> : servers}
    </FormDialog>
  );
}

function Server({ label, value: v, onChange }: { label: string; value: MailServer; onChange: (v: MailServer) => void }) {
  return (
    <Field label={label}>
      <Stack direction="row" gap="sm">
        <Input aria-label={`${label} address`} placeholder="mail.example.com" value={v.host} onChange={(e) => onChange({ ...v, host: e.target.value.trim() })} />
        <Input aria-label={`${label} port`} span="xs" inputMode="numeric" value={String(v.port || "")} onChange={(e) => onChange({ ...v, port: Math.min(65535, Number(e.target.value.replace(/\D/g, ""))) })} />
        <Select aria-label={`${label} security`} span="xs" value={v.security} onValueChange={(s) => onChange({ ...v, security: s as Security })} options={[{ value: "Tls", label: "TLS" }, { value: "StartTls", label: "StartTLS" }]} />
      </Stack>
    </Field>
  );
}

/** What is wrong with an account, or will be soon. */
export function accountProblem(a: AccountRow, full: (at: number) => string, now = Date.now()): { tone: "danger" | "warning"; text: string } | undefined {
  if (a.state === "needs_sign_in") return { tone: "danger", text: a.problem ?? `${a.address} has to be connected again. Until then no mail comes in or goes out.` };
  if (a.state === "failed") return { tone: "danger", text: a.problem ?? `${a.address} does not work at the moment.` };
  if (a.access_until && a.access_until < now + DAY)
    return a.access_until <= now
      ? { tone: "danger", text: `The access to ${a.address} has ended. Sign in again.` }
      : { tone: "warning", text: `The access to ${a.address} ends ${full(a.access_until)}. Sign in again before that.` };
}

/** Warns about accounts that need the user, with a button that solves it. */
export function AccountWarnings({ accounts }: { accounts: AccountRow[] }) {
  const { show } = useEngage();
  const google = useGoogle();
  const [again, setAgain] = useState<AccountRow>();
  return (
    <>
      {accounts.map((a) => {
        const p = accountProblem(a, show.full);
        return p ? (
          <Alert key={a.id} tone={p.tone} icon action={{ label: "Sign in again", onClick: () => (a.provider === "gmail" ? google.run({ account: a }) : setAgain(a)) }}>
            {p.text}
          </Alert>
        ) : null;
      })}
      {again ? <ImapDialog account={again} onClose={() => setAgain(undefined)} /> : null}
    </>
  );
}
