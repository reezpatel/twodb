use serde::{Deserialize, Deserializer, Serialize, Serializer, de};
use sha2::{Digest, Sha256};
use std::{cmp::Ordering, fmt, hash, marker::PhantomData, str::FromStr, sync::Mutex, time::SystemTime};

const LETTERS: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const RANDOM_BITS: u32 = 80;

/// A ULID: 48 bits of creation time and 80 random bits, written as 26 characters.
///
/// `T` only keeps ids of different things apart. An id is not a secret and gives no access.
pub struct Id<T>(u128, PhantomData<fn() -> T>);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct InvalidId;

impl<T> Id<T> {
    /// A new id. Ids made by one process are in order, also within the same millisecond.
    #[allow(clippy::new_without_default)] // a default that differs each time would surprise
    pub fn new() -> Self {
        static LAST: Mutex<u128> = Mutex::new(0);
        let mut random = [0; 16];
        getrandom::fill(&mut random[6..]).expect("the system has no random numbers");
        let time = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_millis());
        let fresh = (time & 0xFFFF_FFFF_FFFF) << RANDOM_BITS | u128::from_be_bytes(random);
        let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
        *last = if fresh >> RANDOM_BITS > *last >> RANDOM_BITS { fresh } else { *last + 1 };
        Id(*last, PhantomData)
    }

    pub fn to_bytes(self) -> [u8; 16] {
        self.0.to_be_bytes()
    }
    pub fn from_bytes(bytes: [u8; 16]) -> Self {
        Id(u128::from_be_bytes(bytes), PhantomData)
    }

    /// The same name and key always give the same id, e.g. one chat per pair of users.
    pub fn derived(name: &str, key: &str) -> Self {
        // The length keeps ("ab", "c") and ("a", "bc") apart.
        let hash = Sha256::new().chain_update((name.len() as u64).to_be_bytes()).chain_update(name).chain_update(key).finalize();
        let mut bytes = [0; 16];
        bytes[6..].copy_from_slice(&hash[..10]);
        Id(u128::from_be_bytes(bytes), PhantomData)
    }
}

impl<T> fmt::Display for Id<T> {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        let text: String = (0..26).rev().map(|i| LETTERS[(self.0 >> (i * 5)) as usize & 31] as char).collect();
        f.pad(&text)
    }
}
impl<T> fmt::Debug for Id<T> {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        fmt::Display::fmt(self, f)
    }
}

impl<T> FromStr for Id<T> {
    type Err = InvalidId;
    /// Lowercase is accepted and converted.
    fn from_str(s: &str) -> Result<Self, InvalidId> {
        // 26 letters hold 130 bits, so the first one may only use 3 of its 5.
        if s.len() != 26 || s.as_bytes()[0] > b'7' {
            return Err(InvalidId);
        }
        let mut n = 0;
        for c in s.bytes() {
            let digit = LETTERS.iter().position(|l| *l == c.to_ascii_uppercase()).ok_or(InvalidId)?;
            n = n << 5 | digit as u128;
        }
        Ok(Id(n, PhantomData))
    }
}
impl fmt::Display for InvalidId {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("invalid id")
    }
}
impl std::error::Error for InvalidId {}

impl<T> Serialize for Id<T> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.collect_str(self)
    }
}
impl<'de, T> Deserialize<'de> for Id<T> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        String::deserialize(d)?.parse().map_err(de::Error::custom)
    }
}

// Written by hand, because derive would ask the same of `T`.
impl<T> Clone for Id<T> {
    fn clone(&self) -> Self {
        *self
    }
}
impl<T> Copy for Id<T> {}
impl<T> PartialEq for Id<T> {
    fn eq(&self, o: &Self) -> bool {
        self.0 == o.0
    }
}
impl<T> Eq for Id<T> {}
impl<T> PartialOrd for Id<T> {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}
impl<T> Ord for Id<T> {
    fn cmp(&self, o: &Self) -> Ordering {
        self.0.cmp(&o.0)
    }
}
impl<T> hash::Hash for Id<T> {
    fn hash<H: hash::Hasher>(&self, h: &mut H) {
        self.0.hash(h)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_ids_are_in_order_and_survive_text() {
        let ids: Vec<Id<()>> = (0..10_000).map(|_| Id::new()).collect();
        assert!(ids.windows(2).all(|w| w[0] < w[1] && w[0].to_string() < w[1].to_string()));
        for id in ids {
            assert_eq!((id.to_string().parse(), Id::from_bytes(id.to_bytes())), (Ok(id), id));
            assert_eq!(id.to_string().to_lowercase().parse(), Ok(id));
        }
    }

    #[test]
    fn known_values() {
        let id: Id<()> = "01ARZ3NDEKTSV4RRFFQ69G5FAV".parse().unwrap();
        assert_eq!(id.0 >> 80, 1469922850259); // the example of the ULID specification
        assert_eq!(id.to_string(), "01ARZ3NDEKTSV4RRFFQ69G5FAV");
        assert_eq!("7ZZZZZZZZZZZZZZZZZZZZZZZZZ".parse::<Id<()>>().unwrap().0, u128::MAX);
        // Stored ids depend on this one, so it must never change.
        assert_eq!(Id::<()>::derived("cord.direct", "a:b").to_string(), "000000000050GG5XBNYDZYV5DT");
    }

    #[test]
    fn derived_ids_repeat() {
        let id = |n, k| Id::<()>::derived(n, k);
        assert_eq!(id("a", "bc"), id("a", "bc"));
        assert_ne!(id("a", "bc"), id("ab", "c"));
    }

    #[test]
    fn anything_else_is_refused() {
        for bad in ["", "01ARZ3NDEKTSV4RRFFQ69G5FA", "01ARZ3NDEKTSV4RRFFQ69G5FAVV", "81ARZ3NDEKTSV4RRFFQ69G5FAV", "01ARZ3NDEKTSV4RRFFQ69G5FAU", "01ARZ3NDEKTSV4RRFFQ69G5Fé"] {
            assert_eq!(bad.parse::<Id<()>>(), Err(InvalidId), "{bad}");
        }
    }
}
