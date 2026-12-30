import assert from "node:assert/strict";
import test from "node:test";
const { dampReceiptPull, receiptBars, receiptDuration, receiptEdgeMask, receiptHash, receiptNumberFormatter, receiptOrder, receiptTexture, receiptTotals, shouldTearReceipt } = await import("./receipt.ts");

test("receipt calculates subtotal, tax, and total", () => {
  const totals = receiptTotals([{ name: "Coffee", quantity: 2, price: 180 }, { name: "Croissant", quantity: 1, price: 240 }], 0.08);
  assert.deepEqual(totals, { subtotal: 600, taxAmount: 48, total: 648 });
  assert.deepEqual(receiptTotals([], 0.08), { subtotal: 0, taxAmount: 0, total: 0 });
});

test("receipt formats bare item values and currency totals by locale", () => {
  const inr = receiptNumberFormatter("INR", "en-IN");
  assert.equal(inr.bare.format(648), "648.00");
  assert.equal(inr.money(648), "₹648.00");
  assert.equal(inr.percent.format(0.08), "8%");
  const jpy = receiptNumberFormatter("JPY", "en-US");
  assert.equal(jpy.bare.format(648), "648");
  assert.equal(jpy.money(648), "¥648");
});

test("receipt pull resists stretching and tears on distance or speed", () => {
  assert.equal(dampReceiptPull(-10), 0);
  assert.ok(dampReceiptPull(30) > 0 && dampReceiptPull(30) < 18);
  assert.ok(dampReceiptPull(1000) < 18);
  assert.equal(shouldTearReceipt(73, 0), true);
  assert.equal(shouldTearReceipt(20, 901), true);
  assert.equal(shouldTearReceipt(20, 500), false);
});


test("receipt generates stable order references and distinct barcodes", () => {
  const seed = JSON.stringify(["TwoDB Coffee", "#4182", [{ name: "Coffee", quantity: 2, price: 180 }]]);
  const order = receiptOrder(seed, "LAB");
  assert.match(order, /^LAB-[1-9]\d{4}$/);
  assert.equal(order, receiptOrder(seed, "LAB"));
  assert.notEqual(order, receiptOrder(`${seed}-next`, "LAB"));
  assert.equal(receiptOrder(seed), `RC-${receiptHash(seed) % 90000 + 10000}`);
  const bars = receiptBars(order);
  assert.equal(bars.length, 46);
  assert.ok(bars.every((width) => width >= 1 && width <= 3));
  assert.deepEqual(bars, receiptBars(order));
  assert.notDeepEqual(bars, receiptBars(`${order}-next`));
  assert.deepEqual(receiptBars(order, 0), []);
});

test("receipt paper masks support custom teeth and straight edges", () => {
  const attached = receiptEdgeMask(false, 16, 6);
  assert.match(attached.mask, /16px 6px repeat-x/);
  assert.doesNotMatch(attached.mask, /135deg at 50% 0/);
  assert.equal(attached.mask, attached.WebkitMask);
  const torn = receiptEdgeMask(true, 16, 6);
  assert.match(torn.mask, /135deg at 50% 0/);
  assert.match(torn.mask, /100% calc\(100% - 12px\)/);
  assert.equal(receiptEdgeMask(false, 12, 0).mask, "linear-gradient(#000 0 0)");
  assert.match(receiptEdgeMask(false, 0, 4).mask, /12px 4px/);
});

test("receipt texture clamps grain and can be disabled", () => {
  assert.equal(receiptTexture(0), undefined);
  assert.equal(receiptTexture(-1), undefined);
  assert.equal(receiptTexture(Number.NaN), undefined);
  assert.match(receiptTexture(0.08), /var\(--ink\) 8%/);
  assert.match(receiptTexture(2), /var\(--ink\) 100%/);
});

test("receipt durations are bounded to non-negative finite values", () => {
  assert.equal(receiptDuration(460), 460);
  assert.equal(receiptDuration(0), 0);
  assert.equal(receiptDuration(-20), 0);
  assert.equal(receiptDuration(Number.NaN), 0);
  assert.equal(receiptDuration(Number.POSITIVE_INFINITY), 0);
});
