import assert from "node:assert/strict";
import { test } from "node:test";
import { kindOfMedia, modelCaps, sniffAttachment } from "./attachments.js";

const bytes = (...n: number[]) => Buffer.from(n);
const withTail = (head: Buffer, len = 64) => Buffer.concat([head, Buffer.alloc(len, 0x41)]);

test("recognises pdf and images by magic bytes, ignoring the filename", () => {
  assert.equal(sniffAttachment(Buffer.from("%PDF-1.7\n..."), "x.txt")?.kind, "pdf");
  assert.equal(sniffAttachment(withTail(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)), "a.bin")?.mediaType, "image/png");
  assert.equal(sniffAttachment(withTail(bytes(0xff, 0xd8, 0xff, 0xe0)), "a.bin")?.mediaType, "image/jpeg");
  assert.equal(sniffAttachment(Buffer.from("GIF89a....."), "a")?.mediaType, "image/gif");
  assert.equal(sniffAttachment(Buffer.concat([Buffer.from("RIFF"), bytes(1, 2, 3, 4), Buffer.from("WEBPVP8 ")]), "a")?.mediaType, "image/webp");
});

test("office formats need the right container for their extension", () => {
  const zip = withTail(bytes(0x50, 0x4b, 0x03, 0x04));
  assert.deepEqual(sniffAttachment(zip, "report.DOCX"), { kind: "office", mediaType: "application/octet-stream", ext: "docx" });
  assert.equal(sniffAttachment(zip, "archive.zip"), null, "a plain zip is a binary, not a document");
  const ole = withTail(bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1));
  assert.equal(sniffAttachment(ole, "old.xls")?.kind, "office");
  assert.equal(sniffAttachment(ole, "thing.exe"), null);
  assert.equal(sniffAttachment(Buffer.from("{\\rtf1\\ansi hello}"), "a.rtf")?.ext, "rtf");
});

test("audio and video are told apart, including mp4 brands", () => {
  const ftyp = (brand: string) => Buffer.concat([bytes(0, 0, 0, 0x18), Buffer.from("ftyp" + brand), Buffer.alloc(32)]);
  assert.equal(sniffAttachment(ftyp("isom"), "a")?.kind, "video");
  assert.equal(sniffAttachment(ftyp("M4A "), "a")?.kind, "audio");
  assert.equal(sniffAttachment(ftyp("qt  "), "a")?.mediaType, "video/quicktime");
  assert.equal(sniffAttachment(Buffer.concat([Buffer.from("RIFF"), bytes(1, 2, 3, 4), Buffer.from("WAVEfmt ")]), "a")?.ext, "wav");
  assert.equal(sniffAttachment(withTail(Buffer.from("ID3")), "a")?.mediaType, "audio/mpeg");
  assert.equal(sniffAttachment(withTail(bytes(0x1a, 0x45, 0xdf, 0xa3)), "clip.webm")?.mediaType, "video/webm");
});

test("utf-8 text is accepted with a type from its extension; binaries are rejected", () => {
  assert.deepEqual(sniffAttachment(Buffer.from("# hi\nünï"), "notes.md"), { kind: "text", mediaType: "text/markdown", ext: "md" });
  assert.equal(sniffAttachment(Buffer.from("a,b\n1,2"), "d.csv")?.mediaType, "text/csv");
  assert.equal(sniffAttachment(Buffer.from("fn main() {}"), "main.rs")?.mediaType, "text/plain");
  assert.equal(sniffAttachment(withTail(bytes(0x7f, 0x45, 0x4c, 0x46, 0, 0)), "a.out"), null, "ELF has NULs");
  assert.equal(sniffAttachment(bytes(0xc3, 0x28, 0xa0, 0xa1, 0x41), "latin.txt"), null, "invalid UTF-8");
  assert.equal(sniffAttachment(Buffer.alloc(0), "empty.txt"), null);
});

test("modelCaps: images default to supported when unknown, audio/video need an explicit entry", () => {
  assert.deepEqual(modelCaps(undefined), { vision: true, audio: false, video: false });
  assert.deepEqual(modelCaps({ inputModalities: ["text"] }), { vision: false, audio: false, video: false });
  assert.deepEqual(modelCaps({ inputModalities: ["text", "image", "audio", "video", "pdf"] }), { vision: true, audio: true, video: true });
});

test("kindOfMedia", () => {
  assert.equal(kindOfMedia("application/pdf"), "pdf");
  assert.equal(kindOfMedia("image/png"), "image");
  assert.equal(kindOfMedia("audio/mpeg"), "audio");
  assert.equal(kindOfMedia("video/mp4"), "video");
  assert.equal(kindOfMedia("text/markdown"), "text");
  assert.equal(kindOfMedia("application/json"), "text");
});

