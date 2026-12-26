import assert from "node:assert/strict";
import test from "node:test";
import { HostError } from "@twodb/app-kit/lib";
import { checkedTags, checkedTitle, checkedUrl, displayTitle } from "../domain.ts";

test("URL checks preserve the user representation and reject unsafe schemes/credentials", () => {
  assert.equal(checkedUrl("  HTTPS://Example.COM/a%20b?q=1#part  "), "HTTPS://Example.COM/a%20b?q=1#part");
  assert.equal(checkedUrl("http://localhost:4000/keeper"), "http://localhost:4000/keeper");
  for (const url of ["javascript:alert(1)", "data:text/html,hello", "file:///etc/passwd", "https://user:secret@example.com", "example.com/path", "https://"]) {
    assert.throws(() => checkedUrl(url), (error: unknown) => error instanceof HostError && error.code === "keeper.url_unsupported", url);
  }
});

test("user title and fetched title remain distinct, with note fallback for notes", () => {
  const row = { title: "", resolved_title: "Server title", url: "https://example.com/path", note: "First line\nSecond", kind: "note" as const };
  assert.equal(displayTitle(row), "Server title");
  assert.equal(displayTitle({ ...row, title: " Mine " }), "Mine");
  assert.equal(displayTitle({ ...row, resolved_title: "" }), "First line");
  assert.equal(checkedTitle("  My title  "), "My title");
});

test("tags are trimmed, deduplicated case-insensitively and bounded", () => {
  assert.deepEqual(checkedTags([" Research ", "research", "Design", "design "]), ["Research", "Design"]);
  assert.throws(() => checkedTags(Array.from({ length: 51 }, (_, i) => `tag-${i}`)), /at most 50/);
});

test("invalid control characters are rejected without destroying ordinary newlines in notes", async () => {
  const { checkedNote } = await import("../domain.ts");
  assert.equal(checkedNote("First\nSecond\tThird"), "First\nSecond\tThird");
  assert.throws(() => checkedNote("bad\0text"), /control character/);
});
