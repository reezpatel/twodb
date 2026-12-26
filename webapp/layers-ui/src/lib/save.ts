/** A name that every system takes. */
export const fileName = (title: string, end: string) => `${title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 80) || "Diagram"}.${end}`;

export function save(file: Blob, name: string) {
  const at = URL.createObjectURL(file);
  const a = Object.assign(document.createElement("a"), { href: at, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(at), 60_000);
}
