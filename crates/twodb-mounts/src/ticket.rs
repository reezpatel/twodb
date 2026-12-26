use crate::{ByteRange, RangeHeader};
use sha2::{Digest, Sha256};
use std::{fmt, ops::Deref};
use subtle::ConstantTimeEq;

const SECRET_BYTES: usize = 32;
const HASH_BYTES: usize = 32;
const MAX_FIELD_BYTES: usize = 512;
const MAX_TTL_SECONDS: i64 = 15 * 60;

/// A user session, API key, or public-link grant. Keep ids opaque and namespaced by kind.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Actor {
    pub kind: ActorKind,
    pub id: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum ActorKind {
    User,
    ApiKey,
    PublicGrant,
}

impl ActorKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::User => "user",
            Self::ApiKey => "api-key",
            Self::PublicGrant => "public-grant",
        }
    }
}

/// Fixed operation vocabulary. It is never derived from a request path or method.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum TicketAction {
    MountDownload,
    MountUpload,
    MountReplace,
    ArchiveDownload,
}

impl TicketAction {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::MountDownload => "mount-download",
            Self::MountUpload => "mount-upload",
            Self::MountReplace => "mount-replace",
            Self::ArchiveDownload => "archive-download",
        }
    }
}

/// Exact byte authorization. `range` is part of the digest, including its absence.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct ByteBinding {
    /// Exact upload length or exact selected response length.
    pub size: u64,
    pub range: Option<ByteRange>,
}

impl ByteBinding {
    pub const fn exact(size: u64) -> Self {
        Self { size, range: None }
    }
    pub fn range(range: ByteRange) -> Option<Self> {
        match range.len() {
            Ok(size) => Some(Self { size, range: Some(range) }),
            Err(_) => None,
        }
    }

    pub fn for_response(response: RangeHeader) -> Self {
        match response {
            RangeHeader::All { size } => Self::exact(size),
            RangeHeader::Single { range, .. } => Self::range(range).expect("validated HTTP range"),
        }
    }
}

/// Immutable scope that must be persisted with a ticket hash.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct TicketBinding {
    pub workspace: String,
    pub actor: Actor,
    pub action: TicketAction,
    /// Exact indexed node, destination-parent+name, or archive operation id.
    pub node: String,
    pub bytes: ByteBinding,
}

impl TicketBinding {
    fn validate(&self) -> Result<(), TicketError> {
        for value in [&self.workspace, &self.actor.id, &self.node] {
            if value.is_empty() || value.len() > MAX_FIELD_BYTES || value.as_bytes().contains(&0) {
                return Err(TicketError::InvalidBinding);
            }
        }
        Ok(())
    }
}

/// Claims issued by an authorized RPC after all ACL and mount checks.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TicketClaims {
    pub binding: TicketBinding,
    /// Absolute Unix timestamp in seconds. No wall clock is read by verification.
    pub expires_at: i64,
}

#[derive(Debug, Clone, Copy)]
pub struct TicketPolicy {
    /// Actual server cap; the helper permits no TTL above 15 minutes.
    pub max_ttl_seconds: i64,
}

impl Default for TicketPolicy {
    fn default() -> Self {
        Self { max_ttl_seconds: MAX_TTL_SECONDS }
    }
}

impl TicketPolicy {
    /// Returns a 256-bit secret once. Only [`TicketRecord::hash`] should be persisted.
    pub fn issue(&self, claims: TicketClaims, now: i64) -> Result<(TicketSecret, TicketRecord), TicketError> {
        claims.binding.validate()?;
        if self.max_ttl_seconds <= 0 || self.max_ttl_seconds > MAX_TTL_SECONDS {
            return Err(TicketError::InvalidPolicy);
        }
        let ttl = claims.expires_at.checked_sub(now).ok_or(TicketError::InvalidExpiry)?;
        if ttl <= 0 || ttl > self.max_ttl_seconds {
            return Err(TicketError::InvalidExpiry);
        }
        let mut secret = [0_u8; SECRET_BYTES];
        getrandom::fill(&mut secret).map_err(|_| TicketError::RandomUnavailable)?;
        let secret = TicketSecret(secret);
        let hash = TicketHash::from_secret(&secret);
        Ok((secret, TicketRecord { hash, claims }))
    }
}

/// Hash-only persisted form. Single-use state belongs here, not in the bearer secret.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TicketRecord {
    pub hash: TicketHash,
    pub claims: TicketClaims,
}

impl TicketRecord {
    /// Verifies everything, then returns claims tied to this particular expected operation.
    ///
    /// For single-use uploads, run this inside/under the same serialization boundary as an atomic
    /// `active -> consumed` transition. That transition is necessarily owned by the server DB.
    pub fn verify(&self, secret: &TicketSecret, expected: &TicketBinding, now: i64) -> Result<VerifiedTicket, TicketError> {
        expected.validate()?;
        // Deliberately compare even for a wrong action/node; do not early-exit on the secret.
        let candidate = TicketHash::from_secret(secret);
        let secret_ok = bool::from(self.hash.0.ct_eq(&candidate.0));
        let now_after_expiry = now >= self.claims.expires_at;
        if !secret_ok {
            return Err(TicketError::Invalid);
        }
        if now_after_expiry {
            return Err(TicketError::Expired);
        }
        if self.claims.binding != *expected {
            return Err(TicketError::Mismatch);
        }
        Ok(VerifiedTicket { claims: self.claims.clone() })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TicketState {
    Active,
    Consumed,
    Revoked,
}

impl TicketRecord {
    /// Pure transition for the caller's atomic DB update. The caller must compare-and-swap its
    /// persisted state and persist `consumed` before/while starting a single-use host operation.
    /// Merely calling this function on an in-memory record is not distributed single-use enforcement.
    pub fn consume(
        &self,
        state: &mut TicketState,
        secret: &TicketSecret,
        expected: &TicketBinding,
        now: i64,
    ) -> Result<VerifiedTicket, TicketError> {
        match *state {
            TicketState::Consumed => return Err(TicketError::AlreadyConsumed),
            TicketState::Revoked => return Err(TicketError::Revoked),
            TicketState::Active => {}
        }
        let verified = self.verify(secret, expected, now)?;
        *state = TicketState::Consumed;
        Ok(verified)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifiedTicket {
    claims: TicketClaims,
}

impl VerifiedTicket {
    pub fn claims(&self) -> &TicketClaims {
        &self.claims
    }
    pub fn binding(&self) -> &TicketBinding {
        &self.claims.binding
    }
    pub fn expires_at(&self) -> i64 {
        self.claims.expires_at
    }
}

/// Bearer credential wrapper. `Debug` and `Display` never reveal it.
#[derive(Clone, PartialEq, Eq)]
pub struct TicketSecret([u8; SECRET_BYTES]);

impl TicketSecret {
    /// Decodes exactly 32 bytes. Use a fixed-width base64url decoder in the HTTP adapter.
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, TicketError> {
        let bytes: [u8; SECRET_BYTES] = bytes.try_into().map_err(|_| TicketError::InvalidEncoding)?;
        Ok(Self(bytes))
    }

    /// Lowercase hex is a deterministic reference encoding; an HTTP adapter may use unpadded
    /// base64url instead. Transport decoding must still enforce the exact 32-byte result.
    pub fn to_hex(&self) -> String {
        let mut result = String::with_capacity(64);
        for byte in self.0 {
            use std::fmt::Write;
            write!(result, "{byte:02x}").expect("writing a String cannot fail");
        }
        result
    }

    pub fn from_hex(value: &str) -> Result<Self, TicketError> {
        if value.len() != 64 || !value.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(TicketError::InvalidEncoding);
        }
        let mut result = [0_u8; SECRET_BYTES];
        for (i, out) in result.iter_mut().enumerate() {
            *out = u8::from_str_radix(&value[i * 2..i * 2 + 2], 16).map_err(|_| TicketError::InvalidEncoding)?;
        }
        Ok(Self(result))
    }

    pub fn as_bytes(&self) -> &[u8; SECRET_BYTES] {
        &self.0
    }
}

impl fmt::Debug for TicketSecret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("TicketSecret([REDACTED])")
    }
}

/// Unhashed 32-byte SHA-256 digest. Lookup and compare digests, never raw secrets.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct TicketHash([u8; HASH_BYTES]);

impl TicketHash {
    pub fn from_secret(secret: &TicketSecret) -> Self {
        Self(Sha256::digest(secret.as_bytes()).into())
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, TicketError> {
        Ok(Self(bytes.try_into().map_err(|_| TicketError::InvalidEncoding)?))
    }

    pub fn as_bytes(&self) -> &[u8; HASH_BYTES] {
        &self.0
    }

    pub fn to_hex(&self) -> String {
        self.0.iter().map(|b| format!("{b:02x}")).collect()
    }
}

impl Deref for TicketHash {
    type Target = [u8; HASH_BYTES];
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl fmt::Debug for TicketHash {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_tuple("TicketHash").field(&self.to_hex()).finish()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum TicketError {
    Invalid,
    InvalidEncoding,
    InvalidBinding,
    InvalidPolicy,
    InvalidExpiry,
    Expired,
    Mismatch,
    AlreadyConsumed,
    Revoked,
    RandomUnavailable,
}

impl fmt::Display for TicketError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // Deliberately no ids, hashes, request URLs, or secret material.
        f.write_str(match self {
            Self::Invalid | Self::InvalidEncoding => "The transfer ticket is invalid.",
            Self::InvalidBinding | Self::Mismatch => "The transfer ticket does not match this operation.",
            Self::InvalidPolicy | Self::InvalidExpiry => "The transfer ticket expiry is invalid.",
            Self::Expired => "The transfer ticket has expired.",
            Self::AlreadyConsumed => "The transfer ticket was already used.",
            Self::Revoked => "The transfer ticket was revoked.",
            Self::RandomUnavailable => "Secure randomness is unavailable.",
        })
    }
}
impl std::error::Error for TicketError {}

#[cfg(test)]
mod tests {
    use super::*;

    fn binding() -> TicketBinding {
        TicketBinding {
            workspace: "workspace".into(),
            actor: Actor { kind: ActorKind::User, id: "user".into() },
            action: TicketAction::MountUpload,
            node: "node".into(),
            bytes: ByteBinding::exact(123),
        }
    }

    #[test]
    fn hashed_scoped_and_expiring() {
        let (secret, record) = TicketPolicy::default().issue(TicketClaims { binding: binding(), expires_at: 200 }, 100).unwrap();
        assert_ne!(secret.as_bytes(), record.hash.as_bytes());
        assert_eq!(secret, TicketSecret::from_hex(&secret.to_hex()).unwrap());
        assert_eq!(format!("{secret:?}"), "TicketSecret([REDACTED])");
        assert!(record.verify(&secret, &binding(), 100).is_ok());
        assert!(record.verify(&secret, &binding(), 199).is_ok());
        assert_eq!(record.verify(&secret, &binding(), 200).unwrap_err(), TicketError::Expired);
        assert_eq!(record.verify(&TicketSecret([0; 32]), &binding(), 100).unwrap_err(), TicketError::Invalid);
    }

    #[test]
    fn every_scope_is_bound() {
        let (secret, record) = TicketPolicy::default().issue(TicketClaims { binding: binding(), expires_at: 200 }, 100).unwrap();
        let changes = [
            TicketBinding { workspace: "other".into(), ..binding() },
            TicketBinding { actor: Actor { kind: ActorKind::PublicGrant, id: "user".into() }, ..binding() },
            TicketBinding { action: TicketAction::MountDownload, ..binding() },
            TicketBinding { node: "other".into(), ..binding() },
            TicketBinding { bytes: ByteBinding::exact(122), ..binding() },
            TicketBinding { bytes: ByteBinding { size: 123, range: Some(ByteRange { start: 0, end: 122 }) }, ..binding() },
        ];
        for expected in changes {
            assert_eq!(record.verify(&secret, &expected, 100).unwrap_err(), TicketError::Mismatch);
        }
    }

    #[test]
    fn ttl_and_fields_fail_closed() {
        let policy = TicketPolicy::default();
        assert_eq!(policy.issue(TicketClaims { binding: binding(), expires_at: 100 }, 100).unwrap_err(), TicketError::InvalidExpiry);
        assert_eq!(
            policy.issue(TicketClaims { binding: binding(), expires_at: 100 + MAX_TTL_SECONDS + 1 }, 100).unwrap_err(),
            TicketError::InvalidExpiry
        );
        assert_eq!(
            TicketPolicy { max_ttl_seconds: MAX_TTL_SECONDS + 1 }
                .issue(TicketClaims { binding: binding(), expires_at: 101 }, 100)
                .unwrap_err(),
            TicketError::InvalidPolicy
        );
        for value in ["", "\0"] {
            assert_eq!(
                policy
                    .issue(TicketClaims { binding: TicketBinding { node: value.into(), ..binding() }, expires_at: 101 }, 100)
                    .unwrap_err(),
                TicketError::InvalidBinding
            );
        }
    }

    #[test]
    fn response_binding_includes_range() {
        let all = ByteBinding::for_response(RangeHeader::parse(None, 100).unwrap());
        let range = ByteBinding::for_response(RangeHeader::parse(Some("bytes=5-9"), 100).unwrap());
        assert_ne!(all, range);
        assert_eq!(range.size, 5);
        assert_eq!(range.range, Some(ByteRange { start: 5, end: 9 }));
    }
}
