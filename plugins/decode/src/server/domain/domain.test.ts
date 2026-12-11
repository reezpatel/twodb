import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionStatus } from "./serializers.js";
import { normalizeContent, normalizeTitle, titleTaken } from "./memory.js";
import { scopeOf, skillApplies, validateScope } from "./skills.js";
import type { AgentRow, SessionRow, SkillRow } from "./rows.js";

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

test("memory helpers", () => {
  assert.deepEqual(normalizeTitle("  a   b "), { ok: true, title: "a b" });
  assert.equal(normalizeTitle("").ok, false);
  assert.equal(normalizeContent("x".repeat(20_001)).ok, false);
  const place = { level: "organization", directory_id: null, agent_id: null, session_id: null };
  const all = [{ id: "1", ...place, title: "Hello" }] as never;
  assert.equal(titleTaken(all, place, "hello"), true);
  assert.equal(titleTaken(all, place, "hello", "1"), false);
});

test("session status priority: attention > waiting > running", () => {
  const row = (o: Partial<SessionRow>) => ({ last_reply_at: null, last_viewed_at: null, ...o }) as SessionRow;
  const live = { running: true, ask: { askId: "a" } };
  assert.equal(sessionStatus(row({ last_reply_at: "2" , last_viewed_at: "1" }), live), "attention");
  assert.equal(sessionStatus(row({ last_reply_at: "2", last_viewed_at: "1" }), { running: true, ask: null }), "waiting");
  assert.equal(sessionStatus(row({ last_reply_at: "2", last_viewed_at: "3" }), { running: true, ask: null }), "running");
  assert.equal(sessionStatus(row({ last_reply_at: "2" }), undefined), "waiting");
  assert.equal(sessionStatus(row({ last_reply_at: "2", last_viewed_at: "2" }), { running: false, ask: null }), null);
});
