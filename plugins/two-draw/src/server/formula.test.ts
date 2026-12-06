import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { asBool, asNumber, asText, compileFormula, FormulaError, referencedProps, renameProp, type Compiled } from "./domain/formula.js";
import { fieldExpr, rootCtx, safeFieldExpr } from "./domain/field-expr.js";
import { systemFields, type FieldCatalog, type FieldDef } from "./domain/field-def.js";
import { frag } from "./domain/fragment.js";
import type { FieldType, ValueType } from "../shared/model.js";

// --- helpers --------------------------------------------------------------------------------------------------

/** Render a compiled expression to `[sql, params]` using the pg compiler (no database). */
const render = (c: Compiled): [string, unknown[]] => (c.sql as unknown as { compile(): [string, unknown[]] }).compile();
const text = (c: Compiled) => render(c)[0];
const params = (c: Compiled) => render(c)[1];
/** Coercion helpers return bare fragments; wrap them so they compile too. */
const textOf = (f: { sql?: Compiled["sql"] } | Compiled["sql"]) => text({ sql: (f as Compiled).sql ?? (f as Compiled["sql"]), type: "text" });

/** A resolver over a fixed bag of props (name → type), like a database with one table. */
const resolveWith =
  (props: Record<string, ValueType>) =>
  (name: string): Compiled => {
    const type = props[name];
    if (!type) throw new FormulaError(`Unknown property "${name}"`);
    // Stand-in column reference — real fieldExpr builds the same shape from the catalog.
    return { sql: frag`${frag(name)}`, type };
  };

const compile = (src: string, props: Record<string, ValueType> = {}) => compileFormula(src, resolveWith(props));
const compileErr = (src: string, props: Record<string, ValueType> = {}): FormulaError | null => {
  try {
    compile(src, props);
    return null;
  } catch (err) {
    return err instanceof FormulaError ? err : new FormulaError(String(err));
  }
};

// --- formula compiler -----------------------------------------------------------------------------------------

describe("formula compiler", () => {
  it("compiles numbers, booleans and text with typed parameters", () => {
    const n = compile("1.5");
    assert.equal(n.type, "number");
    assert.match(text(n), /\$1::double precision/);
    assert.deepEqual(params(n), [1.5]);

    const b = compile("true");
    assert.equal(b.type, "boolean");
    assert.equal(text(b).trim(), "true");

    const s = compile("'hello'");
    assert.equal(s.type, "text");
    assert.deepEqual(params(s), ["hello"]);
  });

  it("keeps operator precedence (mul/div before add/sub, parens override)", () => {
    const a = compile("1 + 2 * 3");
    // The addition's operands are (1) and (2 * 3): the `*` must be nested inside the right operand.
    const sql = text(a);
    const plus = sql.indexOf("+");
    const star = sql.indexOf("*");
    assert.ok(plus > -1 && star > plus, `expected * to the right of + in: ${sql}`);
    const p = compile("(1 + 2) * 3");
    assert.ok(text(p).indexOf("+") < text(p).indexOf("*"), `parens must group first: ${text(p)}`);
  });

  it("supports arithmetic, modulo, power, unary minus and comparisons", () => {
    assert.equal(compile("7 % 3").type, "number");
    assert.match(text(compile("7 % 3")), /mod\(/);
    assert.match(text(compile("2 ^ 10")), /power\(/);
    assert.match(text(compile('-prop("x")', { x: "number" })), /\(-/);
    assert.equal(compile("1 > 2").type, "boolean");
    assert.equal(compile("1 == 2").type, "boolean");
    assert.equal(compile("'a' != 'b'").type, "boolean");
    // `=` is accepted as equality
    assert.equal(compile("1 = 1").type, "boolean");
  });

  it("concatenates text with + and coerces numbers to text", () => {
    const c = compile("'a' + 1");
    assert.equal(c.type, "text");
    assert.match(text(c), /\|\|/);
    assert.match(text(c), /trim_scale\(/);
  });

  it("handles and/or/not with boolean coercion and short-circuit-free SQL", () => {
    assert.equal(compile("true and false").type, "boolean");
    assert.equal(compile("true || false").type, "boolean");
    assert.equal(compile("not true").type, "boolean");
    assert.equal(compile("!true").type, "boolean");
    // truthiness of a text prop in a boolean context
    assert.equal(text(compile('not empty(prop("Name"))', { Name: "text" })), `(not (coalesce("Name", '') = ''))`);
  });

  it("bare identifiers are not properties — only prop() is", () => {
    assert.match(String(compileErr("Name + 1")?.message), /Expected "\("/);
  });

  it("resolves prop() references through the resolver (case-insensitive fallback is the caller's job)", () => {
    const c = compile('prop("Price") * prop("Qty")', { Price: "number", Qty: "number" });
    assert.equal(c.type, "number");
    assert.match(text(c), /\*/);
  });

  it("unknown props and unknown functions are compile errors", () => {
    assert.ok(compileErr('prop("Nope")') instanceof FormulaError);
    assert.match(String(compileErr('prop("Nope")')?.message), /Unknown property/);
    assert.match(String(compileErr("frobnicate(1)")?.message), /Unknown function/);
  });

  it("reports syntax errors as FormulaError instead of throwing raw", () => {
    for (const src of ['prop("Nope") +', "1 +", "(1 + 2", "1 2", "'unterminated", "@"]) {
      const err = compileErr(src);
      assert.ok(err instanceof FormulaError, `${src} should be a FormulaError, got ${String(err)}`);
    }
    assert.match(String(compileErr("1 2")?.message), /trailing/);
    assert.match(String(compileErr("(1 + 2")?.message), new RegExp(String.raw`Expected "\)"|end of formula`));
  });

  it("enforces arity on calls", () => {
    assert.match(String(compileErr("if(1, 2)")?.message), /expects 3 argument/);
    assert.match(String(compileErr("concat()")?.message), /at least 1/);
    assert.match(String(compileErr("round()")?.message), /expects 1-2/);
  });

  it("compiles if() with matching and mixed branch types", () => {
    assert.equal(compile("if(true, 1, 2)").type, "number");
    assert.equal(compile('if(true, "a", "b")').type, "text");
    assert.equal(compile('if(true, 1, "b")').type, "text");
    assert.match(text(compile('if(true, 1, "b")')), /case when/);
  });

  it("compiles text functions", () => {
    assert.match(text(compile('lower("A")')), /lower\(/);
    assert.match(text(compile('upper("A")')), /upper\(/);
    assert.match(text(compile('trim(" A ")')), /btrim\(/);
    assert.match(text(compile('contains("abc", "b")')), /strpos\(/);
    assert.match(text(compile('replace("abc", "b", "x")')), /replace\(/);
    assert.match(text(compile('slice("abc", 1, 2)')), /substr\(/);
    assert.equal(compile("format(1)").type, "text");
    assert.equal(compile('length("abc")').type, "number");
    assert.match(text(compile('join(", ", "a", "b")')), /concat_ws\(/);
  });

  it("compiles number functions", () => {
    for (const fn of ["abs", "ceil", "floor", "sqrt", "sign"]) assert.match(text(compile(`${fn}(-1)`)), new RegExp(`${fn}\\(`));
    assert.equal(compile('toNumber("12")').type, "number");
    assert.match(text(compile("round(1.234, 1)")), /round\(/);
    assert.match(text(compile("pow(2, 3)")), /power\(/);
    assert.match(text(compile("min(1, 2, 3)")), /least\(/);
    assert.match(text(compile("max(1, 2, 3)")), /greatest\(/);
  });

  it("compiles date functions", () => {
    assert.equal(compile("now()").type, "date");
    assert.equal(compile("today()").type, "date");
    assert.match(text(compile("year(now())")), /extract\(year from/);
    assert.match(text(compile('dateAdd(now(), 3, "days")')), /make_interval\(days =>/);
    assert.match(text(compile('dateSubtract(now(), 1, "month")')), /- make_interval\(months =>/);
    assert.match(String(compileErr('dateAdd(now(), 1, "fortnights")')?.message), /Unknown unit/);
    assert.match(text(compile('dateBetween(now(), now(), "days")')), /extract\(epoch from/);
    assert.equal(compile("formatDate(now())").type, "text");
    assert.equal(compile('toDate("2024-01-01")').type, "date");
  });

  it("empty() adapts to the value type", () => {
    assert.match(text(compile('empty(prop("Name"))', { Name: "text" })), /coalesce\([^)]*, ''\) = ''/);
    assert.match(text(compile('empty(prop("Tags"))', { Tags: "array" })), /cardinality\(/);
    assert.match(text(compile('empty(prop("Done"))', { Done: "boolean" })), /is null/);
  });

  it("empty source compiles to a null text column", () => {
    const c = compileFormula("", () => {
      throw new Error("never");
    });
    assert.equal(c.type, "text");
    assert.equal(text(c).trim(), "null::text");
  });

  it("referencedProps lists prop names and tolerates invalid formulas", () => {
    assert.deepEqual(referencedProps('prop("A") + prop(\'B\') + prop("A")'), ["A", "B", "A"]);
    assert.deepEqual(referencedProps('prop("A") +'), []);
  });

  it('renameProp rewrites only prop("old") occurrences', () => {
    assert.equal(renameProp('prop("Old name") + 1', "Old name", "New"), 'prop("New") + 1');
    assert.equal(renameProp("prop('Old') + prop(\"Other\")", "Old", "New"), 'prop("New") + prop("Other")');
    assert.equal(renameProp("Old + 1", "Old", "New"), "Old + 1", "bare identifiers are untouched");
    assert.equal(renameProp('prop("A.B")', "A.B", "X"), 'prop("X")', "regex metacharacters are escaped");
    assert.equal(renameProp('prop("A")', "A", 'He said "hi"'), 'prop("He said \\"hi\\"")');
  });
});

// --- coercions ------------------------------------------------------------------------------------------------

describe("coercions", () => {
  const col = (name: string) => frag`${frag(name)}`;
  const num: Compiled = { sql: col("n"), type: "number" };
  const bool: Compiled = { sql: col("b"), type: "boolean" };
  const date: Compiled = { sql: col("d"), type: "date" };
  const arr: Compiled = { sql: col("a"), type: "array" };
  const txt: Compiled = { sql: col("t"), type: "text" };

  it("asText formats every type as text", () => {
    assert.match(textOf(asText(num)), /trim_scale/);
    assert.match(textOf(asText(bool)), /'true'/);
    assert.match(textOf(asText(date)), /to_char/);
    assert.match(textOf(asText(arr)), /array_to_string/);
    // text passes through untouched (an identifier, quoted by the compiler)
    assert.equal(textOf(asText(txt)).trim(), '"t"');
  });
  it("asNumber converts booleans, dates (ms), arrays (length) and numeric text", () => {
    assert.match(textOf(asNumber(bool)), /then 1 when not/);
    assert.match(textOf(asNumber(date)), /extract\(epoch from/);
    assert.match(textOf(asNumber(arr)), /cardinality/);
    assert.match(textOf(asNumber(txt)), /\[eE\]/);
  });
  it("asBool applies truthiness rules", () => {
    assert.match(textOf(asBool(num)), /<> 0/);
    assert.match(textOf(asBool(arr)), /> 0/);
    assert.match(textOf(asBool(date)), /is not null/);
    assert.match(textOf(asBool(txt)), /<> ''/);
  });
});

// --- field expressions ---------------------------------------------------------------------------------------

const db = "11111111-1111-4111-8111-111111111111";
const relDb = "22222222-2222-4222-8222-222222222222";
const field = (id: string, type: FieldType, config: FieldDef["config"] = {}, databaseId = db, name = id, position = 10): FieldDef => ({
  id,
  databaseId,
  name,
  type,
  config,
  position,
  system: false,
});

describe("field expressions", () => {
  it("maps system fields to database_record columns", () => {
    const ctx = rootCtx(new Map([[db, systemFields(db)]]));
    assert.equal(text(fieldExpr(field("title", "title", {}, db, "Name", -1000), ctx)).trim(), "r.title");
    assert.match(text(fieldExpr(field("created_time", "created_time", {}, db, "Created", 100000), ctx)), /r\.created_at/);
  });

  it("renders select option names in display mode and raw ids otherwise", () => {
    const f = field("33333333-3333-4333-8333-333333333333", "select", { options: [{ id: "o1", name: "Done", color: "green" }] });
    const ctx = rootCtx(new Map([[db, [...systemFields(db), f]]]));
    assert.match(text(fieldExpr(f, ctx, "raw")), /"33333333-3333-4333-8333-333333333333"/);
    const disp = text(fieldExpr(f, ctx, "display"));
    assert.match(disp, /case s\."33333333-3333-4333-8333-333333333333" when \$1::text then \$2::text end/);
  });

  it("compiles a formula through the catalog and reports errors instead of throwing", () => {
    const price = field("44444444-4444-4444-8444-444444444444", "number");
    const qty = field("55555555-5555-4555-8555-555555555555", "number");
    const f = field("66666666-6666-4666-8666-666666666666", "formula", { formula: { expression: 'prop("Price") * prop("Qty")' } });
    const catalog: FieldCatalog = new Map([[db, [...systemFields(db), { ...price, name: "Price" }, { ...qty, name: "Qty" }, f]]]);
    const ctx = rootCtx(catalog);
    const ok = safeFieldExpr(f, ctx);
    assert.equal(ok.error, null);
    assert.equal(ok.type, "number");
    assert.match(text(ok), /"44444444-4444-4444-8444-444444444444"/);

    const bad = field("77777777-7777-4777-8777-777777777777", "formula", { formula: { expression: 'prop("Nope") +' } });
    const e = safeFieldExpr(bad, ctx);
    assert.ok(e.error, "invalid formula yields an error");
    assert.equal(e.type, "unknown");
    assert.equal(text(e).trim(), "null");
  });

  it("detects circular references and depth limits", () => {
    const a = field("88888888-8888-4888-8888-888888888888", "formula", { formula: { expression: 'prop("B")' } }, db, "A");
    const b = field("99999999-9999-4999-8999-999999999999", "formula", { formula: { expression: 'prop("A")' } }, db, "B");
    const ctx = rootCtx(new Map([[db, [...systemFields(db), a, b]]]));
    assert.match(String(safeFieldExpr(a, ctx).error), /Circular reference/);
  });

  it("compiles a rollup over a relation into a correlated subquery", () => {
    const rel = field("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "relation", { relation: { databaseId: relDb } });
    const est = field("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "number", {}, relDb, "Estimate");
    const roll = field("cccccccc-cccc-4ccc-8ccc-cccccccccccc", "rollup", {
      rollup: { relationFieldId: rel.id, targetFieldId: est.id, fn: "sum" },
    });
    const catalog: FieldCatalog = new Map([
      [db, [...systemFields(db), rel, roll]],
      [relDb, [...systemFields(relDb), est]],
    ]);
    const r = safeFieldExpr(roll, rootCtx(catalog));
    assert.equal(r.error, null);
    assert.equal(r.type, "number");
    const sql = text(r);
    assert.match(sql, /db_22222222222242228222222222222222/);
    assert.match(sql, /sum\(/);
    assert.match(sql, /tr1\.deleted_at is null/);
    // Rollup without the target database in the catalog is a config error, not a crash.
    const missing = safeFieldExpr(roll, rootCtx(new Map([[db, [...systemFields(db), rel, roll]]])));
    assert.match(String(missing.error), /not configured/);
  });

  it("relation expressions filter out trashed targets", () => {
    const rel = field("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "relation", { relation: { databaseId: relDb } });
    const sql = text(fieldExpr(rel, rootCtx(new Map([[db, [...systemFields(db), rel]]]))));
    assert.match(sql, /deleted_at is null/);
  });
});
