import * as React from "react";

/*
 * How HTML of strangers is shown:
 *
 * 1. The server has cleaned it. Here it is cleaned a second time while it is not part of any page yet:
 *    `DOMParser` runs no scripts and loads nothing.
 * 2. It is shown in a frame with `sandbox`, without `allow-scripts`: nothing in it can ever run, not even
 *    `onclick`. `allow-same-origin` is there because of that: only then the page around it may look into
 *    the frame, to learn its height and to fill in pictures. Together with `allow-scripts` it would be
 *    dangerous, so never add that.
 * 3. A policy in the frame allows styles and `data:` pictures only. If something slips through both
 *    cleanings, it still cannot load anything. The policy of the page around it counts as well.
 *
 * The height is measured from outside with the frame made flat, so that `100vh` in a mail cannot make it
 * grow again and again.
 */
const POLICY = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
const SANDBOX = "allow-same-origin allow-popups allow-popups-to-escape-sandbox";
/** Beyond that it scrolls inside. */
const HIGHEST = 30_000;

const STYLE = `
html{color-scheme:light;background:#fff;overflow-y:hidden;overflow-x:auto}
body{margin:0!important;padding:12px;font:14px/1.5 system-ui,sans-serif;color:#18181b;background:#fff;overflow-wrap:anywhere;position:static!important;height:auto!important;min-height:0!important}
img{max-width:100%;height:auto}
img[data-src]{display:inline-block;min-width:16px;min-height:16px;background:#f4f4f5;outline:1px dashed #d4d4d8}
a{color:#3b55b5}
pre{white-space:pre-wrap}
blockquote{margin:0 0 0 4px;padding-left:12px;border-left:2px solid #d4d4d8}
details.fold>summary{display:inline-block;list-style:none;cursor:pointer;margin:8px 0;padding:0 8px;border-radius:8px;background:#e4e4e7;color:#52525b;font:12px/18px system-ui,sans-serif}
details.fold>summary::-webkit-details-marker{display:none}
details.fold>summary:focus-visible{outline:2px solid #4f63ad}`;

const DANGEROUS = "script,style[src],iframe,frame,frameset,object,embed,applet,form,input,button,textarea,select,meta,base,link,noscript,template,portal,audio,video,source,track,svg script,svg use,svg foreignObject,svg animate,svg set";
/** Where the text of an earlier mail begins, as the usual programs mark it. */
const QUOTES = "blockquote[type=cite],div.gmail_quote,div.gmail_quote_container,div.yahoo_quoted,div.engage_quote,#appendonsend,#divRplyFwdMsg,div.moz-cite-prefix,body>blockquote:last-child";
const NEEDS_ADDRESS = ["href", "src", "srcset", "data-src", "background", "poster", "action", "formaction", "xlink:href", "ping", "lowsrc", "dynsrc", "longdesc", "cite", "data", "codebase"];

/** Makes the page for the frame. Exported for tests. */
export function safePage(html: string, fold: boolean): string {
  const d = new DOMParser().parseFromString(html, "text/html");
  for (const e of d.querySelectorAll(DANGEROUS)) e.remove();
  // Text that is written out and read again can become something else; comments are how that is usually done.
  const comments = d.createTreeWalker(d, NodeFilter.SHOW_COMMENT);
  const found: Node[] = [];
  while (comments.nextNode()) found.push(comments.currentNode);
  for (const c of found) c.parentNode?.removeChild(c);
  for (const e of d.querySelectorAll("*")) {
    for (const a of [...e.attributes]) {
      const name = a.name.toLowerCase();
      const wanted = (name === "href" && e.localName === "a") || name === "data-src" || (name === "src" && e.localName === "img");
      if (name.startsWith("on") || name === "srcdoc" || name === "autofocus" || name === "is" || name === "slot" || (NEEDS_ADDRESS.includes(name) && !wanted)) e.removeAttribute(a.name);
    }
    if (e.localName === "img") {
      const src = e.getAttribute("src");
      // Only what is there already as data may be shown at once.
      if (src && !/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(src)) {
        e.removeAttribute("src");
        if (!e.hasAttribute("data-src") && /^(https?:|cid:)/i.test(src)) e.setAttribute("data-src", src);
      }
    }
    if (e.localName === "a") {
      const href = (e.getAttribute("href") ?? "").trim();
      e.removeAttribute("download");
      if (/^(https?:|mailto:|tel:)/i.test(href)) {
        e.setAttribute("target", "_blank");
        e.setAttribute("rel", "noopener noreferrer");
        // Where it really leads, whatever its text says.
        e.setAttribute("title", href);
      } else e.removeAttribute("href");
    }
  }
  if (fold) foldQuote(d);
  const page = document.implementation.createHTMLDocument("");
  const policy = page.createElement("meta");
  policy.setAttribute("http-equiv", "Content-Security-Policy");
  policy.setAttribute("content", POLICY);
  const style = page.createElement("style");
  style.textContent = STYLE;
  page.head.prepend(policy, style);
  // Styles of the mail; they can only be seen inside the frame.
  for (const s of d.head.querySelectorAll("style")) page.head.append(page.importNode(s, true));
  for (const a of ["style", "bgcolor", "dir", "class"]) if (d.body.hasAttribute(a)) page.body.setAttribute(a, d.body.getAttribute(a)!);
  page.body.append(...[...d.body.childNodes].map((n) => page.importNode(n, true)));
  return "<!doctype html>" + page.documentElement.outerHTML;
}

/** Hides the text of earlier mails behind a button that needs no script. */
function foldQuote(d: Document) {
  const quote = d.body.querySelector(QUOTES);
  if (!quote) return;
  // If there is nothing before it, the quote is what the mail is about.
  const before = d.createRange();
  before.setStart(d.body, 0);
  before.setEndBefore(quote);
  if (!before.toString().trim()) return;
  const [box, button] = [d.createElement("details"), d.createElement("summary")];
  box.className = "fold";
  button.textContent = "•••";
  button.setAttribute("aria-label", "Show earlier text");
  button.title = "Show earlier text";
  // With what follows it, unless somebody wrote below the quote.
  const rest: Node[] = [];
  for (let n = quote.nextSibling; n; n = n.nextSibling) rest.push(n);
  const answered = quote.matches("blockquote") && rest.some((n) => n.textContent?.trim());
  quote.before(box);
  box.append(button, quote, ...(answered ? [] : rest));
}

export interface HtmlFrameProps {
  /** Read by screen readers. */
  title: string;
  html: string;
  /** Fold the text of earlier mails. */
  fold?: boolean;
  /**
   * Gives a picture as a `data:` address, or nothing if it may not be shown. It is asked for all addresses
   * in `data-src`, and again when this function changes.
   */
  picture?: (address: string) => Promise<string | undefined>;
  /** For `mailto:` links. Otherwise the browser decides. */
  onMailto?: (link: string) => void;
}

/** Shows HTML of strangers. Nothing in it can run, and it loads nothing by itself. */
export function HtmlFrame({ title, html, fold = false, picture, onMailto }: HtmlFrameProps) {
  const frame = React.useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = React.useState(0);
  const page = React.useMemo(() => safePage(html, fold), [html, fold]);

  const measure = React.useCallback(() => {
    const f = frame.current;
    const root = f?.contentDocument?.documentElement;
    if (!f || !root || !f.parentElement) return;
    f.style.height = "0";
    const wide = root.scrollWidth > root.clientWidth + 1 ? 14 : 0;
    const height = Math.min(HIGHEST, Math.max(24, root.scrollHeight + wide));
    f.style.height = "100%";
    // Its box keeps its height meanwhile, so nothing jumps.
    if (f.parentElement.style.height !== `${height}px`) f.parentElement.style.height = `${height}px`;
    root.style.overflowY = height === HIGHEST ? "auto" : "hidden";
  }, []);

  // Text that wraps differently, a quote that is opened, a picture that arrived.
  React.useEffect(() => {
    const [f, body] = [frame.current, frame.current?.contentDocument?.body];
    if (!loaded || !f || !body) return;
    measure();
    let next = 0;
    let width = f.clientWidth;
    const later = () => {
      cancelAnimationFrame(next);
      next = requestAnimationFrame(measure);
    };
    const inside = new ResizeObserver(later);
    inside.observe(body);
    const outside = new ResizeObserver(() => {
      if (f.clientWidth !== width) later();
      width = f.clientWidth;
    });
    outside.observe(f);
    return () => {
      cancelAnimationFrame(next);
      inside.disconnect();
      outside.disconnect();
    };
  }, [loaded, measure]);

  React.useEffect(() => {
    const d = frame.current?.contentDocument;
    if (!loaded || !d || !picture) return;
    let gone = false;
    for (const img of d.querySelectorAll<HTMLImageElement>("img[data-src]")) {
      void picture(img.dataset.src!).then(
        (data) => {
          if (gone || !data || !/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(data)) return;
          img.setAttribute("src", data);
          img.removeAttribute("data-src");
          setTimeout(measure, 50);
        },
        () => {},
      );
    }
    return () => void (gone = true);
  }, [loaded, picture, measure]);

  const mailto = React.useRef(onMailto);
  mailto.current = onMailto;
  React.useEffect(() => {
    const d = frame.current?.contentDocument;
    if (!loaded || !d) return;
    const click = (e: Event) => {
      const link = (e.target as Element | null)?.closest?.("a")?.getAttribute("href");
      if (!link || !/^mailto:/i.test(link) || !mailto.current) return;
      e.preventDefault();
      mailto.current(link);
    };
    d.addEventListener("click", click);
    return () => d.removeEventListener("click", click);
  }, [loaded]);

  return (
    <div data-slot="html-frame" className="overflow-hidden rounded-sm" style={{ height: 48 }}>
      <iframe ref={frame} title={title} sandbox={SANDBOX} srcDoc={page} onLoad={() => setLoaded((n) => n + 1)} referrerPolicy="no-referrer" className="block w-full border-0 bg-white" style={{ height: "100%" }} />
    </div>
  );
}
