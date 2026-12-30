import assert from "node:assert/strict";
import test from "node:test";
import { keeperPreviewAttachment, keeperPreviewKind } from "./media-preview-select.ts";

const file = (id: string, kind: string) => ({ id, kind, name: `${id}.file` });

test("pin preview picks the first video, otherwise the first image", () => {
  const files = [file("document", "application/pdf"), file("first-image", "image/png"), file("second-image", "image/jpeg"), file("first-video", "video/mp4"), file("second-video", "video/webm")];
  assert.equal(keeperPreviewAttachment(files)?.id, "first-video");
  assert.equal(keeperPreviewAttachment(files.filter((item) => !item.kind.startsWith("video/")))?.id, "first-image");
  assert.equal(keeperPreviewAttachment([file("text", "text/plain"), file("pdf", "application/pdf")]), undefined);
  assert.equal(keeperPreviewAttachment([]), undefined);
  assert.equal(keeperPreviewKind(files[1]!), "image");
  assert.equal(keeperPreviewKind(files[3]!), "video");
  assert.equal(keeperPreviewKind(files[0]!), undefined);
});
