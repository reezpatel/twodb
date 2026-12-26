//! Installation-level domains and ACME. Account credentials, challenges and certificate private keys
//! stay encrypted in `kv.server` through `ServerDomains`; none belongs to a workspace or public reply.
use instant_acme::{
    Account, AccountCredentials, AuthorizationStatus, ChallengeType, Identifier, LetsEncrypt, NewAccount, NewOrder, OrderStatus,
    RetryPolicy,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use twodb_contract::{Error, Result};

pub type Challenges = Arc<Mutex<BTreeMap<String, (String, Instant)>>>;
#[derive(Clone)]
pub struct ServerDomains {
    pub workspaces: twodb_workspace::Workspaces,
    pub challenges: Challenges,
    pub directory: Option<String>,
    pub contact: Option<String>,
}
impl ServerDomains {
    pub fn new(workspaces: twodb_workspace::Workspaces, directory: Option<String>, contact: Option<String>) -> Self {
        Self { workspaces, challenges: Default::default(), directory, contact }
    }
    pub fn enabled(&self) -> bool {
        self.directory.is_some()
    }
    pub fn is_builtin(&self, host: &str) -> bool {
        std::env::var("TWODB_SITES_DOMAIN").ok().is_some_and(|base| {
            host.strip_suffix(&format!(".{}", base.trim_end_matches('.'))).is_some_and(|label| !label.is_empty() && !label.contains('.'))
        })
    }
    async fn sealed(&self, key: &str, value: &impl Serialize) -> Result<()> {
        let data = serde_json::to_vec(value).map_err(Error::internal)?;
        let place = twodb_contract::kernel::server_place();
        let value = self.workspaces.keys().seal(place, "publish", key, &data)?;
        self.workspaces
            .shared({
                let key = key.to_string();
                move |db| {
                    db.execute("INSERT OR REPLACE INTO _kernel_kv(plugin,secret,key,value) VALUES('publish',1,?1,?2)", (&key, value))
                        .map_err(Error::internal)?;
                    Ok(())
                }
            })
            .await
    }
    async fn unsealed<T: serde::de::DeserializeOwned + Send + 'static>(&self, key: &str) -> Result<Option<T>> {
        let key = key.to_string();
        let workspaces = self.workspaces.clone();
        workspaces
            .clone()
            .shared(move |db| {
                let value = db
                    .query_row("SELECT value FROM _kernel_kv WHERE plugin='publish' AND secret=1 AND key=?1", [&key], |r| {
                        r.get::<_, Vec<u8>>(0)
                    })
                    .ok();
                value
                    .map(|v| {
                        workspaces
                            .keys()
                            .unseal(twodb_contract::kernel::server_place(), "publish", &key, &v)
                            .and_then(|v| serde_json::from_slice(&v).map_err(Error::internal))
                    })
                    .transpose()
            })
            .await
    }
    pub async fn challenge(&self, host: &str, path: &str) -> Option<String> {
        let token = path.strip_prefix("/.well-known/acme-challenge/")?;
        if token.is_empty() || !token.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b)) {
            return None;
        }
        let now = Instant::now();
        let all = self.challenges.lock().ok()?;
        all.get(&format!("{host}/{token}")).filter(|(_, until)| *until > now).map(|(v, _)| v.clone())
    }
    /// TXT proof plus CNAME routing, then a real HTTP-01 order. Never activates on CNAME alone.
    pub async fn verify_and_issue(&self, domain: &publish_api::DomainInfo) -> Result<(bool, bool, Option<Certificate>, Option<String>)> {
        let ownership = dns_txt(&domain.txt_name, &domain.txt_value).await?;
        if !ownership {
            return Ok((false, false, None, Some("The TXT record is not visible yet. Check its name and exact value.".into())));
        }
        let route = dns_cname(&domain.hostname, &domain.cname_target).await?;
        if !route {
            return Ok((
                true,
                false,
                None,
                Some(format!(
                    "Ownership is verified. Add a CNAME from {} to {} before requesting a certificate.",
                    domain.hostname, domain.cname_target
                )),
            ));
        }
        if !self.enabled() {
            return Ok((
                true,
                true,
                None,
                Some("DNS is verified. Set TWODB_ACME_DIRECTORY and TWODB_ACME_CONTACT before issuing a certificate.".into()),
            ));
        }
        let result = self.issue(&domain.hostname).await;
        self.challenges.lock().map_err(Error::internal)?.retain(|_, (_, until)| *until > Instant::now());
        match result {
            Ok(cert) => Ok((true, true, Some(cert), None)),
            Err(e) => Ok((true, true, None, Some(e.to_string()))),
        }
    }
    pub async fn renew(&self, hostname: &str) -> Result<Certificate> {
        self.issue(hostname).await
    }
    /// Testing hook: injects a real certificate only in an explicitly test-built server. Production
    /// certificates can enter this store only through the ACME flow above.
    #[cfg(debug_assertions)]
    pub async fn test_certificate(&self, cert: Certificate) -> Result<()> {
        self.sealed(&format!("acme/certificate/{}", cert.hostname), &cert).await
    }
    async fn issue(&self, hostname: &str) -> Result<Certificate> {
        let credentials = self.unsealed::<AccountCredentials>("acme/account").await?;
        let account = match credentials {
            Some(c) => Account::builder().map_err(acme)?.from_credentials(c).await.map_err(acme)?,
            None => {
                let contact = self.contact.as_deref().map(|c| format!("mailto:{c}"));
                let contacts = contact.as_deref().into_iter().collect::<Vec<_>>();
                let (a, c) = Account::builder()
                    .map_err(acme)?
                    .create(
                        &NewAccount { contact: &contacts, terms_of_service_agreed: true, only_return_existing: false },
                        self.directory.clone().unwrap_or_else(|| LetsEncrypt::Production.url().into()),
                        None,
                    )
                    .await
                    .map_err(acme)?;
                self.sealed("acme/account", &c).await?;
                a
            }
        };
        let ids = [Identifier::Dns(hostname.into())];
        let mut order = account.new_order(&NewOrder::new(ids.as_slice())).await.map_err(acme)?;
        let mut auths = order.authorizations();
        while let Some(auth) = auths.next().await {
            let mut auth = auth.map_err(acme)?;
            if auth.status != AuthorizationStatus::Pending {
                continue;
            }
            let mut ch = auth
                .challenge(ChallengeType::Http01)
                .ok_or_else(|| Error::new("publish.acme_failed", "The ACME order did not offer HTTP-01."))?;
            self.challenges.lock().map_err(Error::internal)?.insert(
                format!("{hostname}/{}", ch.token),
                (ch.key_authorization().as_str().into(), Instant::now() + Duration::from_secs(900)),
            );
            ch.set_ready().await.map_err(acme)?;
        }
        let policy = RetryPolicy::new().timeout(Duration::from_secs(75));
        if order.poll_ready(&policy).await.map_err(acme)? != OrderStatus::Ready {
            return Err(Error::new(
                "publish.acme_failed",
                "The certificate authority did not validate this hostname. Check the public challenge route and try again.",
            ));
        }
        let key = order.finalize().await.map_err(acme)?;
        let pem = order.poll_certificate(&policy).await.map_err(acme)?;
        self.challenges.lock().map_err(Error::internal)?.retain(|k, _| !k.starts_with(&format!("{hostname}/")));
        let expires = certificate_expiry(&pem);
        let cert = Certificate { hostname: hostname.into(), certificate: pem, private_key: key, expires_at: expires };
        self.sealed(&format!("acme/certificate/{hostname}"), &cert).await?;
        Ok(cert)
    }
    pub async fn certificate(&self, hostname: &str) -> Result<Option<Certificate>> {
        self.unsealed(&format!("acme/certificate/{hostname}")).await
    }
    pub async fn forget(&self, hostname: &str) -> Result<()> {
        let key = format!("acme/certificate/{hostname}");
        self.workspaces
            .shared(move |db| {
                db.execute("DELETE FROM _kernel_kv WHERE plugin='publish' AND secret=1 AND key=?1", [&key]).map_err(Error::internal)?;
                Ok(())
            })
            .await
    }
}
fn acme(e: instant_acme::Error) -> Error {
    Error::new("publish.acme_failed", e.to_string())
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Certificate {
    pub hostname: String,
    pub certificate: String,
    pub private_key: String,
    pub expires_at: i64,
}
fn certificate_expiry(pem: &str) -> i64 {
    // x509-parser is optional in instant-acme. Conservative 30-day renewal even if parsing fails;
    // ACME replacement is persisted before this one is removed.
    let Some((_, pem)) = x509_parser::pem::parse_x509_pem(pem.as_bytes()).ok() else { return now() + 30 * 86_400_000 };
    x509_parser::parse_x509_certificate(&pem.contents)
        .ok()
        .map(|(_, c)| c.validity().not_after.timestamp() * 1000)
        .unwrap_or_else(|| now() + 30 * 86_400_000)
}
fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as i64
}
async fn dns_json(name: &str, kind: &str) -> Result<serde_json::Value> {
    let resolver = std::env::var("TWODB_DNS_OVER_HTTPS").unwrap_or_else(|_| "https://cloudflare-dns.com/dns-query".into());
    let url = format!("{resolver}?name={}&type={kind}", urlencoding(name));
    let client = twodb_http::Http::new(&[]).map_err(Error::internal)?;
    let r = client
        .get(&url)
        .map_err(|e| Error::new("publish.domain_failed", e.to_string()))?
        .header("accept", "application/dns-json")
        .send()
        .await
        .map_err(domain_error)?;
    r.json().await.map_err(domain_error)
}
fn domain_error(e: impl std::fmt::Display) -> Error {
    Error::new("publish.domain_failed", e.to_string())
}
fn urlencoding(v: &str) -> String {
    v.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-._".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}
async fn dns_txt(name: &str, wanted: &str) -> Result<bool> {
    let value = dns_json(name, "TXT").await?;
    Ok(value["Answer"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|a| a["data"].as_str())
        .any(|txt| txt.trim_matches('"').split("\" \"").any(|v| v == wanted)))
}
async fn dns_cname(host: &str, target: &str) -> Result<bool> {
    let value = dns_json(host, "CNAME").await?;
    Ok(value["Answer"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|a| a["data"].as_str())
        .any(|v| v.trim_end_matches('.').eq_ignore_ascii_case(target)))
}
