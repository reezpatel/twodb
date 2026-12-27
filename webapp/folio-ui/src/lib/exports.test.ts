import assert from "node:assert/strict";
import { test } from "node:test";
import { HostError } from "@twodb/app-kit/lib";
import type { Host } from "../host.ts";
import { Exports } from "./exports.ts";

const later = (ms = 30) => new Promise((ok) => setTimeout(ok, ms));
function make(answers: (() => unknown)[]) {
  const [calls, opened]: [string[], string[]] = [[], []];
  const host = {
    call: async (method: string, p: { id: string }) => {
      calls.push(`${method.split(".").at(-1)} ${p.id}`);
      return method.endsWith("start") ? null : (answers.length > 1 ? answers.shift()! : answers[0]!)();
    },
    openFile: (link: string) => opened.push(link),
  } as unknown as Host;
  return { calls, opened, exports: new Exports(host, 1) };
}
const offline = () => { throw new HostError("offline", "no network"); };
test("it is asked again until it is ready, also after there was no network", async () => {
  const { calls, exports } = make([() => ({ Working: { pages: 0 } }), offline, () => ({ Working: { pages: 3 } }), () => ({ Ready: { link: "old", left_out: ["a"] } })]);
  const id = exports.start({ page: "p", below: true, name: "Page" });
  await later();
  assert.deepEqual(exports.state[0]!.state, { Ready: { link: "old", left_out: ["a"] } });
  assert.deepEqual(calls, [`start ${id}`, ...Array(4).fill(`get ${id}`)]);
});
test("the link is a new one when it is saved", async () => {
  const { opened, exports } = make([() => ({ Ready: { link: "old", left_out: [] } }), () => ({ Ready: { link: "new", left_out: [] } })]);
  const id = exports.start({ page: "p", below: false, name: "Page" });
  await later();
  await exports.save(id);
  assert.deepEqual(opened, ["new"]);
});
test("a mistake ends it, and one that nobody wants is not asked about", async () => {
  const bad = make([() => { throw new HostError("folio.not_found", "gone"); }]);
  bad.exports.start({ page: "p", below: false, name: "Page" });
  await later();
  assert.deepEqual(bad.exports.state[0]!.state, { Failed: { message: "gone" } });
  const { calls, exports } = make([() => ({ Working: { pages: 0 } })]);
  exports.forget(exports.start({ page: "p", below: false, name: "Page" }));
  await later();
  assert.ok(calls.length <= 2, calls.join());
});
