/** What a file is, by how it begins. The device does not say it, and the name comes from a stranger. */
export function kindOf(bytes: Uint8Array): string {
  const has = (at: number, text: string) => [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0));
  if (has(0, "\x89PNG\r\n\x1a\n")) return "image/png";
  if (has(0, "\xff\xd8\xff")) return "image/jpeg";
  if (has(0, "GIF87a") || has(0, "GIF89a")) return "image/gif";
  if (has(0, "RIFF") && has(8, "WEBP")) return "image/webp";
  if (has(0, "%PDF-")) return "application/pdf";
  return "application/octet-stream";
}
