import assert from "node:assert/strict";
import { test } from "node:test";
import { anthropicMessages, responsesUserContent } from "./wires.js";

const parts = [
  { type: "file", file: { filename: "a.pdf", file_data: "data:application/pdf;base64,QUJD" } },
  { type: "image_url", image_url: { url: "data:image/png;base64,REVG" } },
  { type: "document_text", document_text: { name: "notes.md", text: "# hi" } },
  { type: "input_audio", input_audio: { data: "AAAA", format: "wav" } },
  { type: "video_url", video_url: { url: "data:video/mp4;base64,AAAA" } },
  { type: "text", text: "look" },
] as never;

test("anthropic: pdf → document, image → image, text file → text document, audio/video → visible note", () => {
  const { messages } = anthropicMessages([{ role: "user", content: parts }]);
  const c = (messages[0] as { content: Array<Record<string, any>> }).content;
  assert.deepEqual(c[0], { type: "document", source: { type: "base64", media_type: "application/pdf", data: "QUJD" }, title: "a.pdf" });
  assert.deepEqual(c[1], { type: "image", source: { type: "base64", media_type: "image/png", data: "REVG" } });
  assert.deepEqual(c[2], { type: "document", source: { type: "text", media_type: "text/plain", data: "# hi" }, title: "notes.md" });
  assert.match(c[3]!.text, /audio omitted/);
  assert.match(c[4]!.text, /video omitted/);
  assert.deepEqual(c[5], { type: "text", text: "look" });
});

test("anthropic: string content and tool flow are unchanged", () => {
  const { messages } = anthropicMessages([{ role: "user", content: "hi" }]);
  assert.deepEqual(messages, [{ role: "user", content: "hi" }]);
});

test("responses wire: file → input_file, image → input_image, text file inlined, audio/video noted", () => {
  const out = responsesUserContent(parts) as Array<Record<string, any>>;
  assert.equal(out[0]!.type, "input_file");
  assert.equal(out[1]!.type, "input_image");
  assert.match(out[2]!.text, /<file name="notes.md">\n# hi\n<\/file>/);
  assert.match(out[3]!.text, /audio omitted/);
  assert.match(out[4]!.text, /video omitted/);
  assert.equal(out[5]!.type, "input_text");
});
