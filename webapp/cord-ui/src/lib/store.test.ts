import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { HostError } from "@twodb/app-kit/lib";
import type { MessageInfo } from "../api/cord.ts";
import { again } from "./again.ts";
import { BEN, CLEO, Fake, ME } from "./fake.ts";
import { keyOf, sentState, shownMessages, Store, type NewFile, type Place } from "./store.ts";

const CHAT = "01MAJCHAT00000000000000001";
const OTHER = "01MAJCHAT00000000000000002";
const here: Place = { chat: CHAT, thread: null };
const until = async (what: string, is: () => boolean) => {
  for (const end = Date.now() + 3000; !is(); ) {
    if (Date.now() > end) throw new Error(what + " did not happen");
    await new Promise((ok) => setTimeout(ok, 2));
  }
};
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
async function begin(t: TestContext, prepare: (f: Fake) => void = () => {}, more: { silence?: number } = {}) {
  const f = new Fake();
  f.chat(CHAT);
  prepare(f);
  const errors: unknown[] = [];
  const news: string[] = [];
  const s = new Store({ host: f.host, me: ME, retry: 10, onError: (e) => errors.push(e), onNews: (a) => news.push(...a), ...more });
  t.after(() => s.end());
  s.start();
  await until("the start", () => !!s.state.overview);
  const texts = (p = here) => shownMessages(s.state, p).map((m) => m.message.text);
  return { f, s, errors, news, texts, part: (p = here) => s.state.parts.get(keyOf(p))! };
}

test("a question while it is being answered is answered once more, and not oftener", async () => {
  let n = 0;
  const seen: number[] = [];
  let value = 0;
  const ask = again(async () => {
    n++;
    const now = value;
    await wait(5);
    seen.push(now);
  });
  const first = ask();
  value = 1;
  await Promise.all([ask(), ask(), ask()]);
  await first;
  assert.deepEqual([n, seen], [2, [0, 1]]);
  value = 2;
  await ask();
  assert.deepEqual(seen, [0, 1, 2]);
});

test("a long chat is loaded in both directions, without holes and without all of it in memory", async (t) => {
  const { f, s, part } = await begin(t, (f) => (f.many(CHAT, 1000), (f.chats.get(CHAT)!.mine!.read = 1000)));
  assert.deepEqual(await s.open(here), { key: "end" });
  assert.deepEqual([part().messages.length, part().before, part().after], [50, true, false]);
  const whole = () => part().messages.every((m, i, all) => !i || m.message.number === all[i - 1]!.message.number! + 1);
  for (let i = 0; i < 9; i++) await s.older(CHAT);
  assert.equal(part().messages[0]!.message.text, "m501");
  assert.equal(part().messages.length, 300);
  assert.ok(part().after && whole());
  // Something new at the end does not come into the middle.
  f.write(CHAT, BEN, "new");
  await wait(200);
  assert.ok(whole());
  assert.equal(part().messages.at(-1)!.message.text, "m800");
  while (part().after) await s.newer(CHAT);
  assert.equal(part().messages.at(-1)!.message.text, "new");
  assert.ok(whole() && part().before);
  while (part().before) await s.older(CHAT);
  assert.equal(part().messages[0]!.message.text, "m1");
  s.trim(CHAT);
  assert.ok(part().after, "the end is not there, so nothing is thrown away");
});

test("it opens at the first new message, also if that is far up", async (t) => {
  const { s, part } = await begin(t, (f) => (f.many(CHAT, 500), (f.chats.get(CHAT)!.mine!.read = 200)));
  assert.equal(s.unreadOf(CHAT), 300);
  assert.deepEqual(await s.open(here), { key: "new", after: 200 });
  const numbers = part().messages.map((m) => m.message.number);
  assert.deepEqual([numbers[0], numbers.at(-1), numbers.length], [181, 250, 70]);
  assert.ok(part().before && part().after);
  // Going somewhere else and back to a message.
  const m = part().messages[3]!.message.id;
  assert.deepEqual(await s.open(here, m), { key: m });
});
test("jumping to a message, and to one that does not exist", async (t) => {
  const { f, s, part } = await begin(t, (f) => (f.many(CHAT, 500), (f.chats.get(CHAT)!.mine!.read = 500)));
  await s.open(here);
  const m = f.messages[99]!.message.id;
  await s.open(here, m);
  assert.ok(part().messages.some((x) => x.message.id === m) && part().after);
  await assert.rejects(s.open(here, "01MAJN0WHERE00000000000000"), { code: "cord.not_found" });
});

test("a message is shown at once, and is there once when it was sent", async (t) => {
  const { f, s, texts } = await begin(t);
  await s.open(here);
  f.delay = 15;
  const seen: string[][] = [];
  s.send(here, { text: "one" });
  s.send(here, { text: "two" });
  s.subscribe(() => seen.push(texts()));
  assert.deepEqual(texts(), ["one", "two"]);
  assert.equal(shownMessages(s.state, here)[0]!.message.number, null);
  await until("sending", () => !s.state.waiting.length);
  await wait(250);
  assert.deepEqual(texts(), ["one", "two"]);
  assert.ok(seen.every((x) => JSON.stringify(x) === '["one","two"]'), "never twice and never away: " + JSON.stringify(seen.find((x) => x.length !== 2)));
  assert.deepEqual(f.messages.map((m) => m.message.text), ["one", "two"]);
});
test("without a network it waits, in order, and a lost answer does not send it twice", async (t) => {
  const { f, s, texts } = await begin(t);
  await s.open(here);
  f.cut();
  s.send(here, { text: "one" });
  s.send(here, { text: "two" });
  await wait(40);
  assert.ok(!s.state.online && s.hasUnsaved());
  assert.deepEqual(texts(), ["one", "two"]);
  let lost = 0;
  f.lose = (m) => m === "cord.message.send" && lost++ < 1;
  f.offline = false;
  await until("sending", () => !s.state.waiting.length);
  assert.ok(lost > 1);
  await until("the connection", () => s.state.online);
  assert.deepEqual(f.messages.map((m) => m.message.text), ["one", "two"]);
  assert.deepEqual(texts(), ["one", "two"]);
  assert.ok(!s.hasUnsaved());
});
test("a refused message stays, says why, and does not hold up the others", async (t) => {
  const { f, s, texts } = await begin(t);
  await s.open(here);
  f.fail = (m, p) => (m === "cord.message.send" && p.message.text === "bad" ? new HostError("cord.only_admins_write", "Only the admins write in this group.") : undefined);
  const bad = s.send(here, { text: "bad" });
  s.send(here, { text: "good" });
  await until("the good one", () => f.messages.length === 1);
  await until("the error", () => !!s.state.waiting[0]?.error);
  assert.deepEqual([s.state.waiting.length, s.state.waiting[0]!.error], [1, "Only the admins write in this group."]);
  f.fail = undefined;
  s.sendAgain(bad);
  await until("the other one", () => f.messages.length === 2);
  s.send(here, { text: "never" });
  assert.deepEqual(texts().toSorted(), ["bad", "good", "never"]);
  s.throwAway(s.state.waiting.at(-1)!.message.id);
  assert.deepEqual(texts().toSorted(), ["bad", "good"]);
});

test("what was missed without a connection is there afterwards", async (t) => {
  const { f, s, texts, news } = await begin(t, (f) => void f.chat(OTHER));
  f.write(CHAT, BEN, "a");
  await s.open(here);
  f.cut();
  await until("offline", () => !s.state.online);
  f.write(CHAT, BEN, "b");
  f.write(OTHER, CLEO, "c");
  Object.assign(f.messages[0]!.message, { text: "a, changed" });
  news.length = 0;
  f.offline = false;
  await until("everything", () => texts().length === 2 && s.unreadOf(OTHER) === 1);
  assert.deepEqual(texts(), ["a, changed", "b"]);
  assert.ok(news.includes("threads"));
  // The server had too much to tell.
  f.add(f.row(CHAT, BEN, "d"), false);
  f.tell("Missed");
  await until("the missed one", () => texts().length === 3);
});
test("news while something is being read are read too", async (t) => {
  const { f, s, texts } = await begin(t);
  await s.open(here);
  f.delay = 20;
  for (let i = 0; i < 6; i++) f.write(CHAT, BEN, String(i)), await wait(7);
  await until("all", () => texts().length === 6);
  await wait(300);
  assert.ok(f.of("cord.chat.get").length <= 4, `${f.of("cord.chat.get").length} readings for 6 changes`);
});

test("a reaction is shown at once, and taken back if it is refused", async (t) => {
  const { f, s } = await begin(t);
  f.write(CHAT, BEN, "a");
  await s.open(here);
  const emoji = () => shownMessages(s.state, here)[0]!.reactions.map((r) => r.emoji);
  f.delay = 10;
  const on = s.react(shownMessages(s.state, here)[0]!, "👍");
  assert.deepEqual(emoji(), ["👍"]);
  await on;
  assert.deepEqual([emoji(), s.state.changes.length], [["👍"], 0]);
  f.fail = (m) => (m === "cord.message.react" ? new HostError("cord.deleted", "The message was deleted.") : undefined);
  const off = s.react(shownMessages(s.state, here)[0]!, "👍");
  assert.deepEqual(emoji(), []);
  await assert.rejects(off, { code: "cord.deleted" });
  assert.deepEqual(emoji(), ["👍"]);
});
test("a deleted message loses everything at once, and gets it back if it is refused", async (t) => {
  const { f, s } = await begin(t);
  const m = f.write(CHAT, BEN, "a");
  m.attachments = [{ id: "01MAJFILE00000000000000001" } as MessageInfo["attachments"][number]];
  m.reactions = [{ emoji: "👍" } as MessageInfo["reactions"][number]];
  await s.open(here);
  const now = () => { const x = shownMessages(s.state, here)[0]!; return [x.message.text, x.attachments.length, x.reactions.length, !!x.message.deleted_at]; };
  assert.deepEqual(now(), ["a", 1, 1, false]);
  f.delay = 10;
  f.fail = (m) => (m === "cord.message.delete" ? new HostError("cord.not_allowed", "Only the admins can do this.") : undefined);
  const gone = s.delete(shownMessages(s.state, here)[0]!);
  assert.deepEqual(now(), ["", 0, 0, true]);
  await assert.rejects(gone);
  assert.deepEqual(now(), ["a", 1, 1, false]);
});

test("reading is told once for many messages, never backwards, and only while the page is seen", async (t) => {
  const { f, s } = await begin(t, (f) => f.many(CHAT, 5));
  await s.open(here);
  s.setVisible(false);
  s.seen(here, 5);
  await wait(300);
  assert.equal(f.of("cord.message.read").length, 0);
  assert.equal(s.unreadOf(CHAT), 5);
  s.setVisible(true);
  for (const n of [1, 3, 5, 2]) s.seen(here, n);
  assert.equal(s.unreadOf(CHAT), 0);
  await until("telling", () => f.of("cord.message.read").length === 1);
  assert.equal(f.of("cord.message.read")[0].number, 5);
  await wait(300);
  assert.equal(f.of("cord.message.read").length, 1);
  assert.equal(s.unreadOf(CHAT), 0);
  // Marked by hand: nothing is new, but opening it takes the mark away.
  await s.saveMine(CHAT, { unread_mark: true });
  assert.ok(s.state.chats.get(CHAT)!.mine!.unread_mark);
  s.seen(here, 5);
  await until("the mark going away", () => !s.state.chats.get(CHAT)!.mine!.unread_mark);
});
test("also with a mark set by hand, what is further up does not make the others new again", async (t) => {
  const { f, s } = await begin(t, (f) => f.many(CHAT, 5));
  await s.open(here);
  s.seen(here, 5);
  await s.saveMine(CHAT, { unread_mark: true });
  s.seen(here, 2);
  assert.equal(s.unreadOf(CHAT), 0);
  await until("telling", () => f.of("cord.message.read").length === 1);
  assert.equal(f.of("cord.message.read")[0].number, 5);
});

test("threads are places of their own", async (t) => {
  const { f, s, texts, news } = await begin(t);
  const top = f.write(CHAT, BEN, "top");
  const thread: Place = { chat: CHAT, thread: top.message.id };
  await s.open(here);
  await s.open(thread);
  s.send(thread, { text: "only there" });
  s.send(thread, { text: "in both", also: true });
  assert.deepEqual([texts(), texts(thread)], [["top", "in both"], ["top", "only there", "in both"]]);
  await until("sending", () => !s.state.waiting.length);
  await wait(200);
  assert.deepEqual([texts(), texts(thread)], [["top", "in both"], ["top", "only there", "in both"]]);
  assert.ok(news.includes("threads"));
  // The first message is there even if it is far away.
  for (let i = 0; i < 120; i++) f.add(f.row(CHAT, CLEO, "r" + i, { thread_id: top.message.id }), false);
  s.state.parts.delete(keyOf(thread));
  await s.open(thread);
  await until("the first one", () => s.state.parts.get(keyOf(thread))?.top?.message.text === "top");
  assert.notEqual(texts(thread)[0], "top");
});

test("a chat that is gone takes everything of it away", async (t) => {
  const { f, s } = await begin(t);
  await s.open(here);
  s.setDraft(CHAT, { text: "hi" });
  f.chats.delete(CHAT);
  f.changed(CHAT);
  await until("it going away", () => !s.state.chats.has(CHAT));
  assert.deepEqual([s.state.parts.size, s.state.drafts.size], [0, 0]);
});

test("typing ends by itself, or with the message", async (t) => {
  const { f, s } = await begin(t);
  await s.open(here);
  const who = () => [...(s.state.typing.get(CHAT)?.keys() ?? [])];
  f.tell({ Typing: { chat: CHAT, thread: null, user: BEN } });
  f.tell({ Typing: { chat: CHAT, thread: null, user: CLEO } });
  f.tell({ Typing: { chat: CHAT, thread: null, user: ME } });
  assert.deepEqual(who(), [BEN, CLEO]);
  f.write(CHAT, BEN, "done");
  await until("Ben being done", () => who().join() === CLEO);
  s.typing(here);
  s.typing(here);
  await wait(10);
  assert.equal(f.of("cord.live.typing").length, 1);
});

test("ticks", async (t) => {
  const { f, s } = await begin(t);
  await s.open(here);
  s.send(here, { text: "a" });
  const state = () => sentState(shownMessages(s.state, here)[0]!.message, s.state.chats.get(CHAT), s.state.people);
  assert.equal(state(), "waiting");
  await until("sending", () => !s.state.waiting.length);
  await wait(250);
  assert.equal(state(), "sent");
  const tell = (user_id: string, delivered: number, read: number) => f.tell({ Receipt: { receipt: { chat_id: CHAT, user_id, delivered, read } } });
  tell(BEN, 1, 1);
  assert.equal(state(), "sent", "Cleo does not have it yet");
  tell(CLEO, 1, 0);
  assert.equal(state(), "arrived");
  tell(CLEO, 1, 1);
  assert.equal(state(), "read");
  // Nobody knows how far an agent has read, so it does not count.
  tell(CLEO, 0, 0);
  s.state.chats.get(CHAT)!.receipts = [{ chat_id: CHAT, user_id: BEN, delivered: 1, read: 1 }];
  assert.equal(state(), "sent");
  s.state.people.get(CLEO)!.kind = "agent";
  assert.equal(state(), "read");
});

test("files follow their message one after the other, and can be sent again", async (t) => {
  const { f, s } = await begin(t);
  await s.open(here);
  const file = (id: string): NewFile => ({ id, data: new Blob(["abc"]), name: id + ".txt", kind: "text/plain", width: null, height: null, millis: null, preview: "" });
  let tries = 0;
  f.fail = (m) => (m === "kernel.file.finish" && tries++ === 0 ? new HostError("file.not_uploaded", "The file has not arrived.") : undefined);
  s.send(here, { text: "", files: [file("01MAJF1"), file("01MAJF2")] });
  await until("the second one", () => !!s.state.uploads.get("01MAJF2")?.done);
  assert.equal(s.state.uploads.get("01MAJF1")!.error, "The file has not arrived.");
  assert.deepEqual(f.of("cord.message.uploaded"), [{ attachment: "01MAJF2" }]);
  await s.upload("01MAJF1");
  assert.ok(s.state.uploads.get("01MAJF1")!.done && !s.hasUnsaved());
  assert.deepEqual(f.of("cord.message.send")[0].attachments.map((a: { place: string }) => a.place), ["aa", "ab"]);
});

test("a silent connection is given up", async (t) => {
  const { f, s } = await begin(t, undefined, { silence: 80 });
  for (let i = 0; i < 6; i++) await wait(30), f.tell("Still");
  const [ear] = f.ears;
  assert.ok(s.state.online);
  await until("a new one", () => f.ears.length === 1 && f.ears[0] !== ear);
});

test("if sending fails, the connection is made anew, although it still looks alive", async (t) => {
  const { f, s, texts } = await begin(t);
  await s.open(here);
  await until("the connection", () => s.state.online);
  f.offline = true; // nothing says that it broke
  s.send(here, { text: "tunnel" });
  await until("noticing it", () => !s.state.online);
  f.offline = false;
  await until("sending it", () => f.messages.some((m) => m.message.text === "tunnel") && s.state.online);
  await until("nothing waiting", () => !s.state.waiting.length);
  assert.deepEqual(texts(), ["tunnel"]);
});

test("a hidden page looks at nothing, and says so, also after connecting again", async (t) => {
  const { f, s } = await begin(t);
  s.look(here);
  const last = () => JSON.stringify(f.of("cord.live.looking").at(-1));
  const said = (chat: string | null, hidden: boolean) => JSON.stringify({ device: s.device, chat, thread: null, hidden });
  await until("the chat", () => last() === said(CHAT, false));
  s.setVisible(false);
  await until("hidden", () => last() === said(null, true));
  const before = f.of("cord.live.looking").length;
  f.cut(false);
  await until("once more", () => f.of("cord.live.looking").length > before && last() === said(null, true));
  s.setVisible(true);
  await until("back", () => last() === said(CHAT, false));
});

test("a star is shown at once, and taken back if it is refused", async (t) => {
  const { f, s, part } = await begin(t, (f) => f.write(CHAT, BEN, "a"));
  await s.open(here);
  const shown = () => shownMessages(s.state, here)[0]!.starred;
  f.delay = 30;
  f.fail = (m) => (m === "cord.message.star" ? new HostError("cord.no", "No.") : undefined);
  const work = s.star(part().messages[0]!, true);
  assert.equal(shown(), true);
  await assert.rejects(work);
  assert.equal(shown(), false);
});
