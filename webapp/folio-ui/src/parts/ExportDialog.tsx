import { messageOf, useToasts } from "@twodb/app-kit";
import { Alert, Banner, Button, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, Disclosure, Field, FormDialog, IconButton, Select, Stack, Text } from "@twodb/blocks";
import { Download, FileDown, Loader, X } from "lucide-react";
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import type { PageInfo } from "../api/folio.ts";
import { useDatabase } from "../db/relations.tsx";
import { Exports, isOver, type Exported } from "../lib/exports.ts";
import { nameOf } from "../lib/tree.ts";
import { byPlace } from "../lib/views.ts";
import { count } from "../lib/words.ts";
import { useFolio } from "./context.tsx";

export interface ToExport {
  page: PageInfo;
  /** Another name than its title, such as "All pages". */
  name?: string;
  /** The database that this page is. */
  database?: string;
  /** The view that is open. */
  view?: string;
}
const Context = createContext<(what: ToExport) => void>(() => {});
/** Opens the dialog that asks what to export. */
export const useExport = () => useContext(Context);

/** Dialogs for exports, and a line at the top while one is not saved yet and its dialog is closed. */
export function ExportDialogs({ children }: { children: (bar: ReactNode) => ReactNode }) {
  const { host } = useFolio();
  const [exports] = useState(() => new Exports(host));
  const all = useSyncExternalStore(exports.subscribe, exports.get);
  const [asking, setAsking] = useState<ToExport>();
  const [open, setOpen] = useState<string>();
  const shown = all.find((e) => e.id === open);
  const waiting = all.filter((e) => e !== shown).at(-1);
  return (
    <Context value={setAsking}>
      {children(
        waiting ? (
          <Banner icon={isOver(waiting) ? <FileDown /> : <Loader />} label={`Open the export of ${waiting.name}`} onOpen={() => setOpen(waiting.id)} actions={isOver(waiting) ? <IconButton label={`Forget the export of ${waiting.name}`} onClick={() => exports.forget(waiting.id)}><X /></IconButton> : undefined}>
            {typeof waiting.state === "object" && "Ready" in waiting.state ? `The export of “${waiting.name}” is ready.` : isOver(waiting) ? `“${waiting.name}” was not exported.` : `“${waiting.name}” is being exported.`}
          </Banner>
        ) : null,
      )}
      {asking ? <AskExport what={asking} onStart={(id) => (setAsking(undefined), setOpen(id))} exports={exports} onClose={() => setAsking(undefined)} /> : null}
      {shown ? <ShowExport of={shown} exports={exports} onClose={() => setOpen(undefined)} /> : null}
    </Context>
  );
}
function AskExport({ what, exports, onStart, onClose }: { what: ToExport; exports: Exports; onStart: (id: string) => void; onClose: () => void }) {
  const { pages } = useFolio();
  const { page } = what;
  const isDatabase = page.kind !== "page";
  const db = useDatabase(isDatabase ? (what.database ?? page.id) : undefined);
  const [how, setHow] = useState(what.view ?? "own");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const name = what.name ?? nameOf(page);
  const run = async () => {
    setBusy(true);
    // What is on the screen has to be in it.
    const saved = await pages.save();
    setBusy(false);
    if (!saved) return setError("Something is not saved yet. Save that first, so that it is in the file.");
    const view = how === "own" || how === "below" ? undefined : how;
    onStart(exports.start({ page: page.id, below: how === "below", view, name }));
  };
  const views = db.data?.views.toSorted(byPlace) ?? [];
  const about = how === "below" ? "A ZIP with everything below it: pages as Markdown, databases as CSV, and all files." : isDatabase ? "A CSV, which every program for tables can open." : "A Markdown file with the text and the properties of the page. Pictures and files are only in the ZIP.";
  return (
    <FormDialog open onOpenChange={onClose} title={`Export “${name}”`} submitLabel="Export" busy={busy} error={error} onSubmit={() => void run()}>
      <Field label="What" hint={about}>
        <Select
          value={how} onValueChange={setHow}
          options={[{ value: "own", label: isDatabase ? "All rows with all properties" : "Only this page" }, ...views.map((v) => ({ value: v.id as string, label: `As the view “${v.name}” shows it` })), { value: "below", label: "Everything below it too" }]}
        />
      </Field>
    </FormDialog>
  );
}
function ShowExport({ of, exports, onClose }: { of: Exported; exports: Exports; onClose: () => void }) {
  const { toast } = useToasts();
  const [busy, setBusy] = useState(false);
  const { state, name, id } = of;
  const over = isOver(of);
  const ready = typeof state === "object" && "Ready" in state ? state.Ready : undefined;
  const failed = typeof state === "object" && "Failed" in state ? state.Failed.message : undefined;
  const pages = typeof state === "object" && "Working" in state ? state.Working.pages : 0;
  // One that is over and was seen is not shown again.
  const close = () => (over && exports.forget(id), onClose());
  const save = async () => {
    setBusy(true);
    try {
      await exports.save(id);
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    }
    setBusy(false);
  };
  useEffect(() => () => setBusy(false), []);
  return (
    <Dialog open onOpenChange={close}>
      <DialogContent scroll="body">
        <DialogHeader><DialogTitle>{ready ? `“${name}” is ready` : failed ? `“${name}” was not exported` : `Exporting “${name}”`}</DialogTitle></DialogHeader>
        <Stack gap="md" role="status">
          {failed ? <Alert tone="danger">{failed}</Alert> : ready ? <Text>You can download it for one day.</Text> : (
            <>
              <Text>{pages ? `${count(pages, "page")} so far…` : "This has just begun…"}</Text>
              <Text variant="hint">You can close this and go on working. A line at the top says when it is ready.</Text>
            </>
          )}
          {ready?.left_out.length ? (
            <Stack gap="sm">
              <Alert tone="warning">{count(ready.left_out.length, "file")} did not fit into it and {ready.left_out.length === 1 ? "is" : "are"} missing. Everything else is there.</Alert>
              <Disclosure label="Which files"><Stack as="ul" gap="xs">{ready.left_out.map((f, i) => <li key={i}><Text variant="muted" wrap="anywhere">{f}</Text></li>)}</Stack></Disclosure>
            </Stack>
          ) : null}
        </Stack>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>Close</Button>
          {ready ? <Button disabled={busy} onClick={() => void save()}><Download /> Download</Button> : null}
          {failed ? <Button onClick={() => (exports.forget(id), exports.start(of), onClose())}>Try again</Button> : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
