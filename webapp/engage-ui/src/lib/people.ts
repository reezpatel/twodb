import type { AccountRow, IdentityRow, MessageRow, Person } from "../api/engage.ts";

export const isAddress = (a: string) => /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(a);
export const nameOf = (p: Person) => p.name.trim() || p.address || "Somebody";
export const wholeName = (p: Person) => (p.name.trim() ? `${p.name.trim()} <${p.address}>` : p.address);
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Reads `Asha <asha@example.com>, bruno@example.com`. Commas in quotes belong to a name. */
export function readPeople(text: string): Person[] {
  const parts = text.match(/(?:"[^"]*"|<[^>]*>|[^,;\n"<])+/g) ?? [];
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const m = p.match(/^(.*?)\s*<([^<>]*)>$/);
      return m ? { name: m[1]!.replace(/^"|"$/g, "").trim(), address: m[2]!.trim() } : { name: "", address: p };
    });
}
export function withoutDoubles(people: Person[]): Person[] {
  return people.filter((p, i) => people.findIndex((o) => same(o.address, p.address)) === i);
}

/** The addresses of the user. */
export const myAddresses = (accounts: AccountRow[], identities: IdentityRow[]) => [...accounts, ...identities].map((a) => a.address.toLowerCase());

/** Who gets an answer. Answering an own mail goes to the same people again. */
export function answerTo(m: MessageRow, all: boolean, mine: string[]): { recipients: Person[]; cc: Person[] } {
  const others = (people: Person[]) => people.filter((p) => !mine.includes(p.address.toLowerCase()));
  if (m.direction === "out") return { recipients: m.recipients, cc: all ? m.cc : [] };
  const recipients = m.reply_to.length ? m.reply_to : [m.sender];
  if (!all) return { recipients, cc: [] };
  const cc = withoutDoubles(others([...m.recipients, ...m.cc])).filter((p) => !recipients.some((r) => same(r.address, p.address)));
  return { recipients, cc };
}

/** The address of the user that a mail came to, to answer from it. */
export function sentTo(m: MessageRow, identities: IdentityRow[]): IdentityRow | undefined {
  const to = [...m.recipients, ...m.cc].map((p) => p.address.toLowerCase());
  if (m.direction === "out") return identities.find((i) => i.account_id === m.account_id && same(i.address, m.sender.address));
  return identities.find((i) => i.account_id === m.account_id && to.includes(i.address.toLowerCase()));
}

/** Why a sender may not be who it says, or nothing. */
export function doubt(m: MessageRow): string | undefined {
  if (m.direction === "out") return;
  if (m.verified === "fail") return `This mail probably does not come from ${m.sender.address}. Do not open its links or files, and do not answer with anything private.`;
  const inName = m.sender.name.match(/[^\s@<>"']+@[^\s@<>"']+\.[a-z]+/i)?.[0];
  if (inName && !same(inName, m.sender.address)) return `The sender is called “${inName}”, but the address is ${m.sender.address}.`;
}

/** `mailto:asha@example.com?subject=Hi` */
export function readMailto(link: string): { recipients: Person[]; cc: Person[]; bcc: Person[]; subject: string; text: string } {
  const [to = "", query = ""] = link.replace(/^mailto:/i, "").split("?", 2);
  const decode = (s: string) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  const get = (name: string) => query.split("&").filter((p) => p.toLowerCase().startsWith(name + "=")).map((p) => decode(p.slice(name.length + 1)));
  const people = (all: string[]) => withoutDoubles(all.flatMap(readPeople)).filter((p) => isAddress(p.address));
  return { recipients: people([decode(to), ...get("to")]), cc: people(get("cc")), bcc: people(get("bcc")), subject: get("subject")[0] ?? "", text: get("body").join("\n") };
}

/**
 * What may be offered for a text. The answer of the server is for what was typed a moment ago (`asked`); until the next
 * one comes, only those that still fit are left. Otherwise a quick Enter would choose somebody else.
 */
export function suggested(found: Person[], asked: string, text: string, chosen: Person[]): Person[] {
  const now = text.trim().toLowerCase();
  if (!now || !asked) return [];
  const fits = (p: Person) => asked.toLowerCase() === now || `${p.name} ${p.address}`.toLowerCase().includes(now);
  return found.filter((p) => fits(p) && !chosen.some((c) => same(c.address, p.address)));
}
