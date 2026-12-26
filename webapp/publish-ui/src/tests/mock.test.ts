import assert from "node:assert/strict";
import test from "node:test";
import { createMockHost } from "../api/mock.ts";
import { createPublishClient } from "../api/client.ts";
import { prepareDeployment } from "../deploy/files.ts";
import type { Space, SpaceId } from "@twodb/app-kit/lib";

const spaces: Space[] = [{ id: "space-one" as SpaceId, name: "Product" }, { id: "space-two" as SpaceId, name: "Marketing" }];

test("mock host creates a site and completes a real typed deploy flow", async () => {
  const host = createMockHost("workspace", spaces, { latency: 0 });
  const client = createPublishClient(host);
  const site = await client.sites.create({ space: spaces[0]!.id, name: "Test site", operation_id: "create-one" });
  const ref = { site: site.site.id, space: site.site.space };
  const prepared = await prepareDeployment([{ path: "index.html", file: new Blob(["hello"]) }], "folder", { maxFiles: 10, maxFileBytes: 100, maxTotalBytes: 100 });
  const started = await client.deploy.start({ ...ref, operation_id: "deploy-one", kind: "folder", files: prepared.specs });
  assert.equal(started.missing.length, 1);
  assert.equal(started.files[0]?.sha256, prepared.specs[0]?.sha256);
  for (const item of started.missing) await client.deploy.finish({ ...ref, session: started.session.id, path: item.path, attempt: item.attempt });
  const finalized = await client.deploy.finalize({ ...ref, session: started.session.id, finalize_key: "finalize-one" });
  assert.equal(finalized.release.status, "preparing");
  // Mock preparation has a short virtual settle interval; the production client simply polls releases.get.
  await new Promise((resolve) => setTimeout(resolve, 320));
  const ready = await client.releases.get(ref, finalized.release.id);
  assert.equal(ready.release.status, "ready");
  const live = (await client.channels.list(ref)).find((channel) => channel.kind === "live")!;
  const promoted = await client.channels.promote({ ...ref, channel: live.id, release: ready.release.id, expected_revision: live.revision, operation_id: "promote-one" });
  assert.equal(promoted.release_id, ready.release.id);
  assert.equal((await client.sites.get(ref)).live_release?.id, ready.release.id);
});

test("mock enforces explicit single-site scope and resume specs", async () => {
  const host = createMockHost("workspace", spaces, { latency: 0 });
  const client = createPublishClient(host);
  const list = await client.sites.list();
  const site = list.items[0]!;
  const other = { site: site.site.id, space: spaces.find((space) => space.id !== site.site.space)!.id };
  await assert.rejects(() => client.sites.get(other), /Select this site's space/);
  const started = await client.deploy.start({ site: site.site.id, space: site.site.space, operation_id: "resume-one", kind: "folder", files: [{ path: "/index.html", sha256: "a".repeat(64), size: 1 }] });
  const resumed = await client.deploy.get({ site: site.site.id, space: site.site.space }, started.session.id);
  assert.equal(resumed.files[0]?.sha256, "a".repeat(64));
});
