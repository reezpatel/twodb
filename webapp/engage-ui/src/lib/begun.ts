/** Texts that were begun, by conversation. Only in memory. */
export const begun = new Map<string, string>();
/** Whether one was begun and not sent. */
export const hasText = () => [...begun.values()].some((t) => t.trim());
