import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, codeOf, risky, setConfirm } from "./client.ts";

const wantsConfirm = () => {
  let confirmed = false;
  const work = (value: string) => async () => {
    if (!confirmed) throw new ApiError("session.confirm", "Please confirm that it is you.");
    return value;
  };
  return { work, confirm: () => (confirmed = true) };
};

test("two changes at once ask only once, and both are done", async () => {
  const s = wantsConfirm();
  let asked = 0;
  let yes = () => {};
  setConfirm(() => new Promise<void>((done) => (asked++, (yes = () => (s.confirm(), done())))));
  const both = Promise.all([risky(s.work("a")), risky(s.work("b"))]);
  await new Promise((ok) => setTimeout(ok, 5));
  yes();
  assert.deepEqual(await both, ["a", "b"]);
  assert.equal(asked, 1);
});

test("a question that was closed ends the change, and the next change asks again", async () => {
  const s = wantsConfirm();
  let asked = 0;
  setConfirm(async () => {
    if (++asked === 1) throw new ApiError("cancelled", "This was not confirmed.");
    s.confirm();
  });
  await assert.rejects(risky(s.work("a")), (e) => codeOf(e) === "cancelled");
  assert.equal(await risky(s.work("a")), "a");
  assert.equal(asked, 2);
});

test("other problems ask nothing", async () => {
  setConfirm(() => assert.fail("it asked"));
  await assert.rejects(risky(async () => { throw new ApiError("offline", "x"); }), (e) => codeOf(e) === "offline");
});
