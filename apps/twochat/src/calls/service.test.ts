import test from "node:test";
import assert from "node:assert/strict";
import { CallCoordinator, CALL_RING_TTL_MS, type LiveKitCallGateway } from "./service.js";

const participant = (userId: string) => ({ userId, name: userId, video: true });
const fake = (): LiveKitCallGateway => ({
  ensureRoom: async () => {},
  endRoom: async () => {},
  participantToken: async ({ participant, roomName, ttlSeconds }) => `${roomName}:${participant.userId}:${ttlSeconds}`,
});

test("caller and invited recipient can join; recipient decline does not end caller ring", async () => {
  let now = 1_000;
  const calls = new CallCoordinator(fake(), () => now);
  const ring = await calls.invite("w", "dm", participant("alice"), ["bob"]);
  assert.equal(ring.expiresAt, new Date(now + CALL_RING_TTL_MS).toISOString());
  assert.equal(await calls.join("w", "dm", participant("carol")), null);
  const joined = await calls.join("w", "dm", participant("bob"));
  assert.equal(joined?.participantIdentity, "bob");
  assert.match(joined?.token ?? "", /:bob:900$/);
  assert.equal((await calls.leave("w", "dm", "bob"))?.recipients.length, 0);
  assert.ok(calls.status("w", "dm", "alice"));
  const alice = await calls.join("w", "dm", participant("alice"));
  assert.equal(alice?.participantIdentity, "alice");
});

test("expired invitation cannot mint a LiveKit token", async () => {
  let now = 0;
  const calls = new CallCoordinator(fake(), () => now);
  await calls.invite("w", "dm", participant("alice"), ["bob"]);
  now = CALL_RING_TTL_MS;
  assert.equal(await calls.join("w", "dm", participant("bob")), null);
  assert.equal(calls.status("w", "dm", "bob"), null);
});

test("recipient leaves their leg; only caller can end for everyone", async () => {
  const calls = new CallCoordinator(fake(), () => 0);
  await calls.invite("w", "dm", participant("alice"), ["bob"]);
  await calls.join("w", "dm", participant("bob"));
  assert.equal((await calls.leave("w", "dm", "bob"))?.recipients.length, 0);
  await assert.rejects(() => calls.leave("w", "dm", "bob"), /not_call_participant/);
  assert.equal((await calls.leave("w", "dm", "alice"))?.recipients.includes("bob"), false);
  assert.equal(calls.status("w", "dm", "bob"), null);
});
