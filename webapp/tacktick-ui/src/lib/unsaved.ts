/** What was begun and is only on this page: a comment, a description. Kept while the page is open, never outside of memory. */
const texts = new Map<string, string>();
const open = new Set<string>();

export const begun = {
  get: (key: string) => texts.get(key) ?? "",
  has: (key: string) => texts.has(key),
  set: (key: string, text: string) => void (text.trim() ? texts.set(key, text) : texts.delete(key)),
};
/** Something else that is not saved yet, such as a file that is being sent. */
export const setUnsaved = (key: string, on: boolean) => void (on ? open.add(key) : open.delete(key));
export const hasUnsaved = () => texts.size > 0 || open.size > 0;
