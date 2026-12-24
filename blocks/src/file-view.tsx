import * as React from "react";
import { Alert } from "./alert";
import { Text } from "./text";

/** A picture that is in memory already, as large as fits. */
export function PictureView({ file, name }: { file: Blob; name: string }) {
  const [url, setUrl] = React.useState<string>();
  React.useEffect(() => {
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return (
    <div data-slot="picture-view" className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-elevation-2 p-4">
      {url ? <img src={url} alt={name} className="max-h-full max-w-full object-contain" /> : null}
    </div>
  );
}

const MOST = 50;

/** The pages of a PDF, drawn as pictures. Nothing in the file can run. */
export function PdfView({ file, name }: { file: Blob; name: string }) {
  const box = React.useRef<HTMLDivElement>(null);
  const [state, setState] = React.useState<"loading" | "failed" | { pages: number }>("loading");
  React.useEffect(() => {
    let gone = false;
    let end = () => {};
    void (async () => {
      const pdf = await import("pdfjs-dist");
      pdf.GlobalWorkerOptions.workerPort ??= new Worker(new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url), { type: "module" });
      const work = pdf.getDocument({ data: new Uint8Array(await file.arrayBuffer()), enableXfa: false });
      end = () => void work.destroy();
      const d = await work.promise;
      for (let n = 1; n <= Math.min(d.numPages, MOST) && !gone; n++) {
        const page = await d.getPage(n);
        const width = Math.min(box.current?.clientWidth ?? 600, 900) - 32;
        const sharp = Math.min(devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: (width / page.getViewport({ scale: 1 }).width) * sharp });
        const canvas = document.createElement("canvas");
        [canvas.width, canvas.height] = [viewport.width, viewport.height];
        canvas.className = "mx-auto block max-w-full bg-white shadow";
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", `${name}, page ${n}`);
        await page.render({ canvas, viewport }).promise;
        if (gone) return;
        box.current?.append(canvas);
        setState({ pages: d.numPages });
      }
    })().catch(() => gone || setState("failed"));
    return () => {
      gone = true;
      box.current?.replaceChildren();
      end();
    };
  }, [file, name]);
  return (
    <div data-slot="pdf-view" className="min-h-0 flex-1 overflow-y-auto bg-elevation-2 p-4">
      {state === "loading" ? <Text variant="muted">Loading…</Text> : null}
      {state === "failed" ? <Alert tone="danger">This file cannot be shown. Save it to open it in another program.</Alert> : null}
      <div ref={box} className="flex flex-col gap-4" />
      {typeof state === "object" && state.pages > MOST ? <Text variant="muted" align="center">Only the first {MOST} of {state.pages} pages are shown.</Text> : null}
    </div>
  );
}
