import type { SpaceId } from "@twodb/app-kit/lib";
import type { FolioSection } from "./sections.ts";

/** The section of this space chosen in the URL, else its default section. The path's space always owns the content. */
export function activeSection(sections: FolioSection[], base: string, pathname: string, chosen: string | null): FolioSection | undefined {
  const space = querySpace(pathname, base);
  const own = sections.filter((section) => section.space === space);
  return own.find((section) => section.id === chosen) ?? own.find((section) => section.id === `space-${space}`) ?? own[0];
}
export const sectionQuery = (section: FolioSection) => `?section=${encodeURIComponent(section.id)}`;
export const querySpace = (pathname: string, base: string): SpaceId | undefined => pathname.startsWith(`${base}/`) ? pathname.slice(base.length + 1).split("/")[0] as SpaceId | undefined : undefined;
export function sectionPath(base: string, section: FolioSection, path = ""): string {
  return `${base}/${section.space}${path}${sectionQuery(section)}`;
}

/** A provider adds section to every in-space navigation without changing the path or other query values. */
export function withSection(base: string, path: string, section: string | null): string {
  const hashAt = path.indexOf("#");
  const route = hashAt < 0 ? path : path.slice(0, hashAt);
  const hash = hashAt < 0 ? "" : path.slice(hashAt);
  const queryAt = route.indexOf("?");
  const [pathname, query] = queryAt < 0 ? [route, ""] : [route.slice(0, queryAt), route.slice(queryAt + 1)];
  const search = new URLSearchParams(query);
  if (section) search.set("section", section);
  return `${base}${pathname}${search.size ? `?${search}` : ""}${hash}`;
}

/** Where a standalone `/folio/...` address goes in the hub. */
export function forwardedAddress(pathname: string, search: string, hash: string, workspace: string): string {
  const params = new URLSearchParams(search);
  params.delete("workspace");
  const rest = pathname.slice("/folio".length).replace(/\/$/, "");
  return `/w/${workspace}/folio${rest}${params.size ? `?${params}` : ""}${hash}`;
}

