//! How a request shows whose account it uses.
use crate::{Account, Result};

pub type Headers = Vec<(&'static str, String)>;

pub trait Auth: Send + Sync {
    fn headers(&self, a: &Account) -> Result<Headers>;
}

fn bearer(token: &str) -> (&'static str, String) {
    ("authorization", format!("Bearer {token}"))
}

/// Most providers. Also sends the organization, if there is one.
pub struct Bearer;
impl Auth for Bearer {
    fn headers(&self, a: &Account) -> Result<Headers> {
        let org = a.field("organization").map(|o| ("openai-organization", o.into()));
        Ok([bearer(a.need("api_key")?)].into_iter().chain(org).collect())
    }
}
/// Cline: its access token if there is one, otherwise the key.
pub struct TokenOrKey;
impl Auth for TokenOrKey {
    fn headers(&self, a: &Account) -> Result<Headers> {
        Ok(vec![bearer(a.field("access_token").map_or_else(|| a.need("api_key"), Ok)?)])
    }
}
/// For servers of your own, which often have no key.
pub struct MaybeBearer;
impl Auth for MaybeBearer {
    fn headers(&self, a: &Account) -> Result<Headers> {
        Ok(a.field("api_key").map(bearer).into_iter().collect())
    }
}
pub struct XApiKey;
impl Auth for XApiKey {
    fn headers(&self, a: &Account) -> Result<Headers> {
        Ok(vec![("x-api-key", a.need("api_key")?.into())])
    }
}
/// Must look like Claude Code, or it is not paid by the subscription.
pub struct ClaudeCode;
impl Auth for ClaudeCode {
    fn headers(&self, a: &Account) -> Result<Headers> {
        Ok(vec![
            bearer(a.token()?),
            ("anthropic-beta", "claude-code-20250219,oauth-2025-04-20".into()),
            ("user-agent", "claude-cli/2.1.280 (external, cli)".into()),
            ("x-app", "cli".into()),
        ])
    }
}
pub struct Codex;
impl Auth for Codex {
    fn headers(&self, a: &Account) -> Result<Headers> {
        let id = a.account_id.clone().map(|id| ("chatgpt-account-id", id));
        let own = [bearer(a.token()?), ("openai-beta", "responses=experimental".into()), ("originator", "tworouter".into())];
        Ok(own.into_iter().chain(id).collect())
    }
}
pub struct Antigravity;
impl Auth for Antigravity {
    fn headers(&self, a: &Account) -> Result<Headers> {
        Ok(antigravity(a.token()?))
    }
}
pub(crate) fn antigravity(token: &str) -> Headers {
    vec![bearer(token), ("user-agent", "antigravity/hub/2.24.0 (aidev_client; os_type=linux; arch=amd64)".into())]
}
