use super::{Service, answer, reason, text};
use crate::provider::{ProviderError, Result, from_twodb, hide, now, random, short};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{fmt, time::Duration};
use twodb_http::{Http, reqwest::Url};

/// What a user can allow. Google's pages list these as enough for everything we do.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Scope {
    /// Reading and sending. Nothing in Gmail can be changed with it.
    Mail,
    /// The list of calendars, and changing events.
    Calendars,
    Contacts,
}
impl Scope {
    fn names(self) -> &'static [&'static str] {
        match self {
            Scope::Mail => &["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.send"],
            Scope::Calendars => &["https://www.googleapis.com/auth/calendar.calendarlist.readonly", "https://www.googleapis.com/auth/calendar.events"],
            Scope::Contacts => &["https://www.googleapis.com/auth/contacts"],
        }
    }
    fn label(self) -> &'static str {
        match self {
            Scope::Mail => "mail",
            Scope::Calendars => "calendars",
            Scope::Contacts => "contacts",
        }
    }
}
/// For the address of the account. The page that tells it belongs to OpenID.
const EMAIL: &str = "openid https://www.googleapis.com/auth/userinfo.email";

/// How this server is registered at Google.
#[derive(Clone)]
pub struct Setup {
    pub client_id: String,
    pub client_secret: String,
    /// Where Google sends the user back to. It has to be entered at Google in the same way.
    pub back: String,
    pub service: Service,
}
/// Keep it until the user is back.
#[derive(Clone, Serialize, Deserialize)]
pub struct Started {
    /// Where the user has to go.
    pub url: String,
    pub state: String,
    pub verifier: String,
    pub scopes: Vec<Scope>,
}
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Tokens {
    pub access: String,
    pub refresh: String,
    /// When `access` has to be renewed, in milliseconds since 1970.
    pub expires: i64,
    /// When the user has to sign in again, if Google says so.
    pub ends: Option<i64>,
}
#[derive(Debug, Clone)]
pub struct Grant {
    pub tokens: Tokens,
    pub address: String,
    /// What the user allowed. One can leave out calendars or contacts.
    pub scopes: Vec<Scope>,
}

impl fmt::Debug for Setup {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.debug_struct("Setup").field("client_id", &self.client_id).field("back", &self.back).finish_non_exhaustive()
    }
}
impl fmt::Debug for Started {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.debug_struct("Started").field("scopes", &self.scopes).finish_non_exhaustive()
    }
}
impl fmt::Debug for Tokens {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.debug_struct("Tokens").field("expires", &self.expires).field("ends", &self.ends).finish_non_exhaustive()
    }
}
impl Tokens {
    /// For at least two more minutes.
    pub fn is_fresh(&self) -> bool {
        !self.access.is_empty() && self.expires - 120_000 > now()
    }
}

impl Setup {
    /// `address` is the account to choose, if it is known already.
    pub fn start(&self, scopes: &[Scope], address: Option<&str>) -> Result<Started> {
        let (state, verifier) = (URL_SAFE_NO_PAD.encode(random::<24>()), URL_SAFE_NO_PAD.encode(random::<48>()));
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(&verifier));
        let names = scopes.iter().flat_map(|s| s.names()).copied().chain([EMAIL]).collect::<Vec<_>>().join(" ");
        let own = [
            ("client_id", &*self.client_id), ("response_type", "code"), ("redirect_uri", &self.back), ("scope", &names), ("state", &state),
            ("code_challenge", &challenge), ("code_challenge_method", "S256"),
            // Only so does Google give a refresh token each time.
            ("access_type", "offline"), ("prompt", "consent"), ("include_granted_scopes", "true"),
        ];
        let hint = address.map(|a| ("login_hint", a));
        let url = Url::parse_with_params(&self.service.sign_in, own.into_iter().chain(hint)).map_err(|_| ProviderError::Refused { why: "The address of Google is wrong.".into() })?;
        Ok(Started { url: url.into(), state, verifier, scopes: scopes.to_vec() })
    }

    /// `state` and `code` are what Google added to the address the user came back to.
    pub async fn finish(&self, http: &Http, started: &Started, state: &str, code: &str) -> Result<Grant> {
        let refuse = |why: String| Err(ProviderError::Refused { why });
        if state != started.state {
            return refuse("This belongs to another sign-in. Start again.".into());
        }
        let fields = [("grant_type", "authorization_code"), ("code", code), ("code_verifier", &started.verifier), ("redirect_uri", &self.back)];
        let v = match self.ask(http, &self.service.token, &fields, true).await? {
            Ok(v) => v,
            Err((why, _)) if why == "invalid_grant" => return refuse("This sign-in was used already or is too old. Start again.".into()),
            Err((why, said)) => return refuse(self.explain(&why, &said)),
        };
        let given = text(&v["scope"]);
        let has = |s: &Scope| s.names().iter().all(|n| given.split(' ').any(|g| g == *n));
        let missing: Vec<_> = started.scopes.iter().filter(|s| !has(s)).collect();
        if missing.contains(&&Scope::Mail) || (!missing.is_empty() && missing.len() == started.scopes.len()) {
            let what: Vec<_> = missing.iter().map(|s| s.label()).collect();
            return refuse(format!("The access to {} was not allowed. Sign in again and tick all boxes.", what.join(" and ")));
        }
        let Some(refresh) = v["refresh_token"].as_str().filter(|t| !t.is_empty()) else {
            return refuse("Google gave no lasting access. Try again.".into());
        };
        let tokens = tokens(&v, refresh, None)?;
        let address = self.address(http, &tokens).await?;
        Ok(Grant { tokens, address, scopes: started.scopes.iter().filter(|s| has(s)).copied().collect() })
    }

    async fn address(&self, http: &Http, tokens: &Tokens) -> Result<String> {
        let r = http.get(&self.service.user).map_err(from_twodb)?.bearer_auth(&tokens.access).timeout(Duration::from_secs(30));
        let (status, _, body) = answer(r.send().await).await.map_err(|e| e.0)?;
        let v: Value = serde_json::from_slice(&body).unwrap_or_default();
        match v["email"].as_str() {
            Some(a) if status == 200 => Ok(a.into()),
            _ => Err(ProviderError::Connection { why: format!("Google did not tell the address ({status})") }),
        }
    }

    /// `SignIn` means that the access has ended.
    pub async fn renew(&self, http: &Http, old: &Tokens) -> Result<Tokens> {
        match self.ask(http, &self.service.token, &[("grant_type", "refresh_token"), ("refresh_token", &old.refresh)], true).await? {
            Ok(v) => tokens(&v, v["refresh_token"].as_str().unwrap_or(&old.refresh), old.ends),
            Err((why, _)) if why == "invalid_grant" => Err(ProviderError::SignIn),
            Err((why, said)) => Err(ProviderError::Refused { why: self.explain(&why, &said) }),
        }
    }

    /// Ends the access at Google. Fine if it has ended already.
    pub async fn revoke(&self, http: &Http, tokens: &Tokens) -> Result<()> {
        match self.ask(http, &self.service.revoke, &[("token", &tokens.refresh)], false).await? {
            Err((why, said)) if why != "invalid_token" => Err(ProviderError::Refused { why: self.explain(&why, &said) }),
            _ => Ok(()),
        }
    }

    fn explain(&self, reason: &str, said: &str) -> String {
        match reason {
            "invalid_client" | "unauthorized_client" => "Google does not know this server. Its admin has to check id and secret in the settings.".into(),
            "redirect_uri_mismatch" => format!("The address {} is not registered at Google. The admin of this server has to add it.", self.back),
            _ if said.is_empty() => format!("Google said: {}", short(reason)),
            _ => format!("Google said: {said}"),
        }
    }

    /// Inside: the reason and text of a refusal.
    async fn ask(&self, http: &Http, url: &str, fields: &[(&str, &str)], own: bool) -> Result<std::result::Result<Value, (String, String)>> {
        let mut fields = fields.to_vec();
        if own {
            fields.extend([("client_id", &*self.client_id), ("client_secret", &*self.client_secret)]);
        }
        let r = http.post(url).map_err(from_twodb)?.form(&fields).timeout(Duration::from_secs(30));
        let (status, wait, body) = answer(r.send().await).await.map_err(|e| e.0)?;
        match status {
            200..300 => Ok(Ok(serde_json::from_slice(&body).unwrap_or_default())),
            429 => Err(ProviderError::Later { seconds: wait.unwrap_or(60) }),
            408 | 500.. => Err(ProviderError::Connection { why: format!("Google has a problem ({status})") }),
            _ => {
                let (why, mut said) = reason(&body);
                let secrets: Vec<_> = fields.iter().filter(|f| ["code", "code_verifier", "refresh_token", "token", "client_secret"].contains(&f.0)).map(|f| f.1).collect();
                hide(&mut said, &secrets);
                Ok(Err((why, said)))
            }
        }
    }
}

fn tokens(v: &Value, refresh: &str, ends: Option<i64>) -> Result<Tokens> {
    let access = v["access_token"].as_str().filter(|t| !t.is_empty()).ok_or_else(|| ProviderError::Connection { why: "Google sent no token".into() })?;
    let after = |name: &str| v[name].as_i64().filter(|s| *s > 0).map(|s| now() + s * 1000);
    Ok(Tokens { access: access.into(), refresh: refresh.into(), expires: after("expires_in").unwrap_or(now() + 3_000_000), ends: after("refresh_token_expires_in").or(ends) })
}
