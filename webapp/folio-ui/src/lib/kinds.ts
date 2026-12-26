const KINDS: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", pdf: "application/pdf", txt: "text/plain", md: "text/markdown", csv: "text/csv" };
/** What a file is, by its name. A block has nothing else. */
export const kindOf = (name: string) => KINDS[name.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";
/** Only these are shown in the text; others are files. */
export const isShown = (kind: string) => /^image\/(png|jpe?g|gif|webp)$/i.test(kind);
