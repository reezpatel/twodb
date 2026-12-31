import type { DriveInfo, NodeDetail } from "./api/twodrive.ts";

export interface ShellLocation {
  driveId?: string;
  folderId?: string;
}

export const ROUTE_LABELS: Record<string, string> = {
  "/shared": "Shared with me",
  "/recent": "Recent",
  "/starred": "Starred",
  "/search": "Search",
  "/trash": "Trash",
  "/usage": "Storage use",
  "/mounts": "Mount administration",
  "/operations": "Activity",
};

export function routeLocation(pathname: string, personalDriveId: string): ShellLocation {
  const drive = pathname.match(/^\/d\/([^/]+)/)?.[1];
  const folder = pathname.match(/^\/f\/([^/]+)/)?.[1];
  return { driveId: drive ?? (pathname === "/" ? personalDriveId : undefined), folderId: folder };
}

export function routeLabel(pathname: string): string | undefined {
  if (pathname.startsWith("/archive/")) return "Archive";
  return ROUTE_LABELS[pathname];
}

/** Only names supplied by the drive/node APIs are shown; unknown ids never become fake names. */
export function breadcrumbPath(pathname: string, detail: NodeDetail | undefined, drive: DriveInfo | undefined) {
  if (pathname.startsWith("/f/")) {
    if (!detail) return [];
    const driveName = drive?.name ?? detail.node.drive_name;
    return [
      ...(driveName ? [{ label: driveName, href: `/d/${detail.node.drive_id}` }] : []),
      ...detail.path.map((folder) => ({ label: folder.name, href: `/f/${folder.id}` })),
      { label: detail.node.name },
    ];
  }
  const driveId = pathname.match(/^\/d\/([^/]+)/)?.[1];
  if (driveId) return drive ? [{ label: drive.name }] : [];
  const label = routeLabel(pathname);
  return label ? [{ label }] : [];
}
