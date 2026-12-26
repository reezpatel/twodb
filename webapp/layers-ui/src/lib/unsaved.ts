/** Comments that were begun and not sent, by where they are written. */
const begun = new Map<string, string>();

export const draftOf = (where: string) => begun.get(where) ?? "";
export function keepDraft(where: string, text: string) {
  if (text.trim()) begun.set(where, text);
  else begun.delete(where);
}
export const hasUnsaved = () => begun.size > 0;
