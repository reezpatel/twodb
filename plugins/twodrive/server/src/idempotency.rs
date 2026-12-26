use crate::{Tx, tables::OperationRow};
use serde::{Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256};
use twodb_sdk::prelude::*;

pub fn validate(key: &str) -> Result<()> {
    if key.is_empty() || key.len() > 200 || key.chars().any(|c| c.is_control()) {
        return Err(Error::new("twodrive.invalid", "An operation key must contain 1 to 200 printable characters."));
    }
    Ok(())
}

pub fn hash<T: Serialize>(method: &str, request: &T) -> Result<String> {
    let json = serde_json::to_vec(request).map_err(Error::internal)?;
    Ok(format!("{:x}", Sha256::digest([method.as_bytes(), &[0], json.as_slice()].concat())))
}

/// Runs a mutation once for a user/method/key. Replays deserialize the exact original DTO. Nothing in
/// this table is a public bearer secret: public-link creation deliberately does not use this helper.
pub fn run<T, R>(tx: &Tx, me: UserId, method: &str, key: String, request: &T, f: impl FnOnce() -> Result<R>) -> Result<R>
where
    T: Serialize,
    R: Serialize + DeserializeOwned,
{
    validate(&key)?;
    let request_hash = hash(method, request)?;
    let id = crate::util::operation_id(me, method, &key);
    if let Some(old) = tx.get::<OperationRow>(&id)? {
        if old.request_hash != request_hash {
            return Err(Error::new("twodrive.operation_conflict", "This operation key was already used for a different request."));
        }
        return serde_json::from_str(&old.reply).map_err(Error::internal);
    }
    let reply = f()?;
    let json = serde_json::to_string(&reply).map_err(Error::internal)?;
    tx.insert(&OperationRow {
        id,
        user_id: me,
        method: method.into(),
        operation_key: key,
        request_hash,
        reply: json,
        created_at: tx.now(),
    })?;
    Ok(reply)
}
