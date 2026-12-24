import { useEffect, useRef } from "react";

/** All shortcuts, for the help. */
export const SHORTCUTS: [string, [string, string][]][] = [
  ["Everywhere", [["c", "Write a mail"], ["/", "Search"], ["g then i", "Inbox"], ["g then c", "Calendar"], ["g then p", "Contacts"], ["g then m", "SMS"], ["z", "Undo"], ["?", "This help"]]],
  ["Mail", [["j / k", "Next or earlier conversation"], ["Enter", "Open"], ["x", "Select"], ["e", "Archive"], ["#", "Trash"], ["!", "Spam"], ["s", "Star"], ["Shift+U", "Mark as unread"], ["r", "Answer"], ["a", "Answer all"], ["f", "Forward"], ["Escape", "Back to the list"]]],
  ["Writing", [["Ctrl+Enter", "Send"], ["Escape", "Close; it is saved"]]],
  ["Calendar", [["d, w, m, l", "Day, week, month, list"], ["t", "Today"], ["n / p", "Later or earlier"]]],
];

/** Not while typing, and not behind a dialog or menu. */
function busy(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (t?.closest?.("input:not([type=checkbox]), textarea, select, [contenteditable=true], [role=menu], [role=listbox], [role=combobox]")) return true;
  return !!document.querySelector("[role=dialog][data-state=open], [role=menu][data-state=open]");
}
let first: { key: string; at: number } | undefined;

/** Listens to keys such as `e`, `Enter` or `g i`. The function says false if it did not want the key. */
export function useKeys(keys: Record<string, () => void | false>, on = true) {
  const now = useRef(keys);
  now.current = keys;
  useEffect(() => {
    if (!on) return;
    const down = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || busy(e)) return;
      // A focused button does its own thing for these.
      if (e.key === "Enter" && (e.target as HTMLElement | null)?.closest?.("button, a, [role=checkbox]")) return;
      const after = first && Date.now() - first.at < 1500 ? `${first.key} ` : "";
      const run = now.current[after + e.key] ?? (after ? undefined : now.current[e.key]);
      if (!run || run() === false) return;
      e.preventDefault();
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [on]);
}
/** Remembers the first of two keys. Used once, by the shell; it runs after all the others. */
export function useFirstKey() {
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || busy(e)) return;
      first = e.key === "g" && !first ? { key: "g", at: Date.now() } : undefined;
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, []);
}
