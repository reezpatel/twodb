/// <reference path="./pdf-worker-url.d.ts" />
import * as React from "react";
import { ChevronLeft, ChevronRight, FileWarning } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Button } from "../../design-elements/atoms/button/button";
import { IconButton } from "../icon-button/icon-button";
import { Text } from "../text/text";

export interface PdfViewerProps {
  /** A signed HTTPS URL or a same-origin document URL. */
  src: string;
  title: string;
  className?: string;
}

/** PDF.js canvas viewer: works in desktop browsers and Android WebView, unlike a PDF iframe. */
export function PdfViewer({ src, title, className }: PdfViewerProps) {
  const [document, setDocument] = React.useState<PDFDocumentProxy | null>(null);
  const [pageNumber, setPageNumber] = React.useState(1);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    setDocument(null);
    setError(null);
    setPageNumber(1);
    let task: import("pdfjs-dist").PDFDocumentLoadingTask | undefined;
    void Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")])
      .then(([pdfjs, worker]) => {
        if (cancelled) return;
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        task = pdfjs.getDocument({ url: src, withCredentials: false });
        return task.promise;
      })
      .then(
        (next) => {
          if (!next || cancelled) {
            void next?.cleanup();
            return;
          }
          setDocument(next);
        },
        () => {
          if (!cancelled) setError("This document could not be loaded. Open the original file to try again.");
        },
      );
    return () => {
      cancelled = true;
      void task?.destroy();
    };
  }, [src]);

  return (
    <div data-slot="pdf-viewer" className={className ?? "flex min-h-0 flex-1 flex-col gap-3"} aria-label={`PDF: ${title}`}>
      {error ? (
        <div role="alert" className="flex flex-col items-center gap-3 rounded-lg bg-stone p-8 text-center">
          <FileWarning className="size-8 text-ink-muted" strokeWidth={1.5} />
          <Text variant="muted">{error}</Text>
          <Button variant="secondary" size="sm" onClick={() => window.open(src, "_blank", "noopener,noreferrer")}>
            Open document
          </Button>
        </div>
      ) : (
        <>
          <div className="flex shrink-0 items-center justify-between gap-2">
            <Text variant="hint" className="min-w-0 truncate">
              {title}
            </Text>
            <div className="flex shrink-0 items-center gap-1">
              <IconButton
                label="Previous PDF page"
                size="sm"
                disabled={!document || pageNumber <= 1}
                onClick={() => setPageNumber((value) => Math.max(1, value - 1))}
              >
                <ChevronLeft />
              </IconButton>
              <Text variant="hint" className="min-w-16 text-center" role="status">
                {document ? `${pageNumber} / ${document.numPages}` : "Loading…"}
              </Text>
              <IconButton
                label="Next PDF page"
                size="sm"
                disabled={!document || pageNumber >= document.numPages}
                onClick={() => setPageNumber((value) => Math.min(document?.numPages ?? value, value + 1))}
              >
                <ChevronRight />
              </IconButton>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto rounded-lg bg-stone p-3">
            {document ? (
              <PdfCanvas key={`${src}-${pageNumber}`} document={document} pageNumber={pageNumber} title={title} />
            ) : (
              <Text variant="muted" className="block p-8 text-center">
                Loading document…
              </Text>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function PdfCanvas({ document, pageNumber, title }: { document: PDFDocumentProxy; pageNumber: number; title: string }) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    let cancelled = false;
    let task: ReturnType<Awaited<ReturnType<PDFDocumentProxy["getPage"]>>["render"]> | undefined;
    void document.getPage(pageNumber).then((page) => {
      const canvas = canvasRef.current;
      if (!canvas || cancelled) return;
      const base = page.getViewport({ scale: 1 });
      const width = Math.max(1, canvas.parentElement?.clientWidth ?? base.width);
      const scale = Math.min(2, Math.max(0.5, (width - 24) / base.width));
      const viewport = page.getViewport({ scale });
      const density = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(viewport.width * density);
      canvas.height = Math.floor(viewport.height * density);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      const context = canvas.getContext("2d");
      if (!context) return setFailed(true);
      task = page.render({ canvas, canvasContext: context, viewport, transform: density === 1 ? undefined : [density, 0, 0, density, 0, 0] });
      void task.promise.catch(() => {
        if (!cancelled) setFailed(true);
      });
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [document, pageNumber]);
  return (
    <>
      {failed ? (
        <Text variant="danger" role="alert" className="p-4 text-center">
          This PDF page could not be rendered.
        </Text>
      ) : null}
      <canvas ref={canvasRef} aria-label={`${title}, page ${pageNumber}`} className="mx-auto block max-w-full bg-paper shadow-sm" />
    </>
  );
}
