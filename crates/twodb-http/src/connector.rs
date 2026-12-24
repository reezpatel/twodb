use crate::{is_own, plain, refused};
use futures_util::{StreamExt, stream::FuturesUnordered};
use rustls_platform_verifier::Verifier;
use sha2::{Digest, Sha256};
use std::{collections::{BTreeMap, BTreeSet}, fmt, io, sync::{Arc, Mutex}, time::Duration};
use tokio::{io::{AsyncRead, AsyncWrite}, net::TcpStream, time::timeout};
use tokio_rustls::{
    TlsConnector,
    rustls::{
        self, ClientConfig, DigitallySignedStruct, SignatureScheme,
        client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
        crypto::{CryptoProvider, aws_lc_rs},
        pki_types::{CertificateDer, ServerName, UnixTime},
    },
};
use twodb_contract::{Error, Result};

/// What a connection is read from and written to. It has no time limit of its own.
pub trait Stream: AsyncRead + AsyncWrite + Send + Sync + Unpin + fmt::Debug {}
impl<T: AsyncRead + AsyncWrite + Send + Sync + Unpin + fmt::Debug> Stream for T {}

const PATIENCE: Duration = Duration::from_secs(10);

/// Connections that are not HTTP, e.g. to mail servers, with the same rules as `Http`. A copy is cheap.
#[derive(Clone)]
pub struct Connector {
    allowed: Arc<BTreeSet<String>>,
    /// Certificates that are accepted although nobody vouches for them, for each host.
    accepted: Arc<BTreeMap<String, BTreeSet<String>>>,
    crypto: Arc<CryptoProvider>,
    public: Arc<Verifier>,
}

impl Connector {
    /// `allowed` are hosts that may be in the own network, without port.
    pub fn new(allowed: &[String]) -> Result<Connector> {
        let crypto = Arc::new(aws_lc_rs::default_provider());
        Ok(Connector {
            allowed: Arc::new(allowed.iter().map(|h| plain(h)).filter(|h| !h.is_empty()).collect()),
            accepted: Arc::default(),
            public: Arc::new(Verifier::new(crypto.clone()).map_err(Error::internal)?),
            crypto,
        })
    }

    /// A copy that also accepts the certificate with this SHA-256 fingerprint, but only from this host. The host has to be an allowed one,
    /// as public servers have proper certificates. The error `certificate.unknown` has the fingerprint in its data.
    pub fn accept(&self, host: &str, fingerprint: &str) -> Result<Connector> {
        let host = plain(host);
        if !self.allowed.contains(&host) {
            return Err(Error::new("certificate.not_allowed", "Only servers in TWODB_PRIVATE_HOSTS may have a certificate of their own."));
        }
        let print: String = fingerprint.chars().filter(|c| !c.is_whitespace() && *c != ':').map(|c| c.to_ascii_lowercase()).collect();
        if print.len() != 64 || !print.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err(Error::new("certificate.fingerprint", "This is not a SHA-256 fingerprint. It has 64 digits and letters from a to f."));
        }
        let mut accepted = (*self.accepted).clone();
        accepted.entry(host).or_default().insert(print);
        Ok(Connector { accepted: Arc::new(accepted), ..self.clone() })
    }

    /// Encrypted from the start.
    pub async fn tls(&self, host: &str, port: u16) -> Result<Box<dyn Stream>> {
        name(host)?;
        let stream = self.plain(host, port).await?;
        self.upgrade(stream, host).await
    }

    /// Not encrypted. For protocols that ask for it first (STARTTLS); then call `upgrade` before sending anything secret.
    pub async fn plain(&self, host: &str, port: u16) -> Result<Box<dyn Stream>> {
        name(host)?;
        let host = plain(host);
        let allowed = self.allowed.contains(&host);
        // With some systems, `.localhost` is not looked up as this computer.
        if !allowed && (host == "localhost" || host.ends_with(".localhost")) {
            return Err(refused());
        }
        let failed = |why: &str, detail: String| Error { detail: Some(detail), ..Error::new("connection.failed", format!("{host}:{port} {why}")) };
        let found = timeout(PATIENCE, tokio::net::lookup_host((host.as_str(), port))).await;
        let found: Vec<_> = found.map_err(|_| failed("was not found in time.", String::new()))?.map_err(|e| failed("was not found.", e.to_string()))?.collect();
        let open: Vec<_> = found.iter().filter(|a| allowed || !is_own(a.ip())).copied().collect();
        if open.is_empty() {
            return Err(if found.is_empty() { failed("was not found.", String::new()) } else { refused() });
        }
        // The next address gets its turn soon, as IPv6 often leads nowhere.
        let mut tries: FuturesUnordered<_> = open.into_iter().zip(0..).map(|(address, n)| async move {
            tokio::time::sleep(Duration::from_millis(250) * n).await;
            timeout(PATIENCE, TcpStream::connect(address)).await.unwrap_or_else(|_| Err(io::ErrorKind::TimedOut.into()))
        }).collect();
        let mut last = String::new();
        while let Some(done) = tries.next().await {
            match done {
                Ok(stream) => {
                    stream.set_nodelay(true).map_err(|e| failed("closed the connection.", e.to_string()))?;
                    return Ok(Box::new(stream));
                }
                Err(e) => last = e.to_string(),
            }
        }
        Err(failed("does not answer.", last))
    }

    /// Encrypts a connection from now on. `host` is checked against the certificate.
    pub async fn upgrade(&self, stream: Box<dyn Stream>, host: &str) -> Result<Box<dyn Stream>> {
        let (name, host) = (name(host)?, plain(host));
        let check = Arc::new(Check { public: self.public.clone(), accepted: self.accepted.get(&host).cloned().unwrap_or_default(), refused: Mutex::default() });
        let config = ClientConfig::builder_with_provider(self.crypto.clone()).with_safe_default_protocol_versions().map_err(Error::internal)?
            .dangerous().with_custom_certificate_verifier(check.clone()).with_no_client_auth();
        let error = match timeout(PATIENCE, TlsConnector::from(Arc::new(config)).connect(name, stream)).await {
            Ok(Ok(stream)) => return Ok(Box::new(stream)),
            Ok(Err(e)) => e.to_string(),
            Err(_) => "too slow".into(),
        };
        let refused = check.refused.lock().unwrap().take();
        Err(match refused {
            Some((fingerprint, why)) => Error {
                data: self.allowed.contains(&host).then(|| [("fingerprint", fingerprint)].into_iter().collect()),
                detail: Some(why),
                ..Error::new("certificate.unknown", format!("{host} cannot prove that it is {host}. Its certificate is for another name, too old, or made by itself."))
            },
            None => Error { detail: Some(error), ..Error::new("connection.not_encrypted", format!("{host} does not speak TLS here. Check port and security.")) },
        })
    }
}

fn name(host: &str) -> Result<ServerName<'static>> {
    ServerName::try_from(plain(host)).map_err(|_| Error::new("address.invalid", "This is not the name of a server. It looks like mail.example.com."))
}

/// Public certificates as usual, and those accepted by their fingerprint.
#[derive(Debug)]
struct Check {
    public: Arc<Verifier>,
    accepted: BTreeSet<String>,
    /// The fingerprint, and why.
    refused: Mutex<Option<(String, String)>>,
}
impl ServerCertVerifier for Check {
    fn verify_server_cert(&self, cert: &CertificateDer, more: &[CertificateDer], name: &ServerName, ocsp: &[u8], now: UnixTime) -> Result<ServerCertVerified, rustls::Error> {
        self.public.verify_server_cert(cert, more, name, ocsp, now).or_else(|e| {
            let print: String = Sha256::digest(cert).iter().map(|b| format!("{b:02x}")).collect();
            if self.accepted.contains(&print) {
                return Ok(ServerCertVerified::assertion());
            }
            *self.refused.lock().unwrap() = Some((print, e.to_string()));
            Err(e)
        })
    }
    // Whether the server has the key of the certificate. That is never left out.
    fn verify_tls12_signature(&self, message: &[u8], cert: &CertificateDer, d: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        self.public.verify_tls12_signature(message, cert, d)
    }
    fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer, d: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        self.public.verify_tls13_signature(message, cert, d)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.public.supported_verify_schemes()
    }
}
