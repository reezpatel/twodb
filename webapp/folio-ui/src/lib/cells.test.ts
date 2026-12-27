import assert from "node:assert/strict";
import { test } from "node:test";
import type { ColumnInfo, ColumnKind } from "../api/folio.ts";
import { asText, read, readLink, readNumber, readTime, sameCell, show, showTotal, timeText, type Names } from "./cells.ts";
import { groupCells, groupName, inDays, periodOf, regrouped, toFilter, toParts, countOf, howsFor } from "./filters.ts";
import { freeName, newKind, problemOf, shownColumns } from "./views.ts";

const column = (settings: ColumnKind, name = "C", id = name): ColumnInfo => ({ id, name, sql_name: "c", settings, place: "a0", undo_until: null, gives: null, choices: settings === "Choice" || settings === "Choices" ? [{ id: "x", name: "Open", color: "", place: "a0" }, { id: "y", name: "Done, really", color: "", place: "a1" }] : [] });
const names: Names = { person: (i) => ({ a: "Asha", b: "Ben" })[i] ?? "?", people: [{ id: "a", name: "Asha" }, { id: "b", name: "Ben" }, { id: "c", name: "Ben" }], file: (i) => i + ".png", row: (i) => "Row " + i };

test("the same value in another form", () => {
  assert.equal(sameCell({ Yes: false }, undefined), true);
  assert.equal(sameCell({ Many: ["a", "b"] }, { Many: ["b", "a"] }), true);
  assert.equal(sameCell({ Text: "1" }, { Number: 1 }), false);
  assert.equal(sameCell({ Number: 0 }, undefined), false);
});
test("numbers as people write them", () => {
  const all: [string, number | undefined][] = [["1200.5", 1200.5], ["-3", -3], ["1,200.50", 1200.5], ["1,200,000", 1200000], ["1,200", undefined], ["12abc", undefined], ["", undefined], ["1.2.3", undefined], ["12 €", 12], ["€ 12", 12]];
  for (const [text, n] of all) assert.equal(readNumber(text, "€"), n, text);
});
test("addresses", () => {
  assert.equal(readLink("example.com/a?b"), "https://example.com/a?b");
  assert.equal(readLink("ben@example.com"), "mailto:ben@example.com");
  assert.equal(readLink("http://a.b"), "http://a.b");
  for (const no of ["javascript:alert(1)", "two words", "word", "data:text/html,x", ""]) assert.equal(readLink(no), undefined, no);
});
test("times are those of this computer, and come back the same", () => {
  const at = readTime("2026-12-31 14:30")!;
  assert.equal(timeText(at), "2026-12-31T14:30");
  assert.equal(readTime("2026-02-31 10:00"), undefined);
  assert.equal(readTime("2026-12-31 25:00"), undefined);
});
test("every type as text and back", () => {
  const cells: [ColumnKind, Parameters<typeof asText>[1]][] = [["Text", { Text: "a\nb" }], [{ Number: { decimals: 1, unit: "kg" } }, { Number: 1234.25 }], ["Checkbox", { Yes: true }], ["Checkbox", undefined], ["Day", { Text: "2026-12-31" }], ["Time", { Time: readTime("2026-12-31 14:30")! }], ["Choice", { Text: "y" }], ["Choices", { Many: ["x"] }], ["People", { Many: ["a"] }], ["Link", { Text: "https://a.b/c" }]];
  for (const [kind, cell] of cells) {
    const r = read(column(kind), asText(column(kind), cell, names), names);
    assert.equal("problem" in r, false, JSON.stringify(kind));
    assert.equal(sameCell((r as { cell?: never }).cell, cell), true, JSON.stringify(kind));
  }
  assert.deepEqual(read(column("Choices"), "Open, New", names), { cell: { Many: ["x"] }, missing: ["New"] });
  assert.equal("problem" in read(column("People"), "Ben", names), true);
  assert.equal("problem" in read(column("EditedAt"), "2026-12-31", names), true);
  assert.equal(show(column({ Number: { decimals: 2, unit: "€" } }), { Number: 1234.5 }, names), "1,234.50 €");
  // Never another number than the real one.
  assert.equal(show(column({ Number: { decimals: 0, unit: "" } }), { Number: 1.5 }, names), "1.5");
  assert.equal(showTotal(column("Checkbox"), "percent_checked", { Number: 33.333333 }), "33.3%");
});
test("filters go through the editor unchanged", () => {
  const columns = [column("Text", "t"), column("Choice", "c")];
  const f = { Any: [{ One: { column: "t", how: "contains", value: { Fixed: { Text: "a" } } } }, { All: [{ One: { column: "c", how: "any_of", value: { Fixed: { Many: ["x", "y"] } } } }, { One: { column: "t", how: "empty", value: null } }] }] };
  assert.deepEqual(toFilter(toParts(f, columns)), f);
  assert.equal(countOf(f), 3);
  assert.deepEqual(toParts({ One: { column: "c", how: "is", value: { Fixed: { Text: "x" } } } }, columns).parts, [{ field: "c", how: "any_of", value: { Fixed: { Text: "x" } } }]);
  // What is not finished hides nothing.
  assert.equal(toFilter({ all: true, parts: [{ field: "t", how: "is" }, { field: "t", how: "is", value: { Fixed: { Text: " " } } }, { all: false, parts: [] }] }), null);
  assert.equal(howsFor("Files").length, 2);
  assert.equal(JSON.stringify(inDays("f", "t", "2026-12-01", "2026-12-31")).includes("Any"), true);
});
test("into another group", () => {
  assert.deepEqual(regrouped(column("Choices"), null, { Many: ["x", "z"] }, { Text: "x" }, { Text: "y" }), { Many: ["z", "y"] });
  assert.deepEqual(regrouped(column("Choices"), null, { Many: ["x", "z"] }, { Text: "x" }, null), { Many: ["z"] });
  assert.equal(regrouped(column("Choice"), null, { Text: "x" }, { Text: "x" }, null), undefined);
  assert.equal(regrouped(column("Checkbox"), null, { Yes: true }, { Yes: true }, { Yes: false }), undefined);
  const time = readTime("2026-12-31 14:30")!;
  assert.deepEqual(regrouped(column("Time"), "day", { Time: time }, null, { Text: "2027-01-02" }), { Time: readTime("2027-01-02 14:30") });
  // In the same month already.
  assert.deepEqual(regrouped(column("Day"), "month", { Text: "2026-12-24" }, null, { Text: "2026-12-01" }), { Text: "2026-12-24" });
  assert.deepEqual(groupCells({ column: "C", by: null, hide_empty: false }, column("Choice"), { Text: "x" }), { C: { Text: "x" } });
  assert.deepEqual(groupCells({ column: "C", by: null, hide_empty: false }, column("CreatedBy"), { Text: "a" }), {});
  assert.equal(periodOf("2026-12-27", "week"), "2026-12-21");
  assert.equal(periodOf("2026-12-28", "week"), "2026-12-28");
  assert.equal(groupName(column("Day"), "month", { Text: "2026-12-01" }, names), "December 2026");
  assert.equal(groupName(column("Choice", "State"), null, null, names), "No State");
});
test("columns of a view", () => {
  const all = [column("Title", "n"), { ...column("Text", "b"), place: "a2" }, { ...column("Day", "a"), place: "a1" }];
  const view = { id: "v", name: "V", kind: "Table" as const, filter: null, sort: [], group: null, place: "a0", columns: [] };
  const ids = (columns: { column: string; width: number }[]) => shownColumns({ ...view, columns: columns.map((c) => ({ ...c, total: null })) }, all).map((s) => `${s.column.id}${s.width}`);
  assert.deepEqual(ids([]), ["n280", "a140", "b220"]);
  // The title is always there and first; one that was deleted is not.
  assert.deepEqual(ids([{ column: "b", width: 99 }, { column: "gone", width: 5 }]), ["n280", "b99"]);
  assert.equal("missing" in newKind("Board", all), true);
  assert.deepEqual(newKind("Calendar", all), { kind: { Calendar: { from: "a", to: null } } });
  assert.equal(problemOf({ ...view, kind: { Calendar: { from: "b", to: null } } }, all) === undefined, false);
  assert.equal(freeName("Table", ["Table", "Table 2"]), "Table 3");
});
