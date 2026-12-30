import { AskDialog, localZone } from "@twodb/app-kit";
import { Alert, ButtonGroup, Button, CopyField, Field, Input, Select, Stack, Switch, Text } from "@twodb/blocks";
import { useState } from "react";
import type { On, Trigger } from "../api/kinetic.ts";
import { DAYS, EVERY_MINUTES, readCron, writeCron, type Plan } from "../lib/cron.ts";
import { NO_ID } from "../lib/ids.ts";
import { useKinetic } from "../parts/context.tsx";
import { useHost, useRead } from "../parts/data.ts";
import { CredentialSelect, FieldsEditor, useAround, useWrong, Words } from "./fields.tsx";
import { PLUGINS } from "./looks.tsx";

interface Props {
  workflow: string;
  trigger: Trigger;
  /** Of a webhook, once the server has made one. */
  address?: string;
  onAddress: () => void;
  onChange: (on: On) => void;
}
export function TriggerSettings({ workflow, trigger: t, address, onAddress, onChange }: Props) {
  const { catalog } = useKinetic();
  const { readOnly } = useAround();
  const wrongEvent = useWrong("event").error;
  const on = t.on;
  switch (on.kind) {
    case "call":
      return (
        <>
          <Text type="body-muted">Somebody presses Run, or another workflow starts this one.</Text>
          <FieldsEditor label="Input" hint="What it has to be given. Steps read it as {{ trigger.name }}." value={on.input} onChange={(input) => onChange({ ...on, input: input as never })} />
        </>
      );
    case "schedule":
      return <Schedule on={on} onChange={onChange} />;
    case "event": {
      const event = catalog.events.find((e) => e.name === on.event);
      return (
        <>
          <Field label="Event" error={wrongEvent} hint={event?.about}>
            <Select searchable value={on.event} placeholder="Choose an event" disabled={readOnly} onValueChange={(name) => onChange({ ...on, event: name })} options={catalog.events.filter((e) => e.enabled || e.name === on.event).map((e) => ({ value: e.name, label: e.title, text: `${e.title} ${PLUGINS[e.plugin]?.label ?? e.plugin}`, icon: PLUGINS[e.plugin]?.icon }))} />
          </Field>
          <Words label="Only if" field="when" font="mono" value={on.when ?? ""} placeholder="{{ trigger.ticket.priority == 'high' }}" onChange={(w) => onChange({ ...on, when: w || null })} hint="Without it, each of these events starts a run." />
          <Text type="caption">It only hears of what whoever publishes it may see.</Text>
        </>
      );
    }
    case "webhook":
      return <WebhookForm workflow={workflow} trigger={t} on={on} address={address} onAddress={onAddress} onChange={onChange} />;
  }
}

type OnSchedule = Extract<On, { kind: "schedule" }>;
const STARTS: Record<Plan["every"], (time: string) => Plan> = {
  minutes: () => ({ every: "minutes", count: 15 }),
  hour: () => ({ every: "hour", minute: 0 }),
  day: (time) => ({ every: "day", time }),
  week: (time) => ({ every: "week", time, days: [1, 2, 3, 4, 5] }),
  month: (time) => ({ every: "month", time, day: 1 }),
};
function Schedule({ on, onChange }: { on: OnSchedule; onChange: (on: On) => void }) {
  const { shows } = useKinetic();
  const { readOnly } = useAround();
  const wrong = useWrong("cron");
  const known = readCron(on.cron);
  const [own, setOwn] = useState(!known);
  const plan = own ? undefined : known;
  const next = useRead("value", "kinetic.schedule.next", { cron: on.cron, zone: on.zone });
  const set = (p: Plan) => onChange({ ...on, cron: writeCron(p) });
  return (
    <>
      <Field label="How often">
        <Select
          value={plan?.every ?? "own"}
          disabled={readOnly}
          onValueChange={(v) => {
            if (v === "own") return setOwn(true);
            setOwn(false);
            set(STARTS[v as Plan["every"]](known && "time" in known ? known.time : "09:00"));
          }}
          options={[{ value: "minutes", label: "Every few minutes" }, { value: "hour", label: "Every hour" }, { value: "day", label: "Every day" }, { value: "week", label: "On days of the week" }, { value: "month", label: "Every month" }, { value: "own", label: "As a cron text" }]}
        />
      </Field>
      {plan?.every === "minutes" ? (
        <Field label="Minutes">
          <Select value={String(plan.count)} disabled={readOnly} onValueChange={(v) => set({ every: "minutes", count: Number(v) })} options={(EVERY_MINUTES.includes(plan.count) ? EVERY_MINUTES : [...EVERY_MINUTES, plan.count]).map((m) => ({ value: String(m), label: m === 1 ? "Every minute" : `Every ${m} minutes` }))} />
        </Field>
      ) : null}
      {plan?.every === "hour" ? (
        <Field label="At minute">
          <Input type="number" min={0} max={59} value={plan.minute} disabled={readOnly} onChange={(e) => set({ every: "hour", minute: Math.min(59, Math.max(0, Number(e.target.value) || 0)) })} />
        </Field>
      ) : null}
      {plan?.every === "week" ? (
        <Field label="Days" role="group" aria-label="Days">
          <ButtonGroup width="full" size="sm">
            {[1, 2, 3, 4, 5, 6, 0].map((d) => {
              const chosen = plan.days.includes(d);
              return (
                <Button key={d} variant={chosen ? "primary" : "secondary"} size="sm" aria-pressed={chosen} aria-label={DAYS[d]} disabled={readOnly} onClick={() => (!chosen || plan.days.length > 1) && set({ ...plan, days: chosen ? plan.days.filter((x) => x !== d) : [...plan.days, d] })}>
                  {DAYS[d]!.slice(0, 2)}
                </Button>
              );
            })}
          </ButtonGroup>
        </Field>
      ) : null}
      {plan?.every === "month" ? (
        <Field label="Day of the month" hint={plan.day > 28 ? "Months without this day are left out." : undefined}>
          <Input type="number" min={1} max={31} value={plan.day} disabled={readOnly} onChange={(e) => set({ ...plan, day: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })} />
        </Field>
      ) : null}
      {plan && "time" in plan ? (
        <Field label="Time">
          <Input type="time" value={plan.time} disabled={readOnly} onChange={(e) => e.target.value && set({ ...plan, time: e.target.value })} />
        </Field>
      ) : null}
      {plan ? null : (
        <Field label="Cron text" hint="Minute, hour, day, month, day of the week." error={wrong.error}>
          <Input font="mono" value={on.cron} disabled={readOnly} onChange={(e) => onChange({ ...on, cron: e.target.value })} />
        </Field>
      )}
      <Field label="Time zone">
        <Select searchable value={on.zone} disabled={readOnly} onValueChange={(zone) => onChange({ ...on, zone })} options={[...new Set([localZone(), on.zone, "UTC", ...Intl.supportedValuesOf("timeZone")])].map((z) => ({ value: z, label: z.replaceAll("_", " ") }))} />
      </Field>
      <Field label="If the server was off at that time">
        <Select value={on.late} disabled={readOnly} onValueChange={(late) => onChange({ ...on, late: late as OnSchedule["late"] })} options={[{ value: "run_once", label: "Run once when it is back" }, { value: "skip", label: "Leave it out" }]} />
      </Field>
      {next.data?.length ? (
        <Field label="Next times">
          <Stack gap="none">
            {next.data.slice(0, 5).map((at) => (
              <Text key={at} type="body-muted">
                {shows.full(Number(at))}
              </Text>
            ))}
          </Stack>
        </Field>
      ) : null}
    </>
  );
}

type OnWebhook = Extract<On, { kind: "webhook" }>;
function WebhookForm({ workflow, trigger, on, address, onAddress, onChange }: { workflow: string; trigger: Trigger; on: OnWebhook; address?: string; onAddress: () => void; onChange: (on: On) => void }) {
  const host = useHost();
  const { readOnly } = useAround();
  const wrong = useWrong("signed");
  const [asking, setAsking] = useState(false);
  const s = on.signed;
  return (
    <>
      {address ? (
        <Field label="Address" hint="Send a POST there. Whoever knows it can start this workflow, once it is published.">
          <CopyField label="Address" value={host.addressOf(address)} />
        </Field>
      ) : (
        <Alert tone="info">The address appears here as soon as the draft is saved.</Alert>
      )}
      {address && !readOnly ? (
        <Button variant="secondary" size="sm" onClick={() => setAsking(true)}>
          Make a new address
        </Button>
      ) : null}
      <Stack direction="row" gap="sm" align="center">
        <Switch aria-label="Check a signature" checked={!!s} disabled={readOnly} onCheckedChange={(v) => onChange({ ...on, signed: v ? { header: "X-Hub-Signature-256", prefix: "sha256=", credential: NO_ID } : null })} />
        <Text>Check a signature</Text>
      </Stack>
      {s ? (
        <>
          <Field label="Header" error={wrong.error} hint="HMAC with SHA-256 over the body, in hex. GitHub uses X-Hub-Signature-256.">
            <Input font="mono" value={s.header} disabled={readOnly} onChange={(e) => onChange({ ...on, signed: { ...s, header: e.target.value } })} />
          </Field>
          <Field label="In front of the signature">
            <Input font="mono" value={s.prefix} disabled={readOnly} onChange={(e) => onChange({ ...on, signed: { ...s, prefix: e.target.value } })} />
          </Field>
          <CredentialSelect label="Secret" plain value={s.credential} onChange={(id) => onChange({ ...on, signed: { ...s, credential: (id ?? NO_ID) as never } })} hint="The other service has the same one." />
        </>
      ) : null}
      <Field label="Header with the number of a delivery" hint="Optional. If the same number comes twice, only the first one starts a run. GitHub uses X-GitHub-Delivery.">
        <Input font="mono" value={on.once_by ?? ""} disabled={readOnly} onChange={(e) => onChange({ ...on, once_by: e.target.value || null })} />
      </Field>
      {asking ? (
        <AskDialog title="Make a new address?" submit="New address" areas={[]} onDone={onAddress} run={() => host.call("kinetic.webhook.new_address", { workflow: workflow as never, trigger: trigger.id })} onClose={() => setAsking(false)}>
          The old one stops working at once. The other service has to be told the new one.
        </AskDialog>
      ) : null}
    </>
  );
}
