//! All of it stays on the server, and hangs below a board.
use crate::{Contract, Layers};
use layers_api::{Board, Change, Comment, Diagram, Link};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use twodb_sdk::prelude::*;

#[table(spaces, visible = "workspace")]
pub struct BoardRow {
    pub id: Id<Board>,
    pub name: String,
    pub theme: String,
    pub archived: bool,
    pub created_by: UserId,
    pub created_at: i64,
    pub edited_by: UserId,
    #[index]
    pub edited_at: i64,
}
#[table(visible = "parent(BoardRow, board_id)")]
pub struct DiagramRow {
    /// From the board and the key.
    pub id: Id<Diagram>,
    pub board_id: Id<Board>,
    pub key: String,
    pub kind: String,
    pub title: String,
    /// JSON, as the agent wrote it.
    pub data: String,
    /// Markdown
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub svg: String,
    /// All texts in the drawing, for the search.
    pub words: String,
    /// Higher with every change, but not when it is moved.
    pub version: i64,
    pub edited_by: UserId,
    pub agent: String,
    pub edited_at: i64,
}
#[table(visible = "parent(BoardRow, board_id)", index = "diagram_id, number")]
pub struct ChangeRow {
    pub id: Id<Change>,
    pub board_id: Id<Board>,
    pub diagram_id: Id<Diagram>,
    /// In the order they were made, for each diagram.
    pub number: i64,
    pub key: String,
    pub title: String,
    /// created, changed, deleted
    pub what: String,
    pub added: u32,
    pub changed: u32,
    pub removed: u32,
    pub request: String,
    pub label: String,
    pub made_by: UserId,
    pub agent: String,
    #[index]
    pub at: i64,
    pub undone: bool,
    /// What was before, or what was after if it is undone: a [`State`] as JSON. None if there was no diagram.
    pub state: Option<String>,
}
/// It stays if its diagram or part is deleted, as that can come back.
#[table(visible = "parent(BoardRow, board_id)")]
pub struct CommentRow {
    pub id: Id<Comment>,
    pub board_id: Id<Board>,
    /// The comment that this answers.
    #[index]
    pub answer_to: Option<Id<Comment>>,
    /// Of the diagram.
    pub key: Option<String>,
    pub part: Option<String>,
    pub part_name: String,
    pub text: String,
    pub made_by: UserId,
    pub agent: String,
    pub at: i64,
    pub done: bool,
}
/// Lets people without an account look at a board.
#[table(visible = "parent(BoardRow, board_id)")]
pub struct LinkRow {
    pub id: Id<Link>,
    pub board_id: Id<Board>,
    pub name: String,
    /// SHA-256 of the secret, which itself is nowhere.
    #[index]
    pub hash: String,
    pub made_by: UserId,
    pub at: i64,
    pub until: Option<i64>,
}
/// Everything of a diagram that a change can change. The drawing is made from it again.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct State {
    pub kind: String,
    pub title: String,
    pub data: Value,
    pub text: String,
    pub x: f64,
    pub y: f64,
}

pub fn register(r: &mut Registrar<Layers>) {
    r.table::<BoardRow>();
    r.table::<DiagramRow>();
    r.table::<ChangeRow>();
    r.table::<CommentRow>();
    r.table::<LinkRow>();
    r.table::<SetupRow>();
    r.table::<PreferenceRow>();
    r.search::<BoardRow>().text(BoardRow::NAME);
    r.search::<DiagramRow>().text(DiagramRow::TITLE).text(DiagramRow::TEXT).text(DiagramRow::WORDS);
}
/// What the agent is set up with: for the workspace, or for one board.
#[table(visible = "server")]
pub struct SetupRow {
    pub id: Id<SetupRow>,
    /// JSON of an `AgentConfig`.
    pub config: String,
}
/// What one user chose for themselves. The id is made from the user.
#[table(visible = "server")]
pub struct PreferenceRow {
    pub id: Id<PreferenceRow>,
    pub theme: String,
}
