import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Effect } from "effect";
import { normalizePath, previewTypeFor, guessMime, joinPath } from "./driver.js";

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromiseExit(effect);

describe("path safety", () => {
  it("normalizes slashes but keeps unicode/spaces", async () => {
    assert.equal(await Effect.runPromise(normalizePath("a//b/")), "a/b");
    assert.equal(await Effect.runPromise(normalizePath("docs/2026/report final.pdf")), "docs/2026/report final.pdf");
    assert.equal(await Effect.runPromise(normalizePath("")), "");
  });

  it("rejects traversal and backslashes", async () => {
    for (const bad of ["../etc/passwd", "a/../../b", "a\\b", "/absolute/..", "a/./b"]) {
      const exit = await run(normalizePath(bad).pipe(Effect.mapError((e) => e.code)));
      assert.equal(exit._tag, "Failure", `${bad} must fail`);
    }
    assert.equal(joinPath("prefix", "a/b"), "prefix/a/b");
    assert.equal(joinPath("", "a"), "a");
  });
});

describe("preview + mime", () => {
  it("classifies by mime first, then extension", () => {
    assert.equal(previewTypeFor("image/png", "x"), "image");
    assert.equal(previewTypeFor(null, "README.md"), "text");
    assert.equal(previewTypeFor(null, "archive.tar.gz"), "archive");
    assert.equal(previewTypeFor(null, "binary.unknownext"), "other");
    assert.equal(guessMime("photo.JPG"), "image/jpeg");
    assert.equal(guessMime("noext"), "application/octet-stream");
  });
});
