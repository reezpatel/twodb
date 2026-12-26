//! Small, scoped credentials for browser file routes. The host's master key seals them; no raw key
//! or long-lived public-link token is needed in a transfer URL.
use crate::{Cx, Error, PluginInfo, Result};

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct TicketClaims {
    /// Fixed action vocabulary chosen by the plugin, never a request path.
    pub action: String,
    /// Exact node/upload/archive/public-grant id.
    pub resource: String,
    /// Optional member or public-grant id; the plugin rechecks current access.
    pub actor: Option<String>,
    /// Exact upload/response size when applicable.
    pub bytes: Option<u64>,
    /// Unix seconds. Must be shortly in the future.
    pub expires_at: i64,
    /// Random 256-bit nonce, making every ticket unique even for equal claims.
    pub nonce: String,
}

/// Opaque ticket, encrypted and authenticated with the current workspace/plugin key.
pub fn issue<P: PluginInfo>(cx: &Cx<P>, mut claims: TicketClaims, ttl_seconds: i64) -> Result<String> {
    if !(1..=900).contains(&ttl_seconds)
        || claims.action.is_empty()
        || claims.action.len() > 64
        || claims.resource.is_empty()
        || claims.resource.len() > 512
    {
        return Err(Error::new("ticket.invalid", "This transfer ticket is not valid."));
    }
    let now = cx.now().div_euclid(1000);
    claims.expires_at = now.checked_add(ttl_seconds).ok_or_else(|| Error::new("ticket.invalid", "This transfer ticket is not valid."))?;
    claims.nonce = random();
    let bytes = serde_json::to_vec(&claims).map_err(Error::internal)?;
    let scope = cx.scope();
    let sealed = cx.context.host.seal(scope.workspace, P::MANIFEST.id, "browser-ticket-v1", &bytes)?;
    Ok(hex(&sealed))
}

/// Checks cryptographic validity and expiry. The plugin must additionally compare the returned
/// action/resource/actor/bytes with the requested operation and recheck the live grant/membership.
pub fn verify<P: PluginInfo>(cx: &Cx<P>, ticket: &str) -> Result<TicketClaims> {
    let raw = unhex(ticket)?;
    let scope = cx.scope();
    let bytes = cx
        .context
        .host
        .unseal(scope.workspace, P::MANIFEST.id, "browser-ticket-v1", &raw)
        .map_err(|_| Error::new("ticket.invalid", "This transfer ticket is not valid."))?;
    let claims: TicketClaims =
        serde_json::from_slice(&bytes).map_err(|_| Error::new("ticket.invalid", "This transfer ticket is not valid."))?;
    let now = cx.now().div_euclid(1000);
    if claims.expires_at <= now || claims.action.is_empty() || claims.resource.is_empty() || claims.nonce.len() != 64 {
        return Err(Error::new("ticket.expired", "This transfer link has expired. Ask for a new one."));
    }
    Ok(claims)
}

fn random() -> String {
    let mut bytes = [0_u8; 32];
    getrandom::fill(&mut bytes).expect("the operating system supplies random numbers");
    hex(&bytes)
}
fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    bytes.iter().fold(String::with_capacity(bytes.len() * 2), |mut s, b| {
        let _ = write!(s, "{b:02x}");
        s
    })
}
fn unhex(text: &str) -> Result<Vec<u8>> {
    if text.is_empty() || text.len() > 8192 || text.len() % 2 != 0 || !text.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(Error::new("ticket.invalid", "This transfer ticket is not valid."));
    }
    (0..text.len())
        .step_by(2)
        .map(|n| u8::from_str_radix(&text[n..n + 2], 16).map_err(|_| Error::new("ticket.invalid", "This transfer ticket is not valid.")))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn invalid_encodings_are_refused() {
        for value in ["", "0", "xy", "aa aa"] {
            assert!(unhex(value).is_err());
        }
        assert_eq!(unhex("00ff").unwrap(), [0, 255]);
    }
}
