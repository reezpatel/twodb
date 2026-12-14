import { Schema } from "effect";

export const RunnerStatus = Schema.Literal("online", "offline");
export const JobStatus = Schema.Literal("running", "completed", "failed", "terminated");
export const OptionalString = Schema.optional(Schema.String);
export const Metadata = Schema.Record({ key: Schema.String, value: Schema.Unknown });

export class Runner extends Schema.Class<Runner>("Runner")({
  id: Schema.String,
  name: Schema.String,
  status: RunnerStatus,
  meta: Metadata,
  lastSeenAt: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
}) {}

export class CreateRunnerInput extends Schema.Class<CreateRunnerInput>("CreateRunnerInput")({
  name: Schema.optional(Schema.String.pipe(Schema.maxLength(80))),
}) {}

export class RunnerNameInput extends Schema.Class<RunnerNameInput>("RunnerNameInput")({
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(80)),
}) {}

export class EnrollmentToken extends Schema.Class<EnrollmentToken>("EnrollmentToken")({
  id: Schema.String,
  name: Schema.String,
  enrollCount: Schema.Number,
  lastUsedAt: Schema.NullOr(Schema.String),
  expiresAt: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
}) {}

export class CreateEnrollmentInput extends Schema.Class<CreateEnrollmentInput>("CreateEnrollmentInput")({
  name: Schema.optional(Schema.String.pipe(Schema.maxLength(100))),
  expiresInDays: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.greaterThanOrEqualTo(1), Schema.lessThanOrEqualTo(3650))),
}) {}

export class IdInput extends Schema.Class<IdInput>("IdInput")({ id: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128)) }) {}

export class ExecInput extends Schema.Class<ExecInput>("ExecInput")({
  runnerId: Schema.String.pipe(Schema.minLength(1)),
  resourceId: OptionalString,
  command: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100_000)),
  cwd: OptionalString,
  env: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.String })),
  timeoutMs: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.greaterThanOrEqualTo(1), Schema.lessThanOrEqualTo(25_000))),
}) {}

export class ExecResult extends Schema.Class<ExecResult>("ExecResult")({
  exitCode: Schema.Number,
  stdout: Schema.String,
  stderr: Schema.String,
  durationMs: Schema.Number,
}) {}

export class CreateJobInput extends Schema.Class<CreateJobInput>("CreateJobInput")({
  runnerId: Schema.String.pipe(Schema.minLength(1)),
  resourceId: OptionalString,
  command: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100_000)),
  cwd: OptionalString,
  env: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.String })),
}) {}

export class Job extends Schema.Class<Job>("Job")({
  id: Schema.String,
  runnerId: Schema.String,
  runnerName: Schema.NullOr(Schema.String),
  resourceId: Schema.NullOr(Schema.String),
  command: Schema.String,
  status: JobStatus,
  exitCode: Schema.NullOr(Schema.Number),
  startedAt: Schema.String,
  endedAt: Schema.NullOr(Schema.String),
}) {}

export class ListJobsInput extends Schema.Class<ListJobsInput>("ListJobsInput")({
  runnerId: OptionalString,
  resourceId: OptionalString,
  status: Schema.optional(JobStatus),
  limit: Schema.optionalWith(Schema.Number.pipe(Schema.int(), Schema.greaterThanOrEqualTo(1), Schema.lessThanOrEqualTo(500)), { default: () => 100 }),
}) {}

export class JobLogsInput extends Schema.Class<JobLogsInput>("JobLogsInput")({
  id: Schema.String.pipe(Schema.minLength(1)),
  afterSeq: Schema.optionalWith(Schema.Number.pipe(Schema.int(), Schema.nonNegative()), { default: () => 0 }),
  lines: Schema.optionalWith(Schema.Number.pipe(Schema.int(), Schema.greaterThanOrEqualTo(1), Schema.lessThanOrEqualTo(5000)), { default: () => 1000 }),
}) {}

export class JobInput extends Schema.Class<JobInput>("JobInput")({
  id: Schema.String.pipe(Schema.minLength(1)),
  data: Schema.optional(Schema.String.pipe(Schema.maxLength(1_000_000))),
  eof: Schema.optional(Schema.Boolean),
}) {}

export class CallInput extends Schema.Class<CallInput>("CallInput")({
  runnerId: Schema.String.pipe(Schema.minLength(1)),
  resourceId: OptionalString,
  command: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100_000)),
  cwd: OptionalString,
  env: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.String })),
  timeoutMs: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.greaterThanOrEqualTo(1), Schema.lessThanOrEqualTo(3_600_000))),
}) {}

export class CallEventsInput extends Schema.Class<CallEventsInput>("CallEventsInput")({
  callId: Schema.String.pipe(Schema.minLength(1)),
  afterSeq: Schema.optionalWith(Schema.Number.pipe(Schema.int(), Schema.nonNegative()), { default: () => 0 }),
}) {}

export class PipelineRunInput extends Schema.Class<PipelineRunInput>("PipelineRunInput")({
  runnerId: Schema.String.pipe(Schema.minLength(1)),
  pipeline: Schema.String.pipe(Schema.minLength(1)),
  runId: Schema.String.pipe(Schema.minLength(1)),
  params: Schema.optional(Metadata),
  assets: Schema.optional(Metadata),
}) {}

/** Upper bound for a finite proxy timeout (1 hour). Use 0 for "no limit". */
export const PROXY_TIMEOUT_MAX_MS = 3_600_000;
export const PROXY_TIMEOUT_DEFAULT_MS = 25_000;

export class ProxyHttpInput extends Schema.Class<ProxyHttpInput>("ProxyHttpInput")({
  name: Schema.String.pipe(Schema.minLength(1)),
  port: Schema.Number.pipe(Schema.int(), Schema.greaterThanOrEqualTo(1), Schema.lessThanOrEqualTo(65_535)),
  method: Schema.optionalWith(Schema.String, { default: () => "GET" }),
  path: Schema.optionalWith(Schema.String, { default: () => "/" }),
  headers: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.String })),
  bodyBase64: Schema.optional(Schema.String),
  /** How long to wait for the whole response. Default 25 000 ms; `0` waits until the runner finishes or disconnects. */
  timeoutMs: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.greaterThanOrEqualTo(0), Schema.lessThanOrEqualTo(PROXY_TIMEOUT_MAX_MS))),
}) {}

const BrowserSpaceId = Schema.String.pipe(Schema.pattern(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/));

export class BrowserEnsureInput extends Schema.Class<BrowserEnsureInput>("BrowserEnsureInput")({
  runnerId: Schema.String.pipe(Schema.minLength(1)),
  spaces: Schema.Array(BrowserSpaceId).pipe(Schema.maxItems(32)),
}) {}

export class BrowserSpaceInput extends Schema.Class<BrowserSpaceInput>("BrowserSpaceInput")({
  runnerId: Schema.String.pipe(Schema.minLength(1)),
  space: BrowserSpaceId,
  wipe: Schema.optional(Schema.Boolean),
}) {}

export class BrowserListInput extends Schema.Class<BrowserListInput>("BrowserListInput")({
  runnerId: Schema.String.pipe(Schema.minLength(1)),
}) {}
