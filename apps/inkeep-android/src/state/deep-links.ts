/** Capture/open-pin deep link used by native notifications and share actions. */
export function pinIdFromDeepLink(value: string): string | null {
  if (!value.startsWith("inkeep://open-pin")) return null;
  const suffix = value.slice("inkeep://open-pin".length).split("#")[0]?.replace(/^\//, "");
  if (!suffix) return null;
  try {
    const id = decodeURIComponent(suffix.split("?")[0] || new URL(value).searchParams.get("id") || "").trim();
    return id || null;
  } catch {
    return null;
  }
}
