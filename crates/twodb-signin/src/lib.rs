#![doc = include_str!("../README.md")]
mod flow;
mod pages;
mod passkeys;
mod providers;

pub use pages::routes;
pub use providers::Provider;
use std::{collections::HashMap, fmt, sync::Mutex};
use twodb_identity::Identity;
use url::{Host, Url};

pub struct Settings {
    /// The address people use, e.g. `https://twodb.example.com`. Passkeys belong to it: if it changes,
    /// they stop working.
    pub public_url: String,
    pub providers: Vec<Provider>,
    /// Where the page may send people back to, e.g. `twodb://signed-in`. Compared exactly.
    pub apps: Vec<String>,
}

/// What is wrong with the settings.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignInError(pub String);
impl fmt::Display for SignInError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for SignInError {}

/// The sign-in page of a server.
pub struct SignInPage {
    identity: Identity,
    public: Url,
    providers: Vec<Provider>,
    apps: Vec<String>,
    passkeys: passkeys::Passkeys,
    http: providers::Http,
    flows: Mutex<HashMap<String, flow::Flow>>,
    /// Those who are done, by the code their app gets.
    done: Mutex<HashMap<String, flow::Done>>,
}

/// `http` only on the same computer, for development.
fn safe(u: &Url) -> bool {
    match u.scheme() {
        "https" => true,
        "http" => match u.host() {
            Some(Host::Domain(d)) => d == "localhost",
            Some(Host::Ipv4(ip)) => ip.is_loopback(),
            _ => false,
        },
        _ => false,
    }
}

impl SignInPage {
    pub fn new(identity: Identity, settings: Settings) -> Result<Self, SignInError> {
        let public = Url::parse(&settings.public_url).map_err(|e| SignInError(format!("{:?}: {e}", settings.public_url)))?;
        if !safe(&public) || public.path() != "/" || public.query().is_some() {
            return Err(SignInError(format!("{public}: must look like https://twodb.example.com")));
        }
        for (i, p) in settings.providers.iter().enumerate() {
            p.check()?;
            if settings.providers[..i].iter().any(|o| o.id == p.id) {
                return Err(SignInError(format!("login provider {:?} is there twice", p.id)));
            }
        }
        for app in &settings.apps {
            // Anything a browser runs or shows itself would give the code away.
            let bad = |u: Url| ["javascript", "data", "blob", "file", "about", "http", "https"].contains(&u.scheme()) || u.query().is_some() || u.fragment().is_some();
            if Url::parse(app).map_or(true, bad) {
                return Err(SignInError(format!("{app:?}: must look like twodb://signed-in")));
            }
        }
        Ok(SignInPage {
            passkeys: passkeys::Passkeys::new(&public)?,
            http: providers::Http::new()?,
            identity,
            public,
            providers: settings.providers,
            apps: settings.apps,
            flows: Default::default(),
            done: Default::default(),
        })
    }
}
