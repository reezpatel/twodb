import * as React from "react";
import { createPortal } from "react-dom";

export interface PrintPage {
  title: string;
  /** Address of a picture, such as `blob:..`. */
  picture: string;
  /** Below the picture. */
  text?: React.ReactNode;
}
/**
 * Opens the print view of the browser, which can also save a PDF, with one page for each picture and nothing else of the
 * screen. It is there only while printing: remove it in `onDone`. Needs `@twodb/blocks/scene.css`.
 */
export function PrintPages({ pages, onDone }: { pages: PrintPage[]; onDone: () => void }) {
  const root = React.useRef<HTMLDivElement>(null);
  const done = React.useRef(onDone);
  done.current = onDone;
  React.useEffect(() => {
    let gone = false;
    const end = () => done.current();
    window.addEventListener("afterprint", end);
    // A picture that is not there yet would be an empty page.
    void Promise.all([...root.current!.querySelectorAll("img")].map((i) => i.decode().catch(() => {}))).then(() => gone || window.print());
    return () => {
      gone = true;
      window.removeEventListener("afterprint", end);
    };
  }, []);
  return createPortal(
    <div ref={root} data-slot="print-pages" aria-hidden className="hidden bg-white font-sans text-black print:block">
      {pages.map((p, i) => (
        <section key={i} className="break-after-page last:break-after-auto">
          <h2 className="mb-3 text-lg font-semibold">{p.title}</h2>
          <img src={p.picture} alt="" className="mx-auto max-h-[80vh] max-w-full object-contain" />
          {p.text ? <div className="mt-4">{p.text}</div> : null}
        </section>
      ))}
    </div>,
    document.body,
  );
}
