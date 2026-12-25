import type { Shortcuts } from "@twodb/app-kit";

export const SHORTCUTS: Shortcuts = [
  ["Everywhere", [["Ctrl K", "Search messages"], ["Alt ↑ ↓", "The chat above or below"], ["Esc", "Close what is beside the chat"]]],
  ["While writing", [["Enter", "Send"], ["Shift Enter", "Begin a line"], ["↑", "Change the last message, if nothing is written"], ["@", "Mention somebody"], ["Esc", "Without the quote, or stop changing"]]],
  ["In the messages", [["↑ ↓", "From message to message"], ["Enter", "Everything one can do with it"]]],
];
