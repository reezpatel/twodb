//! What goes over the socket: one JSON text in each line. A connection is for one request. Fields and requests may be added, but never
//! changed: a worker has to get along with a holder that was started months ago.
use base64::{Engine, prelude::BASE64_STANDARD};
use serde::{Deserialize, Serialize};
use std::fmt;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt, AsyncWrite, AsyncWriteExt};

/// Goes up with each change of the holder that is worth replacing an older one.
pub const VERSION: u32 = 1;
/// Of one line. An environment can be large.
const LONGEST: u64 = 8 << 20;

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "do", rename_all = "snake_case")]
pub(crate) enum Request {
    About,
    List,
    Start(Start),
    Watch { id: String, after: u64 },
    Write { id: String, #[serde(with = "text")] data: Vec<u8>, end: bool },
    Resize { id: String, size: Size },
    Stop { id: String },
    Remove { id: String },
    /// Ends the holder, unless something runs.
    Leave,
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Reply {
    Ok(serde_json::Value),
    Piece(Piece),
    Problem(Problem),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct About {
    pub version: u32,
    pub process: u32,
    /// How many runs have not ended.
    pub running: u32,
}
/// What to start.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Start {
    /// Made by the caller, of letters, digits, `-` and `_`. Sent twice, it is started once.
    pub id: String,
    /// `None`: a job, with pipes instead of a terminal.
    pub terminal: Option<Size>,
    pub folder: String,
    /// The program and its arguments.
    pub program: Vec<String>,
    /// The whole environment. It is not saved.
    pub env: Vec<(String, String)>,
    /// These are only kept and given back.
    pub session: Option<String>,
    pub title: String,
    pub command: String,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Run {
    pub id: String,
    pub terminal: bool,
    pub folder: String,
    pub session: Option<String>,
    pub title: String,
    pub command: String,
    /// Milliseconds since 1970.
    pub started: i64,
    pub state: State,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum State {
    Running,
    /// No `code`: a signal ended it.
    Ended { at: i64, code: Option<i32> },
    /// The holder was ended by force, or the machine was. `at` is when the next one noticed.
    Lost { at: i64 },
}
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Size {
    pub columns: u16,
    pub rows: u16,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Piece {
    /// `at`: how many bytes came before. What is missing in between is not kept any more.
    Output { at: u64, #[serde(with = "text")] data: Vec<u8> },
    /// Of the terminal: first the one it has, then each new one.
    Size(Size),
    /// Always the last one.
    Over { state: State },
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Problem {
    /// There is no such run.
    Missing,
    /// This cannot be done. Nothing happened.
    Wrong(String),
    /// Something went wrong, perhaps after a part was done.
    Failed(String),
}
impl fmt::Display for Problem {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Problem::Missing => f.write_str("There is no such run."),
            Problem::Wrong(why) | Problem::Failed(why) => f.write_str(why),
        }
    }
}
impl std::error::Error for Problem {}
impl From<std::io::Error> for Problem {
    fn from(e: std::io::Error) -> Self {
        Problem::Failed(format!("The holder of terminals and jobs cannot be used: {e}."))
    }
}

/// Bytes as Base64.
mod text {
    use super::*;
    pub fn serialize<S: serde::Serializer>(v: &[u8], s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&BASE64_STANDARD.encode(v))
    }
    pub fn deserialize<'a, D: serde::Deserializer<'a>>(d: D) -> Result<Vec<u8>, D::Error> {
        BASE64_STANDARD.decode(String::deserialize(d)?).map_err(serde::de::Error::custom)
    }
}

pub(crate) async fn send(to: &mut (impl AsyncWrite + Unpin), v: &impl Serialize) -> std::io::Result<()> {
    let mut line = serde_json::to_vec(v)?;
    line.push(b'\n');
    to.write_all(&line).await
}
/// `None` at the end, also in the middle of a line.
pub(crate) async fn read(from: &mut (impl AsyncBufRead + Unpin)) -> std::io::Result<Option<Vec<u8>>> {
    let mut line = vec![];
    from.take(LONGEST).read_until(b'\n', &mut line).await?;
    Ok((line.pop() == Some(b'\n')).then_some(line))
}
