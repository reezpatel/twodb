import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHeaders, parseMcpServersJson, validateMcpScope, validUrl, mcpApplies } from "./mcp.js";
import { normalizeContent, normalizeTitle, titleTaken } from "./memory.js";
import { scopeOf, skillApplies, validateScope } from "./skills.js";
import type { AgentRow, McpServerRow, SessionRow, SkillRow } from "./rows.js";

const skill = (o: Partial<SkillRow>) => ({ scope_mode: "spaces", scope_all: 0, scope_ids_json: "[]", ...o }) as SkillRow;

test("skill scope + applicability", () => {
  assert.equal(validateScope({ mode: "spaces", all: false, ids: [] }), 'pick at least one space or choose "all"');
  assert.equal(validateScope({ mode: "types", all: false, ids: [] }), 'pick at least one agent type or choose "all"');
  assert.equal(validateScope({ mode: "global", all: false, ids: [] }), null);
  assert.deepEqual(scopeOf(skill({ scope_mode: "bogus" })), { mode: "global", all: true, ids: [] });
  const agent = { id: "a1", type: "persona" } as AgentRow;
  const session = { space_id: "s1" } as SessionRow;
  assert.equal(skillApplies(skill({ scope_ids_json: '["s1"]' }), agent, session), true);
  assert.equal(skillApplies(skill({ scope_ids_json: '["s2"]' }), agent, session), false);
  assert.equal(skillApplies(skill({ scope_mode: "agents", scope_ids_json: '["a1"]' }), agent, session), true);
  assert.equal(skillApplies(skill({ scope_mode: "types", scope_ids_json: '["directory"]' }), agent, session), false);
});

test("mcp parsing + validation", () => {
  assert.equal(validUrl("ftp://x"), null);
  assert.equal(validUrl(" https://x.io/mcp "), "https://x.io/mcp");
  assert.equal(parseHeaders([]), "invalid");
  assert.deepEqual(parseHeaders({ " A ": "b" }), { A: "b" });
  assert.equal(validateMcpScope({ mode: "directories", all: false, ids: [] }), 'pick at least one directory or choose "all"');
  const r = parseMcpServersJson({
    mcpServers: { ok: { type: "sse", url: "https://a.b/sse", headers: { k: "v" } }, local: { command: "x" }, "bad name": { url: "https://x" } },
  });
  assert.ok(!("error" in r));
  if (!("error" in r)) {
    assert.equal(r.drafts.length, 1);
    assert.equal(r.drafts[0]!.transport, "sse");
    assert.equal(r.skipped.length, 2);
  }
  assert.deepEqual(parseMcpServersJson("nope"), { error: "not valid JSON" });
  assert.deepEqual(parseMcpServersJson({}), { error: "no servers found" });
  const row = { enabled: 0, scope_mode: "global", scope_all: 1, scope_ids_json: "[]" } as McpServerRow;
  assert.equal(mcpApplies(row, { id: "a", type: "x" } as AgentRow, { space_id: "s", directory_id: null }), false);
});

test("memory helpers", () => {
  assert.deepEqual(normalizeTitle("  a   b "), { ok: true, title: "a b" });
  assert.equal(normalizeTitle("").ok, false);
  assert.equal(normalizeContent("x".repeat(20_001)).ok, false);
  const place = { level: "organization", directory_id: null, agent_id: null, session_id: null };
  const all = [{ id: "1", ...place, title: "Hello" }] as never;
  assert.equal(titleTaken(all, place, "hello"), true);
  assert.equal(titleTaken(all, place, "hello", "1"), false);
});
