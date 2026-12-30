import assert from "node:assert/strict";
import test from "node:test";
const { formatStorageSize, storageFileKind, storageKindForFile, storageShare, storageStatus } = await import("./storage.ts");

test("storage uses binary units and handles empty or rounded boundaries", () => {
  assert.equal(formatStorageSize(0), "0 B");
  assert.equal(formatStorageSize(Number.NaN), "0 B");
  assert.equal(formatStorageSize(1024), "1 KiB");
  assert.equal(formatStorageSize(1.5 * 1024 ** 2), "1.5 MiB");
  assert.equal(formatStorageSize(1024 ** 3 - 1), "1 GiB");
});

test("storage recognizes extensions, MIME types, folders, and fallback kinds", () => {
  assert.equal(storageFileKind("Photos/"), "folder");
  assert.equal(storageFileKind("deck.PPTX"), "presentation");
  assert.equal(storageFileKind("video", "video/mp4"), "video");
  assert.equal(storageFileKind("unknown.bin"), "other");
  assert.equal(storageKindForFile("pdf", ["document", "other"]), "document");
  assert.equal(storageKindForFile("video", ["document", "other"]), "other");
});

test("storage reports usage thresholds and guards an invalid limit", () => {
  assert.equal(storageShare(50, 100), 50);
  assert.equal(storageShare(50, 0), 0);
  assert.equal(storageStatus(0, 100), "ok");
  assert.equal(storageStatus(80, 100), "warning");
  assert.equal(storageStatus(95, 100), "critical");
  assert.equal(storageStatus(101, 100), "over");
});
