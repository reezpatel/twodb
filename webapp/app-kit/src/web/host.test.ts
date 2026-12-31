import assert from "node:assert/strict";
import test from "node:test";
import { fileCredentials } from "./files.ts";

test("only same-origin fixed file routes receive browser credentials", () => {
  const origin = "https://app.twodb.io";
  for (const link of ["/api/b/twodrive/file/abc?ticket=secret", `${origin}/api/b/twodrive/file/abc?ticket=secret`]) {
    assert.equal(fileCredentials(link, origin), "include");
  }
  for (const link of [
    "https://s3.example.com/twodrive/file?signature=secret",
    "https://app.twodb.io.evil.example/api/b/twodrive/file/abc",
    "https://evil.example/api/b/twodrive/file/abc",
    "/api/rpc",
    "/twodrive/public/abc",
    "/assets/api/b/twodrive/file/abc",
    "not a valid URL%%%",
  ]) {
    assert.equal(fileCredentials(link, origin), "omit");
  }
});
