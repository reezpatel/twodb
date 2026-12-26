import { Loaded, localZone, messageOf, newId } from "@twodb/app-kit";
import { Alert, Button, ColorDot, ColorPicker, CopyField, Disclosure, Field, FormDialog, IconButton, Input, PageHeader, Row, Rows, Section, Select, Stack, Text } from "@twodb/blocks";
import { Pencil } from "lucide-react";
import { useEffect, useState } from "react";
import type { GoogleSetup, PreferenceRow, SmsLineRow } from "../api/engage.ts";
import { useEngage } from "../parts/context.tsx";
import { useAction, useQuickAction, useRead } from "../parts/data.ts";
import { Toggle } from "./AccountsPage.tsx";

const NOTIFY = [{ value: "all", label: "All mail" }, { value: "important", label: "People you wrote to" }, { value: "none", label: "None" }];

export function NotificationsPage() {
  const { host, start } = useEngage();
  const save = useQuickAction(({ id, notify }: { id: string; notify: string }) => host.call("engage.account.save", { id, notify, name: null, color: null, signature: null, calendars: null, contacts: null }), ["settings"]);
  return (
    <>
      <PageHeader title="Notifications" />
      <EventReminders />
      <Section title="New mail" description={host.canWorkOffline ? "What the apps on your devices tell you about. This one does while it runs, also when its window is closed." : "What the apps on your Mac and phone tell you about. This website tells you of events only."}>
        {start.accounts.length ? (
          <Rows>
            {start.accounts.map((a) => (
              <Row key={a.id} media={<ColorDot color={a.color} />} title={a.name} description={a.address} actions={<Select span="lg" aria-label={`Notifications for ${a.address}`} value={a.notify} onValueChange={(notify) => save.run({ id: a.id, notify })} options={NOTIFY} />} />
            ))}
          </Rows>
        ) : (
          <Text variant="muted">No accounts yet.</Text>
        )}
      </Section>
    </>
  );
}
function EventReminders() {
  const { host } = useEngage();
  const [state, setState] = useState<"on" | "off" | "refused">();
  const { push } = host;
  useEffect(() => void push?.state().then(setState, () => {}), [push]);
  const change = useQuickAction(async (on: boolean) => setState(await (on ? push!.ask() : push!.stop())), []);
  return (
    <Section title="Events" description={`When you are reminded is said in the settings of a calendar, or in the event. ${host.canWorkOffline ? "This app tells you while it runs, also when its window is closed." : "An open page of Engage always tells you."}`}>
      {state === "refused" ? <Alert tone="warning">This browser does not allow notifications of Engage. Change it in the settings of the browser.</Alert> : null}
      {state === "on" || state === "off" ? <Toggle label="Reminders on this device" hint="Also when Engage is closed." on={state === "on"} onChange={(on) => change.run(on)} /> : null}
    </Section>
  );
}

/** With the one that is chosen: browsers know some only by another name, such as Asia/Calcutta. */
export const zones = (chosen: string) => [...new Set(["UTC", ...Intl.supportedValuesOf("timeZone"), chosen])].sort().map((z) => ({ value: z, label: z }));

export function GeneralPage() {
  const { host, me, start } = useEngage();
  const p: PreferenceRow = start.preference ?? {
    id: newId(), owner_id: me.user, default_account: null, default_calendar: null, undo_seconds: 10, time_zone: localZone(), week_starts: "monday", swipe_left: "archive", swipe_right: "read",
  };
  const save = useQuickAction((part: Partial<PreferenceRow>) => host.call("engage.preference.save", { preference: { ...p, ...part } }), ["settings", "calendar"]);
  const [line, setLine] = useState<SmsLineRow>();
  const mine = start.calendars.filter((c) => !c.read_only);
  return (
    <>
      <PageHeader title="General" />
      <Section title="Mail">
        <Stack gap="md">
          <Field label="Write with">
            <Select value={p.default_account ?? ""} placeholder="The first account" onValueChange={(v) => save.run({ default_account: v })} options={start.accounts.map((a) => ({ value: a.id, label: a.address }))} />
          </Field>
          <Field label="Undo sending" hint="So long a mail waits before it is really sent.">
            <Select value={String(p.undo_seconds)} onValueChange={(v) => save.run({ undo_seconds: Number(v) })} options={[...new Set([0, 5, 10, 20, 30, 60, p.undo_seconds])].sort((a, b) => a - b).map((s) => ({ value: String(s), label: s ? `${s} seconds` : "Not possible" }))} />
          </Field>
          {host.handleMailto ? (
            <Stack direction="row">
              <Button variant="secondary" onClick={() => host.handleMailto?.()}>
                {host.canWorkOffline ? "Open mail links of other programs here" : "Open mail links of other websites here"}
              </Button>
            </Stack>
          ) : null}
        </Stack>
      </Section>
      <Section title="Calendar">
        <Stack gap="md">
          <Field label="New events go into">
            <Select value={p.default_calendar ?? ""} placeholder="The first calendar" onValueChange={(v) => save.run({ default_calendar: v })} options={mine.map((c) => ({ value: c.id, label: c.name }))} />
          </Field>
          <Field label="Time zone">
            <Select searchable value={p.time_zone} onValueChange={(time_zone) => save.run({ time_zone })} options={zones(p.time_zone)} />
          </Field>
          <Field label="The week starts on">
            <Select value={p.week_starts} onValueChange={(week_starts) => save.run({ week_starts })} options={[{ value: "monday", label: "Monday" }, { value: "sunday", label: "Sunday" }, { value: "saturday", label: "Saturday" }]} />
          </Field>
        </Stack>
      </Section>
      {start.lines.length ? (
        <Section title="Phone lines" description="They come from the Android app.">
          <Rows>
            {start.lines.map((l) => (
              <Row
                key={l.id}
                media={<ColorDot color={l.color} />}
                title={l.number || l.sim}
                description={`${l.sim} in ${l.phone}`}
                actions={
                  <IconButton label={`Edit ${l.sim}`} onClick={() => setLine(l)}>
                    <Pencil />
                  </IconButton>
                }
              />
            ))}
          </Rows>
        </Section>
      ) : null}
      {line ? <EditLine of={line} onClose={() => setLine(undefined)} /> : null}
    </>
  );
}

function EditLine({ of: l, onClose }: { of: SmsLineRow; onClose: () => void }) {
  const { host } = useEngage();
  const [number, setNumber] = useState(l.number);
  const [color, setColor] = useState(l.color);
  const save = useAction(() => host.call("engage.sms.save_line", { line: { ...l, number: number.trim(), color } }), ["sms", "settings"]);
  return (
    <FormDialog open onOpenChange={onClose} title={`${l.sim} in ${l.phone}`} submitLabel="Save" busy={save.isPending} error={save.error && messageOf(save.error)} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}>
      <Field label="Number" hint="Some SIM cards do not know it.">
        <Input type="tel" value={number} onChange={(e) => setNumber(e.target.value)} />
      </Field>
      <Field label="Color">
        <ColorPicker value={color} onChange={setColor} />
      </Field>
    </FormDialog>
  );
}

/** For super admins: how this server is known to Google. */
export function ServerPage() {
  const setup = useRead("server", "engage.server.google", {});
  return (
    <>
      <PageHeader title="Server" description="For super admins. It is needed once, so that people can add Gmail accounts." />
      <Loaded of={setup}>{(s) => <Google of={s} />}</Loaded>
    </>
  );
}

function Google({ of: s }: { of: GoogleSetup }) {
  const { host } = useEngage();
  const [id, setId] = useState(s.client_id ?? "");
  const [secret, setSecret] = useState("");
  const save = useAction((client: { client_id: string; secret: string | null }) => host.call("engage.server.save_google", client), ["server"], (_, client) => {
    setId(client.client_id);
    setSecret("");
  });
  const form = (
    <Stack
      as="form"
      gap="md"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ client_id: id.trim(), secret: secret.trim() || null });
      }}
    >
      <Field label="Client ID">
        <Input value={id} onChange={(e) => setId(e.target.value)} autoComplete="off" font="mono" />
      </Field>
      <Field label="Client secret" hint={s.has_secret ? "There is one. Leave it empty to keep it." : undefined}>
        <Input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="new-password" />
      </Field>
      <Stack direction="row" gap="sm">
        <Button type="submit" loading={save.isPending} disabled={!id.trim() || (!secret.trim() && !s.has_secret)}>
          Save
        </Button>
        {s.client_id && s.server_client ? (
          <Button type="button" variant="secondary" disabled={save.isPending} onClick={() => save.mutate({ client_id: "", secret: null })}>
            Use the one of the server
          </Button>
        ) : null}
      </Stack>
    </Stack>
  );
  const shared = !s.client_id && !!s.server_client;
  return (
    <Section title="Registration at Google" description={shared ? "It is set up, with the same Google client as for signing in to TwoDB." : s.client_id && s.has_secret ? "It is set up." : "It is not set up yet."}>
      <CopyField label="Enter this at Google as another redirect address of the client" value={s.back} />
      <Text variant="caption">The Gmail API has to be enabled in the same project at Google.</Text>
      {shared ? <Disclosure label="Use another client for Engage">{form}</Disclosure> : form}
      {save.error ? <Alert tone="danger">{messageOf(save.error)}</Alert> : save.isSuccess ? <Alert tone="success">Saved.</Alert> : null}
    </Section>
  );
}
