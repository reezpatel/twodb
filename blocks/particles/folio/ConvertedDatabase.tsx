import { useState } from "react";
import { Alert, DataGrid, Field, FormDialog, IconButton, Input, Spacer, Stack, Text, TextValue, Toolbar, ViewTabs, type GridColumn, type GridLine } from "../../src";
import { Table2, Plus, X } from "lucide-react";
import { pages, personalPages } from "./mock";
import { flatten, type ScreenProps } from "./types";

interface NoteRow { id: string; name: string; text: string; edited: string }
const defaultFields = [{ id: "name", name: "Name" }, { id: "text", name: "Page content" }, { id: "edited", name: "Last edited" }];

export function ConvertedDatabaseScreen(props: ScreenProps & { id: string }) {
  const personal = props.query.get("section") === "personal";
  const source = flatten(personal ? personalPages : pages).find((page) => page.id === props.id);
  const [fields, setFields] = useState(defaultFields);
  const [rows, setRows] = useState<NoteRow[]>([{ id: `${props.id}-first-row`, name: `${source?.title ?? "Page"} · original text`, text: "The complete content of the original page is preserved here.", edited: "Just now" }]);
  const [adding, setAdding] = useState(false);
  const columns: GridColumn[] = fields.map((field) => ({ id: field.id, name: field.name, width: field.id === "name" ? 270 : field.id === "text" ? 440 : 180 }));
  const lines: GridLine<NoteRow>[] = [...rows.map((row) => ({ kind: "row" as const, key: row.id, row })), { kind: "add", key: "add", label: "New row" }];
  const selected = props.query.get("row");
  const row = rows.find((item) => item.id === selected);
  return <Stack grow fill>
    <Stack direction="row" align="center" gap="md" padding="md"><span aria-hidden className="typ-heading-1">{source?.icon ?? "📄"}</span><Stack gap="xs"><Text as="h1" variant="heading">{source?.title ?? "Converted page"}</Text><Text variant="muted">Table · converted from a page · 1 row contains the original content</Text></Stack></Stack>
    <ViewTabs label="Converted database views" tabs={[{ id: "table", name: "Table", icon: <Table2 /> }]} active="table" onPick={() => {}} />
    <Alert tone="info" layout="banner" title="Page converted to a table">This page is now a database. Its former content is in the first row; it cannot be turned back into a page.</Alert>
    <DataGrid<NoteRow> label={`Rows of ${source?.title ?? "converted page"}`} columns={columns} lines={lines} total={rows.length} cell={(item, column) => <TextValue>{column === "name" ? item.name : column === "text" ? item.text : column === "edited" ? item.edited : "—"}</TextValue>} nameOf={(item) => item.name} textOf={(item, column) => column === "name" ? item.name : column === "text" ? item.text : column === "edited" ? item.edited : "—"} onOpen={(item) => props.setQuery({ row: item.id })} opened={(item) => item.id === selected} onAdd={() => { setAdding(true); return undefined; }} addColumn={<IconButton label="Add a property" onClick={() => setFields((all) => [...all, { id: `property-${all.length + 1}`, name: "New property" }])}><Plus /></IconButton>} />
    {row ? <aside aria-label="Original page content" className="absolute inset-y-0 right-0 z-10 flex w-full max-w-md flex-col border-l border-outline bg-paper shadow-lg"><Toolbar label="First row"><Text type="body-bold">Original page content</Text><Spacer /><IconButton label="Close row" onClick={() => props.setQuery({ row: null })}><X /></IconButton></Toolbar><Stack grow scroll="y" padding="lg" gap="md"><Text as="h2" variant="subheading">{source?.title ?? "Original page"}</Text><Text variant="caption">This row contains the blocks that belonged to the page before conversion.</Text><Stack divider="bottom" padding="sm" gap="sm"><Text as="h3" type="body-bold">Properties</Text>{fields.map((field) => <Stack key={field.id} direction="row" gap="md"><Text variant="muted" className="w-28 shrink-0">{field.name}</Text><Text>{field.id === "name" ? row.name : field.id === "text" ? "Preserved below" : field.id === "edited" ? row.edited : "Empty"}</Text></Stack>)}</Stack><OriginalContent id={props.id} /></Stack></aside> : null}
    {adding ? <NewConvertedRow close={() => setAdding(false)} add={(name) => { setRows((all) => [...all, { id: `row-${all.length + 1}`, name, text: "", edited: "Just now" }]); setAdding(false); }} /> : null}
  </Stack>;
}

function OriginalContent({ id }: { id: string }) {
  return <Stack gap="md"><Text>{id === "meeting-notes" ? "A lightweight record of our weekly product review. Decisions and owners are captured before the meeting ends." : "A shared foundation for the spring release. This brief connects our product goals, customer evidence and the work already underway."}</Text><Text as="h3" type="body-bold">{id === "meeting-notes" ? "Agenda" : "Outcomes"}</Text><Stack as="ul" gap="xs"><li>{id === "meeting-notes" ? "Progress against this week’s outcomes" : "Agree on activation and retention measures"}</li><li>{id === "meeting-notes" ? "Risks, decisions and dependencies" : "Test the revised onboarding with new workspaces"}</li></Stack></Stack>;
}

function NewConvertedRow({ close, add }: { close: () => void; add: (name: string) => void }) {
  const [name, setName] = useState("");
  return <FormDialog open onOpenChange={(open) => !open && close()} title="New row" submitLabel="Add row" onSubmit={() => add(name || "Untitled")}><Field label="Name"><InputLike value={name} onChange={setName} /></Field></FormDialog>;
}

function InputLike({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <Input aria-label="Name" autoFocus value={value} onChange={(event) => onChange(event.target.value)} />;
}


