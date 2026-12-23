/** Include the complete plugin-relative URL when Console updates a mounted plugin. */
export function pluginRoutePath(pathname: string, basePath: string, search = "", hash = ""): string {
  const path = pathname === basePath ? "/" : pathname.startsWith(`${basePath}/`) ? pathname.slice(basePath.length) : pathname;
  return `${path || "/"}${search}${hash}`;
}
