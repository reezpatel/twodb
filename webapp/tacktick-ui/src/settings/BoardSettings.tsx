import { useNavigate } from "../parts/router.ts";
import { atBase, useBase } from "../parts/base.ts";
import { messageOf, type SpaceId } from "@twodb/app-kit";
import { Alert, Button, ColorPicker, Field, FormDialog, IconButton, Input, Label, Page, PageHeader, Section, Select, Stack, Switch, Text, Toolbar } from "@twodb/blocks";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { Navigate, useParams } from "react-router";
import type { BoardSetup } from "../api/tacktick.ts";
import { NoBoard } from "../boards/BoardPage.tsx";
import { boardPath } from "../boards/path.ts";
import { useSetup, useTacktick } from "../parts/context.tsx";
import { useAction } from "../parts/data.ts";
import { EditText } from "../parts/edit.tsx";
import { useSaveBoard } from "../parts/save.ts";
import { PartsPage } from "./PartsPage.tsx";

const PAGES = { general: "General", statuses: "Statuses", labels: "Labels", types: "Types", fields: "Fields" };
const KIND = { statuses: "status", labels: "label", types: "type", fields: "field" } as const;

/** `/board/TT/settings/statuses` */
export function BoardSettings() {
  const { prefix, page = "general" } = useParams();
  const navigate = useNavigate();
  const setup = useSetup(prefix);
  if (setup === undefined) return <Stack padding="md"><Text variant="muted">Loading…</Text></Stack>;
  if (setup === null) return <NoBoard prefix={prefix!} />;
  if (!Object.hasOwn(PAGES, page)) return <Navigate to={atBase(useBase(), `/board/${setup.board.prefix}/settings/general`)} replace />;
  return (
    <Stack grow fill>
      <Toolbar label="Settings of the board" wrap>
        <IconButton label={`Back to ${setup.board.name}`} size="lg" onClick={() => void navigate(boardPath(setup.board))}>
          <ArrowLeft />
        </IconButton>
        {Object.entries(PAGES).map(([id, label]) => (
          <Button key={id} variant={id === page ? "tabActive" : "tab"} size="compact" aria-current={id === page ? "page" : undefined} onClick={() => void navigate(`/board/${setup.board.prefix}/settings/${id}`, { replace: true })}>
            {label}
          </Button>
        ))}
      </Toolbar>
      <Page as="div" width="narrow" padding="lg">
        {setup.board.archived && page !== "general" ? <Alert tone="info">The board is archived, so nothing here can be changed.</Alert> : null}
        {page === "general" ? <General setup={setup} /> : <PartsPage key={page} setup={setup} kind={KIND[page as keyof typeof KIND]} />}
      </Page>
    </Stack>
  );
}

function General({ setup }: { setup: BoardSetup }) {
  const { allSpaces } = useTacktick();
  const navigate = useNavigate();
  const b = setup.board;
  const [remove, setRemove] = useState(false);
  const [move, setMove] = useState(false);
  const save = useSaveBoard(b);
  const estimate = (name: "points" | "times" | "sizes", label: string) => (
    <Stack direction="row" align="center" justify="between">
      <Label htmlFor={`estimate-${name}`}>{label}</Label>
      <Switch id={`estimate-${name}`} checked={b[name]} onCheckedChange={(on) => save({ [name]: on })} />
    </Stack>
  );
  return (
    <>
      <PageHeader title={b.name} description={`${b.mode === "todo" ? "Todo list" : "Tasks"} with the short name ${b.prefix}`} />
      <Section title="About">
        <Field label="Name">
          <EditText label="Name" value={b.name} required onSave={(name) => save({ name })} />
        </Field>
        <Field label="Description">
          <EditText label="Description" value={b.description} onSave={(description) => save({ description })} />
        </Field>
        <Field label="Color">
          <ColorPicker value={b.color} onChange={(color) => save({ color })} />
        </Field>
      </Section>
      {b.mode === "todo" ? null : (
        <Section title="Estimates" description="Which of them tickets have. A column shows their total.">
          {estimate("points", "Points")}
          {estimate("times", "Time")}
          {estimate("sizes", "Size, from XS to XXL")}
        </Section>
      )}
      {allSpaces.length > 1 ? (
        <Section title="Space" description={`It is in ${allSpaces.find((s) => s.id === setup.space)?.name ?? "another space"}.`}>
          <Stack direction="row">
            <Button variant="secondary" onClick={() => setMove(true)}>To another space</Button>
          </Stack>
        </Section>
      ) : null}
      <Section title={b.archived ? "Archived" : "Archive"} description={b.archived ? "It is not in the menu, and nothing on it can be changed." : "Takes it out of the menu. Nothing on it can be changed then."}>
        <Stack direction="row">
          <Button variant="secondary" onClick={() => save({ archived: !b.archived })}>{b.archived ? "Take it out of the archive" : "Archive this board"}</Button>
        </Stack>
      </Section>
      <Section title="Delete" description="With all its tickets. This cannot be undone.">
        <Stack direction="row">
          <Button variant="outlineDanger" onClick={() => setRemove(true)}>Delete this board</Button>
        </Stack>
      </Section>
      {move ? <MoveBoard setup={setup} onClose={() => setMove(false)} /> : null}
      {remove ? (
        <DeleteBoard setup={setup} onClose={() => setRemove(false)} onDone={() => void navigate("/today", { replace: true })} />
      ) : null}
    </>
  );
}

/** Its name has to be typed, as so much is gone then. */
function DeleteBoard({ setup, onDone, onClose }: { setup: BoardSetup; onDone: () => void; onClose: () => void }) {
  const { host } = useTacktick();
  const [text, setText] = useState("");
  const b = setup.board;
  const remove = useAction(() => host.call("tacktick.board.delete", { id: b.id }), ["tickets", "ticket", "notices"], onDone);
  return (
    <FormDialog open onOpenChange={onClose} title={`Delete “${b.name}”?`} submitLabel="Delete" submitVariant="danger" submitDisabled={text.trim().toUpperCase() !== b.prefix} busy={remove.isPending} error={remove.error && messageOf(remove.error)} onSubmit={() => remove.mutate()}>
      <Text variant="muted">All its tickets with comments and files are gone for everybody. Archiving keeps them.</Text>
      <Field label={`Type ${b.prefix} to delete it`}>
        <Input value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" autoFocus />
      </Field>
    </FormDialog>
  );
}
function MoveBoard({ setup, onClose }: { setup: BoardSetup; onClose: () => void }) {
  const { host, allSpaces } = useTacktick();
  const others = allSpaces.filter((s) => s.id !== setup.space);
  const [space, setSpace] = useState<string>(others[0]!.id);
  const move = useAction(() => host.call("tacktick.board.move", { id: setup.board.id, space: space as SpaceId }), ["tickets", "ticket"], "The board is in the other space.");
  return (
    <FormDialog open onOpenChange={onClose} title="To another space" submitLabel="Move" busy={move.isPending} error={move.error && messageOf(move.error)} onSubmit={() => move.mutate(undefined, { onSuccess: onClose })}>
      <Field label="Space">
        <Select value={space} onValueChange={setSpace} options={others.map((s) => ({ value: s.id, label: s.name }))} />
      </Field>
    </FormDialog>
  );
}
