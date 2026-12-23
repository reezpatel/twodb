//! Signing in with a subscription instead of a key.
//!
//! The provider sends the browser back to an address on the user's own computer, where nothing listens.
//! The user copies that address and gives it to us.
use crate::{Kind, Result, RouterError, auth, now, provider::{json, post}, random};
use async_trait::async_trait;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json as js};
use sha2::{Digest, Sha256};
use twodb_http::{Http, reqwest::Url};

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Tokens {
    pub access: String,
    pub refresh: String,
    /// Milliseconds since 1970.
    pub expires: Option<i64>,
}
impl std::fmt::Debug for Tokens {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.debug_struct("Tokens").field("expires", &self.expires).finish_non_exhaustive()
    }
}
impl Tokens {
    /// For at least two more minutes.
    pub fn is_fresh(&self) -> bool {
        !self.access.is_empty() && self.expires.is_some_and(|e| e - 120_000 > now())
    }
}

/// Keep it until the user is back.
#[derive(Clone, Serialize, Deserialize)]
pub struct Started {
    /// Where the user has to go.
    pub url: String,
    pub state: String,
    pub verifier: String,
}

#[async_trait]
pub trait SignIn: Send + Sync {
    fn start(&self) -> Result<Started>;
    /// Gives the tokens and the id of the account at the provider.
    async fn finish(&self, http: &Http, started: &Started, pasted: &str) -> Result<(Tokens, Option<String>)>;
    /// An error of the kind `SignIn` means that the user has to sign in again.
    async fn renew(&self, http: &Http, old: &Tokens) -> Result<Tokens>;
    /// Looks up the id of the account.
    async fn account_id(&self, _: &Http, _: &str) -> Result<Option<String>> {
        Ok(None)
    }
}

/// OAuth as Claude, ChatGPT and Google do it, each a little different.
pub struct OAuth {
    pub client_id: &'static str,
    /// Google wants one, although it is in every copy of Antigravity.
    pub client_secret: Option<String>,
    pub page: &'static str,
    pub token_url: &'static str,
    /// If it is another one.
    pub renew_url: Option<&'static str>,
    pub back: &'static str,
    pub scopes: &'static str,
    pub more: &'static [(&'static str, &'static str)],
    pub json: bool,
    pub account: AccountId,
}
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum AccountId {
    None,
    /// Inside the token of ChatGPT.
    ChatGpt,
    /// A project at Google.
    CloudCode,
}

#[async_trait]
impl SignIn for OAuth {
    fn start(&self) -> Result<Started> {
        if self.client_secret.as_deref() == Some("") {
            return Err(RouterError::new(Kind::Unsupported, "The admin of the server has to set TWOROUTER_ANTIGRAVITY_SECRET first."));
        }
        let (state, verifier) = (random(32), random(48));
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(&verifier));
        let own = [
            ("client_id", self.client_id), ("response_type", "code"), ("redirect_uri", self.back), ("scope", self.scopes), ("state", &state),
            ("code_challenge", &challenge), ("code_challenge_method", "S256"),
        ];
        let url = Url::parse_with_params(self.page, own.iter().chain(self.more)).expect("a fixed address");
        Ok(Started { url: url.into(), state, verifier })
    }

    async fn finish(&self, http: &Http, started: &Started, pasted: &str) -> Result<(Tokens, Option<String>)> {
        let (code, state) = read_pasted(pasted)?;
        if state != started.state {
            return Err(RouterError::new(Kind::Request, "This address belongs to another sign-in. Open the page again and copy the new address."));
        }
        let mut fields = js!({
            "grant_type": "authorization_code", "code": code, "code_verifier": started.verifier, "client_id": self.client_id, "redirect_uri": self.back,
        });
        if self.json {
            fields["state"] = state.into();
        }
        let v = self.ask(http, self.token_url, fields).await?;
        let refresh = v["refresh_token"].as_str().ok_or_else(|| RouterError::provider("The provider gave no lasting access. Try again."))?;
        let tokens = tokens(&v, refresh)?;
        let id = match self.account {
            AccountId::ChatGpt => [&v["access_token"], &v["id_token"]].into_iter().find_map(|t| chatgpt_account(t.as_str()?)),
            _ => self.account_id(http, &tokens.access).await?,
        };
        Ok((tokens, id))
    }

    async fn renew(&self, http: &Http, old: &Tokens) -> Result<Tokens> {
        let fields = js!({ "grant_type": "refresh_token", "refresh_token": old.refresh, "client_id": self.client_id });
        match self.ask(http, self.renew_url.unwrap_or(self.token_url), fields).await {
            Ok(v) => tokens(&v, v["refresh_token"].as_str().unwrap_or(&old.refresh)),
            Err(e) if matches!(e.status, Some(400 | 401 | 403)) => Err(RouterError { kind: Kind::SignIn, message: format!("Sign in to this account again. {}", e.message), ..e }),
            Err(e) => Err(e),
        }
    }

    async fn account_id(&self, http: &Http, token: &str) -> Result<Option<String>> {
        match self.account {
            AccountId::None => Ok(None),
            AccountId::ChatGpt => Ok(chatgpt_account(token)),
            AccountId::CloudCode => {
                let url = "https://daily-cloudcode-pa.googleapis.com/v1internal:loadCodeAssist";
                let r = auth::antigravity(token).into_iter().fold(post(http, url)?, |r, (k, v)| r.header(k, v));
                let v = json(r.json(&js!({ "metadata": { "ideType": "ANTIGRAVITY" } }))).await?;
                let p = &v["cloudaicompanionProject"];
                Ok(p.as_str().or(p["id"].as_str()).filter(|p| !p.is_empty()).map(String::from))
            }
        }
    }
}

impl OAuth {
    async fn ask(&self, http: &Http, url: &str, mut fields: Value) -> Result<Value> {
        if let Some(s) = &self.client_secret {
            fields["client_secret"] = s.clone().into();
        }
        let r = post(http, url)?;
        json(if self.json { r.json(&fields) } else { r.form(&fields) }).await
    }
}

fn tokens(v: &Value, refresh: &str) -> Result<Tokens> {
    let access = v["access_token"].as_str().filter(|t| !t.is_empty()).ok_or_else(|| RouterError::provider("The provider sent no token."))?;
    // Some send how long, some until when, in seconds or milliseconds.
    let until = v["expires_at"].as_i64().map(|t| if t < 100_000_000_000 { t * 1000 } else { t });
    let expires = v["expires_in"].as_i64().map(|s| now() + s * 1000).or(until);
    // Without either, it is renewed once an hour.
    Ok(Tokens { access: access.into(), refresh: refresh.into(), expires: Some(expires.unwrap_or(now() + 3_600_000)) })
}

/// The whole address, or `code#state`, or both with a space between them.
fn read_pasted(text: &str) -> Result<(String, String)> {
    let wrong = |why: String| RouterError::new(Kind::Request, why);
    let text = text.trim();
    let (mut code, mut state) = (None, None);
    if let Some((_, query)) = text.split_once('?') {
        let url = Url::parse(&format!("http://localhost/?{}", query.split('#').next().unwrap_or_default())).map_err(|e| wrong(e.to_string()))?;
        for (k, v) in url.query_pairs() {
            match &*k {
                "code" => code = Some(v.into_owned()),
                "state" => state = Some(v.into_owned()),
                "error" => return Err(wrong(format!("The provider refused the sign-in: {}.", crate::error::short(&v)))),
                _ => {}
            }
        }
    } else if let Some((c, s)) = text.split_once(['#', ' ']) {
        (code, state) = (Some(c.trim().into()), Some(s.trim().into()));
    }
    // Claude puts both into the code.
    if let Some((c, s)) = code.as_deref().and_then(|c| c.split_once('#')).map(|(c, s)| (c.to_string(), s.to_string())) {
        (code, state) = (Some(c), state.or(Some(s)));
    }
    let both = code.zip(state).filter(|(c, s)| !c.is_empty() && !s.is_empty());
    both.ok_or_else(|| wrong("Paste the whole address of the page that did not load. It has `code=` in it.".into()))
}

fn chatgpt_account(token: &str) -> Option<String> {
    let claims: Map<String, Value> = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(token.split('.').nth(1)?.trim_end_matches('=')).ok()?).ok()?;
    Some(claims.get("https://api.openai.com/auth")?["chatgpt_account_id"].as_str().filter(|i| !i.is_empty())?.into())
}

pub fn claude_code() -> OAuth {
    OAuth {
        client_id: "9d1c250a-e61b-44d9-88ed-5944d1962f5e",
        client_secret: None,
        page: "https://claude.ai/oauth/authorize",
        token_url: "https://platform.claude.com/v1/oauth/token",
        renew_url: Some("https://console.anthropic.com/v1/oauth/token"),
        back: "http://localhost:53692/callback",
        scopes: "org:create_api_key user:profile user:inference user:sessions:claude_code user:mcp_servers user:file_upload",
        more: &[],
        json: true,
        account: AccountId::None,
    }
}
pub fn codex() -> OAuth {
    OAuth {
        client_id: "app_EMoamEEZ73f0CkXaXp7hrann",
        client_secret: None,
        page: "https://auth.openai.com/oauth/authorize",
        token_url: "https://auth.openai.com/oauth/token",
        renew_url: None,
        back: "http://localhost:1455/auth/callback",
        scopes: "openid profile email offline_access",
        more: &[("id_token_add_organizations", "true"), ("codex_cli_simplified_flow", "true"), ("originator", "tworouter")],
        json: false,
        account: AccountId::ChatGpt,
    }
}
pub fn antigravity(secret: Option<String>) -> OAuth {
    OAuth {
        client_id: "1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com",
        client_secret: Some(secret.unwrap_or_default()),
        page: "https://accounts.google.com/o/oauth2/v2/auth",
        token_url: "https://oauth2.googleapis.com/token",
        renew_url: None,
        back: "http://localhost:51121/oauth-callback",
        scopes: "https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/cclog https://www.googleapis.com/auth/experimentsandconfigs",
        more: &[("access_type", "offline"), ("prompt", "consent")],
        json: false,
        account: AccountId::CloudCode,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_users_paste() {
        let ok = Ok(("a b".into(), "s".into()));
        for text in ["http://localhost:1455/auth/callback?code=a%20b&state=s", " http://localhost/?state=s&code=a+b&scope=x#y ", "?code=a%20b&state=s", "http://localhost/?code=a%20b%23s"] {
            assert_eq!(read_pasted(text), ok, "{text}");
        }
        assert_eq!(read_pasted("abc#s").unwrap().0, "abc");
        assert_eq!(read_pasted("abc  s").unwrap().1, "s");
        for text in ["", "abc", "http://localhost/", "http://localhost/?code=a", "http://localhost/?state=a", "#", "http://localhost/?error=access_denied&state=s"] {
            assert_eq!(read_pasted(text).unwrap_err().kind, Kind::Request, "{text}");
        }
        assert!(read_pasted("http://localhost/?error=access_denied").unwrap_err().message.contains("access_denied"));
    }

    #[test]
    fn the_address_to_open() {
        let s = codex().start().unwrap();
        let url = Url::parse(&s.url).unwrap();
        let all: std::collections::HashMap<_, _> = url.query_pairs().collect();
        assert_eq!(all["state"], s.state);
        assert_eq!(all["code_challenge"], URL_SAFE_NO_PAD.encode(Sha256::digest(&s.verifier)));
        assert_eq!(all["originator"], "tworouter");
        assert!(!s.url.contains(&s.verifier));
        assert_ne!(codex().start().unwrap().state, s.state);
        assert_eq!(antigravity(None).start().err().unwrap().kind, Kind::Unsupported);
    }

    #[test]
    fn times_and_accounts() {
        let of = |v| tokens(&v, "r").unwrap();
        assert!(of(js!({ "access_token": "a", "expires_in": 3600 })).is_fresh());
        assert!(!of(js!({ "access_token": "a", "expires_in": 60 })).is_fresh());
        assert_eq!(of(js!({ "access_token": "a", "expires_at": 2_000_000_000 })).expires, Some(2_000_000_000_000));
        assert_eq!(of(js!({ "access_token": "a", "expires_at": 2_000_000_000_000i64 })).expires, Some(2_000_000_000_000));
        assert!(!format!("{:?}", of(js!({ "access_token": "geheim" }))).contains("geheim"));
        let jwt = |v: Value| format!("x.{}.y", URL_SAFE_NO_PAD.encode(v.to_string()));
        assert_eq!(chatgpt_account(&jwt(js!({ "https://api.openai.com/auth": { "chatgpt_account_id": "acc" } }))), Some("acc".into()));
        assert_eq!(chatgpt_account(&jwt(js!({}))), None);
        assert_eq!(chatgpt_account("opaque"), None);
    }
}
