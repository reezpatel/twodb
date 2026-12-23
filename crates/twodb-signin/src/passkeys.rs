//! Checks passkeys (WebAuthn).
use crate::SignInError;
use twodb_contract::{Error, Id, Result, UserId};
use twodb_identity::{Identity, Login, PASSKEY, Passkey};
use url::Url;
use webauthn_rs::prelude::{self as wa, DiscoverableAuthentication, PasskeyRegistration, PublicKeyCredential, RegisterPublicKeyCredential, Uuid, Webauthn, WebauthnBuilder};
use webauthn_rs_proto::ResidentKeyRequirement;

pub struct Passkeys(Webauthn);

fn refused(e: impl std::fmt::Display) -> Error {
    Error { detail: Some(e.to_string()), ..Error::new("passkey.refused", "The passkey was not accepted. Please try again.") }
}
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn unhex(text: &str) -> Option<Vec<u8>> {
    (0..text.len()).step_by(2).map(|i| u8::from_str_radix(text.get(i..i + 2)?, 16).ok()).collect()
}

impl Passkeys {
    pub fn new(public: &Url) -> Result<Self, SignInError> {
        let bad = |e: &dyn std::fmt::Display| SignInError(format!("{public}: {e}"));
        let host = public.domain().ok_or_else(|| bad(&"passkeys need a name, not an IP address"))?;
        let w = WebauthnBuilder::new(host, public).and_then(|b| b.rp_name("TwoDB").build()).map_err(|e| bad(&e))?;
        Ok(Passkeys(w))
    }

    /// `known` are the passkeys the user has already.
    pub fn create(&self, user: UserId, name: &str, known: &[String]) -> Result<(wa::CreationChallengeResponse, PasskeyRegistration)> {
        let known = known.iter().filter_map(|k| unhex(k)).map(Into::into).collect();
        let (mut ask, wait) = self.0.start_passkey_registration(Uuid::from_bytes(user.to_bytes()), name, name, Some(known)).map_err(refused)?;
        // The user signs in without typing a name, so the passkey must know whose it is.
        if let Some(s) = &mut ask.public_key.authenticator_selection {
            s.resident_key = Some(ResidentKeyRequirement::Required);
            s.require_resident_key = true;
        }
        Ok((ask, wait))
    }
    pub fn created(&self, user: UserId, name: &str, answer: &RegisterPublicKeyCredential, wait: &PasskeyRegistration) -> Result<Login> {
        let key = self.0.finish_passkey_registration(answer, wait).map_err(refused)?;
        let data = serde_json::to_string(&key).map_err(Error::internal)?;
        Ok(Login { provider: PASSKEY.into(), subject: hex(key.cred_id()), name: name.into(), verified_email: None, passkey: Some(Passkey { data, user }) })
    }

    pub fn ask(&self) -> Result<(wa::RequestChallengeResponse, DiscoverableAuthentication)> {
        let (mut ask, wait) = self.0.start_discoverable_authentication().map_err(refused)?;
        ask.mediation = None; // The page has a button for it.
        Ok((ask, wait))
    }
    pub async fn check(&self, identity: &Identity, answer: &PublicKeyCredential, wait: DiscoverableAuthentication) -> Result<Login> {
        let (user, id) = self.0.identify_discoverable_authentication(answer).map_err(refused)?;
        let subject = hex(id);
        let unknown = || Error::new("passkey.unknown", "This passkey is not known here.");
        let (owner, data) = identity.passkey(&subject).await?.ok_or_else(unknown)?;
        if owner != Id::from_bytes(*user.as_bytes()) {
            return Err(refused("it names another user"));
        }
        let mut key: wa::Passkey = serde_json::from_str(&data).map_err(Error::internal)?;
        let result = self.0.finish_discoverable_authentication_v2(answer, wait, &key).map_err(refused)?;
        if key.update_credential(&result) == Some(true) {
            identity.update_passkey(&subject, serde_json::to_string(&key).map_err(Error::internal)?).await?;
        }
        Ok(Login { provider: PASSKEY.into(), subject, name: String::new(), verified_email: None, passkey: None })
    }
}
