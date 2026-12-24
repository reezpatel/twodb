use std::fmt;

/// What went wrong inside: the store, or a wrong use. What a model or a tool does wrong is not an `Error`:
/// it is part of the conversation, or ends the turn with [`End::Failed`](crate::End).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Error {
    /// Never changes, e.g. `store`, `session.missing`, `session.busy`.
    pub code: &'static str,
    pub message: String,
}
pub type Result<T, E = Error> = std::result::Result<T, E>;

impl Error {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Error { code, message: message.into() }
    }
    pub fn store(e: impl fmt::Display) -> Self {
        Error::new("store", e.to_string())
    }
}
impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} ({})", self.message, self.code)
    }
}
impl std::error::Error for Error {}
