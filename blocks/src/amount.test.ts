import assert from "node:assert/strict";
import test from "node:test";
const { amountNotation, amountFormatter, appendAmountKey, amountGlyphs } = await import("./amount.ts");

test("NumPad accepts digits, decimal input, and a single leading zero", () => {
  assert.equal(appendAmountKey("", ".", 2, 7), "0.");
  assert.equal(appendAmountKey("0.", ".", 2, 7), null);
  assert.equal(appendAmountKey("0", "5", 2, 7), "5");
  assert.equal(appendAmountKey("12", "3", 2, 7), "123");
  assert.equal(appendAmountKey("12.3", "4", 2, 7), "12.34");
  assert.equal(appendAmountKey("12.34", "5", 2, 7), null);
  assert.equal(appendAmountKey("1234567", "8", 2, 7), null);
  assert.equal(appendAmountKey("12", ".", 0, 7), null);
});

test("NumPad derives currency signs, grouping, and decimals from the locale", () => {
  const usd = amountNotation("USD", "en-US");
  assert.equal(usd.sign, "$");
  assert.equal(usd.digits, 2);
  const yen = amountNotation("JPY", "en-US");
  assert.equal(yen.digits, 0);
  const euro = amountNotation("EUR", "de-DE");
  assert.equal(euro.signAfter, true);
  assert.equal(euro.point, ",");
  const symbol = amountNotation("€", "en-US");
  assert.equal(symbol.sign, "€");
  assert.equal(amountFormatter("EUR", "de-DE")(1234.5).replace(/\s/g, " "), "1.234,50 €");
});

test("NumPad groups the amount and fills absent cents with quiet zeros", () => {
  const notation = amountNotation("USD", "en-US");
  const chars = "1234.5".split("").map((char, id) => ({ id, char }));
  const glyphs = amountGlyphs(chars, notation);
  assert.equal(glyphs.map((glyph) => glyph.char).join(""), "1,234.50");
  assert.equal(glyphs.filter((glyph) => glyph.kind === "ghost").length, 1);
  assert.ok(glyphs.some((glyph) => glyph.kind === "separator" && glyph.key === "group-1"));
  assert.equal(amountGlyphs(chars.slice(0, 4), notation).map((glyph) => glyph.char).join(""), "1,234");
});
