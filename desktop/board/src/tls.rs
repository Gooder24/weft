//! The board's identity and TLS. A LocalSend device over HTTPS is known by the SHA-256 of its certificate (uppercase
//! hex), and LocalSend 1.19 lets in only a client that shows its own certificate, with that hash as its fingerprint.
//! The board makes one self-signed certificate like LocalSend's (RSA 2048, „LocalSend User“), once, and keeps it in its
//! state file; both sides take any certificate (LocalSend's are all self-signed) and pin it by its hash instead.
use std::sync::Arc;

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{verify_tls12_signature, verify_tls13_signature, CryptoProvider, WebPkiSupportedAlgorithms};
use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, ServerName, UnixTime};
use rustls::server::danger::{ClientCertVerified, ClientCertVerifier};
use rustls::{ClientConfig, DigitallySignedStruct, DistinguishedName, ServerConfig, SignatureScheme};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// The certificate and its key as PEM, and the certificate's fingerprint.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Identity {
    pub cert: String,
    pub key: String,
    #[serde(default)]
    pub fingerprint: String,
}

pub(crate) fn provider() -> Arc<CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

/// SHA-256 of a certificate's DER, uppercase hex: its fingerprint, as LocalSend's.
pub fn cert_hash(der: &[u8]) -> String {
    hex::encode_upper(Sha256::digest(der))
}

/// A new self-signed X.509 v3 certificate like LocalSend's.
pub fn make_identity() -> Identity {
    use rsa::pkcs8::{EncodePrivateKey, LineEnding};
    let key = rsa::RsaPrivateKey::new(&mut rand::rngs::OsRng, 2048).expect("an RSA key");
    let pem = key.to_pkcs8_pem(LineEnding::LF).expect("PKCS#8").to_string();
    let pair = rcgen::KeyPair::from_pkcs8_pem_and_sign_algo(&pem, &rcgen::PKCS_RSA_SHA256).expect("the key signs");
    let mut params = rcgen::CertificateParams::default();
    let mut name = rcgen::DistinguishedName::new();
    name.push(rcgen::DnType::CommonName, "LocalSend User");
    params.distinguished_name = name;
    let now = time::OffsetDateTime::now_utc();
    params.not_before = now - time::Duration::days(1);
    params.not_after = now + time::Duration::days(20 * 365);
    let mut serial: [u8; 16] = rand::random();
    serial[0] &= 0x7f;
    serial[0] |= 0x01; // never a leading zero byte: the serial stays 16 bytes, minimal as DER wants
    params.serial_number = Some(rcgen::SerialNumber::from_slice(&serial));
    let cert = params.self_signed(&pair).expect("a certificate");
    Identity { fingerprint: cert_hash(cert.der()), cert: cert.pem(), key: pem }
}

fn chain(id: &Identity) -> Result<(Vec<CertificateDer<'static>>, PrivateKeyDer<'static>), String> {
    let certs = CertificateDer::pem_slice_iter(id.cert.as_bytes()).collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?;
    if certs.is_empty() {
        return Err("no certificate".into());
    }
    let key = PrivateKeyDer::from_pem_slice(id.key.as_bytes()).map_err(|e| e.to_string())?;
    Ok((certs, key))
}

/// The fingerprint of the identity's certificate as it is (not as its state says).
pub fn identity_hash(id: &Identity) -> Option<String> {
    chain(id).ok().map(|(c, _)| cert_hash(&c[0]))
}

/// The board's server: HTTPS with its certificate, asking the sender for one without judging it (a sender that shows
/// one must then claim its fingerprint).
pub fn server_config(id: &Identity) -> Result<Arc<ServerConfig>, String> {
    let (certs, key) = chain(id)?;
    let p = provider();
    let any = Arc::new(AnyClient { algs: p.signature_verification_algorithms });
    let cfg = ServerConfig::builder_with_provider(p)
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .with_client_cert_verifier(any)
        .with_single_cert(certs, key)
        .map_err(|e| e.to_string())?;
    Ok(Arc::new(cfg))
}

/// The board as a client: shows its own certificate and takes the device's, whose hash the caller then checks.
pub fn client_config(id: &Identity) -> Result<Arc<ClientConfig>, String> {
    let (certs, key) = chain(id)?;
    let p = provider();
    let any = Arc::new(AnyServer { algs: p.signature_verification_algorithms });
    let cfg = ClientConfig::builder_with_provider(p)
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .dangerous()
        .with_custom_certificate_verifier(any)
        .with_client_auth_cert(certs, key)
        .map_err(|e| e.to_string())?;
    Ok(Arc::new(cfg))
}

/// A client without a certificate of its own (tests: a LocalSend sender over plain HTTPS).
pub fn client_config_anon() -> Arc<ClientConfig> {
    let p = provider();
    let any = Arc::new(AnyServer { algs: p.signature_verification_algorithms });
    Arc::new(ClientConfig::builder_with_provider(p).with_safe_default_protocol_versions().unwrap().dangerous().with_custom_certificate_verifier(any).with_no_client_auth())
}

/// Whether TLS takes this identity (an earlier build made some it refuses).
pub fn usable(id: &Identity) -> bool {
    server_config(id).is_ok() && client_config(id).is_ok()
}

/// Any certificate, as long as its holder signs the handshake with its key.
#[derive(Debug)]
struct AnyServer {
    algs: WebPkiSupportedAlgorithms,
}
impl ServerCertVerifier for AnyServer {
    fn verify_server_cert(&self, _: &CertificateDer<'_>, _: &[CertificateDer<'_>], _: &ServerName<'_>, _: &[u8], _: UnixTime) -> Result<ServerCertVerified, rustls::Error> {
        Ok(ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(&self, m: &[u8], c: &CertificateDer<'_>, d: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls12_signature(m, c, d, &self.algs)
    }
    fn verify_tls13_signature(&self, m: &[u8], c: &CertificateDer<'_>, d: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls13_signature(m, c, d, &self.algs)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.algs.supported_schemes()
    }
}

#[derive(Debug)]
struct AnyClient {
    algs: WebPkiSupportedAlgorithms,
}
impl ClientCertVerifier for AnyClient {
    fn offer_client_auth(&self) -> bool {
        true
    }
    fn client_auth_mandatory(&self) -> bool {
        false
    }
    fn root_hint_subjects(&self) -> &[DistinguishedName] {
        &[]
    }
    fn verify_client_cert(&self, _: &CertificateDer<'_>, _: &[CertificateDer<'_>], _: UnixTime) -> Result<ClientCertVerified, rustls::Error> {
        Ok(ClientCertVerified::assertion())
    }
    fn verify_tls12_signature(&self, m: &[u8], c: &CertificateDer<'_>, d: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls12_signature(m, c, d, &self.algs)
    }
    fn verify_tls13_signature(&self, m: &[u8], c: &CertificateDer<'_>, d: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls13_signature(m, c, d, &self.algs)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.algs.supported_schemes()
    }
}
