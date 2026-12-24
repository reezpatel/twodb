/**
 * The HTML of a draft has three parts: what the user writes, the signature, and the mail it answers. Only the
 * first one is in the editor, so the other two keep their look, and the signature changes with the sender.
 */
export interface Parts {
  text: string;
  signature: string;
  quote: string;
}
const SIGNATURE = "engage_signature";
const QUOTE = "engage_quote";

export function split(html: string): Parts {
  const d = new DOMParser().parseFromString(html, "text/html");
  const take = (name: string) => {
    const e = [...d.body.children].find((c) => c.classList.contains(name));
    e?.remove();
    return e?.innerHTML ?? "";
  };
  const [quote, signature] = [take(QUOTE), take(SIGNATURE)];
  return { text: d.body.innerHTML, signature, quote };
}
export function join({ text, signature, quote }: Parts): string {
  return text + (signature ? `<div class="${SIGNATURE}">${signature}</div>` : "") + (quote ? `<div class="${QUOTE}">${quote}</div>` : "");
}

export function escape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
export const textToHtml = (text: string) => (text ? text.split("\n").map((l) => `<p>${escape(l)}</p>`).join("") : "");
export const isEmpty = (html: string) => !html.replace(/<(?!img)[^>]*>|&nbsp;|\s/g, "");

/** The mail that is answered or forwarded, with a line about it. Pictures get their address back. */
export function quote(head: string, body: { html: string | null; text: string } | undefined, forward: boolean): string {
  let inner = body?.html ?? "";
  if (inner) {
    const d = new DOMParser().parseFromString(inner, "text/html");
    for (const i of d.querySelectorAll("img[data-src]")) {
      i.setAttribute("src", i.getAttribute("data-src")!);
      i.removeAttribute("data-src");
    }
    inner = d.body.innerHTML;
  } else inner = textToHtml(body?.text ?? "");
  return `<div>${head}</div>` + (forward ? inner : `<blockquote type="cite">${inner}</blockquote>`);
}
/** The pictures inside a mail that a quote still shows. */
export const contentIds = (html: string) => [...html.matchAll(/\bsrc="cid:([^"]+)"/gi)].map((m) => m[1]!);
