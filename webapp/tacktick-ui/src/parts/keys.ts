import type { Shortcuts } from "@twodb/app-kit";

export const SHORTCUTS: Shortcuts = [
  ["Everywhere", [["c", "New ticket"], ["/", "Search"], ["g then t", "Today"], ["g then o", "All open"], ["g then m", "Mine"], ["g then c", "Calendar"], ["g then h", "Habits"], ["g then n", "Notices"], ["z", "Undo"], ["?", "This help"]]],
  ["Lists", [["j / k", "Next or earlier ticket"], ["Enter", "Open"], ["e", "Done"], ["x", "Select"], ["Escape", "Close the ticket"]]],
  ["Writing", [["Ctrl+Enter", "Save a comment or description"]]],
];
