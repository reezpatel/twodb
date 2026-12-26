use crate::{ColumnValue, Error, Id, InvalidId, Kind, Result, TableInfo, Value};
use serde::{Deserialize, Serialize};
use std::{fmt, str::FromStr};

#[derive(Debug)]
pub enum File {}

/// A column with a file. The file belongs to this one row and is deleted with it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct FileId(Id<File>);

impl FileId {
    #[allow(clippy::new_without_default)]
    pub fn new() -> Self {
        FileId(Id::new())
    }
}
impl fmt::Display for FileId {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        self.0.fmt(f)
    }
}
impl FromStr for FileId {
    type Err = InvalidId;
    fn from_str(s: &str) -> Result<Self, InvalidId> {
        s.parse().map(FileId)
    }
}
impl ColumnValue for FileId {
    const KIND: Kind = Kind::Text;
    const FILE: bool = true;
    fn to_value(&self) -> Value {
        self.0.to_value()
    }
    fn from_value(v: Value) -> Result<Self> {
        Id::from_value(v).map(FileId)
    }
}

/// Where and how to send a file: a `PUT` to `url` with exactly these headers.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, schemars::JsonSchema)]
pub struct UploadLink {
    pub url: String,
    pub headers: Vec<(String, String)>,
}

impl TableInfo {
    #[doc(hidden)]
    pub fn file_columns(&self) -> impl Iterator<Item = &'static str> + use<> {
        self.columns.iter().filter(|c| c.file).map(|c| c.name)
    }
    /// SQL for the text that says which row and column a file belongs to.
    #[doc(hidden)]
    pub fn file_place_sql(&self, row: &str, column: &str) -> String {
        let ids: Vec<_> = self.id_columns().map(|c| format!("{row}.{c}")).collect();
        format!("('{}.{column}'||char(31)||{})", self.full_name(), ids.join("||char(31)||"))
    }
    /// SQL that is true if row `r` has no file of another row. Without it, anybody who knows the id
    /// of a file could put it in a row of their own and download it.
    #[doc(hidden)]
    pub fn files_sql(&self) -> Option<String> {
        let one = |c| {
            let place = self.file_place_sql("r", c);
            format!(
                "(r.{c} IS NULL OR r.{c} = '' OR (length(r.{c}) = 26 AND r.{c} < '8' AND r.{c} NOT GLOB '*[^0-9A-HJKMNP-TV-Z]*'
                  AND EXISTS(SELECT 1 FROM _kernel_file f WHERE f.id = r.{c} AND f.place = {place})))"
            )
        };
        let all: Vec<_> = self.file_columns().map(one).collect();
        (!all.is_empty()).then(|| all.join(" AND "))
    }
}

/// The code for a file that has not arrived.
#[doc(hidden)]
pub fn not_uploaded() -> Error {
    Error::new("file.not_uploaded", "This file has not been uploaded yet.")
}
