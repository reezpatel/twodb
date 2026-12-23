//! Random secrets. Only their hash is stored, so a stolen database opens nothing.
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

const LETTERS: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

fn random<const N: usize>() -> [u8; N] {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).expect("the system has no random numbers");
    bytes
}

/// 256 random bits, for programs.
pub fn long() -> String {
    random::<32>().iter().map(|b| format!("{b:02x}")).collect()
}

/// 80 random bits, for people: `7K2M-X9QD-4TBN-W3HF`.
pub fn code() -> String {
    letters(random::<16>())
}
/// 40 random bits, for what lasts only minutes: `7K2M-X9QD`.
pub fn short_code() -> String {
    letters(random::<8>())
}
fn letters<const N: usize>(bits: [u8; N]) -> String {
    let letters: Vec<u8> = bits.iter().map(|b| LETTERS[(b & 31) as usize]).collect();
    letters.chunks(4).map(|c| String::from_utf8_lossy(c).into_owned()).collect::<Vec<_>>().join("-")
}

/// People leave out the lines, or mix up letters that look the same.
pub fn read_code(text: &str) -> String {
    let same = |c: char| match c.to_ascii_uppercase() {
        'O' => '0',
        'I' | 'L' => '1',
        c => c,
    };
    text.chars().filter(|c| c.is_ascii_alphanumeric()).map(same).collect()
}

/// These secrets are random, so they need no slow password hash.
pub fn hash(secret: &str) -> Vec<u8> {
    Sha256::digest(secret).to_vec()
}
pub fn code_hash(code: &str) -> Vec<u8> {
    hash(&read_code(code))
}

pub fn same(a: &[u8], b: &[u8]) -> bool {
    a.ct_eq(b).into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes() {
        let c = code();
        assert_eq!((c.len(), c.matches('-').count()), (19, 3), "{c}");
        assert_eq!(code_hash(&c), code_hash(&format!(" {} ", c.to_lowercase().replace('-', " "))));
        assert_eq!(read_code("oil0-abcd"), "0110ABCD");
        assert_ne!(code(), code());
        assert_eq!(long().len(), 64);
    }
}
