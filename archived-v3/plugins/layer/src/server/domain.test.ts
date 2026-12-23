import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Effect, Schema } from "effect";
import * as D from "./domain.js";
import { parseItemData } from "./repository.js";

const decode = async <T>(schema: Schema.Schema<T, any, any>, input: unknown): Promise<T> =>
  Effect.runPromise(Schema.decodeUnknown(schema as any)(input) as any) as Promise<T>;

const parse = (t: any, d: unknown) => Effect.runPromise(parseItemData(t, d)) as Promise<Record<string, unknown>>;

describe("gateway path param inputs", () => {
  it("BoardIdInput prefers the injected param over a body id", async () => {
    assert.deepStrictEqual(await decode(D.BoardIdInput, { id: "from-body", param: "from-route" }), { id: "from-route" });
    assert.deepStrictEqual(await decode(D.BoardIdInput, { param: "from-route" }), { id: "from-route" });
    assert.deepStrictEqual(await decode(D.BoardIdInput, { id: "from-body" }), { id: "from-body" });
  });

  it("BoardItemIdInput maps param/param2 to id/itemId", async () => {
    assert.deepStrictEqual(await decode(D.BoardItemIdInput, { param: "board", param2: "item" }), { id: "board", itemId: "item" });
    assert.deepStrictEqual(await decode(D.BoardItemIdInput, { id: "board", itemId: "item" }), { id: "board", itemId: "item" });
  });

  it("BoardEventInput parses the seq (query params arrive as strings)", async () => {
    assert.deepStrictEqual(await decode(D.BoardEventInput, { param: "board", param2: "42" }), { id: "board", seq: 42 });
    assert.deepStrictEqual(await decode(D.BoardEventInput, { id: "board", seq: 7 }), { id: "board", seq: 7 });
    await assert.rejects(() => decode(D.BoardEventInput, { id: "board", param2: "not-a-number" }));
  });

  it("EventsInput defaults since to 0 and accepts string query values", async () => {
    assert.deepStrictEqual(await decode(D.EventsInput, { param: "board" }), { id: "board", since: 0 });
    assert.deepStrictEqual(await decode(D.EventsInput, { param: "board", since: "5" }), { id: "board", since: 5 });
  });

  it("DiagramRequest applies the legacy defaults", async () => {
    const req = await decode(D.DiagramRequest, { nodes: [{ key: "a", label: "A" }] });
    assert.strictEqual(req.mode, "merge");
    assert.strictEqual(req.direction, "LR");
    assert.deepStrictEqual(req.groups, []);
    assert.deepStrictEqual(req.edges, []);
  });

  it("item data validation applies per-type defaults", async () => {
    const sticky = await parse("sticky", {});
    assert.strictEqual(sticky.text, "");
    assert.strictEqual(sticky.color, "#fde68a");
    const edge = await parse("edge", { from: { itemId: "a" }, to: { itemId: "b" } });
    assert.strictEqual((edge as Record<string, unknown>).kind, "flow");
    assert.strictEqual((edge as Record<string, unknown>).routing, "orthogonal");
    await assert.rejects(() => parse("image", {}));
  });
});

