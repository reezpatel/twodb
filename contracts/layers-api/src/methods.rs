use crate::*;
use serde_json::Value;

macro_rules! gives { ($($t:ty => $o:ty),* $(,)?) => { $(impl Returns for $t { type Output = $o; type Error = Error; })* } }

/// Which types of diagrams there are and how to work with boards. With `kind`, everything needed to draw one of them: rules,
/// schema and an example. Begin here before drawing.
#[method("layers.guide", public, spaces = "none", tool = "read")]
#[serde(deny_unknown_fields)]
pub struct ReadGuide {
    /// Such as `sequence`.
    #[serde(default)] pub kind: Option<String>,
    /// Such as `stacked`, for types that have forms.
    #[serde(default)] pub form: Option<String>,
}
/// The ids of icons, the best first: `azure queue` finds `azure/storage-queue`. For the field `icon` of parts.
#[method("layers.icon.search", public, spaces = "none", tool = "read")]
#[serde(deny_unknown_fields)]
pub struct SearchIcons { pub words: String, /** 20 if left out, at most 100. */ #[serde(default)] pub most: Option<u32> }

/// Boards of the selected spaces, the newest change first.
#[method("layers.board.list", public, tool = "read")]
#[serde(deny_unknown_fields)]
pub struct ListBoards {
    /** Those in the archive instead of the others. */ #[serde(default)] pub archived: bool,
    /// Finds names of boards, and titles and all texts of their diagrams.
    #[serde(default)] pub words: Option<String>,
}
/// Creates a new, empty board for diagrams in the selected spaces.
#[method("layers.board.create", public)]
#[serde(deny_unknown_fields)]
pub struct CreateBoard {
    /// If the caller chooses it, sending it again is safe.
    #[serde(default)] pub id: Option<Id<Board>>,
    pub name: String,
    /// `twodb` if left out: light or dark like the app.
    #[serde(default)] pub theme: Option<String>,
}
/// Changes a board: its name, theme, spaces, or whether it is in the archive. Fields that are left out stay as they are.
#[method("layers.board.change", public, spaces = "none")]
#[serde(deny_unknown_fields)]
pub struct ChangeBoard {
    pub id: Id<Board>,
    #[serde(default)] pub name: Option<String>,
    #[serde(default)] pub theme: Option<String>,
    #[serde(default)] pub archived: Option<bool>,
    #[serde(default)] pub spaces: Option<Vec<SpaceId>>,
}
/// For good, with all its diagrams.
#[method("layers.board.delete", public, interactive_only, spaces = "none")]
#[serde(deny_unknown_fields)]
pub struct DeleteBoard { pub id: Id<Board> }
/// Everything on a board, for showing it. Agents use `layers.describe`, which is much shorter.
#[method("layers.board.get", public, spaces = "none", tool = "read")]
#[serde(deny_unknown_fields)]
pub struct GetBoard { pub id: Id<Board> }
/// News of one board while it is open. Ends with `layers.not_found` if it is deleted.
#[method("layers.live", public, stream, spaces = "none")]
#[serde(deny_unknown_fields)]
pub struct Live { pub board: Id<Board> }
impl Streams for Live { type Item = News; type Error = Error; }

/// Draws a diagram, or changes the one with this key. Without positions: everything is placed for you.
#[method("layers.diagram.put", public, spaces = "none")]
#[serde(deny_unknown_fields)]
pub struct PutDiagram {
    pub board: Id<Board>,
    /// Your name for it on this board, not shown to people: small letters, digits and `-`, e.g. `checkout-flow`.
    pub key: String,
    /// The type, from `layers.guide`. Needed for a new one.
    #[serde(default)] pub kind: Option<String>,
    #[serde(default)] pub title: Option<String>,
    /// As in the guide of the type. For one that is there only what is different: parts are found by their `key`.
    #[serde(default)] pub data: Option<Value>,
    /// Keys of parts to take away. Arrows from and to them go too.
    #[serde(default)] pub remove: Vec<String>,
    /// `data` is all of it. What is not in it is gone.
    #[serde(default)] pub replace: bool,
    /// Markdown beside the diagram.
    #[serde(default)] pub text: Option<String>,
    /// For a new one: the key of the diagram to its left.
    #[serde(default)] pub beside: Option<String>,
    /// The same new word for everything that belongs to one request, e.g. `rename-api-7f3`. Then people undo it all at once.
    #[serde(default)] pub request: String,
    /// What you did, in a few words. People see it in the list of changes.
    #[serde(default)] pub label: String,
    /// The name of your program, e.g. `Claude Code`. People see it.
    #[serde(default)] pub agent: String,
}
/// One diagram with its data, and what does not look good.
#[method("layers.diagram.get", public, spaces = "none", tool = "read")]
#[serde(deny_unknown_fields)]
pub struct GetDiagram { pub board: Id<Board>, pub key: String }
/// Puts a diagram somewhere else on the board. Only if somebody asks for it.
#[method("layers.diagram.move", public, spaces = "none")]
#[serde(deny_unknown_fields)]
pub struct MoveDiagram { pub board: Id<Board>, pub key: String, pub x: f64, pub y: f64 }
/// Takes a diagram off a board. Can be undone with `layers.change.undo`.
#[method("layers.diagram.delete", public, spaces = "none")]
#[serde(deny_unknown_fields)]
pub struct DeleteDiagram { pub board: Id<Board>, pub key: String, #[serde(default)] pub request: String, #[serde(default)] pub label: String, #[serde(default)] pub agent: String }

/// What is on a board, or in one diagram, as text for an agent.
#[method("layers.describe", public, spaces = "none", tool = "read")]
#[serde(deny_unknown_fields)]
pub struct Describe { pub board: Id<Board>, #[serde(default)] pub key: Option<String> }
/// A diagram or the whole board as PNG, so an agent can look at its work.
#[method("layers.picture", public, spaces = "none", tool = "read")]
#[serde(deny_unknown_fields)]
pub struct GetPicture {
    pub board: Id<Board>,
    #[serde(default)] pub key: Option<String>,
    /// That of the board if left out.
    #[serde(default)] pub theme: Option<String>,
    /// Of the longer side. 1600 if left out, at most 4096.
    #[serde(default)] pub pixels: Option<u32>,
}

/// What was changed on a board in the last 30 days and by whom, the newest first. The ids are for undoing.
#[method("layers.change.list", public, spaces = "none", tool = "read")]
#[serde(deny_unknown_fields)]
pub struct ListChanges { pub board: Id<Board>, /** Only of this diagram. */ #[serde(default)] pub key: Option<String> }
/// Undoes a change of a diagram. Only the newest one that is not undone yet, else `layers.not_next`.
#[method("layers.change.undo", public, spaces = "none")]
#[serde(deny_unknown_fields)]
pub struct UndoChange { pub id: Id<Change>, /** Also all others of the same `request`, or nothing. */ #[serde(default)] pub whole: bool }
/// Brings back a change that was undone, in the opposite order. Not possible any more if the diagram was changed since.
#[method("layers.change.redo", public, spaces = "none")]
#[serde(deny_unknown_fields)]
pub struct RedoChange { pub id: Id<Change>, /** Also all others of the same `request`, or nothing. */ #[serde(default)] pub whole: bool }

/// Wishes of people about a board, a diagram or a part of it, each with its answers. Work through the open ones: change the diagram, then `layers.comment.finish`.
#[method("layers.comment.list", public, spaces = "none", tool = "read")]
#[serde(deny_unknown_fields)]
pub struct ListComments {
    pub board: Id<Board>,
    /// Also those that are done.
    #[serde(default)] pub done: bool,
}
/// Adds a comment to a board, a diagram or a part of it, or with `answer_to` an answer to one.
#[method("layers.comment.add", public, spaces = "none")]
#[serde(deny_unknown_fields)]
pub struct AddComment {
    pub board: Id<Board>,
    /// If the caller chooses it, sending it again is safe.
    #[serde(default)] pub id: Option<Id<Comment>>,
    /// Of the diagram. None: about the board.
    #[serde(default)] pub key: Option<String>,
    /// The key of a part of that diagram.
    #[serde(default)] pub part: Option<String>,
    #[serde(default)] pub answer_to: Option<Id<Comment>>,
    pub text: String,
    /// The name of your program. People see it.
    #[serde(default)] pub agent: String,
}
/// Marks a comment as done, or as open again. With `text` it gets an answer first: say what you changed.
#[method("layers.comment.finish", public, spaces = "none")]
#[serde(deny_unknown_fields)]
pub struct FinishComment {
    pub id: Id<Comment>,
    /// `false`: open again.
    #[serde(default = "yes")] pub done: bool,
    #[serde(default)] pub text: String,
    #[serde(default)] pub agent: String,
}
fn yes() -> bool { true }
/// Only by who wrote it. Its answers go too.
#[method("layers.comment.delete", public, interactive_only, spaces = "none")]
#[serde(deny_unknown_fields)]
pub struct DeleteComment { pub id: Id<Comment> }

/// A diagram or the whole board as a file. For a picture use `layers.picture`.
#[method("layers.export", public, spaces = "none", tool = "read")]
#[serde(deny_unknown_fields)]
pub struct Export {
    pub board: Id<Board>,
    #[serde(default)] pub key: Option<String>,
    pub format: Format,
    /// For `Svg`. That of the board if left out.
    #[serde(default)] pub theme: Option<String>,
}
/// Secret links with which people without an account look at this board. Those that have ended are not in it.
#[method("layers.link.list", public, interactive_only, spaces = "none")]
#[serde(deny_unknown_fields)]
pub struct ListLinks { pub board: Id<Board> }
/// Whoever has the link sees everything on the board now and later, but no comments, changes or names of members.
#[method("layers.link.create", public, interactive_only, spaces = "none")]
#[serde(deny_unknown_fields)]
pub struct CreateLink {
    pub board: Id<Board>,
    /// For whom it is. Only members see it.
    #[serde(default)] pub name: String,
    /// It ends after so many days, at most 365. Never if left out.
    #[serde(default)] pub days: Option<u32>,
}
/// It stops working at once.
#[method("layers.link.remove", public, interactive_only, spaces = "none")]
#[serde(deny_unknown_fields)]
pub struct RemoveLink { pub id: Id<Link> }
/// Whether boards of this workspace can be shared with links.
#[method("layers.sharing.get", public, interactive_only, spaces = "none")]
#[serde(deny_unknown_fields)]
pub struct GetSharing {}
/// Without it no link works, also none that is there already.
#[method("layers.sharing.change", public, only = "workspace_owner", interactive_only, spaces = "none")]
#[serde(deny_unknown_fields)]
pub struct ChangeSharing { pub allowed: bool }

/// How the caller likes the boards to look, and what there is to choose.
#[method("layers.preference.get", public, interactive_only, spaces = "none", tool = false)]
#[serde(deny_unknown_fields)]
pub struct GetPreference {}
/// Chooses the theme in which the caller sees all boards. Nobody else is changed by it.
#[method("layers.preference.save", public, interactive_only, spaces = "none", tool = false)]
#[serde(deny_unknown_fields)]
pub struct SavePreference { pub theme: String }

gives!(GetPreference => Preference, SavePreference => ());
gives!(ReadGuide => Guide, SearchIcons => Vec<String>);
gives!(ListBoards => Vec<BoardInfo>, CreateBoard => BoardInfo, ChangeBoard => BoardInfo, DeleteBoard => (), GetBoard => BoardContent);
gives!(PutDiagram => PutReply, GetDiagram => DiagramData, MoveDiagram => (), DeleteDiagram => (), Describe => String, GetPicture => Picture);
gives!(ListChanges => Vec<ChangeInfo>, UndoChange => Vec<Swapped>, RedoChange => Vec<Swapped>, ListComments => Vec<CommentInfo>, AddComment => (), FinishComment => (), DeleteComment => ());
gives!(Export => Exported, ListLinks => Vec<LinkInfo>, CreateLink => NewLink, RemoveLink => (), GetSharing => Sharing, ChangeSharing => Sharing);
