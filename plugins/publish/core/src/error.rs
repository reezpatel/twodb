use std::{error::Error as StdError, fmt};

/// A validation or request-path error. The code is stable and suitable for an API;
/// the message explains the offending field without including file contents.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Error {
    pub code: &'static str,
    pub message: String,
}

pub type Result<T> = std::result::Result<T, Error>;

impl Error {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
    }
    pub(crate) fn invalid(message: impl Into<String>) -> Self {
        Self::new("publish.invalid", message)
    }
    pub(crate) fn limit(message: impl Into<String>) -> Self {
        Self::new("publish.limit", message)
    }
    pub(crate) fn path(message: impl Into<String>) -> Self {
        Self::new("publish.path", message)
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}
impl StdError for Error {}
