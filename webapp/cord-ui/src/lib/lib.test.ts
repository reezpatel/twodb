import assert from "node:assert/strict";
import { test } from "node:test";
import type { MessageInfo } from "../api/cord.ts";
import { Fake, BEN, ME } from "./fake.ts";
import { derivedId } from "./ids.ts";
import { blurredPicture, blurredText, loudness, loudnessText } from "./preview.ts";
import { entries } from "./rows.ts";
import { isEmoji, namesOf, onlyEmoji, plain, withIds, withNames } from "./text.ts";

const people = [{ id: ME, name: "Asha Rao" }, { id: BEN, name: "Ben" }, { id: "01MAJBEN200000000000000000", name: "Ben Okri" }, { id: "01MAJA11000000000000000000", name: "all" }];
test("mentions go from names to ids and back", () => {
  const text = "Hi @Ben Okri, @ben and @Asha Rao! mail@ben.org @Bent `@Ben` @all";
  const saved = withIds(text, people, true);
  assert.equal(saved, `Hi <@${people[2]!.id}>, <@${BEN}> and <@${ME}>! mail@ben.org @Bent \`@Ben\` <@all>`);
  assert.equal(withNames(saved, people), "Hi @Ben Okri, @Ben and @Asha Rao! mail@ben.org @Bent `@Ben` @all");
  assert.equal(withIds("@all", people, false), "@all");
  assert.equal(namesOf(people).get("01MAJA11000000000000000000"), "all (2)");
});
test("one line for the list of chats", () => {
  const name = (id: string) => people.find((p) => p.id === id)?.name ?? "?";
  assert.equal(plain(`**Hi** <@${BEN}>, _see_ [this](https://a.b/c)\n\n- \`code\` 2 * 3 snake_case ~~no~~`, name), "Hi @Ben, see this - code 2 * 3 snake_case no");
});
test("only emoji", () => {
  for (const yes of ["👍", "👨‍👩‍👧‍👦 🇮🇳", "❤️👋🏽😀"]) assert.ok(onlyEmoji(yes), yes);
  for (const no of ["", "a👍", "👍👍👍👍", "12", ":)"]) assert.ok(!onlyEmoji(no), no);
  assert.ok(isEmoji("👋🏽") && !isEmoji("👍👍"));
});
test("the id of the server", async () => {
  // The same line as in crates/twodb-contract/src/id.rs.
  assert.equal(await derivedId("cord.direct", "a:b"), "000000000050GG5XBNYDZYV5DT");
});
test("previews fit into the table, and whatever others send does no harm", () => {
  const rgba = new Uint8ClampedArray(100 * 60 * 4).map((_, i) => (i * 7) % 256);
  const text = blurredText(100, 60, rgba);
  assert.ok(text.length >= 20 && text.length <= 100, text);
  assert.match(blurredPicture(text)!, /^data:image\/png;base64,/);
  for (const bad of ["", "%%%", "AAAA", "A".repeat(500)]) assert.equal(blurredPicture(bad), undefined, bad);
  assert.equal(loudnessText([]), "0".repeat(48));
  const loud = loudnessText([0.1, 0.4, 0.2, 0.4]);
  assert.deepEqual([loud.length, loud[0], loud[12], loud[24]], [48, "2", "9", "5"]);
  assert.equal(loudnessText(Array.from({ length: 1000 }, (_, i) => i / 1000)).at(-1), "9");
  assert.deepEqual([loudness("9".repeat(48))[0], loudness("x")], [1, []]);
});
test("days, who begins, and where the new ones are", () => {
  const f = new Fake();
  const at = Date.UTC(2026, 11, 24, 12);
  const make = (sender: string, minutes: number, more = {}): MessageInfo => f.add({ ...f.row("c", sender, "x"), sent_at: at + minutes * 60_000, ...more }, false);
  const all = [make(BEN, 0), make(BEN, 1), make(BEN, 9), make(ME, 10), make(BEN, 11, { kind: "notice" }), make(BEN, 12), make(BEN, 13 * 60)];
  const show = (after?: number) => entries(all, "UTC", ME, after).map((e) => (e.kind === "message" ? (e.first ? "First" : "more") : e.kind));
  assert.deepEqual(show(), ["day", "First", "more", "First", "First", "notice", "First", "day", "First"]);
  assert.deepEqual(show(1), ["day", "First", "new", "First", "First", "First", "notice", "First", "day", "First"]);
  // Something of one's own is not new, and a notice is not either.
  assert.deepEqual(show(3).indexOf("new"), 6);
  assert.deepEqual(show(99).includes("new"), false);
  assert.equal(entries(all, "Asia/Kolkata", ME).filter((e) => e.kind === "day").length, 2);
});
