import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { emptyDoc, extractEmbeddedDatabases, extractMentions, extractText } from "./domain/content.js";
import { isFilterGroup, valueTypeOf, PHYSICAL_FIELD_TYPES, type FilterCondition, type FilterOperator } from "../shared/model.js";
import { assertUuid, isUuid, tableName, sqlTypeOf, typedParam } from "./domain/dynamic-table.js";
import { coerceValue, convertValues, defaultStatusOptions, newOption } from "./domain/values.js";
import { compileFilter, compileSorts } from "./domain/filters.js";
import { rootCtx, safeFieldExpr } from "./domain/field-expr.js";
import { systemFields, type FieldDef } from "./domain/field-def.js";
import { frag } from "./domain/fragment.js";
import { HostError } from "@twodb/plugin-sdk/server";

const db = "11111111-1111-4111-8111-111111111111";
const field = (id: string, type: FieldDef["type"], config: FieldDef["config"] = {}, name = id, position = 10): FieldDef => ({
  id,
  databaseId: db,
  name,
  type,
  config,
  position,
  system: false,
});
const text = (f: { compile(): [string, unknown[]] }) => f.compile()[0];
const params = (f: { compile(): [string, unknown[]] }) => f.compile()[1];
const wrap = (f: unknown) => frag`${f}` as unknown as { compile(): [string, unknown[]] };

const doc = (content: unknown[]) => ({ type: "doc", content });
const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const mention = (id: string, title: string) => ({ type: "pageMention", attrs: { id, title } });
const dbView = (databaseId: string) => ({ type: "databaseView", attrs: { databaseId } });

describe("extractText", () => {
  it("walks text nodes and separates blocks with single newlines", () => {
    const d = doc([p("Hello"), { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "World" }] }, { type: "paragraph" }]);
    assert.equal(extractText(d), "Hello\nWorld", "block separators are trimmed at the edges");
  });
  it("uses mention titles as text", () => {
    assert.equal(extractText(doc([mention("a", "Roadmap"), p(" ")])), "Roadmap");
  });
  it("ignores non-content / malformed docs and unknown nodes", () => {
    assert.equal(extractText(null), "");
    assert.equal(extractText("str"), "");
    assert.equal(extractText({ type: "doc" }), "");
    assert.equal(extractText({ type: "doc", content: [{ type: "image", attrs: { src: "x" } }] }), "");
  });
  it("caps length at `max`", () => {
    const long = "x".repeat(500);
    assert.equal(extractText(doc([p(long)]), 100).trim().length, 100);
  });
  it("emptyDoc is a minimal TipTap document", () => {
    assert.deepEqual(emptyDoc(), { type: "doc", content: [{ type: "paragraph" }] });
  });
});

describe("extractMentions / extractEmbeddedDatabases", () => {
  it("collects unique mention ids and embedded database ids", () => {
    const d = doc([mention("m1", "A"), p("x"), mention("m1", "A"), mention("m2", "B"), dbView("d1"), dbView("d1"), dbView("d2")]);
    assert.deepEqual(extractMentions(d), ["m1", "m2"]);
    assert.deepEqual(extractEmbeddedDatabases(d), ["d1", "d2"]);
  });
  it("ignores attributes that are not strings and empty docs", () => {
    assert.deepEqual(extractMentions(doc([{ type: "pageMention", attrs: { id: 1 } }])), []);
    assert.deepEqual(extractEmbeddedDatabases(undefined), []);
  });
});

describe("valueTypeOf", () => {
  it("maps physical types to value types", () => {
    assert.equal(valueTypeOf("number"), "number");
    assert.equal(valueTypeOf("checkbox"), "boolean");
    assert.equal(valueTypeOf("date"), "date");
    assert.equal(valueTypeOf("created_time"), "date");
    assert.equal(valueTypeOf("updated_time"), "date");
    assert.equal(valueTypeOf("multi_select"), "array");
    assert.equal(valueTypeOf("person"), "array");
    assert.equal(valueTypeOf("relation"), "array");
    assert.equal(valueTypeOf("title"), "text");
    assert.equal(valueTypeOf("text"), "text");
    assert.equal(valueTypeOf("select"), "text");
    assert.equal(valueTypeOf("status"), "text");
    assert.equal(valueTypeOf("created_by"), "text");
  });
  it("computed types are unknown until compiled", () => {
    assert.equal(valueTypeOf("rollup"), "unknown");
    assert.equal(valueTypeOf("formula"), "unknown");
  });
  it("PHYSICAL_FIELD_TYPES excludes computed and system fields", () => {
    for (const t of ["text", "number", "select", "multi_select", "status", "date", "checkbox", "url", "email", "phone", "person", "relation"])
      assert.ok(PHYSICAL_FIELD_TYPES.has(t as never), t);
    for (const t of ["rollup", "formula", "title", "created_time", "updated_time", "created_by"]) assert.ok(!PHYSICAL_FIELD_TYPES.has(t as never), t);
  });
});

describe("isFilterGroup", () => {
  it("distinguishes groups from conditions", () => {
    assert.equal(isFilterGroup({ id: "g", conjunction: "and", conditions: [] }), true);
    assert.equal(isFilterGroup({ id: "c", fieldId: "f", operator: "is", value: 1 }), false);
    assert.equal(isFilterGroup({ id: "x", conditions: [] } as never), true, "duck-typed on `conditions`");
  });
});

describe("dynamic-table helpers", () => {
  it("validates uuids strictly", () => {
    assert.equal(assertUuid("ABCDEFAB-CDEF-4ABC-8DEF-ABCDEFABCDEF"), "abcdefab-cdef-4abc-8def-abcdefabcdef");
    assert.throws(() => assertUuid("not-a-uuid"), /invalid uuid/);
    assert.throws(() => assertUuid("db_11111111111141118111111111111111"), /invalid uuid/);
    assert.equal(isUuid("11111111-1111-4111-8111-111111111111"), true);
    assert.equal(isUuid(42), false);
    assert.equal(isUuid("'; drop table x; --"), false);
  });
  it("derives table names without dashes", () => {
    assert.equal(tableName(db), "db_11111111111141118111111111111111");
  });
  it("maps field types to column types (computed/system → none)", () => {
    assert.equal(sqlTypeOf("text"), "text");
    assert.equal(sqlTypeOf("number"), "double precision");
    assert.equal(sqlTypeOf("multi_select"), "text[]");
    assert.equal(sqlTypeOf("relation"), "uuid[]");
    assert.equal(sqlTypeOf("formula"), null);
    assert.equal(sqlTypeOf("title"), null);
  });
  it("typedParam is null-safe and casts to the column type", () => {
    assert.equal(text(wrap(typedParam("number", 3))), "$1::double precision");
    assert.deepEqual(params(wrap(typedParam("number", 3))), [3]);
    assert.deepEqual(params(wrap(typedParam("date", undefined))), [null]);
    assert.throws(() => typedParam("rollup", 1), /no column/);
  });
});

describe("coerceValue", () => {
  const f = (type: FieldDef["type"], config: FieldDef["config"] = {}) => field("f", type, config);
  const err = (fn: () => unknown) => {
    try {
      fn();
      return null;
    } catch (e) {
      return e;
    }
  };

  it("clears with null/undefined and empty strings for text-likes", () => {
    assert.equal(coerceValue(f("text"), null), null);
    assert.equal(coerceValue(f("text"), undefined), null);
    assert.equal(coerceValue(f("url"), ""), null);
    assert.equal(coerceValue(f("email"), "a@b.c"), "a@b.c");
    assert.equal(coerceValue(f("text"), 42), "42");
  });
  it("numbers accept numeric strings, reject the rest", () => {
    assert.equal(coerceValue(f("number"), "3.5"), 3.5);
    assert.equal(coerceValue(f("number"), 2), 2);
    assert.ok(err(() => coerceValue(f("number"), "abc")) instanceof HostError);
    assert.equal((err(() => coerceValue(f("number"), "abc")) as HostError).code, "invalid_value");
    assert.match((err(() => coerceValue(f("number"), "abc")) as HostError).message, /^f: not a number$/);
  });
  it("checkbox requires booleans; date requires ISO strings", () => {
    assert.equal(coerceValue(f("checkbox"), true), true);
    assert.ok(err(() => coerceValue(f("checkbox"), "yes")) instanceof HostError);
    assert.equal(coerceValue(f("date"), "2030-01-05"), "2030-01-05T00:00:00.000Z");
    assert.ok(err(() => coerceValue(f("date"), "tomorrow")) instanceof HostError);
  });
  it("select/status validate option ids; multi_select dedupes", () => {
    const opts = [
      { id: "a", name: "A", color: "gray" as const },
      { id: "b", name: "B", color: "blue" as const },
    ];
    assert.equal(coerceValue(f("select", { options: opts }), "a"), "a");
    assert.equal(coerceValue(f("select", { options: opts }), ""), null);
    assert.equal(coerceValue(f("text"), 42), "42");
    assert.ok(err(() => coerceValue(f("select", { options: opts }), "zzz")) instanceof HostError);
    assert.deepEqual(coerceValue(f("multi_select", { options: opts }), ["a", "a", "b", 3]), ["a", "b"]);
    assert.equal(coerceValue(f("multi_select", { options: opts }), []), null);
  });
  it("person keeps non-empty strings; relation keeps uuids (lowercased, limitOne)", () => {
    assert.deepEqual(coerceValue(f("person"), ["u1", "", "u1"]), ["u1"]);
    const ids = [db.toUpperCase(), "22222222-2222-4222-8222-222222222222", "nope"];
    assert.deepEqual(coerceValue(f("relation"), ids), [db, "22222222-2222-4222-8222-222222222222"]);
    assert.deepEqual(coerceValue(f("relation", { relation: { databaseId: db, limitOne: true } }), ids), [db]);
  });
  it("computed and system fields are read-only", () => {
    assert.equal((err(() => coerceValue(f("formula"), 1)) as HostError).code, "invalid_value");
    assert.match((err(() => coerceValue(f("title"), 1)) as HostError).message, /read-only/);
  });
});

describe("convertValues", () => {
  const status = defaultStatusOptions();
  it("status fields get three default options in groups", () => {
    assert.deepEqual(
      status.map((o) => [o.name, o.group]),
      [
        ["Not started", "todo"],
        ["In progress", "in_progress"],
        ["Done", "complete"],
      ],
    );
    assert.ok(new Set(status.map((o) => o.id)).size === 3);
  });
  it("newOption cycles colours", () => {
    const colors = ["a", "b", "c", "d", "e", "f", "g", "h", "i"].map(
      (n, _i, all) =>
        newOption(
          n,
          all.slice(0, _i).map((name) => ({ id: name, name, color: "gray" })),
        ).color,
    );
    assert.equal(new Set(colors).size, 9);
    assert.equal(
      newOption(
        "x",
        Array.from({ length: 9 }, () => ({ id: "x", name: "x", color: "gray" })),
      ).color,
      "brown",
    );
  });
  it("text → multi_select creates options by name and keeps ids", () => {
    const r = convertValues(field("t", "text"), "multi_select", {}, [
      { record_id: "r1", value: "red, blue" },
      { record_id: "r2", value: "blue" },
      { record_id: "r3", value: null },
    ]);
    assert.equal(r.config.options?.length, 2);
    const ids = Object.fromEntries(r.config.options!.map((o) => [o.name, o.id]));
    assert.deepEqual(r.rows, [
      { record_id: "r1", value: [ids.red, ids.blue] },
      { record_id: "r2", value: [ids.blue] },
      { record_id: "r3", value: null },
    ]);
  });
  it("multi_select → text joins option names", () => {
    const opts = [
      { id: "x", name: "red", color: "gray" as const },
      { id: "y", name: "blue", color: "blue" as const },
    ];
    const r = convertValues(field("m", "multi_select", { options: opts }), "text", {}, [
      { record_id: "r1", value: ["y", "x"] },
      { record_id: "r2", value: null },
    ]);
    assert.deepEqual(r.rows, [
      { record_id: "r1", value: "blue, red" },
      { record_id: "r2", value: null },
    ]);
  });
  it("checkbox → number, number → checkbox, date → number", () => {
    assert.deepEqual(
      convertValues(field("c", "checkbox"), "number", {}, [
        { record_id: "1", value: true },
        { record_id: "2", value: false },
      ]).rows,
      [
        { record_id: "1", value: 1 },
        { record_id: "2", value: 0 },
      ],
    );
    assert.deepEqual(
      convertValues(field("n", "number"), "checkbox", {}, [
        { record_id: "1", value: 0 },
        { record_id: "2", value: 5 },
      ]).rows,
      [
        { record_id: "1", value: false },
        { record_id: "2", value: true },
      ],
    );
    assert.equal(convertValues(field("d", "date"), "number", {}, [{ record_id: "1", value: "1970-01-01T00:00:01.000Z" }]).rows[0].value, 1000);
  });
  it("option → option keeps option ids; status → select keeps options", () => {
    const opts = [{ id: "a", name: "A", color: "gray" as const }];
    const r = convertValues(field("s", "select", { options: opts }), "status", {}, [{ record_id: "1", value: "a" }]);
    assert.equal(r.rows[0].value, "a");
    assert.equal(r.config.options?.[0].group, "todo", "status groups are filled in");
  });
  it("relations never survive a type change to another reference type; to text they stringify", () => {
    assert.equal(convertValues(field("r", "relation"), "person", {}, [{ record_id: "1", value: [db] }]).rows[0].value, null);
    assert.equal(convertValues(field("r", "relation"), "relation", {}, [{ record_id: "1", value: [db] }]).rows[0].value, null);
    assert.deepEqual(convertValues(field("r", "relation"), "text", {}, [{ record_id: "1", value: [db] }]).rows, [{ record_id: "1", value: db }]);
  });
});

describe("filters", () => {
  const est = field("e0000000-0000-4000-8000-00000000000e", "number");
  const title = systemFields(db)[0];
  const done = field("d0000000-0000-4000-8000-00000000000d", "checkbox");
  const status = field("50000000-0000-4000-8000-000000000001", "status", {
    options: [
      { id: "o1", name: "Not started", color: "gray" },
      { id: "o2", name: "Done", color: "green" },
    ],
  });
  const due = field("60000000-0000-4000-8000-000000000002", "date");
  const tags = field("70000000-0000-4000-8000-000000000003", "multi_select", { options: [{ id: "x", name: "X", color: "blue" }] });
  const fields = [...systemFields(db), est, done, status, due, tags];
  const ctx = rootCtx(new Map([[db, fields]]));
  const cond = (fieldId: string, operator: FilterOperator, value?: unknown): FilterCondition => ({ id: "c", fieldId, operator, value });

  it("ignores incomplete conditions and unknown fields", () => {
    assert.equal(compileFilter(cond("e0000000-0000-4000-8000-00000000000e", "gte"), fields, ctx), null);
    assert.equal(compileFilter(cond("e0000000-0000-4000-8000-00000000000e", "gte", []), fields, ctx), null);
    assert.equal(compileFilter(cond("nope", "is", "x"), fields, ctx), null);
    assert.equal(compileFilter(null, fields, ctx), null);
  });
  it("compares numbers with casts", () => {
    const c = compileFilter(cond("e0000000-0000-4000-8000-00000000000e", "gte", 3), fields, ctx)!;
    assert.equal(text(wrap(c)), '((s."e0000000-0000-4000-8000-00000000000e") >= $1::double precision)');
    assert.deepEqual(params(wrap(c)), [3]);
    assert.equal(compileFilter(cond("e0000000-0000-4000-8000-00000000000e", "gte", "abc"), fields, ctx), null);
  });
  it("escapes LIKE wildcards for text operators", () => {
    const c = compileFilter(cond("title", "contains", "50%_off"), fields, ctx)!;
    assert.equal(text(wrap(c)), "(coalesce(r.title, '') ilike $1)");
    assert.deepEqual(params(wrap(c)), ["%50\\%\\_off%"]);
  });
  it("date filters use UTC day boundaries and relative dates", () => {
    assert.equal(
      text(wrap(compileFilter(cond("60000000-0000-4000-8000-000000000002", "after", "2030-01-10"), fields, ctx)!)),
      `(((s."60000000-0000-4000-8000-000000000002") at time zone 'UTC')::date > ($1)::date)`,
    );
    assert.match(text(wrap(compileFilter(cond("60000000-0000-4000-8000-000000000002", "is", "today"), fields, ctx)!)), /current_date \+ \$1::interval/);
    assert.equal(compileFilter(cond("60000000-0000-4000-8000-000000000002", "is", "not a date"), fields, ctx), null);
    assert.equal(compileFilter(cond("60000000-0000-4000-8000-000000000002", "contains", "x"), fields, ctx), null, "unsupported op for type");
  });
  it("option filters compare id arrays", () => {
    assert.equal(
      text(wrap(compileFilter(cond("50000000-0000-4000-8000-000000000001", "is", "o1"), fields, ctx)!)),
      '(array_remove(array[(s."50000000-0000-4000-8000-000000000001")::text], null) && $1::text[])',
    );
    assert.equal(
      text(wrap(compileFilter(cond("70000000-0000-4000-8000-000000000003", "has_all", ["x"]), fields, ctx)!)),
      "(coalesce((s.\"70000000-0000-4000-8000-000000000003\")::text[], '{}') @> $1::text[])",
    );
    assert.equal(
      text(wrap(compileFilter(cond("70000000-0000-4000-8000-000000000003", "has_none", ["x"]), fields, ctx)!)),
      `(not (coalesce((s."70000000-0000-4000-8000-000000000003")::text[], '{}') && $1::text[]))`,
    );
  });
  it("checkbox and emptiness operators", () => {
    assert.equal(
      text(wrap(compileFilter(cond("d0000000-0000-4000-8000-00000000000d", "is_checked"), fields, ctx)!)),
      '((s."d0000000-0000-4000-8000-00000000000d") is true)',
    );
    assert.equal(
      text(wrap(compileFilter(cond("d0000000-0000-4000-8000-00000000000d", "is_unchecked"), fields, ctx)!)),
      '((s."d0000000-0000-4000-8000-00000000000d") is not true)',
    );
    assert.equal(
      text(wrap(compileFilter(cond("70000000-0000-4000-8000-000000000003", "is_empty"), fields, ctx)!)),
      '(coalesce(cardinality(s."70000000-0000-4000-8000-000000000003"), 0) = 0)',
    );
    assert.equal(text(wrap(compileFilter(cond("title", "is_not_empty"), fields, ctx)!)), "(not (coalesce(r.title, '') = ''))");
  });
  it("groups combine with the conjunction and drop empty branches", () => {
    const g = {
      id: "g",
      conjunction: "or" as const,
      conditions: [
        cond("d0000000-0000-4000-8000-00000000000d", "is_checked"),
        cond("title", "contains", "shi"),
        cond("e0000000-0000-4000-8000-00000000000e", "gte"),
      ],
    };
    const c = compileFilter(g, fields, ctx)!;
    assert.equal(text(wrap(c)), `((((s."d0000000-0000-4000-8000-00000000000d") is true) or (coalesce(r.title, '') ilike $1)))`);
    assert.equal(compileFilter({ id: "g", conjunction: "and", conditions: [cond("e0000000-0000-4000-8000-00000000000e", "gte")] }, fields, ctx), null);
  });
  it("sorts: option order via array_position, relations by title, text lowercased, arrays joined", () => {
    const s = compileSorts(
      [
        { fieldId: "50000000-0000-4000-8000-000000000001", direction: "desc" },
        { fieldId: "title", direction: "asc" },
        { fieldId: "70000000-0000-4000-8000-000000000003", direction: "asc" },
        { fieldId: "e0000000-0000-4000-8000-00000000000e", direction: "asc" },
      ],
      fields,
      ctx,
    );
    assert.equal(text(wrap(s[0])), 'array_position($1::text[], s."50000000-0000-4000-8000-000000000001") desc nulls last');
    assert.deepEqual(params(wrap(s[0])), [["o1", "o2"]]);
    assert.equal(text(wrap(s[1])), "lower(r.title) asc nulls last");
    // multi_select sorts by the position of its first option (groups come out contiguous), not by array text
    assert.equal(text(wrap(s[2])), 'array_position($1::text[], (s."70000000-0000-4000-8000-000000000003")[1]) asc nulls last');
    assert.equal(text(wrap(s[3])), 's."e0000000-0000-4000-8000-00000000000e" asc nulls last');
    assert.equal(compileSorts([{ fieldId: "nope", direction: "asc" }], fields, ctx).length, 0);
  });
  it("formulas with errors are skipped by filters and sorts", () => {
    const bad = field("bad00000-0000-4000-8000-0000000000bad", "formula", { formula: { expression: 'prop("Nope")' } });
    const f2 = [...fields, bad];
    const c2 = rootCtx(new Map([[db, f2]]));
    assert.equal(compileFilter(cond("bad00000-0000-4000-8000-0000000000bad", "is_empty"), f2, c2), null);
    assert.equal(compileSorts([{ fieldId: "bad00000-0000-4000-8000-0000000000bad", direction: "asc" }], f2, c2).length, 0);
    assert.equal(safeFieldExpr(bad, c2).type, "unknown");
  });
});
