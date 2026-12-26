import assert from "node:assert/strict";
import test from "node:test";
import { zipSync, strToU8 } from "fflate";
import { canonicalManifest, commonArchiveRoot, hashChunk, manifestsMatch, normalizeDeployPath, prepareDeployment, zipEntries } from "../deploy/files.ts";

test("canonical paths preserve case, NFC-normalize and reject traversal", () => {
  assert.equal(normalizeDeployPath("assets/App.js"), "/assets/App.js");
  assert.equal(normalizeDeployPath("cafe\u0301/index.html"), "/caf\u00e9/index.html");
  for (const path of ["../secret", "/absolute", "a\\b", "a//b", "./a", "C:/secret", "a/\u0000b"]) assert.throws(() => normalizeDeployPath(path));
});

test("real SHA-256 hashes and canonical manifests are deterministic", async () => {
  const input = [{ path: "index.html", file: new Blob(["hello"]), content_type: "text/html" }];
  const prepared = await prepareDeployment(input, "folder", { maxFiles: 10, maxFileBytes: 100, maxTotalBytes: 100 });
  assert.equal(prepared.files[0]?.sha256, "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
  assert.equal(prepared.files[0]?.size, 5);
  assert.equal(prepared.manifest_hash.length, 64);
  assert.equal(prepared.manifest_hash, (await prepareDeployment(input, "folder", { maxFiles: 10, maxFileBytes: 100, maxTotalBytes: 100 })).manifest_hash);
  assert.equal((await hashChunk(prepared.specs)).length, 64);
  assert.ok(manifestsMatch(prepared.specs, [...prepared.specs].reverse()));
  assert.equal(canonicalManifest(prepared.specs), canonicalManifest([...prepared.specs].reverse()));
});

test("duplicate normalized paths and declared limits fail before RPC", async () => {
  await assert.rejects(() => prepareDeployment([{ path: "a", file: new Blob(["a"]) }, { path: "./a", file: new Blob(["b"]) }], "folder", { maxFiles: 10, maxFileBytes: 10, maxTotalBytes: 10 }));
  await assert.rejects(() => prepareDeployment([{ path: "a", file: new Blob(["too large"]) }], "folder", { maxFiles: 10, maxFileBytes: 2, maxTotalBytes: 100 }));
  assert.equal(manifestsMatch([{ path: "/a", sha256: "a", size: 1 }], [{ path: "/a", sha256: "b", size: 1 }]), false);
});

test("ZIP uses the same safe file pipeline and strips only a shared wrapper", () => {
  const bytes = zipSync({ "build/index.html": strToU8("<h1>Hello</h1>"), "build/assets/app.js": strToU8("export {}") });
  const files = zipEntries(bytes);
  assert.deepEqual(files.map((file) => file.path).sort(), ["/assets/app.js", "/index.html"]);
  assert.equal(commonArchiveRoot(["one/a", "two/b"]), undefined);
  assert.equal(commonArchiveRoot(["index.html"]), undefined);
});

test("unsafe ZIP names are rejected", () => {
  const bytes = zipSync({ "../secret.txt": strToU8("no") });
  assert.throws(() => zipEntries(bytes), /Unsafe file path/);
});
