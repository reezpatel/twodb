import assert from "node:assert/strict";
import test from "node:test";
import { createPublishClient } from "../api/client.ts";
import type { Host } from "../types.ts";
import type { ServerMethods } from "../api/server.ts";

const site = "01SITE0000000000000000000000" as never;
const space = "01SPACE000000000000000000000" as never;
const release = "01RELEASE0000000000000000000" as never;
const ref = { site, space };

function hostWith(calls: { method: string; params: unknown; space?: unknown }[], answer: (method: string, params: Record<string, unknown>) => unknown): Host {
  return { call: async (method, params, spaces) => { calls.push({ method, params, space: spaces }); return answer(method, params as Record<string, unknown>); } } as Host;
}
const emptyDetails = { site: { id: site, space, name: "Docs", slug: "docs", default_url: "https://docs.sites.example.test", status: "active", suspended: false, draft_config: {}, live_release: null, live_number: null, release_count: 0, storage_bytes: 0, next_release_number: 1, deleting_error: null, route_revision: 0, config_revision: 0, created_by: "owner", created_at: 1, updated_at: 1 }, channels: [], domains: [], recent_releases: [], uploads: [] };
const emptyUsage: ServerMethods["publish.usage.get"]["result"] = { site, storage_bytes: 12, unique_object_bytes: 12, original_bytes: 10, gzip_bytes: 1, brotli_bytes: 1, reserved_bytes: 0, release_count: 1, month_response_bytes: 100, month_request_count: 3, request_count: 3, response_bytes: 100, deploy_upload_bytes: 0, approximate: false, points: [], channels: [{ name: "live", requests: 3, response_bytes: 100 }] };

test("production delete sends immutable release preconditions and never refetches the deleted site", async () => {
  const calls: { method: string; params: unknown; space?: unknown }[] = [];
  const client = createPublishClient(hostWith(calls, () => null));
  await client.sites.delete({ ...ref, name: "Docs", expected_revision: 4 });
  await client.releases.delete({ ...ref, release, expected_created_at: 123, expected_manifest_hash: "a".repeat(64) });
  assert.deepEqual(calls, [
    { method: "publish.sites.delete", params: { site, name: "Docs", expected_revision: 4 }, space },
    { method: "publish.releases.delete", params: { site, release, expected_created_at: 123, expected_manifest_hash: "a".repeat(64) }, space },
  ]);
});

test("production usage keeps server counters and channel aggregates", async () => {
  const calls: { method: string; params: unknown; space?: unknown }[] = [];
  const client = createPublishClient(hostWith(calls, () => emptyUsage));
  const usage = await client.usage.get(ref);
  const analytics = await client.usage.analytics(ref, 0, 86_400_000);
  assert.equal(usage.release_count, 1);
  assert.equal(usage.gzip_bytes, 1);
  assert.equal(usage.month_egress_bytes, 100);
  assert.equal(usage.month_requests, 3);
  assert.equal(analytics.channels[0]?.name, "live");
  assert.equal(analytics.channels[0]?.requests, 3);
  assert.equal(calls[0]?.space, space);
});

test("release cursor follows numbered releases and the first manifest page uses release details", async () => {
  const calls: { method: string; params: unknown; space?: unknown }[] = [];
  const row = (number: number) => ({ id: release, site, number, status: "ready", source: "folder", source_release: null, message: "", config: {}, config_hash: "c", manifest_hash: "m", file_count: 201, original_bytes: 1, gzip_bytes: 0, brotli_bytes: 0, created_by: "owner", created_at: number, ready_at: number, failed_at: null, error: null, prepare_attempts: 0, channels: [], protected: false, promotion_applied: false, promotion_error: null, prepared_files: 201, created_by_name: "Owner", api_key_name: null });
  const files = (start: number, count: number) => Array.from({ length: count }, (_, i) => ({ path: `/asset-${start + i}.txt`, sha256: "a".repeat(64), size: 1, content_type: "text/plain", gzip_size: null, brotli_size: null }));
  const client = createPublishClient(hostWith(calls, (method, _params) => {
    if (method === "publish.releases.list") return Array.from({ length: 200 }, (_, i) => row(500 - i));
    if (method === "publish.releases.get") return { release: row(500), files: files(0, 200) };
    if (method === "publish.releases.files") return files(200, 1);
    if (method === "publish.channels.list") return [];
    return [];
  }));
  const page = await client.releases.list(ref);
  assert.equal(page.items.length, 100);
  assert.equal(page.next, "400");
  assert.equal((calls.find((c) => c.method === "publish.releases.list")?.params as { after: string | null }).after, null);
  const first = await client.releases.get(ref, release);
  assert.equal(first.files.items.length, 200);
  assert.equal(first.files.next, "/asset-199.txt");
  assert.equal(first.prepare_progress, 1);
  assert.equal(calls.filter((c) => c.method === "publish.releases.files").length, 0);
  const second = await client.releases.get(ref, release, first.files.next);
  assert.equal(second.files.items.length, 1);
  assert.equal(second.files.next, null);
  assert.equal((calls.find((c) => c.method === "publish.releases.files")?.params as { after: string | null }).after, "/asset-199.txt");
});

test("overview scopes each site and reads real per-site monthly usage", async () => {
  const calls: { method: string; params: unknown; space?: unknown }[] = [];
  const client = createPublishClient(hostWith(calls, (method) => {
    if (method === "publish.overview") return { sites: [emptyDetails.site], base_domain: "sites.example.test", can_manage_domains: true, limits: {}, storage_bytes: 0, requests_30d: 0, response_bytes_30d: 0 };
    if (method === "publish.sites.get") return emptyDetails;
    if (method === "publish.usage.get") return emptyUsage;
    return null;
  }));
  const result = await client.sites.list();
  assert.equal(result.items[0]?.month_egress_bytes, 100);
  assert.ok(calls.every((c) => c.method === "publish.overview" || c.space === space));
});
