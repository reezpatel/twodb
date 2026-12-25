import type { Shortcuts } from "@twodb/app-kit";

/** All shortcuts, for the help. */
export const shortcuts = (sms: boolean): Shortcuts => [
  ["Everywhere", [["c", "Write a mail"], ["/", "Search"], ["g then i", "Inbox"], ["g then c", "Calendar"], ["g then p", "Contacts"], ...(sms ? [["g then m", "SMS"] as [string, string]] : []), ["z", "Undo"], ["?", "This help"]]],
  ["Mail", [["j / k", "Next or earlier conversation"], ["Enter", "Open"], ["x", "Select"], ["e", "Archive"], ["#", "Trash"], ["!", "Spam"], ["s", "Star"], ["Shift+U", "Mark as unread"], ["r", "Answer"], ["a", "Answer all"], ["f", "Forward"], ["Escape", "Back to the list"]]],
  ["Writing", [["Ctrl+Enter", "Send"], ["Escape", "Close; it is saved"]]],
  ["Calendar", [["d, w, m, l", "Day, week, month, list"], ["t", "Today"], ["n / p", "Later or earlier"]]],
];
