import { createHash } from "node:crypto";
import type { ConnectorRuntime } from "./types.js";
import { AttendeeError } from "./attendee-api.js";

export interface AttendeeBotState {
  state: string;
  transcriptionState: string;
  recordingState: string;
  lastEventAt: string | null;
  terminalAt: string | null;
}
export interface AttendeeParticipantCursor {
  after?: string;
  next?: string | null;
}
export interface AttendeePollState {
  version: 1;
  bots: Record<string, AttendeeBotState>;
  participants: Record<string, AttendeeParticipantCursor>;
  events: string[];
  botCursor: string | null;
  health: string;
  /** Successful start jobs distinguish an initialized project from a newly configured instance. */
  provisionedAt?: string;
  provisioning?: { jobId: string; startedAt: string };
}

interface PollConfig {
  runner: string;
  port: number;
  apiKey: string;
  storage: string;
}
export type PollRequest = (config: PollConfig, path: string) => Promise<any>;

const terminal = new Set(["ended", "fatal_error", "data_deleted"]);
const text = (value: unknown, max = 160) => String(value ?? "").slice(0, max);
/** Stable across poller restarts and delivery retries. Consumers deduplicate by this key. */
function eventKey(botId: string, kind: string, detail: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify([botId, kind, detail]))
    .digest("base64url");
}

async function deliver(rt: ConnectorRuntime, state: AttendeePollState, event: string, payload: Record<string, unknown>): Promise<void> {
  const key = String(payload.eventKey);
  if (state.events.includes(key)) return;
  // Persist intent before publishing: a process failure between these two calls can drop an
  // at-most-once live broadcast, but requested durable queues remain at-least-once. Consumers
  // must always deduplicate on eventKey, including when a delivery is retried.
  state.events = [...state.events, key].slice(-10_000);
  await rt.setState(state);
  await rt.emit(event, payload);
}

async function participantEvents(
  config: PollConfig,
  request: PollRequest,
  id: string,
  cursor: AttendeeParticipantCursor,
  emit: (event: Record<string, unknown>) => Promise<void>,
) {
  let next: string | null | undefined = cursor.next;
  let after = cursor.after;
  let pages = 0;
  let latest: { at: string } | null = null;
  do {
    const params = new URLSearchParams();
    if (next) params.set("cursor", next);
    else if (after) params.set("after", after);
    const page = await request(config, `/api/v1/bots/${id}/participant_events${params.size ? `?${params}` : ""}`);
    const rows = page?.results ?? [];
    for (const event of rows) {
      const eventType = text(event.event_type);
      if (!["join", "leave"].includes(eventType)) continue;
      const timestamp = Number(event.timestamp_ms);
      const occurredAt = Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : new Date().toISOString();
      const createdAt = Number.isFinite(Date.parse(event.created_at)) ? new Date(event.created_at).toISOString() : occurredAt;
      const payload = {
        botId: id,
        occurredAt,
        eventKey: eventKey(id, eventType, event.id),
        source: "attendee",
        participant: {
          id: text(event.id),
          participantId: text(event.participant_uuid),
          name: text(event.participant_name),
          userId: event.participant_user_uuid ? text(event.participant_user_uuid) : null,
          isHost: Boolean(event.participant_is_host),
        },
        eventType,
      };
      await emit(payload);
      if (!latest || createdAt > latest.at) latest = { at: createdAt };
    }
    next = page?.next ?? null;
    pages++;
  } while (next && pages < 20);
  // An exhausted page budget keeps its exact cursor. Do not advance `after` until all
  // pages are drained, otherwise the next tick would skip the remaining events.
  return next ? { after, next } : { after: latest ? new Date(Date.parse(latest.at) - 1000).toISOString() : after, next: null };
}

export async function pollAttendee(rt: ConnectorRuntime, state: AttendeePollState, request?: PollRequest): Promise<void> {
  const host = rt.host;
  if (!host) return;
  const provisioned = Boolean(state.provisioning || state.provisionedAt);
  if (!provisioned || state.health === "stopped") {
    if (!provisioned) {
      if (state.health !== "start_required") {
        state.health = "start_required";
        await rt.setState(state);
      }
      await rt.setStatus("action_required", "Run attendee_start to provision the private Attendee deployment");
    }
    return;
  }
  const config: PollConfig = {
    runner: rt.config.runner,
    port: Number(rt.config.port || 18080),
    apiKey: rt.config.apiKey,
    storage: rt.config.storageMode || "managed",
  };
  const call: PollRequest =
    request ??
    (async (options, path) => {
      const { attendeeRequest, publicPage } = await import("./attendee-api.js");
      const result = await attendeeRequest(host!, options.runner, options.port, options.apiKey, { path });
      // Attendee returns absolute next URLs. Poll requests use the cursor value only.
      const parsed = publicPage(result);
      return { results: parsed.results, next: parsed.nextCursor };
    });
  if (state.provisioning) {
    const job = (await host.bridge("dispatch", "jobs.get", { id: state.provisioning.jobId })) as { status?: string; exitCode?: number | null };
    if (job.status === "running") {
      if (Date.now() - Date.parse(state.provisioning.startedAt) > 30 * 60_000)
        throw new AttendeeError("Attendee provisioning has exceeded 30 minutes; inspect the Dispatch job without exposing its environment", 502);
      return;
    }
    if (job.status !== "completed" || job.exitCode !== 0) {
      delete state.provisioning;
      await rt.setState(state);
      await rt.setStatus("error", "Attendee provisioning failed; inspect the Dispatch job safely");
      throw new AttendeeError("Attendee provisioning failed; inspect the Dispatch job without printing its environment", 502);
    }
    delete state.provisioning;
    state.provisionedAt = state.provisionedAt ?? new Date().toISOString();
    await rt.setState(state);
  }
  // Refresh the current first page every tick and resume the bounded historical scan.
  // Attendee orders this endpoint by created_at, so retained terminal bots must not prevent
  // an active bot on a later page from being observed.
  const bots: any[] = [];
  let botNext = state.botCursor;
  for (let pageNumber = 0; pageNumber < 20; pageNumber++) {
    const params = botNext ? `?cursor=${encodeURIComponent(botNext)}` : "";
    const page = await call(config, `/api/v1/bots${params}`);
    bots.push(...(Array.isArray(page?.results) ? page.results : []));
    botNext = page?.next ?? null;
    if (!botNext) break;
  }
  state.botCursor = botNext;
  const seen = new Set<string>();
  for (const bot of bots) {
    const id = text(bot.id);
    if (!/^bot_/.test(id)) continue;
    seen.add(id);
    const current: AttendeeBotState = {
      state: text(bot.state),
      transcriptionState: text(bot.transcription_state),
      recordingState: text(bot.recording_state),
      lastEventAt: bot.events?.at(-1)?.created_at ?? null,
      terminalAt: terminal.has(bot.state) ? (state.bots[id]?.terminalAt ?? new Date().toISOString()) : null,
    };
    const previous = state.bots[id];
    const lastEvent = bot.events?.at(-1);
    const base = { botId: id, occurredAt: lastEvent?.created_at ?? new Date().toISOString(), source: "attendee" };
    if (!previous || previous.state !== current.state || previous.lastEventAt !== current.lastEventAt) {
      await deliver(rt, state, "attendee.bot.state_changed", {
        ...base,
        eventKey: eventKey(id, "state", [current.state, current.lastEventAt]),
        previousState: previous?.state ?? null,
        state: current.state,
        event: lastEvent ? { type: lastEvent.type, subType: lastEvent.sub_type ?? null } : null,
        transcriptionState: current.transcriptionState,
        recordingState: current.recordingState,
        metadata: { present: Boolean(bot.metadata && typeof bot.metadata === "object" && Object.keys(bot.metadata).length) },
      });
    }
    if (current.recordingState === "complete" && previous?.recordingState !== "complete") {
      await deliver(rt, state, "attendee.bot.recording_ready", {
        ...base,
        eventKey: eventKey(id, "recording", current.recordingState),
        recordingState: current.recordingState,
        artifact: { botId: id, retrievalTool: "get_recording" },
      });
    }
    if (current.transcriptionState === "complete" && previous?.transcriptionState !== "complete") {
      await deliver(rt, state, "attendee.bot.transcription_completed", {
        ...base,
        eventKey: eventKey(id, "transcription", current.transcriptionState),
        transcriptionState: current.transcriptionState,
      });
    }
    if (current.state === "fatal_error" && previous?.state !== "fatal_error") {
      await deliver(rt, state, "attendee.bot.failed", {
        ...base,
        eventKey: eventKey(id, "failed", current.lastEventAt),
        event: lastEvent ? { type: text(lastEvent.type), subType: text(lastEvent.sub_type) } : null,
        diagnostic: "Bot entered fatal_error; inspect its event metadata through get_bot",
      });
    }
    state.bots[id] = current;
    const isActive = !terminal.has(current.state) || !current.terminalAt || Date.now() - Date.parse(current.terminalAt) < 5 * 60_000;
    if (isActive && current.state !== "scheduled" && current.state !== "ready") {
      const cursor = state.participants[id] ?? {};
      state.participants[id] = await participantEvents(config, call, id, cursor, async (event) => {
        const type = event.eventType === "leave" ? "attendee.participant.left" : "attendee.participant.joined";
        await deliver(rt, state, type, event);
      });
    }
  }
  // Bound all retained metadata. Five-minute terminal grace permits late participant events
  // and artifact readiness without turning every historical bot into a permanent poll target.
  for (const [id, bot] of Object.entries(state.bots)) {
    if (bot.terminalAt && Date.now() - Date.parse(bot.terminalAt) > 24 * 3600_000) {
      delete state.bots[id];
      delete state.participants[id];
    }
  }
  const health = `running:${config.storage}`;
  if (state.health !== health) {
    await deliver(rt, state, "attendee.connector.health_changed", {
      botId: null,
      occurredAt: new Date().toISOString(),
      eventKey: eventKey("connector", "health", health),
      source: "attendee",
      state: "running",
      storage: config.storage,
      runner: config.runner,
    });
    state.health = health;
  }
  await rt.setState(state);
  await rt.setStatus("running", null);
}
