import assert from "node:assert/strict";
import test from "node:test";
import type { DriveInfo, NodeDetail } from "./api/twodrive.ts";
import { breadcrumbPath, routeLabel, routeLocation } from "./routing.ts";

const drive = { id: "shared-drive", name: "Atlas launch", kind: "shared" } as DriveInfo;
const detail = {
  node: { id: "atlas", name: "Atlas", drive_id: "shared-drive", drive_name: "Atlas launch" },
  path: [{ id: "projects", name: "Projects" }],
} as NodeDetail;

test("drive routes retain shared drives and mounts instead of falling back to My Files", () => {
  assert.deepEqual(routeLocation("/d/shared-drive", "personal"), { driveId: "shared-drive", folderId: undefined });
  assert.deepEqual(routeLocation("/d/server-mount", "personal"), { driveId: "server-mount", folderId: undefined });
  assert.deepEqual(routeLocation("/", "personal"), { driveId: "personal", folderId: undefined });
  assert.deepEqual(routeLocation("/f/atlas", "personal"), { driveId: undefined, folderId: "atlas" });
  assert.deepEqual(routeLocation("/operations", "personal"), { driveId: undefined, folderId: undefined });
});

test("breadcrumbs use only live drive and ancestor names", () => {
  assert.deepEqual(breadcrumbPath("/f/atlas", detail, drive), [
    { label: "Atlas launch", href: "/d/shared-drive" },
    { label: "Projects", href: "/f/projects" },
    { label: "Atlas" },
  ]);
  assert.deepEqual(breadcrumbPath("/d/shared-drive", undefined, drive), [{ label: "Atlas launch" }]);
  assert.deepEqual(breadcrumbPath("/d/missing", undefined, undefined), []);
  assert.deepEqual(breadcrumbPath("/f/missing", undefined, undefined), []);
});

test("activity, archive and collection routes have real navigation labels", () => {
  assert.equal(routeLabel("/operations"), "Activity");
  assert.equal(routeLabel("/archive/zip-1"), "Archive");
  assert.equal(routeLabel("/shared"), "Shared with me");
  assert.equal(routeLabel("/search"), "Search");
  assert.deepEqual(breadcrumbPath("/operations", undefined, undefined), [{ label: "Activity" }]);
});
