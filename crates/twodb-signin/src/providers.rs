//! Login providers: anything that speaks OpenID Connect.
use crate::SignInError;
use openidconnect::{
    AsyncHttpClient, AuthenticationFlow, AuthorizationCode, ClientId, ClientSecret, CsrfToken, HttpRequest, HttpResponse, IssuerUrl, Nonce, PkceCodeChallenge,
    OAuth2TokenResponse, PkceCodeVerifier, RedirectUrl, Scope, TokenResponse,
    core::{CoreClient, CoreProviderMetadata, CoreResponseType, CoreUserInfoClaims},
};
use std::{future::Future, pin::Pin, time::Duration};
use twodb_contract::{Error, Result};
use twodb_identity::Login;
use url::Url;

#[derive(Clone)]
pub struct Provider {
    /// Part of the address it returns to: `<server>/auth/callback/<id>`.
    pub id: String,
    /// Shown on the button.
    pub name: String,
    /// E.g. `https://id.example.com`. Exactly as the provider writes it.
    pub issuer: String,
    pub client_id: String,
    pub client_secret: String,
}
impl Provider {
    pub fn google(client_id: impl Into<String>, client_secret: impl Into<String>) -> Self {
        Provider {
            id: "google".into(),
            name: "Google".into(),
            issuer: "https://accounts.google.com".into(),
            client_id: client_id.into(),
            client_secret: client_secret.into(),
        }
    }
    pub(crate) fn check(&self) -> Result<(), SignInError> {
        let bad = |why: &str| Err(SignInError(format!("login provider {:?}: {why}", self.id)));
        if self.id.is_empty() || !self.id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') {
            return bad("the id may only have small letters, digits and -");
        }
        if self.client_id.is_empty() || self.client_secret.is_empty() {
            return bad("the client id or secret is missing");
        }
        match Url::parse(&self.issuer) {
            Ok(u) if crate::safe(&u) => Ok(()),
            _ => bad("the issuer must be an address with https"),
        }
    }
}
impl std::fmt::Debug for Provider {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(f, "Provider({}, {})", self.id, self.issuer)
    }
}

/// What must be remembered until the user comes back.
pub struct Away {
    pub provider: String,
    pub state: CsrfToken,
    nonce: Nonce,
    verifier: PkceCodeVerifier,
    /// Read again for each sign-in, so new keys of the provider are never missed.
    metadata: CoreProviderMetadata,
}

fn failed(e: impl std::fmt::Display) -> Error {
    Error { detail: Some(e.to_string()), ..Error::new("provider.failed", "The login provider gave a wrong answer or cannot be reached.") }
}
fn why(e: &dyn std::error::Error) -> String {
    std::iter::successors(Some(e), |e| e.source()).map(|e| e.to_string()).collect::<Vec<_>>().join(": ")
}

pub struct Http(reqwest::Client);
impl Http {
    pub fn new() -> Result<Self, SignInError> {
        // A redirect could lead into the private network.
        let http = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(15)).build();
        http.map(Http).map_err(|e| SignInError(e.to_string()))
    }
}
impl<'c> AsyncHttpClient<'c> for Http {
    type Error = reqwest::Error;
    type Future = Pin<Box<dyn Future<Output = Result<HttpResponse, reqwest::Error>> + Send + Sync + 'c>>;
    fn call(&'c self, r: HttpRequest) -> Self::Future {
        let http = self.0.clone();
        Box::pin(async move {
            let r = http.execute(r.try_into()?).await?;
            let mut reply = HttpResponse::new(vec![]);
            *reply.status_mut() = r.status();
            *reply.headers_mut() = r.headers().clone();
            *reply.body_mut() = r.bytes().await?.to_vec();
            Ok(reply)
        })
    }
}

macro_rules! client {
    ($p:expr, $metadata:expr, $back:expr) => {
        CoreClient::from_provider_metadata($metadata, ClientId::new($p.client_id.clone()), Some(ClientSecret::new($p.client_secret.clone())))
            .set_redirect_uri(RedirectUrl::from_url($back))
    };
}

impl Provider {
    /// Where to send the user.
    pub async fn leave(&self, http: &Http, back: Url) -> Result<(Url, Away)> {
        let issuer = IssuerUrl::new(self.issuer.clone()).map_err(failed)?;
        let metadata = CoreProviderMetadata::discover_async(issuer, http).await.map_err(|e| failed(why(&e)))?;
        let client = client!(self, metadata.clone(), back);
        let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
        let (url, state, nonce) = client
            .authorize_url(AuthenticationFlow::<CoreResponseType>::AuthorizationCode, CsrfToken::new_random, Nonce::new_random)
            .add_scopes(["email", "profile"].map(|s| Scope::new(s.into())))
            .set_pkce_challenge(challenge)
            .url();
        Ok((url, Away { provider: self.id.clone(), state, nonce, verifier, metadata }))
    }

    /// Who came back.
    pub async fn arrive(&self, http: &Http, back: Url, code: String, away: Away) -> Result<Login> {
        let client = client!(self, away.metadata, back);
        let ask = client.exchange_code(AuthorizationCode::new(code)).map_err(failed)?.set_pkce_verifier(away.verifier);
        let tokens = ask.request_async(http).await.map_err(|e| failed(why(&e)))?;
        let token = tokens.id_token().ok_or_else(|| failed("there is no ID token"))?;
        // Signature, issuer, audience, expiry and nonce.
        let claims = token.claims(&client.id_token_verifier(), &away.nonce).map_err(|e| failed(why(&e)))?;
        let mut name = claims.name().and_then(|n| n.get(None)).map(|n| n.to_string());
        let mut email = claims.email().map(|e| (e.to_string(), claims.email_verified() == Some(true)));
        // Some providers only say this when asked.
        if (name.is_none() || email.is_none())
            && let Ok(ask) = client.user_info(tokens.access_token().clone(), Some(claims.subject().clone()))
        {
            let info: CoreUserInfoClaims = ask.request_async(http).await.map_err(|e| failed(why(&e)))?;
            name = name.or_else(|| info.name().and_then(|n| n.get(None)).map(|n| n.to_string()));
            email = email.or_else(|| info.email().map(|e| (e.to_string(), info.email_verified() == Some(true))));
        }
        Ok(Login {
            provider: claims.issuer().to_string(),
            subject: claims.subject().to_string(),
            name: name.or_else(|| email.as_ref().map(|e| e.0.clone())).unwrap_or_default(),
            verified_email: email.filter(|e| e.1).map(|e| e.0),
            passkey: None,
        })
    }
}
