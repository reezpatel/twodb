import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type * as http from "node:http";
import { extractCredentials, xmlEscape } from "./http.js";

const req = (headers: Record<string, string>) => ({ headers }) as unknown as http.IncomingMessage;

describe("S3 simplified auth", () => {
  it("reads the x-amz-* headers", () => {
    assert.deepEqual(extractCredentials(req({ "x-amz-access-key-id": "TD1", "x-amz-secret": "s" }), new URLSearchParams()), {
      accessKeyId: "TD1",
      secret: "s",
    });
  });
  it("reads Authorization: AWS id:secret (secrets may contain colons)", () => {
    assert.deepEqual(extractCredentials(req({ authorization: "AWS TD1:a:b" }), new URLSearchParams()), { accessKeyId: "TD1", secret: "a:b" });
  });
  it("reads query params, and returns null without credentials", () => {
    assert.deepEqual(extractCredentials(req({}), new URLSearchParams("accessKeyId=TD1&secret=s")), { accessKeyId: "TD1", secret: "s" });
    assert.equal(extractCredentials(req({}), new URLSearchParams()), null);
    assert.equal(extractCredentials(req({ authorization: "Bearer nope" }), new URLSearchParams()), null);
  });
  it("escapes XML", () => {
    assert.equal(xmlEscape(`<a & "b">`), "&lt;a &amp; &quot;b&quot;&gt;");
  });
});
