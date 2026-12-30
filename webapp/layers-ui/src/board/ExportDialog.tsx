import { messageOf } from "@twodb/app-kit";
import { Field, FormDialog, Markdown, PrintPages, Select, type PrintPage } from "@twodb/blocks";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { BoardInfo } from "../api/layers.ts";
import type { Host } from "../host.ts";
import { fileName, save } from "../lib/save.ts";
import type { Drawn } from "./Drawings.tsx";

type Kind = "svg" | "png" | "json" | "markdown";
/** Where files come from: members and guests ask differently. Without a key: of the whole board. */
export type Files = (kind: Kind, key?: string) => Promise<Blob>;

export function memberFiles(host: Host, board: BoardInfo["id"], /** As the member sees it; the board's own if left out. */ theme?: string): Files {
  const formats = { svg: "Svg", json: "Json", markdown: "Markdown" } as const;
  return async (kind, key) => {
    if (kind === "png") {
      const p = await host.call("layers.picture", { board, key: key ?? null, pixels: 4096, theme: theme ?? null });
      return new Blob([Uint8Array.from(atob(p.data), (c) => c.charCodeAt(0))], { type: p.kind });
    }
    const f = await host.call("layers.export", { board, key: key ?? null, format: formats[kind], theme: theme ?? null });
    return new Blob([f.text], { type: f.kind });
  };
}

const KINDS = [
  { value: "png", label: "PNG, a picture" },
  { value: "svg", label: "SVG, sharp at any size" },
  { value: "pdf", label: "PDF, a page for each diagram" },
  { value: "markdown", label: "Markdown, only the texts" },
  { value: "json", label: "JSON, the data" },
];
const ENDS = { png: "png", svg: "svg", markdown: "md", json: "json" };

export function ExportDialog({ name, diagrams, first, files, onClose }: { name: string; diagrams: Drawn[]; /** Chosen at the beginning. */ first?: string; files: Files; onClose: () => void }) {
  const [what, setWhat] = useState(first ?? "");
  const [kind, setKind] = useState("png");
  const [pages, setPages] = useState<PrintPage[]>();
  useEffect(() => () => pages?.forEach((p) => URL.revokeObjectURL(p.picture)), [pages]);
  const one = diagrams.find((d) => d.key === what);
  const run = useMutation({
    // The network may be gone; then it says so instead of waiting.
    networkMode: "always",
    mutationFn: async () => {
      if (kind !== "pdf") {
        const k = kind as Kind;
        save(await files(k, one?.key), fileName(one ? one.title || one.key : name, ENDS[k]));
        return onClose();
      }
      const all: PrintPage[] = [];
      for (const d of one ? [one] : diagrams) all.push({ title: d.title || d.key, picture: URL.createObjectURL(await files("svg", d.key)), text: d.text.trim() ? <Markdown level={3}>{d.text}</Markdown> : undefined });
      setPages(all);
    },
  });
  return (
    <>
      <FormDialog open onOpenChange={onClose} title="Export" submitLabel={kind === "pdf" ? "Print or save" : "Download"} busy={run.isPending || !!pages} error={run.error && messageOf(run.error)} onSubmit={() => run.mutate()}>
        <Field label="What">
          <Select aria-label="What" searchable value={what} onValueChange={setWhat} options={[{ value: "", label: "The whole board" }, ...diagrams.map((d) => ({ value: d.key, label: d.title || d.key }))]} />
        </Field>
        <Field label="As" hint={kind === "pdf" ? "The print view of the browser opens. Choose \u201cSave as PDF\u201d there." : undefined}>
          <Select aria-label="As" value={kind} onValueChange={setKind} options={KINDS} />
        </Field>
      </FormDialog>
      {pages ? <PrintPages pages={pages} onDone={onClose} /> : null}
    </>
  );
}
