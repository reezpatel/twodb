import { Schema } from "effect";

const Id = Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128));
const Name = Schema.String.pipe(Schema.minLength(1), Schema.maxLength(120));
const ConfigRecord = Schema.Record({ key: Schema.String, value: Schema.String });
const SpaceIds = Schema.Array(Id).pipe(Schema.maxItems(200));
export const OAuthProvider = Schema.Literal("claude-code", "codex", "antigravity");
/** Numbers also arrive as strings from HTTP query parameters (`?days=7`), so accept both. */
const Whole = Schema.Union(Schema.Number, Schema.NumberFromString).pipe(Schema.int());
const Days = (max: number, fallback: number) =>
  Schema.optionalWith(Whole.pipe(Schema.greaterThanOrEqualTo(1), Schema.lessThanOrEqualTo(max)), { default: () => fallback });

export class EmptyInput extends Schema.Class<EmptyInput>("EmptyInput")({}) {}
export class IdInput extends Schema.Class<IdInput>("IdInput")({ id: Id }) {}

// --- connections ----------------------------------------------------------
export class CreateConnectionInput extends Schema.Class<CreateConnectionInput>("CreateConnectionInput")({
  spaceIds: SpaceIds,
  name: Name,
  provider: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(64)),
  baseUrl: Schema.optional(Schema.String.pipe(Schema.maxLength(2048))),
  apiKey: Schema.optional(Schema.String.pipe(Schema.maxLength(16_384))),
  defaultModel: Schema.optional(Schema.String.pipe(Schema.maxLength(256))),
  config: Schema.optional(ConfigRecord),
}) {}

export class UpdateConnectionInput extends Schema.Class<UpdateConnectionInput>("UpdateConnectionInput")({
  id: Id,
  name: Schema.optional(Name),
  spaceIds: Schema.optional(SpaceIds),
  baseUrl: Schema.optional(Schema.String.pipe(Schema.maxLength(2048))),
  defaultModel: Schema.optional(Schema.NullOr(Schema.String.pipe(Schema.maxLength(256)))),
  apiKey: Schema.optional(Schema.String.pipe(Schema.maxLength(16_384))),
  config: Schema.optional(ConfigRecord),
}) {}

export class ConnectionSummary extends Schema.Class<ConnectionSummary>("ConnectionSummary")({
  id: Schema.String,
  spaceId: Schema.String,
  spaceIds: Schema.Array(Schema.String),
  name: Schema.String,
  provider: Schema.String,
  baseUrl: Schema.String,
  defaultModel: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
}) {}

// --- analytics ------------------------------------------------------------
export class DaysInput extends Schema.Class<DaysInput>("DaysInput")({
  days: Schema.optional(Whole.pipe(Schema.greaterThanOrEqualTo(1), Schema.lessThanOrEqualTo(365))),
  connectionId: Schema.optional(Id),
}) {}
export class UsageInput extends Schema.Class<UsageInput>("UsageInput")({ days: Days(90, 7) }) {}

// --- oauth ----------------------------------------------------------------
export class OAuthStartInput extends Schema.Class<OAuthStartInput>("OAuthStartInput")({ provider: OAuthProvider }) {}
export class OAuthPollInput extends Schema.Class<OAuthPollInput>("OAuthPollInput")({ provider: OAuthProvider, state: Id }) {}
export class OAuthCompleteInput extends Schema.Class<OAuthCompleteInput>("OAuthCompleteInput")({
  provider: OAuthProvider,
  input: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(8192)),
}) {}

// --- tools / completions / audio -------------------------------------------
export class ToolLogInput extends Schema.Class<ToolLogInput>("ToolLogInput")({
  tool: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(200)),
  connectionId: Schema.optional(Id),
  connectionName: Schema.optional(Name),
  status: Schema.optional(Schema.Literal("ok", "error")),
  latencyMs: Schema.optional(Schema.Union(Schema.Number, Schema.NumberFromString).pipe(Schema.nonNegative())),
}) {}

/** OpenAI conversation history, including tool calls/results after the first model round.
 * Mirrors Artisan's `ChatMessage` contract: role, nullable content, tool_calls and tool_call_id.
 */
const CompletionMessage = Schema.Struct({
  role: Schema.Literal("system", "user", "assistant", "tool"),
  content: Schema.NullOr(Schema.Unknown),
  tool_call_id: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  tool_calls: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.optional(Schema.String),
        type: Schema.optional(Schema.String),
        function: Schema.optional(Schema.Struct({ name: Schema.optional(Schema.String), arguments: Schema.optional(Schema.Unknown) })),
      }),
    ),
  ),
});

export class CompletionInput extends Schema.Class<CompletionInput>("CompletionInput")({
  connectionId: Schema.optional(Id),
  connectionName: Schema.optional(Name),
  model: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(300)),
  messages: Schema.Array(CompletionMessage).pipe(Schema.minItems(1)),
  stream: Schema.optional(Schema.Boolean),
  temperature: Schema.optional(Schema.Number),
  max_tokens: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.positive())),
  effort: Schema.optional(Schema.String),
  tools: Schema.optional(Schema.Array(Schema.Unknown)),
}) {}

export class StreamPollInput extends Schema.Class<StreamPollInput>("StreamPollInput")({
  streamId: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100)),
  after: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.greaterThanOrEqualTo(0))),
}) {}

export class StreamCancelInput extends Schema.Class<StreamCancelInput>("StreamCancelInput")({
  streamId: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100)),
}) {}

export class TranscribeInput extends Schema.Class<TranscribeInput>("TranscribeInput")({
  connectionId: Schema.optional(Id),
  connectionName: Schema.optional(Name),
  filename: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(255)),
  contentType: Schema.optionalWith(Schema.String, { default: () => "application/octet-stream" }),
  dataBase64: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(40_000_000)),
  model: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(200)),
  language: Schema.optional(Schema.String),
  prompt: Schema.optional(Schema.String),
  responseFormat: Schema.optional(Schema.String),
}) {}
