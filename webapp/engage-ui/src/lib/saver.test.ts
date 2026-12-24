import { HostError } from "@twodb/app-kit/lib";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DraftRow } from "../api/engage.ts";
import { DraftSaver } from "./saver.ts";

const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const draft = (subject = "") => ({ id: "d", subject, edited_at: 0, state: "draft" }) as DraftRow;

/** A server that keeps one draft, and is slow. */
function server() {
  const s = { now: null as DraftRow | null, saves: 0, running: 0, fail: undefined as unknown, slow: 5 };
  const save = async (d: DraftRow, readAt: number | null) => {
    assert.equal(++s.running, 1, "two at the same time");
    await wait(s.slow);
    s.running--;
    if (s.fail) throw s.fail;
    if ((s.now?.edited_at ?? null) !== readAt) throw new HostError("engage.draft_changed", "changed");
    s.saves++;
    return (s.now = { ...d, edited_at: (s.now?.edited_at ?? 0) + 1 });
  };
  return { s, save };
}

test("saves once after the last key", async () => {
  const { s, save } = server();
  const d = new DraftSaver(draft(), null, save, () => {}, 20);
  for (const t of ["a", "ab", "abc"]) {
    d.change({ subject: t });
    await wait(8);
  }
  assert.equal(s.saves, 0);
  await wait(50);
  assert.deepEqual([s.saves, s.now?.subject, d.state], [1, "abc", "saved"]);
});

test("what is typed while it is saving is saved too", async () => {
  const { s, save } = server();
  s.slow = 30;
  const d = new DraftSaver(draft(), null, save, () => {}, 5);
  d.change({ subject: "a" });
  await wait(15);
  assert.equal(d.state, "saving");
  d.change({ subject: "ab" });
  await d.flush();
  assert.deepEqual([s.now?.subject, d.state], ["ab", "saved"]);
});

test("asks before overwriting another device", async () => {
  const { s, save } = server();
  const d = new DraftSaver(draft(), null, save, () => {}, 5);
  d.change({ subject: "mine" });
  await d.flush();
  s.now = { ...draft("theirs"), edited_at: 9 };
  d.change({ subject: "mine 2" });
  await assert.rejects(d.flush());
  assert.equal(d.state, "changed_elsewhere");
  d.change({ subject: "mine 3" });
  await wait(30);
  assert.equal(s.now?.subject, "theirs");
  await d.keepMine(9);
  assert.deepEqual([s.now?.subject, d.state], ["mine 3", "saved"]);
});

test("tries again after a problem, and never after the end", async () => {
  const { s, save } = server();
  const d = new DraftSaver(draft(), null, save, () => {}, 5);
  s.fail = new HostError("offline", "no");
  d.change({ subject: "a" });
  await assert.rejects(d.flush());
  assert.equal(d.state, "failed");
  s.fail = undefined;
  await wait(60);
  assert.deepEqual([s.now?.subject, d.state], ["a", "saved"]);
  d.change({ subject: "b" });
  d.end();
  await wait(30);
  await d.flush();
  assert.equal(s.now?.subject, "a");
});

test("after taking the other version, the old one says nothing more", async () => {
  const { s, save } = server();
  const d = new DraftSaver(draft(), null, save, () => {}, 5);
  d.change({ subject: "mine" });
  await d.flush();
  s.now = { ...s.now!, subject: "theirs", edited_at: 9 };
  d.change({ subject: "mine 2" });
  await assert.rejects(d.flush());
  assert.equal(d.unsaved, true);
  d.end();
  await d.flush();
  assert.equal(d.unsaved, false);
  assert.equal(s.now.subject, "theirs");
});

test("a draft that is thrown away while it is first saved can be deleted", async () => {
  const { s, save } = server();
  s.slow = 30;
  const d = new DraftSaver(draft(), null, save, () => {}, 0);
  d.change({ subject: "a" });
  await wait(10);
  d.end();
  assert.equal(d.exists, false);
  await d.settled();
  assert.equal(d.exists, true);
});

test("asks if it was sent or deleted elsewhere, and does not try for ever", async () => {
  for (const code of ["engage.not_found", "engage.already_sent"]) {
    const { s, save } = server();
    const d = new DraftSaver(draft(), null, save, () => {}, 5);
    d.change({ subject: "a" });
    await d.flush();
    assert.equal(d.unsaved, false);
    s.fail = new HostError(code, "no");
    d.change({ subject: "b" });
    await assert.rejects(d.flush());
    assert.deepEqual([d.state, d.draft.subject, d.unsaved], ["changed_elsewhere", "b", true]);
  }
});
