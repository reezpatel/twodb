import { randomBytes } from "node:crypto";
import {
  ActionRequiredError,
  type ConnectorCommand,
  type ConnectorField,
  type ConnectorHost,
  type ConnectorTemplate,
  type ConnectorRuntime,
  type HealthResult,
} from "./types.js";
import { attendeeRequest, AttendeeError, botId, dateParam, meetingUrl, objectParam, publicBot, publicPage, query } from "./attendee-api.js";
import { attendeeEnsureScript, attendeeStatusScript, attendeeStopScript, deploymentEnv, type AttendeeDeployment } from "./attendee-provision.js";
import { pollAttendee, type AttendeePollState } from "./attendee-poller.js";

export const ATTENDEE_IMAGE = "ghcr.io/noah-duncan/attendee:v1.113.0";
const DEFAULT_PORT = 18080;
const DEFAULT_MAX_BOTS = 2;

function numberConfig(config: Record<string, string>, key: string, fallback: number, min: number, max: number): number {
  const value = Number(config[key] || fallback);
  if (!Number.isInteger(value) || value < min || value > max) throw new AttendeeError(`${key} must be an integer between ${min} and ${max}`, 400);
  return value;
}

export function resolveAttendee(
  config: Record<string, string>,
): AttendeeDeployment & { apiKey: string; storage: "managed" | "external"; deepgramApiKey: string } {
  const runner = config.runner?.trim();
  if (!runner) throw new AttendeeError("Select a Dispatch runner", 400);
  const instanceKey = config.instanceKey?.trim();
  if (!/^[a-z0-9-]{3,40}$/.test(instanceKey ?? "")) throw new AttendeeError("Instance key is not initialized", 400);
  if (!config.apiKey) throw new AttendeeError("Attendee project API key is not initialized", 400);
  const storage = config.storageMode === "external" ? "external" : "managed";
  if (storage === "external") {
    if (!config.externalEndpoint || !config.externalBucket || !config.externalAccessKeyId || !config.externalSecretAccessKey)
      throw new AttendeeError("External storage needs an endpoint, bucket, access key, and secret access key", 400);
    try {
      const endpoint = new URL(config.externalEndpoint);
      if (!["http:", "https:"].includes(endpoint.protocol) || endpoint.username || endpoint.password) throw new Error();
    } catch {
      throw new AttendeeError("External storage endpoint must be an absolute HTTP(S) URL", 400);
    }
  }
  const image = config.image?.trim() || ATTENDEE_IMAGE;
  if (!/^[a-zA-Z0-9][\w./:@-]*$/.test(image)) throw new AttendeeError("Invalid Attendee image", 400);
  const botMemory = config.botMemory?.trim() || "2g";
  if (!/^[1-9]\d*(?:[kmg])?$/i.test(botMemory)) throw new AttendeeError("botMemory must be a container memory limit such as 2g", 400);
  const port = numberConfig(config, "port", DEFAULT_PORT, 1024, 65535);
  const dbPort = numberConfig(config, "dbPort", 55433, 1024, 65535);
  const redisPort = numberConfig(config, "redisPort", 56379, 1024, 65535);
  if (new Set([port, dbPort, redisPort]).size !== 3) throw new AttendeeError("API, PostgreSQL, and Redis ports must be distinct", 400);
  return {
    runner,
    key: instanceKey,
    port,
    dbPort,
    redisPort,
    image,
    maxBots: numberConfig(config, "maxBots", DEFAULT_MAX_BOTS, 1, 32),
    maxUptimeSeconds: numberConfig(config, "maxUptimeSeconds", 4 * 3600, 60, 24 * 3600),
    botMemory,
    storage,
    apiKey: config.apiKey,
    deepgramApiKey: config.deepgramApiKey ?? "",
    djangoSecret: config.djangoSecret ?? "",
    encryptionKey: config.encryptionKey ?? "",
    postgresPassword: config.postgresPassword ?? "",
    s3Endpoint: config.managedEndpoint || config.externalEndpoint || "",
    s3Region: config.externalRegion || config.managedRegion || "us-east-1",
    s3Bucket: config.externalBucket || "attendee",
    s3AccessKey: config.externalAccessKeyId || config.managedAccessKeyId || "",
    s3Secret: config.externalSecretAccessKey || config.managedSecretAccessKey || "",
  };
}

async function storageConfig(config: Record<string, string>, host: ConnectorHost): Promise<Record<string, string>> {
  if (config.storageMode === "external") return config;
  if (!host || host.instanceId === "new") return config;
  const issued = await host.recordingStorage.issue(host.instanceId);
  let endpoint = issued.endpoint;
  if (config.runnerStorageEndpoint) {
    const base = new URL(config.runnerStorageEndpoint);
    if (!["http:", "https:"].includes(base.protocol) || base.username || base.password)
      throw new AttendeeError("runnerStorageEndpoint must be an HTTP(S) origin without credentials", 400);
    const target = new URL(issued.endpoint);
    target.protocol = base.protocol;
    target.host = base.host;
    endpoint = target.href;
  }
  return {
    ...config,
    managedEndpoint: endpoint,
    managedRegion: issued.region,
    managedAccessKeyId: issued.accessKeyId,
    managedSecretAccessKey: issued.secretAccessKey,
  };
}

async function startDeployment(
  config: Record<string, string>,
  host: ConnectorHost,
): Promise<{ jobId: string; deployment: ReturnType<typeof resolveAttendee> }> {
  const deployment = resolveAttendee(await storageConfig(config, host));
  const result = (await host.bridge("dispatch", "jobs.create", {
    runnerId: deployment.runner,
    resourceId: `attendee:${deployment.key}`,
    command: attendeeEnsureScript,
    env: deploymentEnv(deployment),
  })) as { id?: unknown };
  if (!result?.id) throw new AttendeeError("Dispatch did not create an Attendee provisioning job", 502);
  return { jobId: String(result.id), deployment };
}

function requireConfirmation(params: Record<string, unknown>, action: string): void {
  if (params.confirmed !== true) throw new AttendeeError(`${action} requires confirmed=true after the user explicitly approves this exact operation`, 409);
}

function settings(params: Record<string, unknown>): Record<string, unknown> {
  const format = params.recordingFormat === undefined ? "mp4" : String(params.recordingFormat);
  if (!["mp4", "mp3", "none"].includes(format)) throw new AttendeeError("recordingFormat must be mp4, mp3, or none", 400);
  const transcription = params.transcription === undefined ? true : params.transcription;
  if (typeof transcription !== "boolean") throw new AttendeeError("transcription must be true or false", 400);
  return { recording_settings: { format }, ...(transcription ? {} : { transcription_settings: { enabled: false } }) };
}

function pagination(params: Record<string, unknown>): { cursor?: string } {
  const cursor = params.cursor === undefined ? undefined : String(params.cursor);
  if (cursor && cursor.length > 4096) throw new AttendeeError("cursor is too long", 400);
  return { cursor };
}

const fields: ConnectorField[] = [
  {
    key: "runner",
    label: "Dispatch runner",
    type: "select",
    required: true,
    help: "Runner with a working Docker or Podman daemon. Attendee is bound to loopback and only reachable through Toolkit.",
    emptyHelp: "Enroll a runner in Dispatch first.",
  },
  {
    key: "storageMode",
    label: "Recording storage",
    type: "select",
    required: true,
    help: "TwoDB managed storage uses an isolated S3-compatible prefix; external storage uses your own recording-scoped credentials.",
  },
  { key: "port", label: "Private API port", optional: true, placeholder: String(DEFAULT_PORT) },
  {
    key: "dbPort",
    label: "Private PostgreSQL port",
    optional: true,
    placeholder: "55433",
    help: "Host-networked Attendee uses a dedicated loopback port; choose a free port for each instance.",
  },
  { key: "redisPort", label: "Private Redis port", optional: true, placeholder: "56379" },
  {
    key: "runnerStorageEndpoint",
    label: "Runner-reachable managed storage endpoint",
    optional: true,
    help: "Only needed when the Console public URL is not reachable from this runner. Example: https://console.example.internal. Scope path and credentials stay unchanged.",
  },
  { key: "image", label: "Attendee image", optional: true, placeholder: ATTENDEE_IMAGE },
  { key: "maxBots", label: "Maximum concurrent bots", optional: true, placeholder: String(DEFAULT_MAX_BOTS) },
  { key: "maxUptimeSeconds", label: "Default maximum bot runtime (seconds)", optional: true, placeholder: String(4 * 3600) },
  { key: "botMemory", label: "Memory per bot", optional: true, placeholder: "2g" },
  {
    key: "deepgramApiKey",
    label: "Deepgram API key",
    secret: true,
    optional: true,
    help: "Optional. Stored encrypted and provisioned into this Attendee project. Leave blank when transcription is disabled.",
  },
  { key: "externalEndpoint", label: "External S3 endpoint", optional: true },
  { key: "externalRegion", label: "External S3 region", optional: true, placeholder: "us-east-1" },
  { key: "externalBucket", label: "External S3 bucket", optional: true },
  { key: "externalAccessKeyId", label: "External S3 access key", secret: true, optional: true },
  { key: "externalSecretAccessKey", label: "External S3 secret", secret: true, optional: true },
  {
    key: "instanceKey",
    label: "Deployment key",
    optional: true,
    help: "Generated once. The database volume and all encryption/API secrets are retained across updates.",
  },
  { key: "apiKey", label: "Attendee API key", secret: true, optional: true },
  { key: "djangoSecret", label: "Django secret", secret: true, optional: true },
  { key: "encryptionKey", label: "Credentials encryption key", secret: true, optional: true },
  { key: "postgresPassword", label: "PostgreSQL password", secret: true, optional: true },
  { key: "managedEndpoint", label: "Managed storage endpoint", optional: true },
  { key: "managedRegion", label: "Managed storage region", optional: true },
  { key: "managedAccessKeyId", label: "Managed storage access key", secret: true, optional: true },
  { key: "managedSecretAccessKey", label: "Managed storage secret", secret: true, optional: true },
];

const botIdParam = { type: "string" as const, description: "Attendee bot ID (bot_…)", required: true };
const cursorParam = { type: "string" as const, description: "Pagination cursor returned as nextCursor by the previous request" };
const commands: ConnectorCommand[] = [
  {
    name: "list_bots",
    description: "List this Attendee project's bots with safe state/time/deduplication filters. Does not return meeting URLs or content.",
    params: {
      cursor: cursorParam,
      state: { type: "string", description: "Optional Attendee state filter" },
      joinAtAfter: { type: "date", description: "Only bots scheduled after this ISO timestamp" },
      joinAtBefore: { type: "date", description: "Only bots scheduled before this ISO timestamp" },
      deduplicationKey: { type: "string", description: "Optional idempotency/deduplication key" },
    },
  },
  {
    name: "create_bot",
    description:
      "Create a real meeting bot. Ask the user to approve the meeting, bot name, recording intent, and schedule immediately before calling; confirmed=true is mandatory. Never call speculatively.",
    params: {
      meetingUrl: { type: "string", description: "HTTPS meeting URL, possibly containing join credentials", required: true },
      botName: { type: "string", description: "Visible bot name", required: true },
      confirmed: { type: "boolean", description: "Must be true only after explicit user approval of this exact bot creation", required: true },
      joinAt: { type: "date", description: "Optional future ISO timestamp; otherwise joins immediately" },
      recordingFormat: { type: "enum", description: "mp4 (default), mp3, or none", options: ["mp4", "mp3", "none"] },
      transcription: { type: "boolean", description: "Whether to transcribe (requires configured provider credentials)" },
      metadata: { type: "string", description: "Optional safe JSON metadata object" },
      deduplicationKey: { type: "string", description: "Recommended stable key for retry-safe bot creation" },
    },
  },
  {
    name: "get_bot",
    description: "Get lifecycle, recording/transcription states, metadata, and event metadata for one bot. No content or meeting credentials.",
    params: { botId: botIdParam },
  },
  {
    name: "update_bot",
    description: "Update bot metadata or scheduled bot settings. Changing meetingUrl needs confirmed=true and fresh user approval.",
    params: {
      botId: botIdParam,
      botName: { type: "string", description: "New bot name (scheduled bots only)" },
      joinAt: { type: "date", description: "New schedule (scheduled bots only)" },
      meetingUrl: { type: "string", description: "New meeting URL (scheduled bots only)" },
      metadata: { type: "string", description: "Replacement safe JSON metadata" },
      recordingFormat: { type: "enum", options: ["mp4", "mp3", "none"], description: "Recording format (scheduled bots only)" },
      confirmed: { type: "boolean", description: "Required if meetingUrl changes" },
    },
  },
  {
    name: "delete_scheduled_bot",
    description: "Delete a bot only if it has not joined and remains scheduled. This does not delete retained recordings.",
    params: { botId: botIdParam },
  },
  {
    name: "leave_bot",
    description: "Make a live bot leave its meeting. Ask the user for explicit confirmation immediately before this operation; confirmed=true is mandatory.",
    params: { botId: botIdParam, confirmed: { type: "boolean", description: "True only after explicit user approval", required: true } },
  },
  {
    name: "get_transcript",
    description: "Explicitly retrieve transcript utterances, speaker names and timings. Transcript content is never broadcast.",
    params: { botId: botIdParam, updatedAfter: { type: "date", description: "Optional incremental retrieval timestamp" } },
  },
  {
    name: "get_recording",
    description:
      "Return a newly generated short-lived recording URL when ready. URL expires in about 30 minutes; do not store or broadcast it. No video bytes are returned.",
    params: { botId: botIdParam },
  },
  {
    name: "list_participants",
    description: "List participants known to this bot.",
    params: {
      botId: botIdParam,
      cursor: cursorParam,
      participantId: { type: "string", description: "Optional participant ID" },
      isHost: { type: "boolean", description: "Optional host filter" },
    },
  },
  {
    name: "list_participant_events",
    description: "Explicitly list participant events, including join/leave, using an optional after timestamp and pagination cursor.",
    params: { botId: botIdParam, cursor: cursorParam, after: { type: "date", description: "Only events after this ISO timestamp" } },
  },
  {
    name: "list_chat_messages",
    description: "Explicitly retrieve chat messages. Chat text is never broadcast or included in background polling.",
    params: { botId: botIdParam, cursor: cursorParam, updatedAfter: { type: "date", description: "Optional incremental retrieval timestamp" } },
  },
  {
    name: "get_status",
    description: "Check private runner/container/project/storage health and active bot count without exposing credentials or logs.",
    params: {},
  },
  { name: "start", description: "Start or reconcile this private Attendee deployment on its selected runner.", params: {} },
  { name: "stop", description: "Stop Attendee services without deleting the project database or recordings.", params: {} },
];

export const attendeeTemplate: ConnectorTemplate = {
  id: "attendee",
  name: "Attendee meeting bots",
  description:
    "Private, Dispatch-hosted Attendee deployment with one isolated container per meeting bot. Recordings use TwoDB-managed scoped storage or an external S3 bucket; content is fetched explicitly.",
  icon: "video",
  fields,
  commands,
  broadcasts: [
    { event: "attendee.bot.state_changed", description: "Safe bot lifecycle metadata; no meeting URL or content" },
    { event: "attendee.bot.recording_ready", description: "Recording-ready signal and artifact reference, never a URL" },
    { event: "attendee.bot.transcription_completed", description: "Transcript-ready signal; fetch content explicitly" },
    { event: "attendee.bot.failed", description: "Sanitized bot failure metadata" },
    { event: "attendee.participant.joined", description: "Participant join metadata" },
    { event: "attendee.participant.left", description: "Participant leave metadata" },
    { event: "attendee.connector.health_changed", description: "Deployment/storage health metadata" },
  ],
  pollIntervalMs: 15_000,
  pollWhenActionRequired: true,
  recheckIntervalMs: 60_000,

  prepareConfig(config) {
    const next = { ...config };
    if (!next.instanceKey) next.instanceKey = randomBytes(6).toString("hex");
    if (!next.port) next.port = String(DEFAULT_PORT);
    if (!next.dbPort) next.dbPort = "55433";
    if (!next.redisPort) next.redisPort = "56379";
    if (!next.storageMode) next.storageMode = "managed";
    if (!next.image) next.image = ATTENDEE_IMAGE;
    if (!next.djangoSecret) next.djangoSecret = randomBytes(50).toString("base64url");
    if (!next.encryptionKey) next.encryptionKey = randomBytes(32).toString("base64");
    if (!next.postgresPassword) next.postgresPassword = randomBytes(32).toString("base64url");
    if (!next.apiKey) next.apiKey = randomBytes(32).toString("base64url");
    if (next.storageMode !== "external") {
      // Switching away from managed storage revokes future access but retains its recordings.
      for (const key of ["managedEndpoint", "managedRegion", "managedAccessKeyId", "managedSecretAccessKey"]) next[key] = "";
    } else if (!next.externalRegion) next.externalRegion = "us-east-1";
    return next;
  },

  async bindInstance(config, host) {
    return storageConfig(config, host);
  },

  async fieldOptions(key, host) {
    if (key === "storageMode")
      return [
        { value: "managed", label: "TwoDB managed recording storage" },
        { value: "external", label: "External S3-compatible storage" },
      ];
    if (key !== "runner") return [];
    const runners = (await host.bridge("dispatch", "runners.list", {})) as Array<{ name: string; status: string }>;
    return runners.filter((runner) => runner.status === "online").map((runner) => ({ value: runner.name, label: runner.name }));
  },

  async healthCheck(config, host): Promise<HealthResult> {
    if (!host) return { status: "ok" };
    const r = resolveAttendee(config);
    if (host.instanceId === "new") {
      const runtime = (await host.bridge("dispatch", "exec.run", { runnerId: r.runner, command: attendeeStatusScript, env: {}, timeoutMs: 25_000 })) as {
        exitCode?: number;
        stdout?: string;
      };
      if (Number(runtime.exitCode) !== 0 || !String(runtime.stdout).includes("runtime_ready"))
        return { status: "error", message: "Docker or Podman is unavailable on the selected runner" };
    }
    if (config.storageMode !== "external" && !config.managedEndpoint)
      return { status: "action_required", message: "Run start to provision this Attendee project and bind recording storage" };
    if (config.storageMode === "external" && (config.managedEndpoint || config.managedAccessKeyId))
      return { status: "error", message: "Storage backend changes require a new Attendee instance; existing recording access is not migrated implicitly" };
    const status = (await host.bridge("dispatch", "exec.run", {
      runnerId: r.runner,
      command: attendeeStatusScript,
      env: { ATTENDEE_KEY: r.key },
      timeoutMs: 25_000,
    })) as { exitCode?: number; stdout?: string; stderr?: string };
    if (Number(status.exitCode) !== 0) return { status: "error", message: "The runner could not inspect the Attendee deployment" };
    let state: { state?: string };
    try {
      state = JSON.parse(String(status.stdout ?? "{}"));
    } catch {
      return { status: "error", message: "The Attendee deployment returned invalid status" };
    }
    if (state.state !== "running") return { status: "stopped", message: `Attendee deployment is ${state.state ?? "not running"}` };
    await attendeeRequest(host, r.runner, r.port, r.apiKey, { path: "/api/v1/bots" });
    return { status: "running" };
  },

  async onDelete(config, host) {
    const r = resolveAttendee(config);
    if (r.storage === "managed" && host.instanceId !== "new") await host.recordingStorage.revoke(host.instanceId);
    await host
      .bridge("dispatch", "exec.run", { runnerId: r.runner, command: attendeeStopScript, env: { ATTENDEE_KEY: r.key }, timeoutMs: 25_000 })
      .catch(() => undefined);
  },

  async execute(command, params, rt: ConnectorRuntime) {
    const host = rt.host;
    if (!host) throw new AttendeeError("Platform not connected", 503);
    if (command !== "start" && command !== "stop" && command !== "get_status") {
      const state = await rt.getState<AttendeePollState>();
      if (!state?.provisioning && !state?.provisionedAt) throw new ActionRequiredError("Run attendee_start to provision the private Attendee deployment");
    }
    if (command === "start") {
      if (rt.config.storageMode === "external" && (rt.config.managedEndpoint || rt.config.managedAccessKeyId))
        throw new AttendeeError("Changing storage backend requires a new Attendee instance; recording access is not migrated implicitly", 409);
      const existing = await rt.getState<AttendeePollState>();
      if (existing?.provisioning) return { state: "provisioning", jobId: existing.provisioning.jobId };
      const config = await storageConfig(rt.config, host);
      const { jobId, deployment } = await startDeployment(config, host);
      const state = (await rt.getState<AttendeePollState>()) ?? { version: 1, bots: {}, participants: {}, events: [], botCursor: null, health: "unknown" };
      state.provisioning = { jobId, startedAt: new Date().toISOString() };
      state.health = "provisioning";
      await rt.setState(state);
      await rt.setStatus("action_required", "Attendee provisioning is running on the selected runner");
      return {
        state: "provisioning",
        runner: deployment.runner,
        jobId,
        privateApiPort: deployment.port,
        maxBots: deployment.maxBots,
        storage: deployment.storage,
      };
    }
    const r = resolveAttendee(rt.config);
    if (command === "stop") {
      await host.bridge("dispatch", "exec.run", { runnerId: r.runner, command: attendeeStopScript, env: { ATTENDEE_KEY: r.key }, timeoutMs: 25_000 });
      const state = await rt.getState<AttendeePollState>();
      if (state) {
        state.health = "stopped";
        await rt.setState(state);
      }
      await rt.setStatus("stopped", null);
      return { state: "stopped", runner: r.runner };
    }
    if (command === "get_status") {
      const deployment = await host.bridge("dispatch", "exec.run", {
        runnerId: r.runner,
        command: attendeeStatusScript,
        env: { ATTENDEE_KEY: r.key },
        timeoutMs: 25_000,
      });
      let deploymentState: { state?: string; runtime?: string; services?: string } = {};
      try {
        deploymentState = JSON.parse(String((deployment as any)?.stdout ?? "{}"));
      } catch {
        /* sanitized below */
      }
      const bots = deploymentState.state !== "running" ? null : await attendeeRequest(host, r.runner, r.port, r.apiKey, { path: "/api/v1/bots" });
      return {
        deployment: {
          state: deploymentState.state ?? "unknown",
          runtime: deploymentState.runtime ?? "unknown",
          services: deploymentState.services ?? "unknown",
          exitCode: Number((deployment as any)?.exitCode ?? -1),
        },
        project: { reachable: deploymentState.state === "running" },
        ...(deploymentState.state !== "running" ? { action: "Run attendee_start to provision this Attendee deployment" } : {}),
        storage: r.storage,
        activeBots: Array.isArray((bots as any)?.results)
          ? (bots as any).results.filter((bot: any) => !["ended", "fatal_error", "data_deleted"].includes(bot.state)).length
          : null,
      };
    }

    if (command === "list_bots") {
      const value = await attendeeRequest(host, r.runner, r.port, r.apiKey, {
        path: `/api/v1/bots${query({ ...pagination(params), state: params.state, join_at_after: dateParam(params.joinAtAfter, "joinAtAfter"), join_at_before: dateParam(params.joinAtBefore, "joinAtBefore"), deduplication_key: params.deduplicationKey })}`,
      });
      return publicPage(value, publicBot);
    }
    if (command === "get_bot")
      return publicBot(await attendeeRequest(host, r.runner, r.port, r.apiKey, { path: `/api/v1/bots/${encodeURIComponent(botId(params.botId))}` }));
    if (command === "create_bot") {
      requireConfirmation(params, "Creating a meeting bot");
      const botName = String(params.botName ?? "").trim();
      if (!botName || botName.length > 255) throw new AttendeeError("botName must be 1–255 characters", 400);
      const deduplicationKey = params.deduplicationKey === undefined ? undefined : String(params.deduplicationKey);
      if (deduplicationKey && (deduplicationKey.length > 255 || /[\u0000-\u001f]/.test(deduplicationKey)))
        throw new AttendeeError("Invalid deduplicationKey", 400);
      const joinAt = dateParam(params.joinAt, "joinAt");
      const metadata = objectParam(params.metadata, "metadata");
      const body = {
        meeting_url: meetingUrl(params.meetingUrl),
        bot_name: botName,
        ...settings(params),
        ...(joinAt ? { join_at: joinAt } : {}),
        ...(metadata ? { metadata } : {}),
        ...(deduplicationKey ? { deduplication_key: deduplicationKey } : {}),
      };
      return publicBot(await attendeeRequest(host, r.runner, r.port, r.apiKey, { method: "POST", path: "/api/v1/bots", body }));
    }
    if (command === "update_bot") {
      if (params.meetingUrl !== undefined) requireConfirmation(params, "Changing a scheduled bot's meeting");
      const body: Record<string, unknown> = {};
      if (params.botName !== undefined) body.bot_name = String(params.botName);
      if (params.joinAt !== undefined) body.join_at = dateParam(params.joinAt, "joinAt");
      if (params.meetingUrl !== undefined) body.meeting_url = meetingUrl(params.meetingUrl);
      if (params.metadata !== undefined) body.metadata = objectParam(params.metadata, "metadata");
      if (params.recordingFormat !== undefined) body.recording_settings = settings(params).recording_settings;
      if (!Object.keys(body).length) throw new AttendeeError("No supported bot changes were supplied", 400);
      return publicBot(
        await attendeeRequest(host, r.runner, r.port, r.apiKey, { method: "PATCH", path: `/api/v1/bots/${encodeURIComponent(botId(params.botId))}`, body }),
      );
    }
    if (command === "delete_scheduled_bot") {
      const id = botId(params.botId);
      const current = publicBot(await attendeeRequest(host, r.runner, r.port, r.apiKey, { path: `/api/v1/bots/${id}` }));
      if (current.state !== "scheduled") throw new AttendeeError("Only a scheduled bot that has not joined can be deleted", 409);
      await attendeeRequest(host, r.runner, r.port, r.apiKey, { method: "DELETE", path: `/api/v1/bots/${id}` });
      return { deleted: true, botId: id };
    }
    if (command === "leave_bot") {
      requireConfirmation(params, "Leaving a meeting");
      const id = botId(params.botId);
      return publicBot(await attendeeRequest(host, r.runner, r.port, r.apiKey, { method: "POST", path: `/api/v1/bots/${id}/leave`, body: {} }));
    }
    if (command === "get_transcript") {
      const id = botId(params.botId);
      return attendeeRequest(host, r.runner, r.port, r.apiKey, {
        path: `/api/v1/bots/${id}/transcript${query({ updated_after: dateParam(params.updatedAfter, "updatedAfter") })}`,
      });
    }
    if (command === "get_recording") {
      const id = botId(params.botId);
      const result = (await attendeeRequest(host, r.runner, r.port, r.apiKey, { path: `/api/v1/bots/${id}/recording` })) as any;
      const url = typeof result?.url === "string" ? new URL(result.url) : null;
      if (!url || !["http:", "https:"].includes(url.protocol)) throw new AttendeeError("Attendee returned an invalid recording URL", 502);
      return { botId: id, recordingState: result?.state ?? result?.recording_state ?? "complete", url: url.href, expiresInSeconds: 1800 };
    }
    if (command === "list_participants") {
      const id = botId(params.botId);
      const result = await attendeeRequest(host, r.runner, r.port, r.apiKey, {
        path: `/api/v1/bots/${id}/participants${query({ ...pagination(params), id: params.participantId, is_host: params.isHost })}`,
      });
      return publicPage(result);
    }
    if (command === "list_participant_events") {
      const id = botId(params.botId);
      const result = await attendeeRequest(host, r.runner, r.port, r.apiKey, {
        path: `/api/v1/bots/${id}/participant_events${query({ ...pagination(params), after: dateParam(params.after, "after") })}`,
      });
      return publicPage(result);
    }
    if (command === "list_chat_messages") {
      const id = botId(params.botId);
      const result = await attendeeRequest(host, r.runner, r.port, r.apiKey, {
        path: `/api/v1/bots/${id}/chat_messages${query({ ...pagination(params), updated_after: dateParam(params.updatedAfter, "updatedAfter") })}`,
      });
      return publicPage(result);
    }
    throw new AttendeeError(`Unknown Attendee command "${command}"`, 404);
  },

  async poll(rt) {
    const state = (await rt.getState<AttendeePollState>()) ?? { version: 1, bots: {}, participants: {}, events: [], botCursor: null, health: "unknown" };
    await pollAttendee(rt, state);
  },
};
