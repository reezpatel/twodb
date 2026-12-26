//! Dynamic SNI certificates for hosted static sites. Certificates and private keys are decrypted
//! only by the domain capability, never returned through an API. A bounded memory cache avoids a
//! database read on every handshake and expires before stale certificate state can linger.
use std::{
    collections::HashMap,
    fmt,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio_rustls::rustls::{
    pki_types::{CertificateDer, PrivateKeyDer, pem::PemObject},
    server::{ClientHello, ResolvesServerCert},
    sign::CertifiedKey,
};
use twodb_contract::{Error, Result};

pub struct SiteCertificates {
    domains: Arc<twodb_domains::ServerDomains>,
    fallback: Option<Arc<CertifiedKey>>,
    cached: Mutex<HashMap<String, (Instant, Arc<CertifiedKey>)>>,
}
impl fmt::Debug for SiteCertificates {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SiteCertificates(***)")
    }
}
impl SiteCertificates {
    pub fn new(domains: Arc<twodb_domains::ServerDomains>, fallback: Option<&str>, key: Option<&str>) -> Result<Self> {
        let fallback = match (fallback, key) {
            (Some(chain), Some(key)) => Some(Arc::new(parse(chain, key)?)),
            _ => None,
        };
        Ok(Self { domains, fallback, cached: Default::default() })
    }
    pub async fn for_host(&self, host: &str) -> Option<Arc<CertifiedKey>> {
        if let Some((until, key)) = self.cached.lock().ok()?.get(host) {
            if *until > Instant::now() {
                return Some(key.clone());
            }
        }
        let cert = self.domains.certificate(host).await.ok().flatten().filter(|c| c.expires_at > now())?;
        let key = Arc::new(parse(&cert.certificate, &cert.private_key).ok()?);
        self.cached.lock().ok()?.insert(host.into(), (Instant::now() + Duration::from_secs(30), key.clone()));
        Some(key)
    }
    pub fn resolve_now(&self, host: Option<&str>) -> Option<Arc<CertifiedKey>> {
        let host = host?;
        if let Some(key) = self.cached.lock().ok()?.get(host).filter(|(until, _)| *until > Instant::now()).map(|(_, key)| key.clone()) {
            return Some(key);
        }
        self.fallback.as_ref().filter(|_| self.domains.is_builtin(host)).cloned()
    }
}
fn parse(chain: &str, key: &str) -> Result<CertifiedKey> {
    let certs = CertificateDer::pem_slice_iter(chain.as_bytes())
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(|e| Error::new("publish.certificate_invalid", e.to_string()))?;
    let key = PrivateKeyDer::from_pem_slice(key.as_bytes()).map_err(|e| Error::new("publish.certificate_invalid", e.to_string()))?;
    let signing = tokio_rustls::rustls::crypto::aws_lc_rs::sign::any_supported_type(&key)
        .map_err(|e| Error::new("publish.certificate_invalid", e.to_string()))?;
    Ok(CertifiedKey::new(certs, signing))
}
fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as i64
}

/// Accept TLS after choosing the exact SNI hostname from the encrypted domain store.
pub async fn accept(
    listener: &tokio::net::TcpListener,
    certificates: &SiteCertificates,
) -> std::io::Result<(tokio_rustls::server::TlsStream<tokio::net::TcpStream>, std::net::SocketAddr)> {
    loop {
        let (stream, peer) = listener.accept().await?;
        let hello = tokio_rustls::LazyConfigAcceptor::new(tokio_rustls::rustls::server::Acceptor::default(), stream);
        let hello = match hello.await {
            Ok(h) => h,
            Err(_) => continue,
        };
        let host = hello.client_hello().server_name().map(str::to_ascii_lowercase);
        let Some(host) = host else { continue };
        let Some(key) = certificates.for_host(&host).await.or_else(|| certificates.resolve_now(Some(&host))) else { continue };
        let config = tokio_rustls::rustls::ServerConfig::builder_with_provider(Arc::new(
            tokio_rustls::rustls::crypto::aws_lc_rs::default_provider(),
        ))
        .with_safe_default_protocol_versions()
        .map_err(std::io::Error::other)?
        .with_no_client_auth()
        .with_cert_resolver(Arc::new(Fixed(key)));
        match hello.into_stream(Arc::new(config)).await {
            Ok(stream) => return Ok((stream, peer)),
            Err(_) => continue,
        }
    }
}
#[derive(Debug)]
struct Fixed(Arc<CertifiedKey>);
impl ResolvesServerCert for Fixed {
    fn resolve(&self, _: ClientHello<'_>) -> Option<Arc<CertifiedKey>> {
        Some(self.0.clone())
    }
}

/// Axum listener that accepts TCP, reads SNI, selects an exact stored certificate and then serves HTTP.
pub struct TlsListener {
    pub listener: tokio::net::TcpListener,
    pub certificates: SiteCertificates,
}
impl axum::serve::Listener for TlsListener {
    type Io = tokio_rustls::server::TlsStream<tokio::net::TcpStream>;
    type Addr = SocketAddr;
    async fn accept(&mut self) -> (Self::Io, Self::Addr) {
        accept(&self.listener, &self.certificates).await.expect("public TLS listener")
    }
    fn local_addr(&self) -> std::io::Result<Self::Addr> {
        self.listener.local_addr()
    }
}
use std::net::SocketAddr;

#[cfg(test)]
mod tests {
    use super::*;
    use twodb_workspace::{MasterKey, Workspaces};

    #[tokio::test]
    async fn built_in_certificate_is_scoped_and_unknown_custom_hosts_do_not_borrow_it() {
        // A local generated wildcard exercises the actual rustls parser and selection. No ACME/network.
        let made = rcgen::generate_simple_self_signed(vec!["*.sites.example.test".into()]).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let workspaces = Workspaces::open(
            dir.path(),
            Default::default(),
            twodb_workspace::Keys { current: Some("ab".repeat(32).parse::<MasterKey>().unwrap()), old: vec![] },
        )
        .unwrap();
        let domains = twodb_domains::ServerDomains::new(workspaces, None, None);
        // SAFETY: this test process owns the local test environment.
        unsafe {
            std::env::set_var("TWODB_SITES_DOMAIN", "sites.example.test");
        }
        let certs = SiteCertificates::new(Arc::new(domains), Some(&made.cert.pem()), Some(&made.signing_key.serialize_pem())).unwrap();
        assert!(certs.resolve_now(Some("docs.sites.example.test")).is_some());
        assert!(certs.resolve_now(Some("preview--docs.sites.example.test")).is_some());
        assert!(certs.resolve_now(Some("nested.docs.sites.example.test")).is_none());
        assert!(certs.resolve_now(Some("other.example.com")).is_none());
        assert!(certs.resolve_now(None).is_none());
    }

    #[tokio::test]
    async fn custom_domain_certificate_completes_a_real_tls_handshake_without_a_wildcard() {
        let made = rcgen::generate_simple_self_signed(vec!["www.example.test".into()]).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let workspaces = Workspaces::open(
            dir.path(),
            Default::default(),
            twodb_workspace::Keys { current: Some("ab".repeat(32).parse::<MasterKey>().unwrap()), old: vec![] },
        )
        .unwrap();
        let domains = Arc::new(twodb_domains::ServerDomains::new(workspaces, None, None));
        domains
            .test_certificate(twodb_domains::Certificate {
                hostname: "www.example.test".into(),
                certificate: made.cert.pem(),
                private_key: made.signing_key.serialize_pem(),
                expires_at: now() + 86_400_000,
            })
            .await
            .unwrap();
        let certs = Arc::new(SiteCertificates::new(domains, None, None).unwrap());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let selected = certs.clone();
        let server = tokio::spawn(async move {
            let (_stream, _) = accept(&listener, &selected).await.unwrap();
        });
        let mut roots = tokio_rustls::rustls::RootCertStore::empty();
        roots.add(made.cert.der().clone()).unwrap();
        let config = tokio_rustls::rustls::ClientConfig::builder_with_provider(Arc::new(
            tokio_rustls::rustls::crypto::aws_lc_rs::default_provider(),
        ))
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_root_certificates(roots)
        .with_no_client_auth();
        let connector = tokio_rustls::TlsConnector::from(Arc::new(config));
        let tcp = tokio::net::TcpStream::connect(address).await.unwrap();
        let name = tokio_rustls::rustls::pki_types::ServerName::try_from("www.example.test").unwrap();
        let _tls = connector.connect(name, tcp).await.unwrap();
        server.await.unwrap();
    }
}
