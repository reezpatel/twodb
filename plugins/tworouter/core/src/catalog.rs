use crate::{Field, Provider, auth, models, quota, signin, wire::{Anthropic, CloudCode, EffortStyle, OpenAi, OpenRouter, Responses}};

/// What the admin of the server decides.
#[derive(Debug, Clone, Default)]
pub struct Settings {
    pub antigravity_secret: Option<String>,
}

const KEY: Field = Field::secret("api_key", "API key");
const CLAUDE: &[&str] = &["claude-sonnet-4-6", "claude-opus-4-8", "claude-haiku-4-5"];
/// Much less than the same models have with a key. From `models-manager/models.json` of Codex.
const CODEX: &[(&str, Option<u64>)] = &[
    ("gpt-5.5", Some(272_000)), ("gpt-5.6-luna", Some(272_000)), ("gpt-5.6-sol", Some(272_000)), ("gpt-5.6-terra", Some(272_000)), ("gpt-6-astra", Some(272_000)),
    ("gpt-6-luna", Some(272_000)), ("gpt-6-sol", Some(272_000)), ("gpt-5.3-codex-spark", None),
];
const KIMI: &[&str] = &["kimi-k2-0905-preview", "kimi-k2-turbo-preview", "kimi-latest"];

/// In the order users see them. A new one with the API of OpenAI is one line.
pub(crate) fn all(s: &Settings) -> Vec<Provider> {
    let openai = Provider::new;
    vec![
        openai("claude-code", "Claude Code", "https://api.anthropic.com")
            .sign_in(signin::claude_code())
            .wire(Anthropic::claude_code())
            .auth(auth::ClaudeCode)
            .list(models::AnthropicList)
            .models(CLAUDE)
            .models_dev(Some("anthropic"))
            .quota(quota::ClaudeCode),
        openai("codex", "Codex (ChatGPT)", "https://chatgpt.com/backend-api/codex")
            .sign_in(signin::codex())
            .wire(Responses)
            .auth(auth::Codex)
            .list(models::Known(CODEX))
            .public_list()
            .models_dev(Some("openai"))
            .quota(quota::Codex),
        openai("antigravity", "Antigravity (Google)", "https://daily-cloudcode-pa.googleapis.com")
            .sign_in(signin::antigravity(s.antigravity_secret.clone()))
            .wire(CloudCode::default())
            .auth(auth::Antigravity)
            .list(models::CloudCodeList)
            .models_dev(Some("google"))
            .quota(quota::Antigravity),
        openai("anthropic", "Anthropic", "https://api.anthropic.com")
            .wire(Anthropic::first_party())
            .auth(auth::XApiKey)
            .list(models::AnthropicList)
            .models(CLAUDE),
        openai("openai", "OpenAI", "https://api.openai.com/v1")
            .fields([KEY, Field::plain("organization", "Organization").optional().hint("org-...")])
            .models(&["gpt-5.2", "gpt-5.2-mini", "gpt-5.1"])
            .transcribes(),
        openai("openrouter", "OpenRouter", "https://openrouter.ai/api/v1").wire(OpenRouter::default()).public_list().quota(quota::OpenRouter),
        openai("google", "Google Gemini", "https://generativelanguage.googleapis.com/v1beta/openai").models(&["gemini-2.5-pro", "gemini-2.5-flash"]),
        openai("kilo-code", "Kilo Code", "https://api.kilo.ai/api/gateway").wire(OpenRouter::default()).public_list().models_dev(Some("kilo")).quota(quota::Kilo),
        openai("cline", "Cline", "https://api.cline.bot/api/v1")
            .fields([
                Field::secret("api_key", "API key").hint("From the settings of your Cline account"),
                Field::secret("access_token", "Access token").optional().hint("Used for chats instead of the key"),
            ])
            .auth(auth::TokenOrKey)
            .public_list()
            .models_dev(Some("cline-pass"))
            .quota(quota::Cline),
        openai("kimi", "Kimi for Coding", "https://api.kimi.com/coding")
            .wire(Anthropic::default())
            .auth(auth::XApiKey)
            .list(models::AnthropicList)
            .models(KIMI)
            .models_dev(Some("kimi-code-plan-global"))
            .quota(quota::Kimi),
        openai("moonshot", "Moonshot", "https://api.moonshot.ai/v1").models(KIMI).models_dev(Some("moonshotai")),
        openai("zai", "GLM (z.ai)", "https://api.z.ai/api/coding/paas/v4")
            .wire(OpenAi { effort: EffortStyle::Thinking, usage: true })
            .models(&["glm-4.7", "glm-5-turbo", "glm-5.2", "glm-5.2-highspeed", "glm-5.3", "glm-5.3-flash", "glm-5.3-highspeed"])
            .quota(quota::Zai),
        openai("minimax", "MiniMax", "https://api.minimax.io/anthropic")
            .wire(Anthropic::default())
            .auth(auth::XApiKey)
            .list(models::AnthropicList)
            .models(&["minimax-m2", "minimax-m2.1"])
            .quota(quota::MiniMax),
        openai("deepseek", "DeepSeek", "https://api.deepseek.com/v1").models(&["deepseek-chat", "deepseek-reasoner"]),
        openai("groq", "Groq", "https://api.groq.com/openai/v1").transcribes(),
        openai("mistral", "Mistral", "https://api.mistral.ai/v1")
            .wire(OpenAi { usage: false, ..OpenAi::default() })
            .models(&["mistral-large-latest", "mistral-medium-latest", "codestral-latest"])
            .transcribes(),
        openai("together", "Together", "https://api.together.xyz/v1").models_dev(Some("togetherai")).transcribes(),
        openai("xai", "xAI", "https://api.x.ai/v1").models(&["grok-4", "grok-4-fast"]),
        openai("cerebras", "Cerebras", "https://api.cerebras.ai/v1"),
        openai("fireworks", "Fireworks", "https://api.fireworks.ai/inference/v1").models_dev(Some("fireworks-ai")).transcribes(),
        openai("cloudflare-workers-ai", "Cloudflare Workers AI", "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1")
            .fields([Field::plain("account_id", "Account ID"), KEY])
            .no_list(),
        openai("ollama-cloud", "Ollama Cloud", "https://ollama.com/v1")
            .fields([
                KEY,
                Field::secret("session_token", "Session cookie").optional().hint("__Secure-session of ollama.com, to see what is left"),
            ])
            .public_list()
            .quota(quota::OllamaCloud),
        openai("ollama-self-hosted", "Ollama (own server)", "").fields([KEY.optional()]).auth(auth::MaybeBearer).public_list().models_dev(None),
        openai("openai-compatible", "Other server with the API of OpenAI", "").fields([KEY.optional()]).auth(auth::MaybeBearer).public_list().models_dev(None).transcribes(),
    ]
}
