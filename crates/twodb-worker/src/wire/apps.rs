//! Apps on other devices: each has a key of its own that only works here. It is given for a ticket of the hub, which has to be
//! repeated, so that a device that was removed there is soon out here too.
use crate::hub::write_file;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs, io,
    path::PathBuf,
    sync::{Mutex, PoisonError},
    time::{SystemTime, UNIX_EPOCH},
};
use twodb_contract::{Error, Result};

const MINUTE: i64 = 60_000;
/// For so long a key is enough after a ticket.
pub(super) const FRESH: i64 = 10 * MINUTE;
/// For so long it works while the hub cannot be reached.
const VALID: i64 = 30 * 24 * 60 * MINUTE;

pub(super) struct Apps {
    file: PathBuf,
    /// By the hash of the key.
    all: Mutex<HashMap<String, App>>,
}
#[derive(Clone, Serialize, Deserialize)]
struct App {
    /// This worker in the list of the hub. After signing in again it is another one, and all keys are over.
    worker: String,
    /// When the last ticket came.
    confirmed: i64,
    /// It has a key for the next time. The others count only for their connection.
    #[serde(skip)]
    passing: bool,
}
impl App {
    fn counts(&self, worker: &str, now: i64) -> bool {
        self.worker == worker && now - self.confirmed < if self.passing { 2 * FRESH } else { VALID }
    }
}

pub(super) fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
pub(super) fn hash(key: &str) -> String {
    Sha256::digest(key).iter().map(|b| format!("{b:02x}")).collect()
}

impl Apps {
    pub fn open(file: PathBuf) -> io::Result<Self> {
        let all = match fs::read(&file) {
            Ok(b) => serde_json::from_slice(&b).unwrap_or_else(|e| {
                tracing::warn!("The keys of apps cannot be read: {e}. They need a new ticket.");
                HashMap::new()
            }),
            Err(e) if e.kind() == io::ErrorKind::NotFound => HashMap::new(),
            Err(e) => return Err(e),
        };
        Ok(Apps { file, all: Mutex::new(all) })
    }
    /// A ticket was good. `of`: the app is known already. `keep`: it gets a key, unless its own still counts.
    pub fn confirm(&self, of: Option<String>, keep: bool, worker: &str, now: i64) -> Result<(String, Option<String>)> {
        let mut all = self.all.lock().unwrap_or_else(PoisonError::into_inner);
        all.retain(|_, a| a.counts(worker, now));
        let known = of.and_then(|h| Some((all.get(&h)?.passing, h)));
        let (passing, of, new) = match known {
            Some((passing, h)) => (passing, h, None),
            None => {
                let mut bytes = [0; 32];
                getrandom::fill(&mut bytes).map_err(Error::internal)?;
                let key = format!("twa_{}", bytes.map(|b| format!("{b:02x}")).concat());
                (!keep, hash(&key), Some(key).filter(|_| keep))
            }
        };
        all.insert(of.clone(), App { worker: worker.into(), confirmed: now, passing });
        if !passing {
            let saved: HashMap<_, _> = all.iter().filter(|(_, a)| !a.passing).collect();
            let bytes = serde_json::to_vec(&saved).map_err(Error::internal)?;
            write_file(&self.file, &bytes, 0o600).map_err(Error::internal)?;
        }
        Ok((of, new))
    }
    /// When its last ticket came, if its key still counts at all.
    pub fn confirmed(&self, of: &str, worker: &str, now: i64) -> Option<i64> {
        let all = self.all.lock().unwrap_or_else(PoisonError::into_inner);
        all.get(of).filter(|a| a.counts(worker, now)).map(|a| a.confirmed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_of_apps() {
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("apps.json");
        let a = Apps::open(file.clone()).unwrap();
        let (one, key) = a.confirm(None, true, "w", 1000).unwrap();
        let key = key.unwrap();
        assert!(hash(&key) == one && !fs::read_to_string(&file).unwrap().contains(&key[4..]), "only its hash is kept");
        // The same key goes on, and a made-up one is replaced.
        assert_eq!(a.confirm(Some(hash(&key)), true, "w", 2000).unwrap(), (one.clone(), None));
        assert!(a.confirm(Some(hash("twa_x")), true, "w", 2000).unwrap().1.is_some_and(|k| k != key && k != "twa_x"));
        // Without one for the next time.
        let (passing, none) = a.confirm(None, false, "w", 2000).unwrap();
        assert_eq!((none, a.confirmed(&passing, "w", 2000), a.confirmed(&passing, "w", 2000 + 2 * FRESH)), (None, Some(2000), None));
        assert_eq!(a.confirm(Some(passing.clone()), false, "w", 3000).unwrap(), (passing.clone(), None));
        a.confirm(Some(one.clone()), true, "w", 4000).unwrap();
        let a = Apps::open(file.clone()).unwrap();
        assert_eq!((a.confirmed(&one, "w", 5000), a.confirmed(&hash("twa_x"), "w", 5000), a.confirmed(&passing, "w", 5000)), (Some(4000), None, None));
        assert_eq!((a.confirmed(&one, "other", 5000), a.confirmed(&one, "w", 4000 + VALID)), (None, None));
        // Signed in again: another worker for the hub.
        assert!(a.confirm(Some(one.clone()), true, "new", 5000).unwrap().1.is_some());
        assert_eq!(a.confirmed(&one, "w", 5000), None);
        fs::write(&file, "broken").unwrap();
        assert_eq!(Apps::open(file).unwrap().confirmed(&one, "w", 5000), None);
    }
}
