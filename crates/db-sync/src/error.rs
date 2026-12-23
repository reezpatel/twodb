use std::fmt;

pub type Result<T, E = Error> = std::result::Result<T, E>;

#[derive(Debug)]
pub enum Error {
    Sqlite(rusqlite::Error),
    /// The other side sent something that makes no sense. Nothing was changed.
    Protocol(&'static str),
    /// The other side speaks another version of the protocol. One of the two has to be updated.
    Version,
    /// The schema is invalid, or does not extend the one this database was made with.
    Schema(String),
    /// The hook of the hub had a problem. Nothing was changed, and the device keeps its edits.
    Hook(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Sqlite(e) => write!(f, "database: {e}"),
            Error::Protocol(m) => write!(f, "malformed sync message: {m}"),
            Error::Version => write!(f, "the other side uses another version of the sync protocol"),
            Error::Hook(m) => write!(f, "hook: {m}"),
            Error::Schema(m) => write!(f, "schema: {m}"),
        }
    }
}

impl std::error::Error for Error {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Error::Sqlite(e) => Some(e),
            _ => None,
        }
    }
}

impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Error::Sqlite(e)
    }
}
