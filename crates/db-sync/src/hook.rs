//! Lets the server check and follow what devices send.
use rusqlite::{Connection, types::Value};

/// The values of a row, by column.
#[derive(Debug, Clone, PartialEq)]
pub struct Values(pub(crate) Vec<(String, Value)>);
impl Values {
    pub fn new(values: Vec<(String, Value)>) -> Self {
        Values(values)
    }
    pub fn get(&self, column: &str) -> Option<&Value> {
        self.0.iter().find(|(c, _)| c == column).map(|(_, v)| v)
    }
}

/// A change made on a device. A new row has no `old`, a deleted one no `new`.
#[derive(Debug, Clone, PartialEq)]
pub struct Edit<'a> {
    pub user: &'a str,
    pub table: &'a str,
    pub id: Vec<&'a str>,
    pub old: Option<Values>,
    pub new: Option<Values>,
}

/// An edit the hub did not allow. It is undone on the device.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refused {
    pub table: String,
    pub id: Vec<String>,
    /// From the hook. Both are empty if a `rule` or the user's scopes did not allow it.
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Stop {
    /// Undo this edit and tell the user.
    Refuse { code: String, message: String },
    /// Something is broken. Nothing of this request is saved, and the device keeps its edits.
    Fail(String),
}

/// Runs in the transaction in which the edits are saved, after the rules in the schema allowed them.
/// What it writes counts as a change made by the hub itself and reaches the devices as well.
pub trait Hook {
    /// Only edits of these tables are passed on.
    fn wants(&self, table: &str) -> bool;
    /// A deleted row and its children are still there; a new or changed row has its new values.
    fn check(&mut self, db: &Connection, edit: &Edit) -> Result<(), Stop>;
    /// The edit is allowed and was made.
    fn changed(&mut self, db: &Connection, edit: &Edit) -> Result<(), Stop>;
    /// All edits of the request were made. It can still undo some with SQL, and returns those that
    /// the user should hear about.
    fn end(&mut self, db: &Connection) -> Result<Vec<Refused>, Stop>;
}

pub(crate) struct NoHook;
impl Hook for NoHook {
    fn wants(&self, _: &str) -> bool {
        false
    }
    fn check(&mut self, _: &Connection, _: &Edit) -> Result<(), Stop> {
        Ok(())
    }
    fn changed(&mut self, _: &Connection, _: &Edit) -> Result<(), Stop> {
        Ok(())
    }
    fn end(&mut self, _: &Connection) -> Result<Vec<Refused>, Stop> {
        Ok(vec![])
    }
}
