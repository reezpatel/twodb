import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Effect, Schema } from "effect";
import type { DiagramRequest as DiagramReq, ErdRequest as ErdReq, ProcessRequest as ProcessReq } from "../../shared/dto.js";
import * as D from "../domain.js";
import { buildDiagram } from "./diagram.js";
import { buildErd } from "./erd.js";
import { buildProcess } from "./process.js";
import { parseMermaid } from "./mermaid.js";
import { resolveIcon, searchIcons } from "../icons.js";
import type { Item } from "../../shared/model.js";


async function decode<T>(schema: Schema.Schema<T, any, any>, input: unknown): Promise<T> {
  return Effect.runPromise(Schema.decodeUnknown(schema as any)(input) as any) as Promise<T>;
}

/** vitest `toMatchObject`: recursive subset match. */
function assertMatches(actual: unknown, expected: Record<string, unknown>) {
  for (const [key, value] of Object.entries(expected)) {
    const field = (actual as Record<string, unknown>)[key];
    if (value && typeof value === "object" && !Array.isArray(value)) assertMatches(field, value as Record<string, unknown>);
    else assert.deepStrictEqual(field, value, `field "${key}"`);
  }
}
const DiagramRequest: Schema.Schema<DiagramReq, any, any> = D.DiagramRequest as any;
const ErdRequest: Schema.Schema<ErdReq, any, any> = D.ErdRequest as any;
const ProcessRequest: Schema.Schema<ProcessReq, any, any> = D.ProcessRequest as any;

const creates = (ops: { op: string }[]) => ops.filter((o) => o.op === "create").length;

describe("icons", () => {
  it("finds aws and gcp icons", () => {
    assert.strictEqual(resolveIcon("logos:aws-lambda"), "logos:aws-lambda");
    assert.strictEqual(resolveIcon("aws lambda"), "logos:aws-lambda");
    assert.strictEqual(searchIcons("bigquery", { set: "gcp" })[0]!.id, "gcp:bigquery");
    assert.match(resolveIcon("postgres") ?? "", /^logos:postgres/);
  });
});

describe("diagram builder", () => {
  it("lays out nested groups with edges", async () => {
    const req = await decode(DiagramRequest, {
      groups: [
        { key: "vpc", title: "VPC", style: "aws-vpc" },
        { key: "priv", title: "Private", style: "aws-subnet-private", parent: "vpc" },
      ],
      nodes: [
        { key: "web", label: "Web", icon: "logos:react" },
        { key: "api", label: "API", icon: "aws lambda", parent: "priv" },
        { key: "db", label: "DB", shape: "cylinder", parent: "priv" },
      ],
      edges: [
        { from: "web", to: "api", label: "HTTPS", step: 1 },
        { from: "api", to: "db", kind: "async" },
      ],
    });
    const plan = await buildDiagram(req, []);
    assert.strictEqual(plan.created, 7);
    assert.deepStrictEqual(plan.warnings, []);
    // parents are created before children
    const order = plan.ops.map((o) => (o.op === "create" ? o.item.key : ""));
    assert.ok(order.indexOf("vpc") < order.indexOf("priv"));
    assert.ok(order.indexOf("priv") < order.indexOf("api"));
    const vpc = plan.ops.find((o) => o.op === "create" && o.item.key === "vpc");
    assert.ok(vpc && vpc.op === "create" && (vpc.item.width ?? 0) > 200);
  });

  it("merge updates by key and keeps pinned positions", async () => {
    const req = await decode(DiagramRequest, {
      nodes: [
        { key: "a", label: "A" },
        { key: "b", label: "B" },
      ],
    });
    const first = await buildDiagram(req, []);
    const items: Item[] = first.ops.flatMap((o) =>
      o.op === "create"
        ? [
            {
              ...o.item,
              id: o.item.id!,
              boardId: "b",
              key: o.item.key ?? null,
              parentId: null,
              width: 1,
              height: 1,
              zIndex: 0,
              locked: false,
              pinned: o.item.key === "a",
              version: 1,
              data: o.item.data,
              createdBy: "x",
              updatedBy: "x",
              createdAt: "",
              updatedAt: "",
              x: 500,
              y: 500,
            } as Item,
          ]
        : [],
    );
    const again = await buildDiagram(req, items);
    assert.strictEqual(creates(again.ops), 0);
    const upA = again.ops.find((o) => o.op === "update" && o.id === items[0]!.id);
    const upB = again.ops.find((o) => o.op === "update" && o.id === items[1]!.id);
    assert.strictEqual(upA && upA.op === "update" && "x" in upA.patch, false);
    assert.strictEqual(upB && upB.op === "update" && "x" in upB.patch, true);
  });

  it("warns on unknown icon/shape/endpoint", async () => {
    const plan = await buildDiagram(
      await decode(DiagramRequest, { nodes: [{ key: "a", label: "A", icon: "zzzzqqq", shape: "nope" }], edges: [{ from: "a", to: "ghost" }] }),
      [],
    );
    assert.strictEqual(plan.warnings.length, 3);
    assert.strictEqual(creates(plan.ops), 1);
  });
});

describe("erd builder", () => {
  it("derives relations from fk and sets cardinality", async () => {
    const plan = await buildErd(
      await decode(ErdRequest, {
        entities: [
          {
            key: "users",
            columns: [
              { name: "id", type: "uuid", pk: true },
              { name: "email", type: "text", unique: true },
            ],
          },
          {
            key: "orders",
            columns: [
              { name: "id", type: "uuid", pk: true },
              { name: "user_id", type: "uuid", fk: "users.id" },
            ],
          },
        ],
      }),
      [],
    );
    assert.deepStrictEqual(plan.warnings, []);
    const edge = plan.ops.find((o) => o.op === "create" && o.item.type === "edge");
    assertMatches(edge && edge.op === "create" && edge.item.data, {
      kind: "relation",
      cardinality: { from: "zero_or_many", to: "one" },
      from: { handle: "user_id" },
      to: { handle: "id" },
    });
  });
});

describe("process builder", () => {
  it("places steps inside lanes inside a pool", async () => {
    const plan = await buildProcess(
      await decode(ProcessRequest, {
        lanes: [
          { key: "cust", title: "Customer" },
          { key: "ops", title: "Ops" },
        ],
        steps: [
          { key: "s", lane: "cust", label: "Start", shape: "terminator" },
          { key: "t", lane: "ops", label: "Review", shape: "task" },
          { key: "d", lane: "ops", label: "OK?", shape: "decision" },
        ],
        flows: [
          { from: "s", to: "t" },
          { from: "t", to: "d" },
          { from: "d", to: "s", label: "no" },
        ],
      }),
      [],
    );
    const get = (k: string) => plan.ops.find((o) => o.op === "create" && o.item.key === k);
    assert.ok(get("pool"));
    const t = get("t");
    assert.strictEqual(t && t.op === "create" && t.item.parentId, plan.keyToId["lane:ops"]);
    const s = get("s"),
      d = get("d");
    // back-edge (d -> s) must not push s to the right of d
    assert.ok(s && d && s.op === "create" && d.op === "create" && (s.item.x ?? 0) < (d.item.x ?? 0));
  });
});

describe("mermaid import", () => {
  it("parses flowcharts with shapes, labels and subgraphs", () => {
    const m = parseMermaid(`flowchart LR
      subgraph backend [Backend]
        A[API] -->|calls| B[(DB)]
      end
      C{Ok?} -- yes --> A
      C -.-> D([End])
      A & B --> E`);
    assert.strictEqual(m.type, "flowchart");
    if (m.type !== "flowchart") return;
    assert.strictEqual(m.diagram.direction, "LR");
    assertMatches(m.diagram.groups[0], { key: "backend", title: "Backend" });
    const byKey = Object.fromEntries(m.diagram.nodes.map((n) => [n.key, n]));
    assertMatches(byKey.B, { shape: "database", parent: "backend" });
    assertMatches(byKey.C, { shape: "decision" });
    assertMatches(byKey.D, { shape: "terminator" });
    assert.ok(m.diagram.edges.some((e: any) => e.from === "A" && e.to === "B" && e.label === "calls"));
    assert.ok(m.diagram.edges.some((e: any) => e.from === "C" && e.to === "A" && e.label === "yes"));
    assert.ok(m.diagram.edges.some((e: any) => e.from === "C" && e.to === "D" && e.dashed === true));
    assert.strictEqual(m.diagram.edges.filter((e) => e.to === "E").length, 2);
  });

  it("parses erDiagram", () => {
    const m = parseMermaid(`erDiagram
      CUSTOMER ||--o{ ORDER : places
      CUSTOMER {
        int id PK
        string name
      }
      ORDER {
        int id PK
        int customer_id FK
      }`);
    assert.strictEqual(m.type, "erDiagram");
    if (m.type !== "erDiagram") return;
    assert.deepStrictEqual(m.erd.entities.map((e) => e.key), ["CUSTOMER", "ORDER"]);
    assertMatches(m.erd.relations[0], {
      from: "ORDER.customer_id",
      to: "CUSTOMER.id",
      label: "places",
      cardinality: { from: "zero_or_many", to: "one" },
    });
  });

  it("rejects unsupported types with guidance", () => {
    assert.throws(() => parseMermaid("sequenceDiagram\nA->>B: hi"), /Unsupported/);
  });
});
