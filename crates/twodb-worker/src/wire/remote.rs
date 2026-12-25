//! Connections from other machines: always encrypted, with a certificate that this worker made itself. The hub tells apps its
//! fingerprint, so no other machine can pretend to be this one.
use super::{Worker, door::keep, server};
use crate::hub::Address;
use axum::serve::Listener;
use sha2::{Digest, Sha256};
use std::{
    io,
    net::{IpAddr, SocketAddr},
    path::Path,
    sync::Arc,
    time::Duration,
};
use tokio::{
    net::{TcpListener, TcpStream},
    sync::{Semaphore, mpsc},
    time::{sleep, timeout},
};
use tokio_rustls::{
    TlsAcceptor,
    rustls::{
        ServerConfig,
        crypto::aws_lc_rs,
        pki_types::{CertificateDer, PrivateKeyDer, pem::PemObject},
    },
    server::TlsStream,
};
use tokio_util::sync::CancellationToken;

pub const PORT: u16 = 4821;
/// How often it looks for the address of this machine.
const LOOK: Duration = Duration::from_secs(5);
const HANDSHAKE: Duration = Duration::from_secs(10);
/// Those that are not encrypted yet.
const AT_ONCE: usize = 50;

/// Where apps on other machines reach this worker.
#[derive(Debug, Clone, PartialEq, Default)]
pub enum Remote {
    Off,
    /// The address of this machine in a private network of the kind of NetBird and Tailscale (100.64.0.0/10), as long as there is one.
    #[default]
    Auto,
    /// `told`: what apps use instead, e.g. if this one is inside of a container.
    At { listen: SocketAddr, told: Option<String> },
}
impl Remote {
    pub fn read(listen: Option<&str>, told: Option<String>) -> Result<Remote, String> {
        let r = match listen {
            None | Some("auto") if told.is_some() => return Err("`remote_address` needs an address in `remote`.".into()),
            None | Some("auto") => Remote::Auto,
            Some("off") => Remote::Off,
            Some(a) => Remote::At { listen: a.parse().map_err(|_| "`remote` must be `auto`, `off` or an address like 100.64.1.2:4821.".to_string())?, told },
        };
        match &r {
            Remote::At { listen, told: None } if listen.ip().is_unspecified() => Err(format!("{listen} is every network of this machine. Use one address, or say in `remote_address` what apps should use.")),
            _ => Ok(r),
        }
    }
    fn now(&self) -> Option<(SocketAddr, String)> {
        match self {
            Remote::Off => None,
            Remote::At { listen, told } => Some((*listen, told.clone().unwrap_or_else(|| listen.to_string()))),
            Remote::Auto => {
                let all = if_addrs::get_if_addrs().unwrap_or_default();
                let mut found: Vec<_> = all.iter().map(|i| i.ip()).filter(is_private_network).collect();
                found.sort();
                found.first().map(|ip| SocketAddr::new(*ip, PORT)).map(|a| (a, a.to_string()))
            }
        }
    }
}
/// The range that such networks use, and nobody's home.
fn is_private_network(ip: &IpAddr) -> bool {
    matches!(ip, IpAddr::V4(v4) if v4.octets()[0] == 100 && v4.octets()[1] & 0xc0 == 64)
}

pub(super) struct Certificate {
    tls: TlsAcceptor,
    pub fingerprint: String,
}
/// Made once: with another one, all apps would have to ask the hub again.
pub(super) fn certificate(data: &Path) -> Result<Certificate, String> {
    let made = rcgen::generate_simple_self_signed(vec!["twodb-worker".into()]).map_err(|e| e.to_string())?;
    let text = keep(&data.join("certificate.pem"), &(made.signing_key.serialize_pem() + &made.cert.pem())).map_err(|e| format!("The certificate cannot be used: {e}."))?;
    let wrong = |e: &dyn std::fmt::Display| format!("The certificate in certificate.pem is broken: {e}. Delete this file to get a new one.");
    let cert = CertificateDer::from_pem_slice(text.as_bytes()).map_err(|e| wrong(&e))?;
    let key = PrivateKeyDer::from_pem_slice(text.as_bytes()).map_err(|e| wrong(&e))?;
    let fingerprint = Sha256::digest(&cert).iter().map(|b| format!("{b:02x}")).collect();
    let config = ServerConfig::builder_with_provider(Arc::new(aws_lc_rs::default_provider())).with_safe_default_protocol_versions().map_err(|e| e.to_string())?;
    let config = config.with_no_client_auth().with_single_cert(vec![cert], key).map_err(|e| wrong(&e))?;
    Ok(Certificate { tls: TlsAcceptor::from(Arc::new(config)), fingerprint })
}

/// Listens while the worker is signed in to the hub: nobody else could come in.
pub(super) async fn run(w: Worker, remote: Remote, cert: Certificate) {
    let hub = &w.0.together.hub;
    let mut problem = String::new();
    loop {
        if let Some((listen, address)) = remote.now().filter(|_| hub.worker().is_some()) {
            match TcpListener::bind(listen).await {
                Ok(listener) => {
                    problem.clear();
                    // With port 0 the system chooses.
                    let real = listener.local_addr().unwrap_or(listen);
                    let address = if address == listen.to_string() { real.to_string() } else { address };
                    tracing::info!("Apps on other machines reach it at {address}.");
                    hub.set_address(Some(Address { address: address.clone(), fingerprint: cert.fingerprint.clone() }));
                    let end = w.0.stop.child_token();
                    let ended = axum::serve(Encrypted::new(listener, cert.tls.clone(), end.clone()), server::remote(w.clone())).with_graceful_shutdown(end.clone().cancelled_owned()).into_future();
                    let serving = tokio::spawn(ended);
                    while !w.0.stop.is_cancelled() && hub.worker().is_some() && remote.now().is_some_and(|n| n.0 == listen) {
                        pause(&w).await;
                    }
                    hub.set_address(None);
                    end.cancel();
                    serving.abort();
                }
                Err(e) if e.to_string() != problem => {
                    problem = e.to_string();
                    tracing::warn!("Apps on other machines cannot reach it: {listen}: {e}.");
                }
                Err(_) => {}
            }
        }
        if w.0.stop.is_cancelled() {
            return;
        }
        pause(&w).await;
    }
}
async fn pause(w: &Worker) {
    tokio::select! {
        _ = sleep(LOOK) => {}
        _ = w.0.stop.cancelled() => {}
    }
}

/// Gives only connections that are encrypted already. A slow one does not hold up the others.
struct Encrypted {
    ready: mpsc::Receiver<(TlsStream<TcpStream>, SocketAddr)>,
    address: SocketAddr,
}
impl Encrypted {
    fn new(listener: TcpListener, tls: TlsAcceptor, end: CancellationToken) -> Self {
        let address = listener.local_addr().unwrap_or_else(|_| ([0, 0, 0, 0], 0).into());
        let (tell, ready) = mpsc::channel(16);
        let places = Arc::new(Semaphore::new(AT_ONCE));
        tokio::spawn(async move {
            loop {
                let next = tokio::select! {
                    n = listener.accept() => n,
                    _ = end.cancelled() => return,
                };
                let Ok((c, from)) = next else {
                    // E.g. too many open files.
                    sleep(Duration::from_millis(200)).await;
                    continue;
                };
                let Ok(place) = places.clone().try_acquire_owned() else { continue };
                let _ = c.set_nodelay(true);
                let (tls, tell) = (tls.clone(), tell.clone());
                tokio::spawn(async move {
                    if let Ok(Ok(c)) = timeout(HANDSHAKE, tls.accept(c)).await {
                        drop(place);
                        let _ = tell.send((c, from)).await;
                    }
                });
            }
        });
        Encrypted { ready, address }
    }
}
impl Listener for Encrypted {
    type Io = TlsStream<TcpStream>;
    type Addr = SocketAddr;
    async fn accept(&mut self) -> (Self::Io, Self::Addr) {
        match self.ready.recv().await {
            Some(c) => c,
            // It is ending.
            None => std::future::pending().await,
        }
    }
    fn local_addr(&self) -> io::Result<SocketAddr> {
        Ok(self.address)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn where_it_listens() {
        let read = |a: Option<&str>, t: Option<&str>| Remote::read(a, t.map(Into::into));
        assert_eq!(read(None, None), Ok(Remote::Auto));
        assert_eq!(read(Some("off"), None).unwrap().now(), None);
        assert_eq!(read(Some("10.0.0.1:1"), None).unwrap().now().unwrap().1, "10.0.0.1:1");
        assert_eq!(read(Some("0.0.0.0:1"), Some("worker:1")).unwrap().now().unwrap().1, "worker:1");
        for (a, t) in [(Some("0.0.0.0:1"), None), (Some("[::]:1"), None), (Some("worker:1"), None), (None, Some("worker:1"))] {
            assert!(read(a, t).is_err(), "{a:?} {t:?}");
        }
        for (ip, private) in [("100.64.0.1", true), ("100.127.9.9", true), ("100.128.0.1", false), ("192.168.1.1", false), ("99.64.0.1", false)] {
            assert_eq!(is_private_network(&ip.parse().unwrap()), private, "{ip}");
        }
    }
    #[test]
    fn the_certificate_stays() {
        let d = tempfile::tempdir().unwrap();
        let one = certificate(d.path()).unwrap().fingerprint;
        assert_eq!((one.len(), certificate(d.path()).unwrap().fingerprint == one), (64, true));
        std::fs::write(d.path().join("certificate.pem"), "x").unwrap();
        assert!(certificate(d.path()).is_err_and(|e| e.contains("Delete")));
    }
}
