// What the web makes of texts, pictures and ids, for the tests of the same things in Kotlin. In the root of the repository:
// node apps/cord-android/tools/vectors.mjs
import fs from "fs";
import { createRequire } from "module";
const web = "../../../webapp/cord-ui/src/lib/";
const { namesOf, withNames, withIds, plain, onlyEmoji } = await import(web + "text.ts");
const { blurredText, loudnessText } = await import(web + "preview.ts");
const { derivedId } = await import(web + "ids.ts");
const { safeLink, withoutEntities } = await import("../../../blocks/src/links.ts");
const { Lexer, Tokenizer } = await import(createRequire(new URL("../../../blocks/src/x.js", import.meta.url)).resolve("marked"));

const ME = "01MAJME0000000000000000000", BEN = "01MAJBEN000000000000000000", OKRI = "01MAJBEN200000000000000000", GONE = "01MAJG0NE00000000000000000";
const people = [{ id: ME, name: "Asha Rao" }, { id: BEN, name: "Ben" }, { id: OKRI, name: "Ben Okri" }, { id: "01MAJA11000000000000000000", name: "all" }, { id: "01MAJJ0RG00000000000000000", name: "  Jörg   Ñandú " }, { id: "01MAJBEN300000000000000000", name: "ben" }, { id: "01MAJN0NAME000000000000000", name: " " }];

// The same as in blocks/src/markdown.tsx with the dialect "chat", written as text instead of React.
class Chat extends Tokenizer {}
for (const no of ["heading", "lheading", "hr", "blockquote", "table", "html", "def", "code", "tag"]) Chat.prototype[no] = () => undefined;
const words = (t) => withoutEntities(t).replace(/<@([0-9A-Za-z]{26}|all)>/g, "‹at $1›");
const piece = (t) => {
  const in_ = () => (t.tokens ?? []).map(piece).join("");
  switch (t.type) {
    case "strong": return `‹bold ${in_()}›`;
    case "em": return `‹italic ${in_()}›`;
    case "del": return `‹strike ${in_()}›`;
    case "codespan": return `‹code ${t.text}›`;
    case "br": return "\n";
    case "link": case "image": return safeLink(t.href) ? `‹to ${t.href} ${t.type === "image" ? withoutEntities(t.text) || "Picture" : in_()}›` : t.raw;
    case "escape": return t.text;
    case "text": return t.tokens ? in_() : words(t.text);
    default: return t.raw;
  }
};
const block = (t) => {
  switch (t.type) {
    case "space": case "def": return null;
    case "paragraph": return `P{${t.tokens.map(piece).join("")}}`;
    case "text": return `P{${t.tokens ? t.tokens.map(piece).join("") : words(t.text)}}`;
    case "code": return `K{${t.text}}`;
    case "list": return (t.ordered ? `O${Number(t.start)}` : "U") + `{${t.items.map((i) => (i.task ? (i.checked ? "[x]" : "[ ]") : "-") + i.tokens.filter((x) => x.type !== "checkbox").map(block).filter(Boolean).join("")).join(",")}}`;
    default: return `P{${words(t.raw.trimEnd())}}`;
  }
};
const marks = (text) => new Lexer({ gfm: true, breaks: true, tokenizer: new Chat() }).lex(text).map(block).filter(Boolean).join("");

const texts = [
  "Hello", "**bold** and *italic* and _also_ and ~~gone~~ and `code *x*`", "***both***", "**a _b_ c**", "one\ntwo\n\nthree", "# no heading", "Title\n===", "> no quote", "---", "* * *", "| a | b |\n|---|---|\n| 1 | 2 |",
  "```\nlet x = 1;\n  y\n```", "```rust\nfn a() {}\n```\nafter", "before\n```\nopen", "    four spaces", "- one\n- two\n  - deep\n- three", "3. three\n4. four", "1) a\n2) b", "- [ ] open\n- [x] done **now**\n- [X] too", "- a\n\n- b", "+ plus\n+ two",
  `Hi <@${BEN}>!`, "<@all> look", `**<@${BEN}>**`, `\`<@${BEN}>\``, `<@${GONE}>`, "<@short>", `- <@${BEN}> first`, "<b>html</b> <script>alert(1)</script>", "<!-- x -->", "&amp; &lt;b&gt; &#65; &nope;",
  "https://example.com/a_b_c?x=1&y=2", "see www.example.com, ok", "(https://example.com/a).", "[text](https://example.com/x)", "[**b**](https://e.com)", "[bad](javascript:alert(1))", "[mail](mailto:a@b.org)", "a@b.org", "![pic](https://e.com/p.png)", "![](https://e.com/p.png)", "<https://e.com>",
  "2 * 3 * 4", "snake_case_name", "\\*not bold\\*", "a\\\nb", "**not closed", "~one~", "🎉 **yes** 👨‍👩‍👧‍👦", "مرحبا **بك**", "a  \nb", "* one\n* two", "text\n- list right after", "text\n1. first", "text\n2. second", "[ref]: https://e.com\n[ref]", "1\\. no list", "-no list", "\n\n  lead", "`` a`b ``", "a<br>b", "**a**b", "x**y**z", "ftp://e.com/x", "[a](https://e.com \"title\")", "line one\n\n\n\nline two", "- a\n\ntext after", "Title\n---", "a\n***\nb", "```\n---\n[a]: b\n* * *\n```", "- - -", "___", "**\n**", "[x]: y", "[a][b]\n\n[b]: https://e.com", "`a\n---\nb`", "- [a]: https://e.com", "- [x]: no", "- a\ntext lazy",
];
const names = ["Hi @Ben Okri, @ben and @Asha Rao! mail@ben.org @Bent `@Ben` @all", "@Jörg Ñandú @JÖRG ÑANDÚ", "```\n@Ben\n``` @Ben", "```\n@Ben open", "<@Ben>", "@Ben (2)", "@@Ben", "@Ben's", "ä@Ben", "@Somebody", "@all (2)", `<@${GONE}> <@${BEN}>`, "`a @Ben", "@Benß", "@BEN OKRI"];
const plains = [`**Hi** <@${BEN}>, _see_ [this](https://a.b/c)\n\n- \`code\` 2 * 3 snake_case ~~no~~`, "<@all> x", `<@${GONE}>`, "```\ncode\n```", "[a](javascript:x)", "  lots \t of\n\nspace ", "_ä_ *1* **", "a*b*c", "(**x**)", "[m](mailto:a@b.c)"];
const emoji = ["👍", "👨‍👩‍👧‍👦 🇮🇳", "❤️👋🏽😀", "", "a👍", "👍👍👍👍", "12", ":)", "1️⃣", "#️⃣", "©", "©️", "☎️", "☎", "⭐", "✅", "🏴󠁧󠁢󠁳󠁣󠁴󠁿", "🫡", "™️", "  🎉\n", "🇮", "0️⃣1️⃣"];
const picture = (w, h, at) => { const p = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p.set(at(x / w, y / h), (y * w + x) * 4); return p; };
// How each of them is drawn is written again in PreviewsTest.kt.
const pictures = [[100, 60, (x, y) => [255 * x, 255 * y, 128, 255]], [30, 90, (x, y) => [x > 0.5 ? 255 : 0, 40, 200 * y, 255]], [64, 64, (x, y) => [250, 200 * x, 30, x + y < 1 ? 255 : 0]], [1, 1, () => [10, 20, 30, 255]], [100, 9, (x) => [255 * x, 255 * x, 255 * x, 255]]];
const { thumbHashToRGBA } = await import(createRequire(new URL("../../../webapp/cord-ui/x.js", import.meta.url)).resolve("thumbhash"));
const loud = [[], [0.1, 0.4, 0.2, 0.4], Array.from({ length: 1000 }, (_, i) => i / 1000), [0.001], Array.from({ length: 48 }, (_, i) => (i % 5) / 5), Array.from({ length: 101 }, (_, i) => ((i * 37) % 100) / 100)];
const keys = [["cord.direct", "a:b"], ["cord.preference", ME], ["", ""], ["ä", "🎉"]];
const out = {
  about: "Written by apps/cord-android/tools/vectors.mjs with the code of the web. Do not change it by hand.",
  people, marks: texts.map((t) => [t, marks(t)]), namesOf: Object.fromEntries(namesOf(people)), withIds: names.map((t) => [t, withIds(t, people, true), withIds(t, people, false)]), withNames: names.map((t) => [t, withNames(withIds(t, people, true), people)]),
  plain: plains.map((t) => [t, plain(t, (id) => people.find((p) => p.id === id)?.name ?? "?")]), onlyEmoji: emoji.map((t) => [t, onlyEmoji(t)]),
  previews: pictures.map(([w, h, at]) => { const text = blurredText(w, h, picture(w, h, at)); const back = thumbHashToRGBA(new Uint8Array(Buffer.from(text, "base64"))); return { text, w: back.w, h: back.h, rgba: [...back.rgba] }; }),
  loudness: loud.map((l) => [l, loudnessText(l)]), derived: await Promise.all(keys.map(async ([n, k]) => [n, k, await derivedId(n, k)])),
};
fs.writeFileSync(new URL("../app/src/test/resources/web.json", import.meta.url), "{\n" + Object.entries(out).map(([k, v]) => `${JSON.stringify(k)}: ${Array.isArray(v) ? "[\n" + v.map((x) => JSON.stringify(x)).join(",\n") + "\n]" : JSON.stringify(v)}`).join(",\n") + "\n}\n");
