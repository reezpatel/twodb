use std::{fmt, io};

/// Stable, intentionally low-detail failures suitable for an HTTP/DB adapter.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum ErrorCode {
    InvalidPath,
    NotFound,
    Conflict,
    ReadOnly,
    NotRegularFile,
    NotDirectory,
    Unsupported,
    Symlink,
    Changed,
    TooDeep,
    LimitExceeded,
    SizeMismatch,
    Internal,
}

/// A mount error. Host paths and OS error strings are deliberately not exposed.
#[derive(Clone, PartialEq, Eq)]
pub struct Error {
    code: ErrorCode,
    message: &'static str,
}

impl Error {
    pub const fn new(code: ErrorCode, message: &'static str) -> Self {
        Self { code, message }
    }

    pub const fn code(&self) -> ErrorCode {
        self.code
    }

    pub const fn message(&self) -> &'static str {
        self.message
    }

    pub(crate) fn from_io(error: &io::Error) -> Self {
        use io::ErrorKind;
        let code = match error.kind() {
            ErrorKind::NotFound => ErrorCode::NotFound,
            ErrorKind::PermissionDenied => ErrorCode::Internal,
            ErrorKind::AlreadyExists => ErrorCode::Conflict,
            ErrorKind::InvalidInput | ErrorKind::InvalidFilename => ErrorCode::InvalidPath,
            _ => ErrorCode::Internal,
        };
        // Do not copy `error`: it can contain paths, secrets or identifying host information.
        let message = match code {
            ErrorCode::NotFound => "The host entry does not exist.",
            ErrorCode::Conflict => "The host entry already exists.",
            ErrorCode::InvalidPath => "The host path is invalid.",
            ErrorCode::Internal if error.kind() == ErrorKind::PermissionDenied => "The host denied access.",
            _ => "The host filesystem operation failed.",
        };
        Self::new(code, message)
    }
}

impl fmt::Debug for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Error").field("code", &self.code).field("message", &self.message).finish()
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.message)
    }
}

impl std::error::Error for Error {}

pub type Result<T, E = Error> = std::result::Result<T, E>;
