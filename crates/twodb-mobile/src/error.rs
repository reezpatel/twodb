use twodb_contract::Error;

/// As the server and `twodb-client` say it. Look at `code`.
#[derive(Debug, Clone, thiserror::Error, uniffi::Error)]
pub enum PhoneError {
    /// `reason` is for the user. `data` is JSON, and `detail` only for the log.
    #[error("{reason} ({code})")]
    Failed { code: String, reason: String, data: Option<String>, detail: Option<String> },
}
pub type Result<T, E = PhoneError> = std::result::Result<T, E>;

impl From<Error> for PhoneError {
    fn from(e: Error) -> Self {
        PhoneError::Failed { code: e.code.into(), reason: e.message.into(), data: e.data.map(|d| d.to_string()), detail: e.detail }
    }
}
/// What Kotlin gave is not what is needed.
pub(crate) fn wrong(why: impl std::fmt::Display) -> PhoneError {
    Error::new("invalid_params", why.to_string()).into()
}
