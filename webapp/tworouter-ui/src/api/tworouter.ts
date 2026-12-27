// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** All providers of AI models that can be added, and what each needs. */
  "tworouter.providers.list": { params: Record<string, never>; result: ProviderInfo[]; error: never };
  /** All connected accounts of AI providers in the workspace, the oldest first, and whether they work. Secrets are never shown. */
  "tworouter.connections.list": { params: Record<string, never>; result: Connection[]; error: never };
  /** Adds an account with a key. For those with a subscription, start with `tworouter.sign_in.start`. Not with an API key. */
  "tworouter.connections.create": { params: CreateConnection; result: Saved; error: never };
  /** Changes what is given. A new address needs the secrets again, so that a saved key is never sent somewhere else. Not with an API key. */
  "tworouter.connections.update": { params: UpdateConnection; result: Saved; error: never };
  /** Removes an account with its keys. Its usage stays in the reports. Not with an API key. */
  "tworouter.connections.delete": { params: DeleteConnection; result: null; error: never };
  /** Tries whether an account works and notes the result. If its list of models does not show that, one word is sent to the default model, which can cost a little. */
  "tworouter.connections.test": { params: TestConnection; result: Connection; error: never };
  /** Starts to sign in with a subscription. Open `url`; it ends on a page that does not load. Not with an API key. */
  "tworouter.sign_in.start": { params: StartSignIn; result: SignInStarted; error: never };
  /** Within 15 minutes, by the same user. Not with an API key. */
  "tworouter.sign_in.finish": { params: FinishSignIn; result: Saved; error: never };
  /** The saved models of one account, with prices. The id comes from `tworouter.connections.list`. */
  "tworouter.models.list": { params: ListModels; result: ModelInfo[]; error: never };
  /** Asks the provider for its models. This also happens once a day. */
  "tworouter.models.refresh": { params: RefreshModels; result: ModelsRefreshed; error: never };
  /** The models of all accounts. `id` is `<connection>/<model>`, as `tworouter.chat.complete` needs it. */
  "tworouter.models.all": { params: Record<string, never>; result: ModelOf[]; error: never };
  /** What was left of the quotas and balances of all accounts when they were last checked. */
  "tworouter.quotas.list": { params: Record<string, never>; result: ConnectionQuotas[]; error: never };
  /** Asks the providers what is left of quotas and balances. This also happens every 30 minutes. */
  "tworouter.quotas.refresh": { params: RefreshQuotas; result: ConnectionQuotas[]; error: never };
  /** Sums up requests, tokens and costs of AI models, the most used first, or day by day. An API key gets only its own. */
  "tworouter.usage.report": { params: ReportUsage; result: UsageSum[]; error: never };
  /** The newest requests to AI models, without their content. They are kept for 90 days. An API key gets only its own. */
  "tworouter.usage.latest": { params: LatestRequests; result: RequestInfo[]; error: never };
  /** How often models used which tool, the most used first. */
  "tworouter.tools.report": { params: ReportTools; result: ToolSum[]; error: never };
  /** For programs that run tools for a model: tells that one ran, for the report. */
  "tworouter.tools.log": { params: LogTool; result: null; error: never };
  /** Sends messages to an AI model and gives its whole reply. `body` and the result look like those of `/v1/chat/completions`. It counts as usage and can cost money. */
  "tworouter.chat.complete": { params: Complete; result: unknown; error: never };
  /** Sends messages to an AI model and gives its reply piece by piece, as `chat.completion.chunk`. */
  "tworouter.chat.stream": { params: Chat; piece: unknown; error: never };
}

/** The models of all accounts. `id` is `<connection>/<model>`, as `tworouter.chat.complete` needs it. */
export type AllModels = null;

/** Sends messages to an AI model and gives its reply piece by piece, as `chat.completion.chunk`. */
export type Chat = {
  body: unknown;
};

/** Sends messages to an AI model and gives its whole reply. `body` and the result look like those of `/v1/chat/completions`. It counts as usage and can cost money. */
export type Complete = {
  /** With `model` as in `tworouter.models.all`, and `messages`. */
  body: unknown;
};

export type Connection = {
  added_by: Id<"User">;
  base_url: string;
  /** In milliseconds since 1970. */
  created: number;
  /** Used if a request names only the connection. */
  default_model: string | null;
  /** Without the secret ones. */
  fields: Record<string, string>;
  id: Id<"ConnectionKind">;
  models: number;
  /** Stands before the model: `<name>/<model>`. */
  name: string;
  /** Why it does not work. */
  problem: string | null;
  provider: string;
  /** The secret ones that are set. */
  secrets: string[];
  state: ConnectionState;
};

export type ConnectionQuotas = {
  /** In milliseconds since 1970. */
  checked: number | null;
  connection: Id<"ConnectionKind">;
  problem: string | null;
  quotas: QuotaInfo[];
};

export type ConnectionState = ("works" | "needs_sign_in" | "unknown" | "failed");

/** Adds an account with a key. For those with a subscription, start with `tworouter.sign_in.start`. */
export type CreateConnection = {
  base_url?: string | null;
  default_model?: string | null;
  /** By the key of the field. */
  fields?: Record<string, string>;
  /** Letters, digits, dots, `-` and `_`. */
  name: string;
  provider: string;
};

/** Removes an account with its keys. Its usage stays in the reports. */
export type DeleteConnection = {
  id: Id<"ConnectionKind">;
};

export type FieldInfo = {
  hint: string;
  key: string;
  label: string;
  required: boolean;
  secret: boolean;
};

/** Within 15 minutes, by the same user. */
export type FinishSignIn = {
  /** The address of the page that did not load. */
  address: string;
  id: Id<"SignInKind">;
  /** For a new connection. */
  name?: string | null;
};

/** The newest requests to AI models, without their content. They are kept for 90 days. An API key gets only its own. */
export type LatestRequests = {
  connection?: Id<"ConnectionKind"> | null;
  /** Up to 200. */
  count: number;
};

/** All connected accounts of AI providers in the workspace, the oldest first, and whether they work. Secrets are never shown. */
export type ListConnections = null;

/** The saved models of one account, with prices. The id comes from `tworouter.connections.list`. */
export type ListModels = {
  connection: Id<"ConnectionKind">;
};

/** All providers of AI models that can be added, and what each needs. */
export type ListProviders = null;

/** What was left of the quotas and balances of all accounts when they were last checked. */
export type ListQuotas = null;

/** For programs that run tools for a model: tells that one ran, for the report. */
export type LogTool = {
  connection: Id<"ConnectionKind">;
  ms: number;
  ok: boolean;
  tool: string;
};

/** Prices are in US dollars for a million tokens. */
export type ModelInfo = {
  context: number | null;
  /** How much it can be told to think. */
  efforts: string[];
  id: string;
  /** `text`, `image`, `audio`, .. */
  input: string[];
  max_output: number | null;
  name: string | null;
  output: string[];
  price_cached: number | null;
  price_input: number | null;
  price_output: number | null;
  thinks: boolean;
};

export type ModelOf = {
  connection: Id<"ConnectionKind">;
  id: string;
  model: ModelInfo;
  provider: string;
};

export type ModelsRefreshed = {
  models: number;
  /** The provider gave no list, so the old or a built-in one is used. */
  warning: string | null;
};

export type ProviderInfo = {
  /** If there is none, the user has to enter it. */
  base_url: string | null;
  fields: FieldInfo[];
  id: string;
  label: string;
  shows_quota: boolean;
  /** With a subscription, instead of `fields`. */
  signs_in: boolean;
  transcribes: boolean;
};

export type QuotaInfo = {
  left: number | null;
  limit: number | null;
  /** `5 hours`, `Week`, `Balance`, .. */
  name: string;
  /** In milliseconds since 1970. */
  resets: number | null;
  unit: QuotaUnit;
  used: number | null;
};

export type QuotaUnit = "percent" | "tokens" | "credits" | "usd";

/** Asks the provider for its models. This also happens once a day. */
export type RefreshModels = {
  connection: Id<"ConnectionKind">;
};

/** Asks the providers what is left of quotas and balances. This also happens every 30 minutes. */
export type RefreshQuotas = {
  /** All, if empty. */
  connection?: Id<"ConnectionKind"> | null;
};

/** How often models used which tool, the most used first. */
export type ReportTools = {
  connection?: Id<"ConnectionKind"> | null;
  /** Up to 400, with today. */
  days: number;
};

/** Sums up requests, tokens and costs of AI models, the most used first, or day by day. An API key gets only its own. */
export type ReportUsage = {
  by: UsageBy;
  connection?: Id<"ConnectionKind"> | null;
  /** Up to 400, with today. Days are in UTC. */
  days: number;
};

export type RequestInfo = {
  api_key: Id<"ApiKey"> | null;
  /** In milliseconds since 1970. */
  at: number;
  connection: Id<"ConnectionKind">;
  connection_name: string;
  input: number | null;
  model: string;
  ms: number;
  output: number | null;
  plugin: string | null;
  problem: string | null;
  result: RequestResult;
  user: Id<"User"> | null;
};

export type RequestResult = ("ok" | "failed" | "cancelled");

export type Saved = {
  connection: Connection;
  /** It is saved, but something did not work. */
  warning: string | null;
};

export type SignInStarted = {
  id: Id<"SignInKind">;
  url: string;
};

/** Starts to sign in with a subscription. Open `url`; it ends on a page that does not load. */
export type StartSignIn = {
  /** To sign in to an existing one again. */
  connection?: Id<"ConnectionKind"> | null;
  provider: string;
};

/** Tries whether an account works and notes the result. If its list of models does not show that, one word is sent to the default model, which can cost a little. */
export type TestConnection = {
  id: Id<"ConnectionKind">;
};

export type ToolSum = {
  /** Wanted by a model. */
  asked: number;
  average_ms: number;
  failed: number;
  /** Told by `tworouter.tools.log`. */
  ran: number;
  tool: string;
};

/** Changes what is given. A new address needs the secrets again, so that a saved key is never sent somewhere else. */
export type UpdateConnection = {
  base_url?: string | null;
  /** Empty for none. */
  default_model?: string | null;
  /** Empty secrets are kept as they are. */
  fields?: Record<string, string>;
  id: Id<"ConnectionKind">;
  name?: string | null;
};

export type UsageBy = "day" | "model" | "connection" | "user" | "api_key" | "plugin";

export type UsageSum = {
  average_ms: number;
  cached: number;
  /** In US dollars. What a subscription used is in `worth`. */
  cost: number;
  failed: number;
  input: number;
  /** A day such as `2026-01-31`, a model, an id or a plugin. Empty for "none". */
  key: string;
  /** The connection, also if it was deleted. */
  name: string | null;
  output: number;
  /** 95 of 100 took less, roughly. */
  p95_ms: number;
  requests: number;
  /** Requests to models without a known price. */
  unpriced: number;
  /** What it would have cost with a key. */
  worth: number;
};
