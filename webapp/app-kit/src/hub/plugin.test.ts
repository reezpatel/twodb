import assert from "node:assert/strict";
import { test } from "node:test";
import { contentIn, hubPlugin, hubStore, type Content } from "./plugin.ts";

// react-pluggable looks there whether it should tell what it does.
Object.assign(globalThis, { window: globalThis });

const content: Content = () => null;
const plugin = (id: string) => hubPlugin({ id, label: id, about: "", icon: null, content });

test("a plugin registers its screens, and takes them away again", () => {
  const store = hubStore([plugin("one"), plugin("two")]);
  assert.equal(contentIn(store, "one"), content);
  assert.equal(contentIn(store, "other"), undefined);
  store.uninstall("one");
  assert.equal(contentIn(store, "one"), undefined);
  assert.equal(contentIn(store, "two"), content);
});
