#![doc = include_str!("../README.md")]
use aws_lc_rs::{
    aead::{AES_128_GCM, Aad, LessSafeKey, Nonce, UnboundKey},
    agreement::{ECDH_P256, PrivateKey, UnparsedPublicKey, agree},
    digest::{SHA256, digest},
    hmac::{self, HMAC_SHA256},
    rand::{SystemRandom, fill},
    signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use std::fmt;

/// With everything around it, a request then has 4,096 bytes, and no service has to take more.
pub const LARGEST: usize = 3993;
/// The services allow 24 hours.
const VALID_SECONDS: i64 = 12 * 3600;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    /// The keys of the browser cannot be used.
    Address,
    TooLarge,
    Internal,
}
impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str(match self {
            Error::Address => "the keys of the browser cannot be used",
            Error::TooLarge => "the message is too large",
            Error::Internal => "encrypting failed",
        })
    }
}
impl std::error::Error for Error {}

fn internal<E>(_: E) -> Error {
    Error::Internal
}
/// As browsers write bytes. Some end with `=`.
pub fn read(text: &str) -> Option<Vec<u8>> {
    URL_SAFE_NO_PAD.decode(text.trim_end_matches('=')).ok()
}
pub fn write(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

/// The keys that a browser gives with an address.
#[derive(Clone, PartialEq, Eq)]
pub struct Receiver {
    public: Vec<u8>,
    secret: Vec<u8>,
}
impl Receiver {
    /// `p256dh` and `auth` of `PushSubscription`.
    pub fn new(p256dh: &str, auth: &str) -> Result<Self, Error> {
        let r = Receiver { public: read(p256dh).ok_or(Error::Address)?, secret: read(auth).ok_or(Error::Address)? };
        // Encrypting something also finds a point that is not on the curve.
        if r.public.len() != 65 || r.secret.len() != 16 || encrypt(&r, b"").is_err() {
            return Err(Error::Address);
        }
        Ok(r)
    }
}

/// The body of the request, with `Content-Encoding: aes128gcm`.
pub fn encrypt(to: &Receiver, message: &[u8]) -> Result<Vec<u8>, Error> {
    let mut salt = [0; 16];
    fill(&mut salt).map_err(internal)?;
    encrypt_with(to, message, &PrivateKey::generate(&ECDH_P256).map_err(internal)?, &salt)
}

fn hmac_of(key: &[u8], parts: &[&[u8]]) -> [u8; 32] {
    let mut c = hmac::Context::with_key(&hmac::Key::new(HMAC_SHA256, key));
    parts.iter().for_each(|p| c.update(p));
    c.sign().as_ref().try_into().expect("32 bytes")
}

fn encrypt_with(to: &Receiver, message: &[u8], own: &PrivateKey, salt: &[u8; 16]) -> Result<Vec<u8>, Error> {
    if message.len() > LARGEST {
        return Err(Error::TooLarge);
    }
    let public = own.compute_public_key().map_err(internal)?;
    let shared = agree(own, UnparsedPublicKey::new(&ECDH_P256, &to.public), Error::Address, |s| Ok(hmac_of(&to.secret, &[s])))?;
    let start = hmac_of(&shared, &[b"WebPush: info\0", &to.public, public.as_ref(), &[1]]);
    let start = hmac_of(salt, &[&start]);
    let key = hmac_of(&start, &[b"Content-Encoding: aes128gcm\0", &[1]]);
    let nonce = hmac_of(&start, &[b"Content-Encoding: nonce\0", &[1]]);

    let mut body = [message, &[2]].concat();
    let key = LessSafeKey::new(UnboundKey::new(&AES_128_GCM, &key[..16]).map_err(internal)?);
    let nonce = Nonce::try_assume_unique_for_key(&nonce[..12]).map_err(internal)?;
    key.seal_in_place_append_tag(nonce, Aad::empty(), &mut body).map_err(internal)?;
    let public = public.as_ref();
    Ok([&salt[..], &4096u32.to_be_bytes(), &[public.len() as u8], public, &body].concat())
}

/// For the header `Topic`: a waiting message with the same one is replaced. The service cannot see what it was made from.
pub fn topic(text: &str) -> String {
    write(&digest(&SHA256, text.as_bytes()).as_ref()[..24])
}

/// What the server signs with.
pub struct ServerKey(EcdsaKeyPair);
impl ServerKey {
    /// A new one, as bytes to keep in a safe place.
    pub fn generate() -> Result<Vec<u8>, Error> {
        let pair = EcdsaKeyPair::generate(&ECDSA_P256_SHA256_FIXED_SIGNING).map_err(internal)?;
        Ok(pair.to_pkcs8v1().map_err(internal)?.as_ref().to_vec())
    }
    pub fn open(bytes: &[u8]) -> Result<Self, Error> {
        EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, bytes).map(ServerKey).map_err(internal)
    }
    /// For `applicationServerKey` in the browser.
    pub fn public(&self) -> String {
        write(self.0.public_key().as_ref())
    }
    /// The header `Authorization`. `service` is the start of the address, such as `https://fcm.googleapis.com`; `contact` is a
    /// web address or `mailto:` for the people who run the service; `now` is in seconds since 1970.
    pub fn authorization(&self, service: &str, contact: &str, now: i64) -> Result<String, Error> {
        let claims = serde_json::json!({ "aud": service, "exp": now + VALID_SECONDS, "sub": contact });
        let text = format!("{}.{}", write(br#"{"typ":"JWT","alg":"ES256"}"#), write(claims.to_string().as_bytes()));
        let signature = self.0.sign(&SystemRandom::new(), text.as_bytes()).map_err(internal)?;
        Ok(format!("vapid t={text}.{}, k={}", write(signature.as_ref()), self.public()))
    }
}

/// A browser for tests.
#[doc(hidden)]
pub struct FakeBrowser {
    key: PrivateKey,
    secret: [u8; 16],
}
impl Default for FakeBrowser {
    fn default() -> Self {
        let mut secret = [0; 16];
        fill(&mut secret).expect("random bytes");
        FakeBrowser { key: PrivateKey::generate(&ECDH_P256).expect("a key"), secret }
    }
}
impl FakeBrowser {
    pub fn p256dh(&self) -> String {
        write(self.key.compute_public_key().expect("a key").as_ref())
    }
    pub fn auth(&self) -> String {
        write(&self.secret)
    }
    /// None if it is not for this browser.
    pub fn decrypt(&self, body: &[u8]) -> Option<Vec<u8>> {
        let (head, sealed) = body.split_at_checked(86)?;
        let (salt, theirs) = (&head[..16], &head[21..]);
        let own = self.key.compute_public_key().ok()?;
        let shared = agree(&self.key, UnparsedPublicKey::new(&ECDH_P256, theirs), (), |s| Ok(hmac_of(&self.secret, &[s]))).ok()?;
        let start = hmac_of(salt, &[&hmac_of(&shared, &[b"WebPush: info\0", own.as_ref(), theirs, &[1]])]);
        let key = hmac_of(&start, &[b"Content-Encoding: aes128gcm\0", &[1]]);
        let nonce = hmac_of(&start, &[b"Content-Encoding: nonce\0", &[1]]);
        let mut sealed = sealed.to_vec();
        let key = LessSafeKey::new(UnboundKey::new(&AES_128_GCM, &key[..16]).ok()?);
        let plain = key.open_in_place(Nonce::try_assume_unique_for_key(&nonce[..12]).ok()?, Aad::empty(), &mut sealed).ok()?;
        plain.strip_suffix(&[2]).map(<[u8]>::to_vec)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use aws_lc_rs::signature::{ECDSA_P256_SHA256_FIXED, UnparsedPublicKey as Verify};

    fn bytes(text: &str) -> Vec<u8> {
        read(text).unwrap()
    }

    /// The example of RFC 8291, appendix A.
    #[test]
    fn the_example_of_the_standard() {
        let own = PrivateKey::from_private_key(&ECDH_P256, &bytes("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw")).unwrap();
        let to = Receiver::new("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", "BTBZMqHH6r4Tts7J_aSIgg").unwrap();
        let salt = bytes("DGv6ra1nlYgDCS1FRnbzlw").try_into().unwrap();
        let body = encrypt_with(&to, b"When I grow up, I want to be a watermelon", &own, &salt).unwrap();
        assert_eq!(
            write(&body),
            "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
        );
    }

    #[test]
    fn only_the_right_browser_reads_it() {
        let (a, b) = (FakeBrowser::default(), FakeBrowser::default());
        let to = Receiver::new(&a.p256dh(), &a.auth()).unwrap();
        for text in [&b""[..], b"hello", &[7; LARGEST]] {
            let body = encrypt(&to, text).unwrap();
            assert!(body.len() <= 4096, "{}", body.len());
            assert_eq!(a.decrypt(&body).as_deref(), Some(text));
            assert_eq!(b.decrypt(&body), None);
        }
        assert_ne!(encrypt(&to, b"x"), encrypt(&to, b"x"), "never the same twice");
        assert_eq!(encrypt(&to, &[0; LARGEST + 1]), Err(Error::TooLarge));
    }

    #[test]
    fn topics() {
        assert_eq!((topic("a"), topic("a").len()), (topic("a"), 32), "the longest that is allowed");
        assert_ne!(topic("a"), topic("b"));
    }

    #[test]
    fn wrong_keys() {
        let a = FakeBrowser::default();
        assert!(Receiver::new(&(a.p256dh() + "="), &(a.auth() + "==")).is_ok(), "some browsers fill up with =");
        let not_on_the_curve = write(&[&[4u8][..], &[1; 64]].concat());
        for (key, secret) in [("", a.auth()), (&*a.p256dh(), String::new()), ("?", a.auth()), (&*a.auth(), a.auth()), (&*a.p256dh(), a.p256dh()), (&*not_on_the_curve, a.auth())] {
            assert!(matches!(Receiver::new(key, &secret), Err(Error::Address)), "{key} {secret}");
        }
    }

    #[test]
    fn signing() {
        let kept = ServerKey::generate().unwrap();
        let (key, again) = (ServerKey::open(&kept).unwrap(), ServerKey::open(&kept).unwrap());
        assert_eq!((key.public(), bytes(&key.public()).len()), (again.public(), 65));
        let header = key.authorization("https://push.example.com", "https://chat.example.com", 1000).unwrap();
        let (token, public) = header.strip_prefix("vapid t=").unwrap().split_once(", k=").unwrap();
        let (text, signature) = token.rsplit_once('.').unwrap();
        Verify::new(&ECDSA_P256_SHA256_FIXED, bytes(public)).verify(text.as_bytes(), &bytes(signature)).unwrap();
        let claims: serde_json::Value = serde_json::from_slice(&bytes(text.split_once('.').unwrap().1)).unwrap();
        assert_eq!(claims, serde_json::json!({ "aud": "https://push.example.com", "exp": 44200, "sub": "https://chat.example.com" }));
        assert!(ServerKey::open(b"x").is_err());
    }
}
