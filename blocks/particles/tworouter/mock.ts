/** Made-up data in the form the server gives it. No real account is in here. */
import type { Connection, ConnectionQuotas, FieldInfo, Message, ModelInfo, ProviderInfo, UsageBy, UsageSum } from "./types.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = Math.floor(Date.now() / HOUR) * HOUR;

const field = (key: string, label: string, more: Partial<FieldInfo> = {}): FieldInfo => ({ key, label, hint: "", required: true, secret: true, ...more });
const KEY = field("api_key", "API key");
const provider = (id: string, label: string, base_url: string | null, more: Partial<ProviderInfo> = {}): ProviderInfo => ({ id, label, base_url, fields: [KEY], signs_in: false, shows_quota: false, transcribes: false, ...more });
const subscription = { signs_in: true, shows_quota: true, fields: [] };

/** The same ones in the same order as in `plugins/tworouter/core/src/catalog.rs`. */
export const providers: ProviderInfo[] = [
  provider("claude-code", "Claude Code", "https://api.anthropic.com", subscription),
  provider("codex", "Codex (ChatGPT)", "https://chatgpt.com/backend-api/codex", subscription),
  provider("antigravity", "Antigravity (Google)", "https://daily-cloudcode-pa.googleapis.com", subscription),
  provider("anthropic", "Anthropic", "https://api.anthropic.com"),
  provider("openai", "OpenAI", "https://api.openai.com/v1", { transcribes: true, fields: [KEY, field("organization", "Organization", { secret: false, required: false, hint: "org-..." })] }),
  provider("openrouter", "OpenRouter", "https://openrouter.ai/api/v1", { shows_quota: true }),
  provider("google", "Google Gemini", "https://generativelanguage.googleapis.com/v1beta/openai"),
  provider("kilo-code", "Kilo Code", "https://api.kilo.ai/api/gateway", { shows_quota: true }),
  provider("cline", "Cline", "https://api.cline.bot/api/v1", { shows_quota: true, fields: [{ ...KEY, hint: "From the settings of your Cline account" }, field("access_token", "Access token", { required: false, hint: "Used for chats instead of the key" })] }),
  provider("kimi", "Kimi for Coding", "https://api.kimi.com/coding", { shows_quota: true }),
  provider("moonshot", "Moonshot", "https://api.moonshot.ai/v1"),
  provider("zai", "GLM (z.ai)", "https://api.z.ai/api/coding/paas/v4", { shows_quota: true }),
  provider("minimax", "MiniMax", "https://api.minimax.io/anthropic", { shows_quota: true }),
  provider("deepseek", "DeepSeek", "https://api.deepseek.com/v1"),
  provider("groq", "Groq", "https://api.groq.com/openai/v1", { transcribes: true }),
  provider("mistral", "Mistral", "https://api.mistral.ai/v1", { transcribes: true }),
  provider("together", "Together", "https://api.together.xyz/v1", { transcribes: true }),
  provider("xai", "xAI", "https://api.x.ai/v1"),
  provider("cerebras", "Cerebras", "https://api.cerebras.ai/v1"),
  provider("fireworks", "Fireworks", "https://api.fireworks.ai/inference/v1", { transcribes: true }),
  provider("cloudflare-workers-ai", "Cloudflare Workers AI", "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1", { fields: [field("account_id", "Account ID", { secret: false }), KEY] }),
  provider("ollama-cloud", "Ollama Cloud", "https://ollama.com/v1", { shows_quota: true, fields: [KEY, field("session_token", "Session cookie", { required: false, hint: "__Secure-session of ollama.com, to see what is left" })] }),
  provider("ollama-self-hosted", "Ollama (own server)", null, { fields: [{ ...KEY, required: false }] }),
  provider("openai-compatible", "Other server with the API of OpenAI", null, { transcribes: true, fields: [{ ...KEY, required: false }] }),
];

const model = (id: string, context: number | null, price: [number, number] | null, more: Partial<ModelInfo> = {}): ModelInfo => ({
  id, name: null, context, max_output: null, price_input: price?.[0] ?? null, price_output: price?.[1] ?? null, price_cached: price ? price[0] / 10 : null,
  input: ["text", "image"], output: ["text"], thinks: true, efforts: ["low", "medium", "high"], ...more,
});
const vendors = ["anthropic/claude", "deepseek/deepseek", "google/gemini", "meta-llama/llama", "mistralai/mistral", "moonshotai/kimi", "openai/gpt", "qwen/qwen", "x-ai/grok", "z-ai/glm", "minimax/minimax"];
const kinds = ["nano", "mini", "flash", "small", "medium", "large", "pro", "max", "coder", "vision", "audio", "thinking"];

/** By the id of the connection. */
export const models: Record<string, ModelInfo[]> = {
  claude: [model("claude-haiku-4-5", 200_000, [1, 5]), model("claude-opus-4-8", 1_000_000, [5, 25]), model("claude-sonnet-4-6", 1_000_000, [3, 15])],
  codex: [model("gpt-5.3-codex-spark", null, null, { input: ["text"] }), model("gpt-5.5", 272_000, [1.25, 10]), model("gpt-6-luna", 272_000, [0.4, 3.2]), model("gpt-6-sol", 272_000, [2.5, 20])],
  // More than fit into the table at once.
  kilo: vendors.flatMap((v, i) => kinds.map((k, j) => model(`${v}-${k}`, j % 5 === 4 ? null : 128_000 * (1 + ((i + j) % 4)), j % 7 === 6 ? null : [0.08 * (j + 1), 0.4 * (j + 1)], { thinks: j > 5, input: ["text", ...(j % 3 ? ["image"] : []), ...(k === "audio" ? ["audio"] : [])] }))),
  openai: [model("gpt-5.1", 400_000, [1.25, 10]), model("gpt-5.2", 400_000, [1.75, 14]), model("gpt-5.2-mini", 400_000, [0.25, 2])],
  ollama: [],
};

const connection = (id: string, provider: string, more: Partial<Connection>): Connection => ({
  id, name: id, provider, base_url: providers.find((p) => p.id === provider)?.base_url ?? "", default_model: null, fields: {}, secrets: ["api_key"], models: models[id]!.length, state: "works", problem: null, added_by: "ada", created: now - 90 * DAY, ...more,
});
/** One for each state. */
export const connections: Connection[] = [
  connection("claude", "claude-code", { default_model: "claude-sonnet-4-6", secrets: [] }),
  connection("codex", "codex", { secrets: [], state: "needs_sign_in", problem: "The provider answered with 401: Your authentication token has been revoked." }),
  connection("kilo", "kilo-code", { default_model: "z-ai/glm-large" }),
  connection("openai", "openai", { state: "failed", problem: "The provider answered with 401: Incorrect API key provided.", fields: { organization: "org-acme" } }),
  connection("ollama", "ollama-self-hosted", { state: "unknown", base_url: "http://10.0.0.12:11434/v1", secrets: [] }),
];

const share = (name: string, used: number, resets: number) => ({ name, unit: "percent" as const, used, limit: 100, left: 100 - used, resets });
export const quotas: ConnectionQuotas[] = [
  { connection: "claude", checked: now, problem: null, quotas: [share("5 hours", 42, now + 3 * HOUR), share("Week", 78, now + 4 * DAY), share("Week, Opus", 93, now + 4 * DAY)] },
  { connection: "codex", checked: now - 2 * DAY, problem: "The provider answered with 401: Your authentication token has been revoked.", quotas: [] },
  { connection: "kilo", checked: now, problem: null, quotas: [{ name: "Balance", unit: "usd", used: null, limit: null, left: 18.42, resets: null }] },
];

export const members = [{ user: "ada", name: "Ada Lovelace" }, { user: "grace", name: "Grace Hopper" }, { user: "alan", name: "Alan Turing" }];
export const apiKeys = [{ id: "key-nightly", name: "Nightly scripts" }, { id: "key-editor", name: "Editor" }];

/** What is used on a usual day. All reports are summed up from these, so that they agree. */
const habits = [
  { connection: "claude", model: "claude-sonnet-4-6", user: "ada", api_key: "", plugin: "decode", requests: 86, input: 5200, output: 640, ms: 8200 },
  { connection: "claude", model: "claude-opus-4-8", user: "grace", api_key: "", plugin: "decode", requests: 31, input: 9100, output: 1100, ms: 14_600 },
  { connection: "codex", model: "gpt-6-sol", user: "ada", api_key: "", plugin: "membrain", requests: 24, input: 3900, output: 720, ms: 9700 },
  { connection: "kilo", model: "z-ai/glm-large", user: "alan", api_key: "key-nightly", plugin: "", requests: 47, input: 1800, output: 310, ms: 3100 },
  { connection: "openai", model: "gpt-5.2-mini", user: "grace", api_key: "key-editor", plugin: "", requests: 19, input: 900, output: 140, ms: 940 },
  { connection: "kilo", model: "minimax/minimax-pro", user: "", api_key: "", plugin: "kinetic", requests: 7, input: 2400, output: 260, ms: 5400 },
];
export function usageReport(by: UsageBy, days: number, only?: string): UsageSum[] {
  const sums = new Map<string, UsageSum>();
  for (let ago = days - 1; ago >= 0; ago--) {
    const date = new Date(now - ago * DAY);
    const busy = ([0, 6].includes(date.getUTCDay()) ? 0.25 : 1) * (1 + 0.45 * Math.sin(ago * 1.7));
    for (const h of habits) {
      const requests = Math.round(h.requests * busy);
      if (!requests || (only && h.connection !== only)) continue;
      const key = by === "day" ? date.toISOString().slice(0, 10) : h[by];
      const s = sums.get(key) ?? { key, name: by === "connection" ? h.connection : null, requests: 0, failed: 0, input: 0, cached: 0, output: 0, cost: 0, worth: 0, unpriced: 0, average_ms: 0, p95_ms: 0 };
      const price = models[h.connection]!.find((m) => m.id === h.model);
      const [input, output] = [requests * h.input, requests * h.output];
      const cost = (input * (price?.price_input ?? 0) + output * (price?.price_output ?? 0)) / 1e6;
      s.average_ms = Math.round((s.average_ms * s.requests + h.ms * requests) / (s.requests + requests));
      s.p95_ms = Math.max(s.p95_ms, h.ms * 3);
      s.requests += requests;
      s.failed += Math.floor(requests / 40);
      s.input += input;
      s.cached += Math.round(input * 0.6);
      s.output += output;
      s[["claude", "codex"].includes(h.connection) ? "worth" : "cost"] += cost;
      if (price?.price_input == null) s.unpriced += requests;
      sums.set(key, s);
    }
  }
  return [...sums.values()].sort((a, b) => (by === "day" ? a.key.localeCompare(b.key) : b.requests - a.requests));
}


/** As `tworouter.models.all` names them. */
export const modelId = (c: Connection, m: ModelInfo) => `${c.name}/${m.id}`;
export const question = "Why does a hash map need a good hash function?";
export const thinking = "The user wants the reason, not the whole theory. Collisions are the point; one example helps.";
export const answer = "Because it decides **which bucket** a key lands in.\n\n- Spread out well, each bucket holds about one entry, and a lookup takes constant time.\n- With many collisions, a lookup has to walk through a long bucket, so it slows down to `O(n)`.\n\nA fast function that spreads real keys evenly is usually enough. If strangers choose the keys, use one with a random seed.";
export const chat: Message[] = [{ role: "user", content: question }, { role: "assistant", content: answer, thinking }];
export const signInUrl = "https://example.com/sign-in";
