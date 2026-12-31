/** Only this server's fixed file routes receive the member or public-link cookie. */
export function fileCredentials(link: string, origin: string): RequestCredentials {
  try {
    const url = new URL(link, origin);
    return url.origin === origin && url.pathname.startsWith("/api/b/") ? "include" : "omit";
  } catch {
    return "omit";
  }
}
