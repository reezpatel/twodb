/** Where the server wants an id, and nothing is chosen yet. A draft may have it; publishing says what is missing. */
export const NO_ID = "0".repeat(26) as never;
export const chosen = (id: string | null | undefined): string | null => (id && id !== NO_ID ? id : null);
