use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{borrow::Cow, fmt};

pub type Result<T, E = Error> = std::result::Result<T, E>;

/// An error as the caller sees it, no matter which plugin it came from.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Error {
    /// Never changes, e.g. `example.title_empty` or `user_required`.
    pub code: Cow<'static, str>,
    pub message: Cow<'static, str>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
    /// For the log only. It is never sent to a caller.
    #[serde(skip)]
    pub detail: Option<String>,
}

impl Error {
    pub fn new(code: impl Into<Cow<'static, str>>, message: impl Into<Cow<'static, str>>) -> Self {
        Error { code: code.into(), message: message.into(), data: None, detail: None }
    }
    /// Something the caller cannot do anything about, e.g. a full disk. Only the log gets `detail`.
    pub fn internal(detail: impl fmt::Display) -> Self {
        Error { detail: Some(detail.to_string()), ..Error::new("internal", "Something went wrong.") }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "{} ({})", self.message, self.code)
    }
}
impl std::error::Error for Error {}

/// The error type of a contract. Implemented by `#[contract_error]`.
pub trait ContractError: fmt::Debug + Send + 'static {
    fn into_error(self) -> Error;
    /// All it can be, except errors of others.
    #[doc(hidden)]
    fn describe(_: &mut schemars::SchemaGenerator) -> Vec<crate::ErrorInfo> {
        vec![]
    }
}

/// For methods that have no errors of their own.
impl ContractError for Error {
    fn into_error(self) -> Error {
        self
    }
}

/// Why a call to a method failed.
///
/// `?` turns it into the calling plugin's own error. Match on `Method` to handle a certain one.
#[derive(Debug, Clone, PartialEq)]
pub enum CallError<E> {
    /// The method itself said no.
    Method(E),
    /// The call did not get that far, e.g. because no space is selected.
    Other(Error),
}

impl<E: ContractError> From<CallError<E>> for Error {
    fn from(e: CallError<E>) -> Error {
        match e {
            CallError::Method(e) => e.into_error(),
            CallError::Other(e) => e,
        }
    }
}
