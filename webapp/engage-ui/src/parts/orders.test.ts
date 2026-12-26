import assert from "node:assert/strict";
import { test } from "node:test";
import { isOrder, takeOrders, tellEngage, type Order } from "./orders.ts";

test("what is told before the screens are there waits for them, and is done once", () => {
  tellEngage({ mailto: "mailto:asha@example.com" });
  tellEngage("search");
  const [first, second]: Order[][] = [[], []];
  const end = takeOrders((o) => first!.push(o));
  assert.deepEqual(first, [{ mailto: "mailto:asha@example.com" }, "search"]);
  tellEngage("write");
  // The new screens come before the old ones are gone.
  const end2 = takeOrders((o) => second!.push(o));
  end();
  tellEngage("mail");
  assert.deepEqual([first!.length, second], [3, ["mail"]]);
  end2();
  tellEngage("keys");
  assert.equal(second!.length, 1);
  takeOrders((o) => second!.push(o))();
  assert.deepEqual(second, ["mail", "keys"]);
});
test("only what is known", () => {
  assert.ok(isOrder("write") && isOrder("keys"));
  assert.ok(!isOrder("account") && !isOrder("toString"));
});
