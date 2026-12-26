import assert from "node:assert/strict";
import { test } from "node:test";
import { kindOf } from "./kind.ts";

test("what a file is", () => {
  const of = (text: string) => kindOf(Uint8Array.from(text, (c) => c.charCodeAt(0)));
  assert.equal(of("\x89PNG\r\n\x1a\nrest"), "image/png");
  assert.equal(of("\xff\xd8\xff\xe0"), "image/jpeg");
  assert.equal(of("GIF89a.."), "image/gif");
  assert.equal(of("RIFF1234WEBPVP8 "), "image/webp");
  assert.equal(of("%PDF-1.7"), "application/pdf");
  for (const other of ["", "\x89PN", "RIFF1234WAVE", "<svg onload=x>", "<html>"]) assert.equal(of(other), "application/octet-stream", other);
});
