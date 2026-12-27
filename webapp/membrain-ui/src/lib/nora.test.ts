import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { test } from "node:test";
import { HostError } from "@twodb/app-kit/lib";
import type { MessageInfo } from "../api/membrain.ts";
import { entries } from "./entries.ts";
import { Nora } from "./nora.ts";

const message = (number: number, more: Partial<MessageInfo> = {}): MessageInfo =>
  ({ id: `m${number}`, number, at: number * 1000, nora: true, text: `Text ${number}`, names: [], state: "taken", images: [], buttons: [], question: null, answers: null, quote: null, after: null, steps: false, ...more }) as unknown as MessageInfo;
const until = async (what: () => unknown) => {
  for (let i = 0; i < 400; i++) {
    if (what()) return;
    await new Promise((ok) => setTimeout(ok, 5));
  }
  throw new Error("it did not happen: " + what);
};
/** A server with one conversation, whose streams the test ends and feeds. */
function server(kept: MessageInfo[] = []) {
  const s = {
    kept, asked: [] as [string, Record<string, unknown>][], offline: false, refuses: undefined as string | undefined, tell: undefined as ((p: unknown) => void) | undefined, cut: () => {},
    host: {
      call: async (method: string, params: Record<string, unknown>) => {
        s.asked.push([method, params]);
        if (s.offline) throw new HostError("offline", "offline");
        if (method === "membrain.nora.messages") {
          const all = s.kept.filter((m) => m.number < (params["before"] as number));
          return { messages: all.slice(-(params["most"] as number)), older: all.length > (params["most"] as number) };
        }
        if (method === "membrain.nora.prompt") {
          if (s.refuses) throw new HostError("membrain.wrong", s.refuses);
          if (s.kept.some((m) => m.id === params["id"])) return;
          const m = message(s.kept.length + 1, { id: params["id"] as MessageInfo["id"], nora: false, text: params["text"] as string });
          s.kept.push(m);
          s.tell?.({ kind: "messages", at: m.number, messages: [m] });
        }
      },
      stream: (_: string, params: Record<string, unknown>, tell: (p: unknown) => void, stop: AbortSignal) =>
        new Promise<void>((_ok, no) => {
          if (s.offline) return no(new HostError("offline", "offline"));
          s.tell = tell;
          s.cut = () => no(new HostError("offline", "cut"));
          stop.addEventListener("abort", () => no(new Error("stopped")));
          const all = s.kept.filter((m) => m.number > (params["after"] as number));
          const some = params["after"] ? all : all.slice(-(params["most"] as number));
          tell({ kind: "messages", at: s.kept.at(-1)?.number ?? 0, messages: some });
          tell({ kind: "now", status: "done", about: null, older: some.length < all.length });
        }),
      sendFile: async () => {},
    },
  };
  return s;
}
const start = (s: ReturnType<typeof server>, unread = 0) => {
  const n = new Nora(s.host as never, [5]);
  n.start(undefined, unread);
  return n;
};
const texts = (n: Nora) => n.now().messages.map((m) => m.text);

test("older ones are loaded, and one of long ago is found", async () => {
  const s = server(Array.from({ length: 200 }, (_, i) => message(i + 1)));
  const n = start(s);
  await until(() => n.now().ready);
  deepStrictEqual([n.now().messages.length, n.now().older], [60, true]);
  await n.older();
  strictEqual(n.now().messages.length, 120);
  ok(await n.find("m1"));
  strictEqual(await n.find("m999"), false);
  strictEqual(n.now().messages.length, 200);
  n.end();
});
test("what is written without a network is sent once and in order", async () => {
  const s = server();
  const n = start(s);
  await until(() => n.now().ready);
  s.offline = true;
  s.cut();
  n.write({ text: "One" });
  ok(n.send());
  n.write({ text: "Two" });
  ok(n.send());
  strictEqual(n.now().draft.text, "");
  await until(() => n.now().offline);
  deepStrictEqual(n.now().messages.map((m) => m.state), ["sending", "sending"]);
  s.offline = false;
  await until(() => s.kept.length === 2 && n.now().messages.every((m) => m.state === "taken"));
  deepStrictEqual([texts(n), s.kept.map((m) => m.text), n.now().offline], [["One", "Two"], ["One", "Two"], undefined]);
  n.end();
});
test("a refused one says why, and can be sent again or thrown away", async () => {
  const s = server();
  const n = start(s);
  await until(() => n.now().ready);
  s.refuses = "Too long.";
  n.say("One");
  n.say("Two");
  await until(() => n.now().messages.every((m) => m.state === "refused"));
  strictEqual(n.now().messages[0]!.why, "Too long.");
  s.refuses = undefined;
  n.throwAway(n.now().messages[1]!.id);
  n.again(n.now().messages[0]!.id);
  await until(() => n.now().messages[0]?.state === "taken");
  deepStrictEqual(texts(n), ["One"]);
  n.end();
});
test("nothing is sent while an image is on its way", async () => {
  const n = start(server());
  n.write({ text: "See", images: [{ id: "i" as never, name: "a.png", size: 1, kind: "image/png", preview: "", progress: 0.5, arrived: false }] });
  strictEqual(n.send(), false);
  strictEqual(n.now().draft.text, "See");
  n.end();
});
test("the line above the new ones", async () => {
  const s = server([message(1), message(2, { nora: false }), message(3), message(4)]);
  const n = start(s, 2);
  await until(() => n.now().ready);
  strictEqual(n.seenBefore, 2);
  const list = entries(n.now().messages, "UTC", n.seenBefore);
  deepStrictEqual(list.map((e) => (e.kind === "message" ? e.message.number : e.kind)), ["day", 1, 2, "new", 3, 4]);
  n.end();
});
test("changing one that waits brings back what was written before", () => {
  const n = new Nora(server().host as never, [5]);
  n.write({ text: "Half a thought" });
  n.edit(message(5, { nora: false }) as never, "Text 5");
  strictEqual(n.now().draft.text, "Text 5");
  n.leaveEdit();
  deepStrictEqual([n.now().draft.text, n.now().draft.editing], ["Half a thought", undefined]);
});
