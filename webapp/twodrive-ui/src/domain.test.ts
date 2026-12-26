import test from "node:test";
import assert from "node:assert/strict";
import { cleanName, daysLeft, formatBytes, previewKind, publicExpiry, publicLinkState, relativeParts, totalProgress } from "./domain.ts";
import type { PublicLinkInfo } from "./api/twodrive.ts";

test("names are NFC-normalized and host-unsafe names are refused", () => {
  assert.equal(cleanName("  Cafe\u0301.txt  "), "Café.txt");
  for (const value of ["", ".", "..", "a/b", "a\\b", "a\0b", "a\nb"]) assert.throws(() => cleanName(value));
  assert.throws(() => cleanName("é".repeat(128)));
  assert.equal(cleanName("é".repeat(127) + "a").length, 128);
});

test("relative paths preserve every safe folder step", () => {
  assert.deepEqual(relativeParts("folder/nested/file.txt"), ["folder", "nested", "file.txt"]);
  assert.deepEqual(relativeParts("folder\\nested\\file.txt"), ["folder", "nested", "file.txt"]);
  assert.throws(() => relativeParts("folder/../file.txt"));
  assert.throws(() => relativeParts(Array.from({ length: 34 }, (_, n) => `f${n}`).join("/")));
});

test("retention and public link states use explicit time", () => {
  const now = Date.UTC(2026, 0, 31);
  assert.equal(daysLeft(now - 29 * 86_400_000, now), 1);
  assert.equal(daysLeft(now - 30 * 86_400_000, now), 0);
  const link: PublicLinkInfo = { id: "l", node_id: "n", created_at: now, created_by: "u", creator_name: "User", expires_at: now + 1, revoked_at: null };
  assert.equal(publicLinkState(link, now), "active");
  assert.equal(publicLinkState(link, now + 2), "expired");
  assert.equal(publicLinkState({ ...link, revoked_at: now }, now), "revoked");
  assert.equal(publicExpiry(90, now), now + 90 * 86_400_000);
  assert.equal(publicExpiry(null, now), null);
  assert.throws(() => publicExpiry(91, now));
});

test("only safe known previews are inline", () => {
  const node = (mime: string, name = "file") => ({ kind: "file" as const, mime, name });
  assert.equal(previewKind(node("image/png")), "image");
  assert.equal(previewKind(node("image/svg+xml", "vector.svg")), "download");
  assert.equal(previewKind(node("application/pdf")), "pdf");
  assert.equal(previewKind(node("text/plain", "notes.txt")), "text");
  assert.equal(previewKind(node("audio/mpeg")), "audio");
  assert.equal(previewKind(node("video/mp4")), "video");
  assert.equal(previewKind(node("application/octet-stream", "notes.txt")), "text");
  assert.equal(previewKind(node("text/html", "active.html")), "download");
  assert.equal(previewKind(node("application/xml", "active.xml")), "download");
});

test("formatting and unknown totals do not invent quota percentages", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(1024), "1.00 KB");
  assert.equal(formatBytes(-1), "Unknown");
  assert.equal(totalProgress(0, 0), undefined);
  assert.equal(totalProgress(5, 10), 0.5);
  assert.equal(totalProgress(20, 10), 1);
});
