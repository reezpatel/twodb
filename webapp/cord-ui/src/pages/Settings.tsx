import { isPicture, localZone, useToasts, KeysHelp } from "@twodb/app-kit";
import { Alert, Avatar, Button, Field, FilePicker, Input, Page, Section, Select, Stack } from "@twodb/blocks";
import { ImagePlus, Keyboard } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useCord, usePreference, useRun, useStore } from "../parts/context.tsx";
import { EditLine } from "../parts/edit.tsx";
import { placeOfPerson, useAvatar } from "../parts/files.ts";
import { Head } from "../parts/Head.tsx";
import { SHORTCUTS } from "../parts/keys.ts";
import { useSavePicture } from "../parts/picture.ts";
import { useGo } from "../parts/nav.ts";
import { Choice } from "./Info.tsx";

const zones = (chosen: string) => [...new Set(["UTC", ...Intl.supportedValuesOf("timeZone"), chosen])].sort().map((z) => ({ value: z, label: z }));

/** `/settings` */
export function SettingsPage({ above, links }: { above?: ReactNode; links?: ReactNode }) {
  const { host, store, me } = useCord();
  const go = useGo();
  const run = useRun();
  const { toast } = useToasts();
  const person = useStore((s) => s.people.get(me.user));
  const { preference: p, save } = usePreference();
  const src = useAvatar(placeOfPerson(person));
  const [help, setHelp] = useState(false);
  const zone = p?.time_zone ?? localZone();
  const quiet = !!p?.quiet_from;
  const savePerson = (part: { about?: string; picture?: string | null }) => {
    const now = store.get().people.get(me.user)!;
    return host.call("cord.person.save", { about: now.about, picture: now.picture, ...part });
  };
  const picture = useSavePicture({ table: "cord__person", key: me.user }, (file) => savePerson({ picture: file }), () => store.afterChange());
  return (
    <>
      <Head title="Settings" level={1} onBack={() => go.to("/")} />
      <Page as="div" width="narrow" padding="md">
        {above ? <Section level={2} title="Workspace">{above}</Section> : null}
        <Section level={2} title="You" description="Your name is changed in TwoDB.">
          <Stack direction="row" gap="lg" align="center" wrap>
            <Avatar name={person?.name ?? me.name} src={src} size="xl" />
            <Stack direction="row" gap="sm" wrap>
              <FilePicker onFiles={([f]) => (isPicture({ kind: f!.type }) ? picture.set(f!) : void toast("Choose a picture: PNG, JPEG, GIF or WebP.", { tone: "error" }))}>
                {(open) => (
                  <Button variant="secondary" loading={picture.busy} onClick={open}>
                    <ImagePlus /> {person?.picture ? "Other picture" : "Picture"}
                  </Button>
                )}
              </FilePicker>
              {person?.picture ? <Button variant="ghost" onClick={picture.remove}>Without picture</Button> : null}
            </Stack>
          </Stack>
          <Field label="About you" hint="One line that everybody in the workspace sees.">
            <EditLine label="About you" placeholder="Such as: on holiday until Monday" value={person?.about ?? ""} max={200} onSave={(about) => run(() => savePerson({ about }).then(() => store.afterChange()))} />
          </Field>
        </Section>
        <Section level={2} title="Privacy">
          <Choice id="receipts" label="Others see what I have read" hint="If this is off, you do not see it of others either." on={p?.receipts ?? true} onChange={(receipts) => save({ receipts })} />
          <Choice id="presence" label="Others see when I am online and typing" hint="If this is off, you do not see it of others either." on={p?.presence ?? true} onChange={(presence) => save({ presence })} />
        </Section>
        <Section level={2} title="Notifications">
          <PushRow />
          <Field label="What a notification shows">
            <Select value={p?.preview ?? "all"} onValueChange={(preview) => save({ preview })} options={[{ value: "all", label: "Who wrote, and the message" }, { value: "name", label: "Only who wrote" }, { value: "nothing", label: "Only that there is something new" }]} />
          </Field>
          <Choice id="quiet" label="Quiet hours" hint="Messages come without a sound then. Calls still ring." on={quiet} onChange={(on) => save(on ? { quiet_from: "22:00", quiet_to: "07:00", time_zone: zone } : { quiet_from: null, quiet_to: null })} />
          {quiet ? (
            <Stack direction="row" gap="md" wrap>
              <Time label="From" value={p!.quiet_from!} onSave={(quiet_from) => save({ quiet_from })} />
              <Time label="To" value={p!.quiet_to!} onSave={(quiet_to) => save({ quiet_to })} />
            </Stack>
          ) : null}
          <Field label="Time zone" hint="For quiet hours, and for the times on this page.">
            <Select searchable value={zone} onValueChange={(time_zone) => save({ time_zone })} options={zones(zone)} />
          </Field>
        </Section>
        <Section level={2} title="Help">
          <Stack direction="row" gap="sm" wrap>
            <Button variant="secondary" onClick={() => setHelp(true)}>
              <Keyboard /> Keys
            </Button>
            {links}
          </Stack>
        </Section>
      </Page>
      {help ? <KeysHelp shortcuts={SHORTCUTS} onClose={() => setHelp(false)} /> : null}
    </>
  );
}
function Time({ label, value, onSave }: { label: string; value: string; onSave: (time: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <Field label={label}>
      <Input type="time" span="xs" value={text} onChange={(e) => (setText(e.target.value), /^\d\d:\d\d$/.test(e.target.value) && onSave(e.target.value))} />
    </Field>
  );
}

/** Only there if the program around can show notifications while the app is closed. */
function PushRow() {
  const { host } = useCord();
  const push = host.push;
  const [state, setState] = useState<"on" | "off" | "refused">();
  const run = useRun();
  useEffect(() => void push?.state().then(setState, () => {}), [push]);
  if (!push || !state) return null;
  if (state === "refused") return <Alert tone="warning">This browser does not allow notifications of Cord. Change it in the settings of the browser.</Alert>;
  const change = (on: boolean) => run(async () => setState(await (on ? push.ask() : push.stop())));
  return <Choice id="push" label="Notifications on this device" hint="Also when Cord is closed." on={state === "on"} onChange={change} />;
}
