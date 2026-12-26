//! Files of mails. Their rows are on the device, so a file that was opened before opens without a network.
use engage_client::api::{AttachmentRow, MessageRow, OpenAttachment, OpenOriginal};
use serde::de::DeserializeOwned;
use serde_json::Value;
use twodb_app::{client::{FileVersion, RowAt, Workspace}, files::Here};
use twodb_contract::{Error, FileId, Request, Result, Row, Synced};

fn asked<T: DeserializeOwned>(params: Value) -> Result<T> {
    serde_json::from_value(params).map_err(|e| Error::new("invalid_params", e.to_string()))
}
/// The server takes a file out of the mail when somebody wants it for the first time. The row then says which one it is.
async fn found<R: Row + Synced>(w: &Workspace, key: R::Key, file: impl Fn(&R) -> Option<FileId>, method: &str, params: Value) -> Result<(R, FileId)>
where
    R::Key: Clone,
{
    let missing = || Error::new("engage.not_found", "This file is no longer there.");
    let read = || w.read(|r| r.get::<R>(&key));
    if let Some(row) = read()?
        && let Some(f) = file(&row)
    {
        return Ok((row, f));
    }
    w.call_json_in(method, params, &[]).await?;
    w.sync_now().await?;
    let row = read()?.ok_or_else(missing)?;
    let f = file(&row).ok_or_else(missing)?;
    Ok((row, f))
}
pub async fn attachment(w: &Workspace, params: Value) -> Result<String> {
    let r: OpenAttachment = asked(params)?;
    let image = match r.image.as_deref() {
        None => None,
        Some("small") => Some(FileVersion::Small),
        Some("large") => Some(FileVersion::Large),
        Some(_) => return Err(Error::new("engage.invalid", "A picture can be small or large.")),
    };
    let whole = serde_json::to_value(OpenAttachment { image: None, ..r.clone() }).map_err(Error::internal)?;
    let (a, file) = found(w, (r.message, r.id), |a: &AttachmentRow| a.file, OpenAttachment::NAME, whole).await?;
    Ok(link(&a, file, a.name.clone(), image))
}
pub async fn original(w: &Workspace, params: Value) -> Result<String> {
    let r: OpenOriginal = asked(params.clone())?;
    let (m, file) = found(w, r.id, |m: &MessageRow| m.original, OpenOriginal::NAME, params).await?;
    Ok(link(&m, file, original_name(&m.subject), None))
}
fn original_name(subject: &str) -> String {
    let name: String = subject.trim().chars().take(100).collect();
    format!("{}.eml", if name.is_empty() { "mail" } else { name.trim_end() })
}
fn link<R: Row>(row: &R, file: FileId, name: String, image: Option<FileVersion>) -> String {
    let RowAt { table, key } = RowAt::of(row);
    Here { table, key, file, name, image }.link()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_of_mails() {
        assert_eq!(original_name(" Garden plan "), "Garden plan.eml");
        assert_eq!(original_name("  "), "mail.eml");
        assert_eq!(original_name(&"ü".repeat(500)).chars().count(), 104);
    }
}
