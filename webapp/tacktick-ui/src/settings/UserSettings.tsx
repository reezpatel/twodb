import { useNavigate } from "../parts/router.ts";
import { Button, Field, Label, Page, PageHeader, Row, Rows, Section, Select, Stack, Switch, ColorDot } from "@twodb/blocks";

import type { PreferenceRow } from "../api/tacktick.ts";
import { firstPreference, useTacktick } from "../parts/context.tsx";
import { EditTime } from "../parts/edit.tsx";
import { useSavePreference } from "../parts/save.ts";

/** With the one that is chosen: browsers know some only by another name, such as Asia/Calcutta. */
const zones = (chosen: string) => [...new Set(["UTC", ...Intl.supportedValuesOf("timeZone"), chosen])].sort().map((z) => ({ value: z, label: z }));

/** `/settings` */
export function UserSettings() {
  const { me, start, boards } = useTacktick();
  const navigate = useNavigate();
  const p: PreferenceRow = start.preference ?? firstPreference(me.user);
  const save = useSavePreference();
  const archived = start.boards.filter((b) => b.board.archived);
  const notify = (name: "notify_assigned" | "notify_comments", label: string) => (
    <Stack direction="row" align="center" justify="between">
      <Label htmlFor={name}>{label}</Label>
      <Switch id={name} checked={p[name]} onCheckedChange={(on) => save({ [name]: on })} />
    </Stack>
  );
  return (
    <Page as="div" width="narrow" padding="lg">
      <PageHeader title="Settings" description="They are only for you, in this workspace." />
      <Section title="Days">
        <Field label="Time zone" hint="Which day today is.">
          <Select searchable value={p.time_zone} onValueChange={(time_zone) => save({ time_zone })} options={zones(p.time_zone)} />
        </Field>
        <Field label="The week starts on">
          <Select value={p.week_starts} onValueChange={(week_starts) => save({ week_starts })} options={[{ value: "monday", label: "Monday" }, { value: "sunday", label: "Sunday" }]} />
        </Field>
      </Section>
      <Section title="New tickets">
        <Field label="Usual board" hint="Where a new ticket goes if its text names no board.">
          <Select value={boards.some((b) => b.board.id === p.default_board) ? p.default_board! : ""} onValueChange={(id) => save({ default_board: id || null })} options={[{ value: "", label: "The first one" }, ...boards.map((b) => ({ value: b.board.id, label: `${b.board.name} (${b.board.prefix})` }))]} />
        </Field>
      </Section>
      <Section title="Notices" description="If somebody mentions you, you are always told.">
        {notify("notify_assigned", "A ticket is assigned to me")}
        {notify("notify_comments", "Comments on tickets I watch")}
        <Field label="What is due, every morning at" hint="Without a time, not at all.">
          <EditTime label="What is due, every morning at" value={p.morning} onSave={(morning) => save({ morning })} />
        </Field>
      </Section>
      {archived.length ? (
        <Section title="Archived boards">
          <Rows>
            {archived.map((b) => (
              <Row key={b.board.id} media={<ColorDot color={b.board.color} />} title={b.board.name} actions={<Button variant="secondary" size="compact" aria-label={`Open ${b.board.name}`} onClick={() => void navigate(`/board/${b.board.prefix}/list`)}>Open</Button>} />
            ))}
          </Rows>
        </Section>
      ) : null}
    </Page>
  );
}
