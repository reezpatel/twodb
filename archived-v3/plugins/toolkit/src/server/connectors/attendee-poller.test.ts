import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { pollAttendee, type AttendeePollState, type PollRequest } from "./attendee-poller.js";
import type { ConnectorRuntime } from "./types.js";

const state = (): AttendeePollState => ({
  version: 1,
  bots: {},
  participants: {},
  events: [],
  botCursor: null,
  health: "unknown",
  provisionedAt: "2026-01-01T00:00:00Z",
});
const bot = (overrides: Record<string, unknown> = {}) => ({
  id: "bot_test",
  meeting_url: "https://meet.example/join?password=secret",
  state: "joined_recording",
  transcription_state: "in_progress",
  recording_state: "in_progress",
  metadata: { meetingTitle: "Private meeting", transcript: "must never be emitted" },
  events: [{ type: "join", sub_type: null, created_at: "2026-01-01T00:00:00Z" }],
  ...overrides,
});
function runtime(initial = state(), overrides: Partial<ConnectorRuntime> = {}) {
  const events: Array<{ event: string; payload: any }> = [];
  const statuses: string[] = [];
  let saved = structuredClone(initial);
  const rt = {
    config: { runner: "private", port: "18080", apiKey: "api-secret", storageMode: "managed" },
    host: { bridge: async () => ({}) },
    getState: async () => saved,
    setState: async (state: unknown) => {
      saved = structuredClone(state) as AttendeePollState;
    },
    emit: async (event: string, payload: unknown) => {
      events.push({ event, payload });
    },
    setStatus: async (status: string, message?: string | null) => {
      statuses.push(`${status}:${message ?? ""}`);
    },
    ...overrides,
  } as unknown as ConnectorRuntime;
  return { rt, events, statuses, saved: () => saved };
}

void describe("Attendee metadata poller", () => {
  void it("does not contact an unprovisioned API and resumes after start completes", async () => {
    const initial = state();
    delete initial.provisionedAt;
    const { rt, statuses } = runtime(initial, {
      host: {
        bridge: async (_target: string, method: string) => {
          assert.equal(method, "jobs.get");
          return { status: "completed", exitCode: 0 };
        },
      } as unknown as ConnectorRuntime["host"],
    });
    const request: PollRequest = async () => {
      assert.ok(rt.getState && (await rt.getState<AttendeePollState>())?.provisionedAt);
      return { results: [], next: null };
    };
    await pollAttendee(rt, initial, request);
    assert.equal(statuses[0], "action_required:Run attendee_start to provision the private Attendee deployment");
    assert.equal(initial.health, "start_required");
    initial.provisioning = { jobId: "job-1", startedAt: new Date().toISOString() };
    await pollAttendee(rt, initial, request);
    assert.ok(initial.provisionedAt);
    assert.equal(initial.provisioning, undefined);
    assert.equal(statuses.at(-1), "running:");
  });

  void it("emits safe lifecycle/artifact metadata and join/leave events", async () => {
    const { rt, events } = runtime();
    const request: PollRequest = async (_config, path) => {
      if (path === "/api/v1/bots") return { results: [bot({ state: "ended", recording_state: "complete", transcription_state: "complete" })], next: null };
      return {
        results: [
          {
            id: "pe_1",
            event_type: "join",
            participant_name: "Ada",
            participant_uuid: "par_1",
            participant_is_host: true,
            timestamp_ms: 1767225600000,
            event_data: { chat: "do not broadcast" },
          },
          { id: "pe_2", event_type: "speech_start", participant_name: "Ada", participant_uuid: "par_1", timestamp_ms: 1767225601000 },
          { id: "pe_3", event_type: "leave", participant_name: "Ada", participant_uuid: "par_1", participant_is_host: true, timestamp_ms: 1767225602000 },
        ],
        next: null,
      };
    };
    await pollAttendee(rt, state(), request);
    assert.deepEqual(
      events.map((event) => event.event),
      [
        "attendee.bot.state_changed",
        "attendee.bot.recording_ready",
        "attendee.bot.transcription_completed",
        "attendee.participant.joined",
        "attendee.participant.left",
        "attendee.connector.health_changed",
      ],
    );
    assert.equal(events[3]?.payload.participant.name, "Ada");
    assert.equal(events[4]?.payload.participant.isHost, true);
    for (const event of events) {
      assert.ok(event.payload.eventKey);
      assert.equal(event.payload.source, "attendee");
      assert.ok(event.payload.occurredAt);
    }
    const serialized = JSON.stringify(events);
    assert.ok(!serialized.includes("must never be emitted"));
    assert.ok(!serialized.includes("do not broadcast"));
    assert.ok(!serialized.includes("meet.example"));
    assert.ok(!serialized.includes("recordingUrl"));
  });

  void it("deduplicates lifecycle and participant events across ticks", async () => {
    const initial = state();
    const { rt, events } = runtime(initial);
    const request: PollRequest = async (_config, path) =>
      path === "/api/v1/bots"
        ? { results: [bot()], next: null }
        : { results: [{ id: "pe_1", event_type: "join", participant_name: "Ada", participant_uuid: "par_1", timestamp_ms: 1767225600000 }], next: null };
    await pollAttendee(rt, initial, request);
    const count = events.length;
    await pollAttendee(rt, initial, request);
    assert.equal(events.length, count);
    assert.equal(events.filter((event) => event.event === "attendee.participant.joined").length, 1);
    assert.equal(initial.events.length, new Set(initial.events).size);
  });

  void it("does not advance beyond an unfinished participant page", async () => {
    const initial = state();
    initial.bots.bot_test = {
      state: "joined_recording",
      transcriptionState: "in_progress",
      recordingState: "in_progress",
      lastEventAt: "2026-01-01T00:00:00Z",
      terminalAt: null,
    };
    initial.health = "running:managed";
    const { rt } = runtime(initial);
    const paths: string[] = [];
    await pollAttendee(rt, initial, async (_config, path) => {
      paths.push(path);
      if (path === "/api/v1/bots") return { results: [bot()], next: null };
      return {
        results: [{ id: "pe_1", event_type: "join", participant_name: "Ada", participant_uuid: "par_1", timestamp_ms: 1767225600000 }],
        next: "opaque-cursor",
      };
    });
    assert.equal(initial.participants.bot_test?.after, undefined);
    assert.equal(initial.participants.bot_test?.next, "opaque-cursor");
    assert.ok(paths.at(-1)?.includes("cursor=opaque-cursor"));
    assert.ok(!paths.at(-1)?.includes("after="));
  });

  void it("does not emit transcript or chat content when fetching bot state", async () => {
    const { rt, events } = runtime();
    await pollAttendee(rt, state(), async (_config, path) => {
      assert.ok(!path.includes("transcript"));
      assert.ok(!path.includes("chat_messages"));
      if (path === "/api/v1/bots")
        return {
          results: [
            bot({
              state: "fatal_error",
              events: [{ type: "fatal_error", sub_type: "ui", created_at: "2026-01-01T00:00:00Z", error: "sensitive-upstream-body" }],
            }),
          ],
          next: null,
        };
      return { results: [], next: null };
    });
    assert.ok(events.some((event) => event.event === "attendee.bot.failed"));
    assert.ok(!JSON.stringify(events).includes("sensitive-upstream-body"));
  });
});
