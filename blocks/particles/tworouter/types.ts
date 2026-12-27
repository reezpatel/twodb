/** A copy of what the screens need, so that they can change before the plugin does. */
export interface FieldInfo {
  key: string;
  label: string;
  hint: string;
  required: boolean;
  secret: boolean;
}
export interface ProviderInfo {
  id: string;
  label: string;
  /** If there is none, the user has to enter it. */
  base_url: string | null;
  fields: FieldInfo[];
  /** With a subscription, instead of `fields`. */
  signs_in: boolean;
  shows_quota: boolean;
  transcribes: boolean;
}
export interface Connection {
  id: string;
  /** Stands before the model: `<name>/<model>`. */
  name: string;
  provider: string;
  base_url: string;
  /** Used if a request names only the connection. */
  default_model: string | null;
  /** Without the secret ones. */
  fields: Record<string, string>;
  /** The secret ones that are set. */
  secrets: string[];
  models: number;
  state: "works" | "needs_sign_in" | "unknown" | "failed";
  /** Why it does not work. */
  problem: string | null;
  added_by: string;
  created: number;
}
export interface QuotaInfo {
  /** `5 hours`, `Week`, `Balance`, .. */
  name: string;
  unit: "percent" | "tokens" | "credits" | "usd";
  used: number | null;
  limit: number | null;
  left: number | null;
  resets: number | null;
}
export interface ConnectionQuotas {
  connection: string;
  checked: number | null;
  problem: string | null;
  quotas: QuotaInfo[];
}
/** Prices are in US dollars for a million tokens. */
export interface ModelInfo {
  id: string;
  name: string | null;
  context: number | null;
  max_output: number | null;
  price_input: number | null;
  price_output: number | null;
  price_cached: number | null;
  input: string[];
  output: string[];
  thinks: boolean;
  efforts: string[];
}
export type UsageBy = "day" | "model" | "connection" | "user" | "api_key" | "plugin";
export interface UsageSum {
  /** A day such as `2026-01-31`, a model, an id or a plugin. Empty for "none". */
  key: string;
  name: string | null;
  requests: number;
  failed: number;
  input: number;
  cached: number;
  output: number;
  /** In US dollars. What a subscription used is in `worth`. */
  cost: number;
  worth: number;
  /** Requests to models without a known price. */
  unpriced: number;
  average_ms: number;
  p95_ms: number;
}
export interface Message {
  role: "user" | "assistant";
  content: string;
  thinking?: string;
}
