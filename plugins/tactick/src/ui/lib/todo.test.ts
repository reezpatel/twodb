import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseTodo } from "./todo.js";

describe("todo quick-add", () => {
  it("keeps the parsed local calendar day, priority, labels and recurrence", () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const expected = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`;
    const parsed = parseTodo("Water plants tomorrow !! #home every week");
    assert.equal(parsed.title, "Water plants");
    assert.equal(parsed.dueDate, expected);
    assert.equal(parsed.priority, "high");
    assert.deepEqual(parsed.tags, ["home"]);
    assert.equal(parsed.recurrenceRule, "FREQ=WEEKLY;INTERVAL=1");
  });
});
