use crate::{Error, Result, normalize_path};
use serde::{Deserialize, Serialize};

pub const MAX_MANIFEST_FILES: usize = 100_000;
pub const MAX_CONTENT_TYPE_BYTES: usize = 200;

/// One immutable static file. `path` is a canonical decoded key such as
/// `/assets/app.js`; it is never a filesystem or object-storage location.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FileEntry {
    pub path: String,
    /// Lowercase hexadecimal SHA-256 of the original (identity) bytes.
    pub sha256: String,
    /// Original byte length.
    pub size: u64,
    #[serde(rename = "contentType", alias = "content_type")]
    pub content_type: String,
}

impl FileEntry {
    pub fn new(path: impl Into<String>, sha256: impl Into<String>, size: u64, content_type: impl Into<String>) -> Self {
        Self { path: path.into(), sha256: sha256.into(), size, content_type: content_type.into() }
    }

    /// Canonicalize this entry's path and validate its integrity metadata.
    /// NFC collisions must be checked across the complete manifest.
    pub fn normalize(&mut self) -> Result<()> {
        self.path = normalize_path(&self.path)?;
        self.validate_metadata()
    }

    /// Validate hash and media type without changing the path.
    pub fn validate_metadata(&self) -> Result<()> {
        if self.sha256.len() != 64 || !self.sha256.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
            return Err(Error::invalid(format!("file `{}`: sha256 must be 64 lowercase hexadecimal characters", self.path)));
        }
        validate_content_type(&self.content_type).map_err(|e| Error::new(e.code, format!("file `{}`: {}", self.path, e.message)))
    }
}

pub(crate) fn validate_content_type(value: &str) -> Result<()> {
    if value.is_empty() || value.len() > MAX_CONTENT_TYPE_BYTES || value.bytes().any(|b| b < 0x20 || b == 0x7f) {
        return Err(Error::invalid("content type: empty, overlong or contains control characters"));
    }
    let mut parts = value.split(';');
    let media = parts.next().unwrap().trim();
    let (kind, subtype) = media.split_once('/').ok_or_else(|| Error::invalid("content type: expected type/subtype"))?;
    if !valid_token(kind) || !valid_token(subtype) || media.matches('/').count() != 1 {
        return Err(Error::invalid("content type: invalid type/subtype"));
    }
    for parameter in parts {
        let (name, value) = parameter.trim().split_once('=').ok_or_else(|| Error::invalid("content type: malformed parameter"))?;
        if !valid_token(name.trim()) || value.trim().is_empty() || !valid_parameter_value(value.trim()) {
            return Err(Error::invalid("content type: malformed parameter"));
        }
    }
    Ok(())
}

fn valid_token(value: &str) -> bool {
    !value.is_empty()
        && value.bytes().all(|b| {
            b.is_ascii_alphanumeric()
                || matches!(b, b'!' | b'#' | b'$' | b'%' | b'&' | b'\'' | b'*' | b'+' | b'-' | b'.' | b'^' | b'_' | b'`' | b'|' | b'~')
        })
}

fn valid_parameter_value(value: &str) -> bool {
    if valid_token(value) {
        return true;
    }
    value.len() >= 2
        && value.starts_with('"')
        && value.ends_with('"')
        && value[1..value.len() - 1].bytes().all(|b| b == b'\t' || (0x20..=0x7e).contains(&b))
}

/// Ensure all entries are canonical and unique, including NFC and
/// file/directory collisions. Does not inspect content or storage.
pub fn validate_manifest(files: &[FileEntry]) -> Result<()> {
    if files.len() > MAX_MANIFEST_FILES {
        return Err(Error::limit(format!("manifest: at most {MAX_MANIFEST_FILES} files are allowed")));
    }
    for file in files {
        let canonical = normalize_path(&file.path)?;
        if canonical != file.path {
            return Err(Error::path(format!("file `{}`: path is not canonical; expected `{canonical}`", file.path)));
        }
        file.validate_metadata()?;
    }
    crate::path::check_manifest_paths(files.iter().map(|file| file.path.as_str()))
}
