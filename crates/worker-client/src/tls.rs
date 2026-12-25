//! Exactly one certificate is accepted, whoever made it.
use sha2::{Digest, Sha256};
use std::sync::Arc;
use tokio_rustls::{
    TlsConnector,
    rustls::{
        CertificateError, ClientConfig, DigitallySignedStruct, Error, SignatureScheme,
        client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
        crypto::{CryptoProvider, aws_lc_rs, verify_tls12_signature, verify_tls13_signature},
        pki_types::{CertificateDer, ServerName, UnixTime},
    },
};

pub fn connector(fingerprint: &str) -> Result<TlsConnector, Error> {
    let crypto = Arc::new(aws_lc_rs::default_provider());
    let only = Arc::new(Only { fingerprint: fingerprint.into(), crypto: crypto.clone() });
    let config = ClientConfig::builder_with_provider(crypto).with_safe_default_protocol_versions()?;
    Ok(TlsConnector::from(Arc::new(config.dangerous().with_custom_certificate_verifier(only).with_no_client_auth())))
}

#[derive(Debug)]
struct Only {
    fingerprint: String,
    crypto: Arc<CryptoProvider>,
}
impl ServerCertVerifier for Only {
    fn verify_server_cert(&self, cert: &CertificateDer, _: &[CertificateDer], _: &ServerName, _: &[u8], _: UnixTime) -> Result<ServerCertVerified, Error> {
        let real: String = Sha256::digest(cert).iter().map(|b| format!("{b:02x}")).collect();
        if real == self.fingerprint { Ok(ServerCertVerified::assertion()) } else { Err(CertificateError::ApplicationVerificationFailure.into()) }
    }
    // Whether it has the key of the certificate. That is never left out: everybody can copy the certificate itself.
    fn verify_tls12_signature(&self, message: &[u8], cert: &CertificateDer, d: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, Error> {
        verify_tls12_signature(message, cert, d, &self.crypto.signature_verification_algorithms)
    }
    fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer, d: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, Error> {
        verify_tls13_signature(message, cert, d, &self.crypto.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.crypto.signature_verification_algorithms.supported_schemes()
    }
}
