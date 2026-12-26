/** In the order in which they are saved. */
export const MARKS = ["bold", "italic", "underline", "strike", "code"] as const;
export type Mark = (typeof MARKS)[number];
